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
