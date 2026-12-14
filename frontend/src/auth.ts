/*
 * auth.ts | KU Marketplace | EECS 581
 * Purpose: Validate session responses and encode profile updates.
 * Inputs: Sign-in fields, stored session or profile form.
 * Outputs: Verified user data and local session changes.
 * First tracked: 2026-11-08 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import * as credentials from './sessionStore';
import { apiBase, type PickedPhoto } from './api';

const sessionKey = 'ku_marketplace_session';
export const classYears = ['Freshman', 'Sophomore', 'Junior', 'Senior', 'Graduate', 'Professional', 'Other'] as const;
export type StudentDetails = {
  major?: string;
  classYear?: typeof classYears[number] | '';
  gender?: string;
};
export type ListingDetails = { school?: string; expectedGraduationYear?: string };
export type PublicUser = StudentDetails & ListingDetails & {
  id: string;
  displayName: string;
  email: string;
  verified: boolean;
  defaultPickup?: string;
  avatarURL?: string | null;
  needsProfileSetup: boolean;
};
export type ProfilePhoto = PickedPhoto;
export type Session = { token: string; user: PublicUser };
type AccountResponse = { ok: boolean; status: number; data: unknown };

export class AccountRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function request(path: string, body?: object, token?: string): Promise<AccountResponse> {
  // Let fetch generate multipart boundaries. Photo uploads get a longer
  // timeout than account requests, especially on mobile connections.
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), multipart ? 60000 : 15000);
  try {
    const response = await fetch(`${apiBase}/api/v1/auth/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? { 'Cache-Control': 'no-cache' } : {}),
        ...(body !== undefined && !multipart ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: multipart ? body : JSON.stringify(body),
      signal: controller.signal,
    });
    const data: unknown = response.status === 204 ? null : await response.json().catch(error => {
      if (controller.signal.aborted) throw error;
      return null;
    });
    return { ok: response.ok, status: response.status, data };
  } catch {
    throw new Error('Could not reach the account service. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
  }
}

function requireSuccess(response: AccountResponse): void {
  if (response.ok) return;
  const data = response.data as { reason?: unknown } | null;
  throw new AccountRequestError(response.status, typeof data?.reason === 'string' ? data.reason : `Account request failed (${response.status}).`);
}

function verifiedUser(data: unknown): PublicUser {
  const user = data as Partial<PublicUser> | null;
  if (!user || typeof user.id !== 'string' || typeof user.displayName !== 'string' ||
      typeof user.email !== 'string' || user.verified !== true ||
      (user.defaultPickup != null && typeof user.defaultPickup !== 'string') ||
      (user.avatarURL != null && typeof user.avatarURL !== 'string') ||
      (user.gender !== undefined && typeof user.gender !== 'string') ||
      (user.major !== undefined && typeof user.major !== 'string') ||
      (user.school !== undefined && typeof user.school !== 'string') ||
      (user.expectedGraduationYear !== undefined && (typeof user.expectedGraduationYear !== 'string' ||
        !/^\d{4}$/.test(user.expectedGraduationYear))) ||
      (user.classYear !== undefined && user.classYear !== '' && !classYears.includes(user.classYear)) ||
      (user.needsProfileSetup !== undefined && typeof user.needsProfileSetup !== 'boolean')) {
    throw new Error('The account service returned an invalid user. Please try again.');
  }
  return {
    id: user.id, displayName: user.displayName, email: user.email, verified: user.verified,
    ...(user.defaultPickup && { defaultPickup: user.defaultPickup }),
    avatarURL: user.avatarURL, needsProfileSetup: user.needsProfileSetup ?? false,
    ...(user.major && { major: user.major }),
    ...(user.classYear && { classYear: user.classYear }),
    ...(user.gender && { gender: user.gender }),
    ...(user.school && { school: user.school }),
    ...(user.expectedGraduationYear && { expectedGraduationYear: user.expectedGraduationYear }),
  };
}

/** Omit avatar to keep the existing photo, or pass null to remove it. */
export async function updateProfile(token: string, displayName: string, avatar?: ProfilePhoto | null,
  details?: StudentDetails & ListingDetails & { defaultPickup?: string; avatarPreset?: string }): Promise<PublicUser> {
  const name = displayName.trim();
  // Match Swift's Character count. Older devices can defer complex names to the server.
  const length = typeof Intl !== 'undefined' && Intl.Segmenter
    ? Array.from(new Intl.Segmenter().segment(name)).length
    : /^[\x00-\x7f]*$/.test(name) ? name.length : undefined;
  if (length !== undefined && (length < 2 || length > 80)) {
    throw new Error('Enter a display name between 2 and 80 characters.');
  }

  const year = details?.expectedGraduationYear?.trim();
  if (year && (!/^\d{4}$/.test(year) || Number(year) < new Date().getUTCFullYear())) {
    throw new Error('Enter this year or a future year using four digits.');
  }
  const form = new FormData();
  form.append('displayName', name);
  for (const key of ['major', 'classYear', 'gender', 'school', 'expectedGraduationYear', 'defaultPickup', 'avatarPreset'] as const) {
    const value = details?.[key];
    if (value !== undefined) form.append(key, value.trim());
  }
  if (avatar === null) {
    form.append('removeAvatar', 'true');
  } else if (avatar) {
    // Expo fetch needs the native file's bytes, not a URI-only FormData part.
    const photo = avatar.file ?? new (await import('expo-file-system')).File(avatar.uri);
    form.append('avatar', photo);
  }
  const response = await request('profile', form, token);
  requireSuccess(response);
  return verifiedUser(response.data);
}

