/*
 * ProfileAvatar.tsx | KU Marketplace | EECS 581
 * Purpose: Render the same portrait across profile, listings and chat.
 * Inputs: Display name, optional image or preset, and size.
 * Outputs: Portrait, built-in icon or initials.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { photoURL } from './api';
import { colors, fonts } from './MarketUI';

// Stable keys travel through the existing listing and conversation projections.
// Render them locally so a preset never turns into an image request.
export const presets = [
  { id: 'sunflower', name: 'Sunflower', icon: '🌻' },
  { id: 'owl', name: 'Owl', icon: '🦉' },
  { id: 'basketball', name: 'Basketball', icon: '🏀' },
  { id: 'books', name: 'Books', icon: '📚' },
];

type Props = { name: string; avatarURL?: string | null; size: number };

export function ProfileAvatar({ name, avatarURL, size }: Props) {
  const [failedURI, setFailedURI] = useState<string>();
  const path = avatarURL?.trim();
  const circle = { width: size, height: size, borderRadius: size / 2 };
  const preset = presets.find(item => path === 'preset:' + item.id);
  if (preset) return (
    <View accessible accessibilityRole="image" accessibilityLabel={preset.name + ' avatar'}
      style={[circle, { backgroundColor: colors.pale, alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ fontSize: size * 0.54 }}>{preset.icon}</Text>
    </View>
  );
  if (path && !path.startsWith('preset:')) {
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

  // Derive initials at render time so renames and image failures use the current name.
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
