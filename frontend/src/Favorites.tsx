import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { authenticatedRequest } from './api';
import { Button } from './Button';

type Item = { id: string; title: string; status: string };
type Favorites = { items: Item[]; ownedListingIDs: string[] };
type Controls = {
  data: Favorites | null; busy: boolean; error: string;
  refresh: () => void; change: (id: string, save: boolean) => void;
};
const Context = createContext<Controls | null>(null);

export function FavoritesProvider({ token, listOpen, managing, children }: {
  token?: string; listOpen: boolean; managing: boolean; children: ReactNode;
}) {
  const [data, setData] = useState<Favorites | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const request = useCallback(async (id?: string, save?: boolean) => {
    if (!token || writing.current) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    writing.current = id !== undefined;
    setBusy(true); setError('');
    try {
      const path = id === undefined ? 'me/favorites' : 'me/favorites/' + encodeURIComponent(id);
      const value = await authenticatedRequest<Favorites>(path, token, undefined, controller.signal,
        { method: id === undefined ? 'GET' : save ? 'PUT' : 'DELETE' });
      if (!controller.signal.aborted) setData(value);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load saved listings.');
    } finally {
      if (!controller.signal.aborted) { writing.current = false; setBusy(false); }
    }
  }, [token]);
  useEffect(() => {
    if (managing) setData(null);
    else void request();
  }, [listOpen, managing, request]);
  useEffect(() => () => { pending.current?.abort(); writing.current = false; }, []);
  return <Context.Provider value={token ? { data, busy, error, refresh: request, change: request } : null}>{children}</Context.Provider>;
}

export function FavoriteControl({ id }: { id: string }) {
  const state = useContext(Context);
  if (!state || state.data?.ownedListingIDs.includes(id)) return null;
  const saved = state.data?.items.some(item => item.id === id);
  return <View style={s.group}>
    {state.data && <Button title={saved ? 'Unsave' : 'Save'} disabled={state.busy} onPress={() => state.change(id, !saved)} />}
    {!!state.error && <Text accessibilityRole="alert">{state.error}</Text>}
    {!state.data && !state.busy && <Button title="Retry saved listings" onPress={state.refresh} />}
  </View>;
}

export function SavedListings({ back, open }: { back: () => void; open: (id: string) => void }) {
  const state = useContext(Context);
  return <ScrollView contentContainerStyle={s.page}>
    <Button title="Back" onPress={back} />
    <Text accessibilityRole="header" style={s.heading}>Saved listings</Text>
    {state?.busy && <ActivityIndicator accessibilityLabel="Updating saved listings" />}
    {!!state?.error && <View><Text accessibilityRole="alert">{state.error}</Text><Button title="Retry" onPress={state.refresh} /></View>}
    {state?.data?.items.length === 0 && <Text>You have no saved listings.</Text>}
    {state?.data?.items.map(item => <View key={item.id} style={s.group}>
      {item.status === 'active' ? <Button title={item.title} onPress={() => open(item.id)} /> :
        <Text style={s.body}>{item.title} · Unavailable ({item.status})</Text>}
      <Button title="Unsave" disabled={state.busy} onPress={() => state.change(item.id, false)} />
    </View>)}
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { padding: 20, gap: 14 },
  heading: { fontSize: 30, fontWeight: '700', color: '#152f52' },
  group: { gap: 8 },
  body: { fontSize: 16 },
});
