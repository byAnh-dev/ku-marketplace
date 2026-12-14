/*
 * BlockedAccounts.tsx | KU Marketplace | EECS 581
 * Purpose: Review and remove outgoing blocks without changing the peer’s choice.
 * Inputs: Session token and expiry handler.
 * Outputs: Confirmation, retry and empty states.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { ApiError } from './api';
import { messagingRequest } from './messaging';
import { Action, Sheet, u } from './MarketUI';

type Account = { id: string; displayName: string };
type Props = { token: string; onExpired: () => void };

export function BlockedAccounts({ token, onExpired }: Props) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Account[]>();
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Reload on each visit so blocks created from a chat or second device appear.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setRows(undefined);
    setError('');
    messagingRequest<Account[]>('me/blocks', token, 'GET', undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setRows(data); })
      .catch(reason => {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiError && [401, 403].includes(reason.status)) onExpired();
        else setError('Could not load blocked accounts.');
      });
    return () => controller.abort();
  }, [token, open, attempt, onExpired]);

  function close() {
    if (busy) return;
    setOpen(false);
    setSelected(undefined);
    setRows(undefined);
    setError('');
  }

  async function unblock(id: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await messagingRequest<void>('me/blocks/' + encodeURIComponent(id), token, 'DELETE');
      setRows(current => current?.filter(row => row.id !== id));
      setSelected(undefined);
    } catch (reason) {
      // Keep both the row and the confirmation available for a safe retry.
      if (reason instanceof ApiError && [401, 403].includes(reason.status)) onExpired();
      else setError('Could not unblock this account. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Action label="Blocked accounts" onPress={() => setOpen(true)} />
    {open && <Sheet title="Blocked accounts" onClose={close}>
      {!rows && !error && <ActivityIndicator accessibilityLabel="Loading blocked accounts" />}
      {!rows && !!error && <View>
        <Text accessibilityRole="alert" style={u.error}>{error}</Text>
        <Action label="Retry" onPress={() => setAttempt(n => n + 1)} />
      </View>}
      {rows?.length === 0 && <Text style={u.body}>You have no blocked accounts.</Text>}
      {rows?.map(row => (
        <View key={row.id} style={u.card}>
          <Text style={u.title}>{row.displayName}</Text>
          {selected === row.id ? <>
            <Text style={u.body}>Unblock {row.displayName}? You can message each other if they haven’t blocked you.</Text>
            {!!error && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
            <Action label={error ? 'Retry unblock' : 'Confirm unblock'} kind="primary" disabled={busy}
              onPress={() => unblock(row.id)} />
            <Action label="Cancel" disabled={busy} onPress={() => { setSelected(undefined); setError(''); }} />
          </> : <Action label={'Unblock ' + row.displayName} title="Unblock" disabled={!!selected}
            onPress={() => setSelected(row.id)} />}
        </View>
      ))}
      <Action label="Done" disabled={busy} onPress={close} />
    </Sheet>}
  </>;
}
