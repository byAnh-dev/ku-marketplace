/*
 * api.ts | KU Marketplace | EECS 581
 * Purpose: Send catalog and account-scoped marketplace requests.
 * Inputs: Request parameters, credentials and cancellation signals.
 * Outputs: Typed results or structured API errors.
 * First tracked: 2026-11-03 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { Platform } from 'react-native';

const host = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
export const apiBase = (process.env.EXPO_PUBLIC_API_URL || (Platform.OS === 'web' ? '' : `http://${host}:8080`)).replace(/\/+$/, '');

export type Listing = {
  id: string; title: string; description: string; priceCents: number; condition: string;
  category: string; sellerDisplayName: string; sellerAvatarURL?: string | null;
  pickupArea: string; photoURLs: string[];
  originalPriceCents?: number; featureTags?: string[];
  /** UTC ISO 8601 posting time. */
  postedAt?: string;
};
export type ListingPage = { items: Listing[]; page: number; per: number; hasMore: boolean };
export type ListingFilters = {
  category?: string; condition?: string; pickupArea?: string; minPriceCents?: number; maxPriceCents?: number;
};
export type ListingSort = 'newest' | 'price_asc' | 'price_desc';

export type OwnedListing = { status: 'active' | 'sold' | 'reserved' | 'deleted'; listing: Listing; revision: string;
  /** UTC ISO 8601 last change; absent until the owner edits or changes status. */
  editedAt?: string };
export type CreateListingBody = {
  title: string; description: string; priceCents: number;
  category: string; condition: string; pickupArea: string;
  /** Edits preserve omitted fields. Send null for price or [] for tags to clear them. */
  originalPriceCents?: number | null; featureTags?: string[];
};
export type PickedPhoto = { uri: string; file?: Blob };

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fieldErrors: Record<string, string> = {}, readonly retryAfterSeconds?: number) {
    super(message);
  }
}

async function get<T>(path: string, signal: AbortSignal): Promise<{ value: T; headers: Headers }> {
  const response = await fetch(`${apiBase}/api/v1/listings${path}`, { headers: { 'Cache-Control': 'no-cache' }, signal });
  if (!response.ok) throw new ApiError(response.status, response.status === 404 ? 'This listing is unavailable.' : 'The marketplace could not load.');
  return { value: await response.json(), headers: response.headers };
}

export async function search(q: string, page: number, filters: ListingFilters, sort: ListingSort,
  signal: AbortSignal, liveToday?: boolean): Promise<ListingPage> {
  const params = [`q=${encodeURIComponent(q)}`, `page=${page}`, 'per=20'];
  if (sort !== 'newest') params.push(`sort=${sort}`);
  if (filters.category) params.push(`category=${encodeURIComponent(filters.category)}`);
  if (filters.condition) params.push(`condition=${encodeURIComponent(filters.condition)}`);
  if (filters.pickupArea) params.push('pickupArea=' + encodeURIComponent(filters.pickupArea));
  if (filters.minPriceCents !== undefined) params.push(`minPriceCents=${filters.minPriceCents}`);
  if (filters.maxPriceCents !== undefined) params.push(`maxPriceCents=${filters.maxPriceCents}`);
  if (liveToday) params.push('liveToday=true');
  const result = await get<Listing[]>(`?${params.join('&')}`, signal);
  const header = (name: string, fallback: string) => result.headers.get(name) || fallback;
  return { items: result.value, page: Number(header('X-Page', String(page))), per: Number(header('X-Page-Size', '20')),
    hasMore: header('X-Has-More', 'false') === 'true' };
}
export async function detail(id: string, signal: AbortSignal): Promise<Listing> {
  return (await get<Listing>(`/${encodeURIComponent(id)}`, signal)).value;
}

export const photoURL = (path: string) => /^https?:\/\//.test(path) ? path : `${apiBase}${path.startsWith('/') ? '' : '/'}${path}`;
export const photoThumbnailURL = (path: string, width = 480) => {
  const url = photoURL(path);
  return `${url}${url.includes('?') ? '&' : '?'}width=${width}`;
};

