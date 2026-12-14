/*
 * avatarPhoto.ts | KU Marketplace | EECS 581
 * Purpose: Enforce the profile upload size limit.
 * Inputs: Image byte count.
 * Outputs: Selection error for files over 5 MiB.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

export class AvatarSelectionError extends Error {}

// Use the API’s binary MiB limit so a file exactly at the boundary is accepted.
export function checkAvatarSize(bytes: number) {
  if (bytes > 5 * 1024 * 1024) throw new AvatarSelectionError('Choose a photo no larger than 5 MiB.');
}
