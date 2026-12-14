import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { photoURL } from './api';
import { colors, fonts } from './MarketUI';

type Props = { name: string; avatarURL?: string | null; size: number };

export function ProfileAvatar({ name, avatarURL, size }: Props) {
  const [failedURI, setFailedURI] = useState<string>();
  const path = avatarURL?.trim();
  const circle = { width: size, height: size, borderRadius: size / 2 };
  if (path) {
    const uri = /^(file|content|blob|data|ph|assets-library):/i.test(path) ? path : photoURL(path);
    if (uri !== failedURI) {
      return (
        <Image
          accessible={false}
          source={{ uri }}
          resizeMode="cover"
          style={circle}
          onError={() => setFailedURI(uri)}
        />
      );
    }
  }

  const parts = name.trim().split(/\s+/);
  const initials = [parts[0], parts.length > 1 ? parts[parts.length - 1] : '']
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
  return (
    <View style={[circle, { backgroundColor: colors.pale, alignItems: 'center', justifyContent: 'center' }]}>
      <Text accessible={false} numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: size * 0.36, color: colors.blue }}>
        {initials || '?'}
      </Text>
    </View>
  );
}
