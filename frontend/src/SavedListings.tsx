/*
 * SavedListings.tsx | KU Marketplace | EECS 581
 * Purpose: Display saved listings and maintain device-only selections.
 * Inputs: Viewer identity, saved IDs and account snapshot.
 * Outputs: Saved cards, availability and local storage updates.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Expo SecureStore, browser storage and the listing API.
 */

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { useFavorites } from './Favorites';
import { ApiError, detail, Listing } from './api';
import { Action, asMoney, u } from './MarketUI';

const emptyIDs: string[] = [];
export function useDeviceSaves(owner?: string) {
  // A guest and each signed-in student have distinct device histories.
  const key = 'saved_listings_' + (owner || 'guest');
  const [snapshot, setSnapshot] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const [error, setError] = useState('');
  const [readAttempt, retryRead] = useState(0);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const current = useRef({ key: '', ids: [] as string[] });
  useEffect(() => {
    let active = true;
    setError('');
    (async () => {
      // Let queued writes finish before reading a list after an account switch.
      await writes.current;
      const data = Platform.OS === 'web' ? localStorage.getItem(key) : await SecureStore.getItemAsync(key);
      const parsed: unknown = data ? JSON.parse(data) : [];
      if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string')) throw new Error();
      if (active) {
        current.current = { key, ids: parsed };
        setSnapshot(current.current);
      }
    })().catch(() => {
      if (active) setError('Could not open your saved items on this device.');
    });
    return () => {
      active = false;
    };
  }, [key, readAttempt]);
  function toggle(id: string) {
    if (current.current.key !== key) {
      setError('Your saved list is not ready. Open Saved to retry.');
      return;
    }
    const previous = current.current.ids;
    const ids = previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id];
    const next = { key, ids };
    current.current = next;
    setSnapshot(next);
    setError('');
    writes.current = writes.current
      .then(async () => {
        const data = JSON.stringify(ids);
        if (Platform.OS === 'web') localStorage.setItem(key, data);
        else await SecureStore.setItemAsync(key, data);
      })
      .catch(() => {
        // Only roll back the failed snapshot if a newer selection has not already replaced it.
        if (current.current === next) {
          current.current = { key, ids: previous };
          setSnapshot(current.current);
          setError('Could not save this change on your device.');
        }
      });
  }
  return { ids: snapshot.key === key ? snapshot.ids : emptyIDs, toggle, error, retry: () => retryRead((n) => n + 1) };
}
type Props = {
  device: ReturnType<typeof useDeviceSaves>;
  account?: ReturnType<typeof useFavorites>;
  open: (id: string) => void;
};

export function SavedListings({ device, account, open }: Props) {
  const saved = account ?? device;
  return (
    <ScrollView contentContainerStyle={u.page}>
      <Text accessibilityRole="header" style={u.heading}>Saved listings</Text>
      {!!saved.error && <>
        <Text accessibilityRole="alert" style={u.error}>{saved.error}</Text>
        <Action label="Retry saved items" onPress={saved.retry} />
      </>}
      {account?.busy && <ActivityIndicator accessibilityLabel="Updating saved listings" />}
      {account?.items?.length === 0 && !account.busy && !device.ids.length &&
        <Text style={u.body}>You have no saved listings.</Text>}
      {account?.items?.map(item => (
        <View style={u.card} key={item.id}>
          <Text style={u.title}>{item.title}</Text>
          {item.status === 'active' ?
            <Action label={'View ' + item.title} title="View listing" onPress={() => open(item.id)} /> :
            <Text style={u.body}>Unavailable ({item.status})</Text>}
          <Action label={'Remove ' + item.title} title="Remove from saved" disabled={account.busy}
            onPress={() => account.toggle(item.id)} />
        </View>
      ))}
      {account && device.ids.length > 0 && <>
        <Text style={u.title}>Previously saved on this device</Text>
        <Text style={u.small}>Open a listing and tap its heart to save it to your account.</Text>
      </>}
      {(!account || device.ids.length > 0) && <DeviceListings device={device} open={open} />}
      {account && !!device.error && <Text accessibilityRole="alert" style={u.error}>{device.error}</Text>}
    </ScrollView>
  );
}

function DeviceListings({ device, open }: Pick<Props, 'device' | 'open'>) {
  const { ids, toggle } = device;
  const [items, setItems] = useState<{ id: string; listing?: Listing; failed?: boolean }[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  // Look up device IDs independently. An unavailable item should not hide the rest of the list.
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    Promise.all(
      ids.map(async (id) => {
        try {
          return { id, listing: await detail(id, abort.signal) };
        } catch (e) {
          return { id, failed: !(e instanceof ApiError && e.status === 404) };
        }
      }),
    ).then((value) => {
      if (!abort.signal.aborted) {
        setItems(value);
        setLoading(false);
      }
    });
    return () => abort.abort();
  }, [ids, attempt]);
  return loading ? (
    <ActivityIndicator />
  ) : items.length === 0 ? (
    <Text style={u.body}>Save a listing with the heart to find it here.</Text>
  ) : (
    items.map(({ id, listing, failed }) => (
      <View style={u.card} key={id}>
        <Text style={u.title}>
          {listing?.title || (failed ? 'Could not load saved listing' : 'Listing unavailable')}
        </Text>
        {listing && (
          <>
            <Text style={u.body}>{asMoney(listing.priceCents)}</Text>
            <Action label={'View ' + listing.title} title="View listing" onPress={() => open(id)} />
          </>
        )}
        {failed && <Action label="Try again" onPress={() => setAttempt((a) => a + 1)} />}
        <Action
          label={'Remove from device ' + (listing?.title || 'saved listing')}
          title="Remove from device"
          onPress={() => toggle(id)}
        />
      </View>
    ))
  );
}
