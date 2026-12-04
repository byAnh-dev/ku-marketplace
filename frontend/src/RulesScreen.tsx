import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from './Button';
import { ApiError, rules, RulesPage } from './api';

// Requirement 34: Marketplace Rules, the payment disclaimer and the meeting
// safety guidance live on the server so the wording can change without a build.
export function RulesScreen({ onBack }: { onBack: () => void }) {
  const [page, setPage] = useState<RulesPage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    rules(controller.signal).then(setPage).catch(failure => {
      if (controller.signal.aborted) return;
      setError(failure instanceof ApiError ? failure.message : 'The rules could not load.');
    });
    return () => controller.abort();
  }, []);

  return <ScrollView contentContainerStyle={s.page}>
    <Button title="Back" onPress={onBack} />
    <Text style={s.heading}>Marketplace Rules</Text>
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {!page && !error && <ActivityIndicator accessibilityLabel="Loading rules" />}
    {page && <>
      <Text style={s.updated}>Last updated {page.lastUpdated}</Text>
      <Text style={s.disclaimer}>{page.paymentDisclaimer}</Text>
      <Text style={s.section}>Staying safe when you meet</Text>
      {page.meetingSafety.map(line => <Text key={line} style={s.item}>• {line}</Text>)}
      {page.sections.map(section => <View key={section.title}>
        <Text style={s.section}>{section.title}</Text>
        {section.items.map(item => <Text key={item} style={s.item}>• {item}</Text>)}
      </View>)}
    </>}
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 16, gap: 10 },
  heading: { fontSize: 30, fontWeight: '700', color: '#152f52' },
  updated: { color: '#5b6b7a', fontSize: 13 },
  disclaimer: { color: '#152f52', fontSize: 16, fontWeight: '600' },
  section: { fontSize: 18, fontWeight: '700', color: '#152f52', marginTop: 12 },
  item: { color: '#263745', fontSize: 15, lineHeight: 22 },
  error: { color: '#b3261e', fontSize: 15 },
});