export async function authenticatedRequest<T>(path: string, token: string, body?: string | FormData, signal?: AbortSignal,
  options?: { revision?: string; method?: 'GET' | 'PATCH' | 'PUT' | 'POST' | 'DELETE'; messaging?: boolean }): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(abort, body !== undefined && typeof body !== 'string' ? 60000 : 15000);
  try {
    const response = await fetch(`${apiBase}/api/v1/${path}`, {
      method: options?.method ?? (options?.revision !== undefined ? 'PATCH' : body === undefined ? 'GET' : 'POST'), body,
      // Let the transport supply multipart boundaries. Only serialized JSON needs a content type here.
      headers: { Authorization: `Bearer ${token}`, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(body === undefined && !options?.revision ? { 'Cache-Control': 'no-cache' } : {}),
        ...(options?.revision !== undefined ? { 'If-Match': options.revision } : {}) },
      signal: controller.signal,
    });
    if (options?.messaging && response.status === 204) return undefined as T;
    const data = await response.json().catch(error => {
      if (controller.signal.aborted) throw error;
      return null;
    });
    if (!response.ok) {
      const fieldErrors: Record<string, string> = {};
      if (data?.fieldErrors && typeof data.fieldErrors === 'object') {
        for (const [field, value] of Object.entries(data.fieldErrors)) {
          if (typeof value === 'string') fieldErrors[field] = value;
        }
      }
      const retryAfter = response.headers.get('Retry-After');
      const message = response.status === 401 ? 'Your session has expired. Please log in again.' :
        options?.messaging ? (response.status === 429 && retryAfter ? `Try sending again in ${retryAfter} seconds.` :
          data?.reason || 'The message request could not be completed.') :
        (path.startsWith('offers/') || path.endsWith('/offers')) ?
          (fieldErrors.amountCents || fieldErrors.note || data?.reason || 'Could not update the offer.') :
        response.status === 403 ? 'Verify your KU email before managing listings.' :
        response.status === 404 ? 'This listing is unavailable.' :
        fieldErrors.photos || (typeof data?.reason === 'string' ? data.reason : 'The listing request could not be completed.');
      const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined;
      throw new ApiError(response.status, message, fieldErrors, seconds);
    }
    if (data === null) throw new Error('The marketplace returned an invalid response. Please try again.');
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new Error(controller.signal.aborted ? 'The request was interrupted or timed out. Please try again.' :
      'Could not reach the marketplace. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'countered' | 'closed';
export type OfferView = {
  conversationId: string; isMine: boolean; isCounter: boolean;
  id: string; listingID: string; listingTitle: string; amountCents: number; note?: string | null;
  status: OfferStatus; createdAt: string; decidedAt?: string | null; counterparty: string;
};
export type OffersBoard = { received: OfferView[]; sent: OfferView[] };
export type AcceptedOffer = { offer: OfferView; listing: Listing; revision: string };

export const makeOffer = (listingID: string, amountCents: number, note: string, token: string) =>
  authenticatedRequest<OfferView>(`listings/${encodeURIComponent(listingID)}/offers`, token,
    JSON.stringify({ amountCents, note: note.trim() ? note.trim() : null }));

export const counterOffer = (id: string, amountCents: number, note: string, token: string) =>
  authenticatedRequest<OfferView>(`offers/${encodeURIComponent(id)}/counter`, token,
    JSON.stringify({ amountCents, note: note.trim() || null }));

export const myOffers = (token: string, signal: AbortSignal) =>
  authenticatedRequest<OffersBoard>('me/offers', token, undefined, signal);

export const withdrawOffer = (id: string, token: string) =>
  authenticatedRequest<OfferView>(`offers/${encodeURIComponent(id)}/withdraw`, token, undefined, undefined, { method: 'POST' });

export const acceptOffer = (id: string, token: string) =>
  authenticatedRequest<AcceptedOffer>(`offers/${encodeURIComponent(id)}/accept`, token, undefined, undefined, { method: 'POST' });

export const declineOffer = (id: string, token: string) =>
  authenticatedRequest<OfferView>(`offers/${encodeURIComponent(id)}/decline`, token, undefined, undefined, { method: 'POST' });

export type RulesSection = { title: string; items: string[] };
export type RulesPage = {
  lastUpdated: string; paymentDisclaimer: string; meetingSafety: string[]; sections: RulesSection[];
};
export const reportReasons = ['prohibited-item', 'scam-or-fraud', 'harassment', 'spam', 'other'] as const;
export type ReportReason = typeof reportReasons[number];

export async function rules(signal: AbortSignal): Promise<RulesPage> {
  const response = await fetch(`${apiBase}/api/v1/rules`, { signal });
  if (!response.ok) throw new ApiError(response.status, 'The rules could not load.');
  return response.json();
}

export const reportListing = (listingID: string, reason: ReportReason, comment: string, token: string) =>
  authenticatedRequest<{ status: string; id: string }>(`listings/${encodeURIComponent(listingID)}/reports`, token,
    JSON.stringify({ reason, comment: comment.trim() ? comment.trim() : null }));

export const myListings = (token: string, signal: AbortSignal) => authenticatedRequest<OwnedListing[]>('me/listings', token, undefined, signal);
export const ownedListing = (id: string, token: string, signal: AbortSignal) =>
  authenticatedRequest<OwnedListing>(`me/listings/${encodeURIComponent(id)}`, token, undefined, signal);
export const editListing = (id: string, draft: CreateListingBody, revision: string, token: string) =>
  authenticatedRequest<OwnedListing>(`listings/${encodeURIComponent(id)}`, token, JSON.stringify(draft), undefined, { revision });
export const setListingStatus = (id: string, status: 'active' | 'reserved' | 'sold', revision: string, token: string) =>
  authenticatedRequest<OwnedListing>(`listings/${encodeURIComponent(id)}/status`, token, JSON.stringify({ status }), undefined,
    { revision, method: 'POST' });
export const markListingSold = (id: string, revision: string, token: string) =>
  authenticatedRequest<OwnedListing>(`listings/${encodeURIComponent(id)}/sold`, token, undefined, undefined, { revision, method: 'POST' });
export const deleteListing = (id: string, revision: string, token: string) =>
  authenticatedRequest<OwnedListing>(`listings/${encodeURIComponent(id)}`, token, undefined, undefined, { revision, method: 'DELETE' });

function photoForm(photos: Blob[]): FormData {
  const form = new FormData();
  for (const photo of photos) form.append('photos[]', photo);
  return form;
}

export function createListing(draft: CreateListingBody, token: string, photos: Blob[] = []): Promise<Listing> {
  const listing = JSON.stringify(draft);
  if (photos.length === 0) return authenticatedRequest<Listing>('listings', token, listing);
  const form = photoForm(photos);
  form.append('listing', listing);
  return authenticatedRequest<Listing>('listings', token, form);
}

export async function uploadPhotos(listingId: string, photos: Blob[], token: string): Promise<Listing> {
  return authenticatedRequest<Listing>(`listings/${encodeURIComponent(listingId)}/photos`, token, photoForm(photos));
}

