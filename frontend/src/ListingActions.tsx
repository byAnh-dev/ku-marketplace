/*
 * ListingActions.tsx | KU Marketplace | EECS 581
 * Purpose: Connect a listing to private offers and moderation reports.
 * Inputs: Listing, session and navigation callbacks.
 * Outputs: A private thread or an acknowledgement of a report.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native, OfferSheet and the marketplace API.
 */

import { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { ApiError, Listing, makeOffer, reportListing, ReportReason, reportReasons } from './api';
import { Action, Chip, u } from './MarketUI';
import { OfferSheet } from './OfferSheet';

export function MakeOffer({ listing, token, onSessionExpired, openThread }: {
  listing: Listing; token: string; onSessionExpired: () => void; openThread: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  // Leaving the listing must prevent a late response from reopening its chat.
  useEffect(() => () => { pending.current = false; }, []);

  async function submit(cents: number, note: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const offer = await makeOffer(listing.id, cents, note, token);
      if (pending.current) openThread(offer.conversationId);
    } catch (failure) {
      if (!pending.current) return;
      if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
      else setError(failure instanceof Error ? failure.message : 'Could not send the offer.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <>
    <Action label={`Make offer on ${listing.title}`} title="Make offer" onPress={() => { setError(''); setOpen(true); }} />
    {open && <OfferSheet title={listing.title} asking={listing.priceCents} busy={busy} error={error}
      onClose={() => { if (!busy) setOpen(false); }} onSubmit={submit} />}
  </>;
}

// Requirement 20: reporting is one tap from the listing, with a required reason
// and an optional private note. The seller is never told who reported.
export function ReportListing({ listing, token, onSessionExpired }: { listing: Listing; token: string; onSessionExpired: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  // Keep the acknowledgement visible so the same report cannot be sent again from this view.
  if (done) return <Text style={u.body}>Thanks. A moderator will review this listing.</Text>;
  if (!open) return <Action label={`Report ${listing.title}`} onPress={() => setOpen(true)} />;

  async function submit() {
    if (busy) return;
    if (!reason) { setError('Choose a reason.'); return; }
    setBusy(true); setError('');
    try {
      await reportListing(listing.id, reason, comment, token);
      setDone(true);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) { onSessionExpired(); return; }
      setError(failure instanceof Error ? failure.message : 'Could not send the report.');
    } finally {
      setBusy(false);
    }
  }

  const labels: Record<ReportReason, string> = {
    'prohibited-item': 'Prohibited item', 'scam-or-fraud': 'Scam or fraud',
    harassment: 'Harassment', spam: 'Spam', other: 'Something else',
  };

  return <>
    <Text style={u.label}>Why are you reporting this?</Text>
    <View style={u.wrap}>{reportReasons.map(value =>
      <Chip key={value} label={labels[value]} selected={reason === value} disabled={busy}
        onPress={() => setReason(value)} />)}</View>
    <TextInput style={u.input} accessibilityLabel="Report comment" placeholder="Anything else moderators should know (optional)"
      value={comment} onChangeText={setComment} maxLength={500} multiline editable={!busy} />
    {!!error && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
    <Action label="Send report" disabled={busy} onPress={() => { void submit(); }} />
    <Action label="Cancel report" disabled={busy} onPress={() => { setOpen(false); setError(''); }} />
  </>;
}
