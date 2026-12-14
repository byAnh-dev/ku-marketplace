/*
 * MarketUI.tsx | KU Marketplace | EECS 581
 * Purpose: Share accessible controls and visual styles across the app.
 * Inputs: Action labels, selected states and content.
 * Outputs: Tabs, sheets, chips and themed controls.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import type { ReactNode } from 'react';

// Keep the transaction terms visible even when the public rules request fails.
export const paymentNotice = 'Students pay each other outside the app. KU Marketplace does not handle payments, hold funds or guarantee items. Meet in public on campus and inspect the item before paying.';

export const colors = {
  ink: '#17202c',
  muted: '#626c7b',
  blue: '#0051ba',
  pale: '#eaf1ff',
  line: '#e2e6ec',
  red: '#b42335',
};
export const fonts = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
};
export const asMoney = (cents: number) =>
  '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const icons = {
  Share: require('../assets/market-design/share.svg'),
  Browse: require('../assets/market-design/browse.svg'),
  Messages: require('../assets/market-design/messages.svg'),
  Saved: require('../assets/market-design/saved.svg'),
  Listings: require('../assets/market-design/listings.svg'),
  Profile: require('../assets/market-design/profile.svg'),
  Back: require('../assets/market-design/back.svg'),
  Shield: require('../assets/market-design/shield.svg'),
  Box: require('../assets/market-design/box.svg'),
};
export type Tab = 'Browse' | 'Messages' | 'Saved' | 'Listings' | 'Profile';
export function Icon({
  name,
  size = 22,
  color = colors.ink,
}: {
  name: keyof typeof icons;
  size?: number;
  color?: string;
}) {
  return (
    <Image
      accessible={false}
      source={icons[name]}
      contentFit="contain"
      style={{ width: size, height: size, tintColor: color }}
    />
  );
}
export function TabBar({
  active,
  change,
  unread,
  guest,
  disabled,
}: {
  active: Tab;
  change: (t: Tab) => void;
  unread: number;
  guest: boolean;
  disabled?: boolean;
}) {
  return (
    <View style={u.nav}>
      {(['Browse', 'Messages', 'Saved', 'Listings', 'Profile'] as const).map((tab) => (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: active === tab }}
          accessibilityLabel={
            tab === 'Listings'
              ? 'My listings'
              : tab === 'Profile' && guest
                ? 'Student login / register'
                : tab === 'Messages' && unread
                  ? 'Messages (' + unread + ' unread)'
                  : tab
          }
          key={tab}
          disabled={disabled}
          onPress={() => change(tab)}
          style={u.navItem}
        >
          <View>
            <Icon name={tab} color={active === tab ? colors.blue : colors.muted} />
            {tab === 'Messages' && unread > 0 && <Text style={u.badge}>{Math.min(unread, 99)}</Text>}
          </View>
          <Text numberOfLines={1} style={[u.navText, active === tab && { color: colors.blue }]}>
            {tab}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Action({
  label,
  title = label,
  onPress,
  disabled,
  kind = 'plain',
}: {
  label: string;
  title?: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'plain' | 'primary' | 'danger' | 'quiet';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        u.action,
        kind === 'quiet' && { backgroundColor: 'transparent' },
        kind === 'primary' && u.primary,
        kind === 'danger' && { backgroundColor: colors.red },
        (disabled || pressed) && { opacity: 0.55 },
      ]}
    >
      <Text style={[u.actionText, (kind === 'primary' || kind === 'danger') && { color: 'white' }]}>{title}</Text>
    </Pressable>
  );
}
export function Chip({
  label,
  title = label,
  selected = false,
  disabled,
  onPress,
}: {
  label: string;
  title?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      disabled={disabled}
      onPress={onPress}
      style={[u.chip, selected && u.activeChip]}
    >
      <Text style={[u.chipText, selected && { color: colors.blue }]}>{title}</Text>
    </Pressable>
  );
}
// The backdrop and system back action share the same close handler so a busy form can veto both.
export function Sheet({ onClose, title, children }: { onClose: () => void; title: string; children: ReactNode }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={u.modal}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Close ' + title.toLowerCase()}
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View accessibilityViewIsModal style={u.sheet}>
          <View style={u.handle} />
          <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 16, paddingBottom: 20 }}>
            <Text accessibilityRole="header" style={u.heading}>
              {title}
            </Text>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
export const u = StyleSheet.create({
  fill: { flex: 1, backgroundColor: 'white' },
  page: { paddingHorizontal: 22, paddingTop: 22, paddingBottom: 26, gap: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  wrap: { flexDirection: 'row', gap: 7, flexWrap: 'wrap' },
  heading: { fontFamily: fonts.bold, fontSize: 26, lineHeight: 34, color: colors.ink, letterSpacing: -1 },
  title: { fontFamily: fonts.bold, fontSize: 17, color: colors.ink },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.ink },
  small: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, color: colors.muted },
  label: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.ink },
  input: {
    minHeight: 48,
    backgroundColor: 'white',
    color: colors.ink,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontFamily: fonts.medium,
    fontSize: 14,
  },
  card: { backgroundColor: 'white', borderRadius: 18, borderColor: colors.line, borderWidth: 1, padding: 15, gap: 9 },
  action: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.pale,
    paddingHorizontal: 13,
    minHeight: 44,
    borderRadius: 11,
  },
  primary: { backgroundColor: colors.blue, minHeight: 46 },
  actionText: { fontFamily: fonts.bold, fontSize: 13, color: colors.blue },
  chip: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    paddingHorizontal: 13,
    paddingVertical: 7,
    backgroundColor: 'white',
  },
  activeChip: { backgroundColor: colors.pale, borderColor: '#9abaf0' },
  chipText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.muted },
  error: { color: colors.red, fontFamily: fonts.medium, fontSize: 13 },
  nav: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderColor: colors.line,
    backgroundColor: 'white',
    paddingTop: 10,
    paddingBottom: 44,
  },
  navItem: { flex: 1, alignItems: 'center', gap: 3, minHeight: 42 },
  navText: { fontFamily: fonts.semibold, fontSize: 10, color: colors.muted },
  badge: {
    position: 'absolute',
    right: -9,
    top: -5,
    backgroundColor: colors.blue,
    color: 'white',
    fontSize: 9,
    paddingHorizontal: 4,
    borderRadius: 6,
    overflow: 'hidden',
  },
  modal: { flex: 1, backgroundColor: 'rgba(23,30,42,.36)', justifyContent: 'flex-end' },
  sheet: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    maxHeight: '90%',
    backgroundColor: 'white',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingTop: 10,
  },
  handle: { width: 42, height: 4, borderRadius: 4, backgroundColor: '#cdd2da', alignSelf: 'center', marginBottom: 15 },
});
