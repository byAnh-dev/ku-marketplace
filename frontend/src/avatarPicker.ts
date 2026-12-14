/*
 * avatarPicker.ts | KU Marketplace | EECS 581
 * Purpose: Select a native portrait for upload.
 * Inputs: Device image selection.
 * Outputs: Profile asset, cancellation or selection error.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import * as ImagePicker from 'expo-image-picker';
import type { ProfilePhoto } from './auth';
import { checkAvatarSize } from './avatarPhoto';

export async function pickAvatar(): Promise<ProfilePhoto | null> {
  // Expo's unedited iOS library path can return the original HEIC even at
  // quality < 1. The square editor exports the selected pixels as JPEG or PNG.
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.75,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  checkAvatarSize(asset.fileSize ?? 0);
  return { uri: asset.uri, file: asset.file };
}
