/*
 * Favorites.tsx | KU Marketplace | EECS 581
 * Purpose: Synchronize saved listings for the active session.
 * Inputs: Session token, refresh events and listing selections.
 * Outputs: Saved items, owned IDs and retry controls.
 * First tracked: 2026-12-04 by Kodai Nakae. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React hooks and the authenticated API client.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, authenticatedRequest } from './api';

type Item = { id: string; title: string; status: string };
type Favorites = { items: Item[]; ownedListingIDs: string[] };

// Keep the server snapshot separate from device-only guest saves. A late response
// must never replace the next account's list or a newer save.
export function useFavorites(token: string | undefined, refreshKey: boolean, managing: boolean, onExpired: () => void) {
  const [snapshot, setSnapshot] = useState<{ token: string; data: Favorites }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const data = token && snapshot?.token === token ? snapshot.data : undefined;

  const request = useCallback(async (id?: string, save?: boolean) => {
    if (!token || writing.current) return;
    // New reads may replace old reads. Let a write finish before refreshing its snapshot.
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    writing.current = id !== undefined;
    setBusy(true);
    setError('');
    try {
      const path = id === undefined ? 'me/favorites' : 'me/favorites/' + encodeURIComponent(id);
      const value = await authenticatedRequest<Favorites>(path, token, undefined, controller.signal,
        { method: id === undefined ? 'GET' : save ? 'PUT' : 'DELETE' });
      if (!controller.signal.aborted) setSnapshot({ token, data: value });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 401) onExpired();
      else setError(cause instanceof Error ? cause.message : 'Could not load saved listings.');
    } finally {
      if (!controller.signal.aborted) {
        writing.current = false;
        setBusy(false);
      }
    }
  }, [token, onExpired]);

  useEffect(() => {
    setSnapshot(undefined);
    setBusy(false);
    setError('');
    return () => { pending.current?.abort(); writing.current = false; };
  }, [token]);
  useEffect(() => {
    if (!managing) void request();
  }, [refreshKey, managing, request]);

  const ids = data?.items.map(item => item.id) ?? [];
  return {
    ids, items: data?.items, busy, error, owned: data?.ownedListingIDs ?? [],
    retry: () => { void request(); },
    toggle: (id: string) => {
      if (data && !data.ownedListingIDs.includes(id)) void request(id, !ids.includes(id));
    },
  };
}
