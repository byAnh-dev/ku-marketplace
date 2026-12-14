export class AvatarSelectionError extends Error {}

export function checkAvatarSize(bytes: number) {
  if (bytes > 5 * 1024 * 1024) throw new AvatarSelectionError('Choose a photo no larger than 5 MiB.');
}