export async function register(displayName: string, email: string, password: string, passwordConfirmation: string): Promise<string> {
  const response = await request('register', { displayName, email, password, passwordConfirmation });
  requireSuccess(response);
  const data = response.data as { message?: unknown } | null;
  if (typeof data?.message !== 'string') throw new Error('The account service returned an invalid response.');
  return data.message;
}

export async function resendVerification(email: string): Promise<{ message: string; retryAfterSeconds: number }> {
  const response = await request('resend-verification', { email: email.trim().toLowerCase() });
  if (response.status !== 429) requireSuccess(response);
  const data = response.data as { message?: unknown; reason?: unknown; retryAfterSeconds?: unknown } | null;
  const message = response.status === 429 ? data?.reason : data?.message;
  const seconds = data?.retryAfterSeconds;
  if (typeof message !== 'string' || !message.trim() || typeof seconds !== 'number' ||
      !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 60) {
    throw new Error('The account service returned an invalid response. Please try again.');
  }
  return { message, retryAfterSeconds: seconds };
}

export async function login(email: string, password: string): Promise<Session> {
  const response = await request('login', { email, password });
  requireSuccess(response);
  const data = response.data as Partial<Session> | null;
  if (typeof data?.token !== 'string' || !data.token) throw new Error('The account service returned an invalid session.');
  const session = { token: data.token, user: verifiedUser(data.user) };
  try {
    await credentials.setItemAsync(sessionKey, session.token);
  } catch {
    // Revoke the new credential if the device cannot retain it.
    await request('logout', {}, session.token).catch(() => {});
    throw new Error('Could not save your session on this device. Please try logging in again.');
  }
  return session;
}

export async function restoreSession(): Promise<Session | null> {
  const token = await credentials.getItemAsync(sessionKey);
  if (!token) return null;
  const response = await request('me', undefined, token);
  if (response.status === 401 || response.status === 403) {
    await credentials.deleteItemAsync(sessionKey);
    return null;
  }
  // Retain the token on temporary failures so the user can retry restoration.
  requireSuccess(response);
  return { token, user: verifiedUser(response.data) };
}

export async function logout(token: string): Promise<void> {
  const response = await request('logout', {}, token);
  // An expired or already revoked session is also safe to remove locally.
  if (response.status !== 401 && response.status !== 403) requireSuccess(response);
  await credentials.deleteItemAsync(sessionKey);
}
