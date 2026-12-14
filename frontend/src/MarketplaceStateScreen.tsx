/*
 * MarketplaceStateScreen.tsx | KU Marketplace | EECS 581
 * Purpose: Explain an interrupted action and offer a recovery step.
 * Inputs: Failure kind, optional detail and continuation callback.
 * Outputs: An accessible explanation and action button.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native and Expo Image.
 */

import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';

// Pair each message with its recovery label. Access failures omit private thread and listing data.
const states = {
  expired: ['Your session expired', 'Sign in again to continue', 'Log In'],
  signIn: ['Sign in to message sellers', 'KU verification keeps marketplace conversations safer.', 'Sign In'],
  conversationDenied: ["You don't have access to this conversation", 'No private conversation details are available.', 'Go Back'],
  ownershipDenied: ["This isn't your listing", 'Only the listing owner can edit or manage it.', 'Go Back'],
  error: ['Something went wrong', 'Try again.', 'Try Again'],
  createLimited: ["You've posted 5 listings recently", 'Please wait before posting another listing.', 'Back to Listings'],
} as const;

export type MarketplaceStateKind = keyof typeof states;

export function MarketplaceStateScreen({ kind, onAction, detail }: {
  kind: MarketplaceStateKind; onAction: () => void; detail?: string;
}) {
  const [title, description, action] = states[kind];
  return <View style={s.page}>
    <Image source={require('../assets/market-design/backdrop.svg')} contentFit="fill" style={s.background} accessible={false} />
    <ScrollView contentContainerStyle={s.center}>
      <View style={s.medallion}><Image source={require('../assets/market-design/shield.svg')} contentFit="contain" style={s.icon} accessible={false} /></View>
      <Text accessibilityRole="header" style={s.title}>{title}</Text>
      <Text style={s.description}>{detail || description}</Text>
      <Pressable accessibilityRole="button" onPress={onAction} style={s.button}><Text style={s.buttonText}>{action}</Text></Pressable>
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: 'white' },
  background: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24, paddingTop: 56, paddingBottom: 20 },
  medallion: { width: 76, height: 76, borderRadius: 38, borderWidth: 1, borderColor: '#e4e7ed', backgroundColor: 'white', alignItems: 'center', justifyContent: 'center' },
  icon: { width: 34, height: 34 },
  title: { fontFamily: 'PlusJakartaSans_700Bold', fontSize: 26, lineHeight: 39, letterSpacing: -1.1, color: '#18191c', marginTop: 16, textAlign: 'center' },
  description: { marginTop: 6, maxWidth: 300, fontFamily: 'PlusJakartaSans_400Regular', fontSize: 14, lineHeight: 21, color: '#576074', textAlign: 'center' },
  button: { minHeight: 52, marginTop: 20, paddingHorizontal: 20, borderRadius: 26, backgroundColor: '#0051ba', justifyContent: 'center' },
  buttonText: { color: 'white', fontFamily: 'PlusJakartaSans_700Bold', fontSize: 14 },
});
