import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { ApiError, Listing, makeOffer, OfferView, reportListing, ReportReason, reportReasons } from './api';
import { Action, asMoney, Chip, u } from './MarketUI';

// Requirement 27: a buyer offers an amount on an active listing. Validation runs
// before the request so a typo never becomes a server round trip.
export function MakeOffer({ listing, token, onSessionExpired }: { listing: Listing; token: string; onSessionExpired: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<OfferView | null>(null);

  if (sent) return <Text style={u.body}>Offer sent: {asMoney(sent.amountCents)} is pending with the seller.</Text>;

  async function submit() {
    if (busy) return;
    const trimmed = amount.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) { setError('Enter an amount in dollars, like 12.50.'); return; }
    const cents = Math.round(Number(trimmed) * 100);
    if (cents < 1) { setError('Offer must be at least $0.01.'); return; }
    if (cents > listing.priceCents) { setError('Offer cannot be above the asking price.'); return; }
    setBusy(true); setError('');
    try {
      setSent(await makeOffer(listing.id, cents, note, token));
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) { onSessionExpired(); return; }
      setError(failure instanceof Error ? failure.message : 'Could not send the offer.');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <Action label={`Make offer on ${listing.title}`} onPress={() => setOpen(true)} />;

  return <>
    <Text style={u.label}>Your offer</Text>
    <TextInput style={u.input} accessibilityLabel="Offer amount in dollars" placeholder="Amount in dollars, e.g. 12.50"
      value={amount} onChangeText={setAmount} keyboardType="decimal-pad" editable={!busy} />
    <TextInput style={u.input} accessibilityLabel="Offer note" placeholder="Note to the seller (optional)"
      value={note} onChangeText={setNote} maxLength={500} multiline editable={!busy} />
    {!!error && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
    <Action label="Send offer" disabled={busy} onPress={() => { void submit(); }} />
    <Action label="Cancel offer" disabled={busy} onPress={() => { setOpen(false); setError(''); }} />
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
