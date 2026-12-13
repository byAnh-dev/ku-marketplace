import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { ApiError, detail, Listing } from './api';
import { Action, asMoney, u } from './MarketUI';

const emptyIDs: string[] = [];
export function useSavedListings(owner?: string) {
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
        if (current.current === next) {
          current.current = { key, ids: previous };
          setSnapshot(current.current);
          setError('Could not save this change on your device.');
        }
      });
  }
  return { ids: snapshot.key === key ? snapshot.ids : emptyIDs, toggle, error, retry: () => retryRead((n) => n + 1) };
}
export function SavedListings({
  ids,
  open,
  toggle,
  retry,
  error,
}: {
  ids: string[];
  open: (id: string) => void;
  toggle: (id: string) => void;
  error: string;
  retry: () => void;
}) {
  const [items, setItems] = useState<{ id: string; listing?: Listing; failed?: boolean }[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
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
  return (
    <ScrollView contentContainerStyle={u.page}>
      <Text accessibilityRole="header" style={u.heading}>
        Saved listings
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={u.error}>
          {error}
        </Text>
      )}
      {!!error && <Action label="Retry saved items" onPress={retry} />}
      {loading ? (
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
              label={'Remove ' + (listing?.title || 'saved listing')}
              title="Remove from saved"
              onPress={() => toggle(id)}
            />
          </View>
        ))
      )}
    </ScrollView>
  );
}
