/*
 * RulesScreen.tsx | KU Marketplace | EECS 581
 * Purpose: Display expandable marketplace rules with retry support.
 * Inputs: Rules response, retry attempt and back action.
 * Outputs: Policy topics or a recoverable loading error.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native and the marketplace rules endpoint.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ApiError, rules, type RulesPage } from './api';
import { pickupLocations } from './listingChoices';
import { Action, colors, fonts, Icon, u } from './MarketUI';
import { MarketplaceGlyph, type GlyphName } from './MarketplaceGlyph';

const sectionGlyphs: Record<string, GlyphName> = {
  'Prohibited items': 'prohibited',
  'Buying and selling conduct': 'chat',
  'Reporting a listing': 'report',
  'What moderators can do': 'shield',
};

function Topic({ title, glyph, initiallyOpen = false, children }: {
  title: string;
  glyph: GlyphName;
  initiallyOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const warning = glyph === 'prohibited';
  return (
    <View style={s.topic}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(value => !value)}
        style={({ pressed }) => [u.row, s.topicHeader, pressed && s.pressed]}
      >
        <View style={[s.icon, warning && s.warning]}>
          <MarketplaceGlyph name={glyph} color={warning ? colors.red : colors.blue} size={20} />
        </View>
        <Text style={[u.label, s.flex]}>{title}</Text>
        <View style={open && s.flipped}>
          <MarketplaceGlyph name="chevron" color={colors.muted} size={18} />
        </View>
      </Pressable>
      {open && <View style={s.content}>{children}</View>}
    </View>
  );
}

export function RulesScreen({ onBack }: { onBack: () => void }) {
  const [page, setPage] = useState<RulesPage | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  // Cancel the previous load when the user retries or leaves so an old error cannot replace new rules.
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    rules(controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setPage(value);
      })
      .catch(failure => {
        if (controller.signal.aborted) return;
        setError(failure instanceof ApiError ? failure.message : 'Could not load the rules. Check your connection and try again.');
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <View style={u.fill}>
      <View style={[u.row, s.header]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack}
          style={({ pressed }) => [s.back, pressed && s.pressed]}>
          <Icon name="Back" size={20} />
        </Pressable>
        <View style={s.flex}>
          <Text style={s.heading} accessibilityRole="header">Marketplace Rules</Text>
          {page && (
            <View style={s.updated}>
              <MarketplaceGlyph name="clock" color={colors.muted} size={14} />
              <Text style={[u.small, s.flex]}>Last updated {page.lastUpdated}</Text>
            </View>
          )}
        </View>
      </View>
      {!page && (
        <View style={s.status}>
          {error ? (
            <>
              <MarketplaceGlyph name="shield" size={36} />
              <Text accessibilityRole="alert" style={[u.body, s.center]}>{error}</Text>
              <Action label="Retry rules" title="Try again" kind="primary" onPress={() => setAttempt(n => n + 1)} />
            </>
          ) : <ActivityIndicator accessibilityLabel="Loading rules" color={colors.blue} />}
        </View>
      )}
      {page && (
        <ScrollView contentContainerStyle={[u.page, s.page]}>
          <View style={s.payment}>
            <View style={u.row}>
              <MarketplaceGlyph name="wallet" size={24} />
              <Text style={[u.title, s.paymentTitle, s.flex]} accessibilityRole="header">Avoid payment scams</Text>
            </View>
            <Text style={u.body}>{page.paymentDisclaimer}</Text>
          </View>

          <View style={s.group}>
            <Text style={u.title} accessibilityRole="header">Meeting on campus</Text>
            <View style={s.topics}>
              <Topic title="Staying safe when you meet" glyph="shield">
                {page.meetingSafety.map(line => (
                  <View style={u.row} key={line}>
                    <MarketplaceGlyph name="check" size={16} />
                    <Text style={[u.body, s.flex]}>{line}</Text>
                  </View>
                ))}
              </Topic>
              <Topic title="Approved pickup locations" glyph="pin">
                <Text style={u.small}>Choose a public meeting spot when you create or edit your listing.</Text>
                <View style={u.wrap}>
                  {pickupLocations.filter(place => place !== 'To be arranged').map(place => (
                    <Text style={s.location} key={place}>{place}</Text>
                  ))}
                </View>
              </Topic>
            </View>
          </View>

          <View style={s.group}>
            <Text style={u.title} accessibilityRole="header">Community guidelines</Text>
            <View style={s.topics}>
              {page.sections.map(section => (
                <Topic key={section.title} title={section.title} glyph={sectionGlyphs[section.title] ?? 'shield'}
                  initiallyOpen={section.title === 'Prohibited items'}>
                  {section.items.map(item => <Text key={item} style={u.body}>• {item}</Text>)}
                </Topic>
              ))}
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    alignSelf: 'center', width: '100%', maxWidth: 640,
    paddingTop: Platform.OS === 'android' ? 44 : 18,
    paddingBottom: 14, paddingHorizontal: 20, gap: 14,
    borderBottomWidth: 1, borderColor: colors.line,
  },
  heading: { fontFamily: fonts.bold, fontSize: 22, lineHeight: 30, letterSpacing: -0.7, color: colors.ink },
  updated: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
  back: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44, borderRadius: 22, backgroundColor: '#f2f5f9' },
  status: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 18, padding: 32 },
  center: { textAlign: 'center' },
  page: { width: '100%', maxWidth: 640, alignSelf: 'center', gap: 24, paddingBottom: 48 },
  payment: { backgroundColor: colors.pale, padding: 18, gap: 10, borderRadius: 18 },
  paymentTitle: { color: colors.blue },
  group: { gap: 12 },
  topics: { backgroundColor: colors.line, gap: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 18, overflow: 'hidden' },
  topic: { backgroundColor: 'white' },
  topicHeader: { padding: 14, gap: 12 },
  icon: { backgroundColor: colors.pale, borderRadius: 11, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  warning: { backgroundColor: '#ffedf0' },
  pressed: { backgroundColor: '#f5f7fb' },
  flipped: { transform: [{ rotate: '180deg' }] },
  content: { gap: 10, paddingHorizontal: 16, paddingBottom: 18 },
  location: {
    maxWidth: '100%', color: colors.ink, fontFamily: fonts.medium, fontSize: 13,
    backgroundColor: '#f2f5f9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, overflow: 'hidden',
  },
});
