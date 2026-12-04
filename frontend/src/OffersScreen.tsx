import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from './Button';
import { acceptOffer, ApiError, declineOffer, myOffers, OffersBoard, OfferView, withdrawOffer } from './api';
import { formatDate } from './dates';

// Requirement 27/28: the seller sees incoming offers and decides, the buyer sees
// what they sent and can withdraw while it is pending.
type Props = { token: string; onBack: () => void; onSessionExpired: () => void };

export function OffersScreen(p: Props) {
  const [board, setBoard] = useState<OffersBoard | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmation, setConfirmation] = useState<OfferView | null>(null);

  async function load() {
    setError('');
    try {
      setBoard(await myOffers(p.token, new AbortController().signal));
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) { p.onSessionExpired(); return; }
      setError(failure instanceof Error ? failure.message : 'Could not load offers.');
    }
  }

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  async function run(offer: OfferView, action: 'accept' | 'decline' | 'withdraw') {
    if (busy) return;
    setBusy(offer.id); setError(''); setConfirmation(null);
    try {
      if (action === 'accept') await acceptOffer(offer.id, p.token);
      else if (action === 'decline') await declineOffer(offer.id, p.token);
      else await withdrawOffer(offer.id, p.token);
      await load();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) { p.onSessionExpired(); return; }
      setError(failure instanceof Error ? failure.message : 'Could not update the offer.');
    } finally {
      setBusy('');
    }
  }

  function card(offer: OfferView, role: 'seller' | 'buyer') {
    const money = `$${(offer.amountCents / 100).toFixed(2)}`;
    return <View key={offer.id} style={s.card}>
      <View style={s.row}>
        <Text style={s.title} numberOfLines={1}>{offer.listingTitle}</Text>
        <Text style={[s.badge, offer.status === 'accepted' && s.good, offer.status === 'declined' && s.bad]}>
          {offer.status[0].toUpperCase() + offer.status.slice(1)}</Text>
      </View>
      <Text style={s.amount}>{money} from {offer.counterparty}</Text>
      {!!offer.note && <Text style={s.note}>“{offer.note}”</Text>}
      <Text style={s.meta}>Sent {formatDate(offer.createdAt)}
        {offer.decidedAt ? ` · Decided ${formatDate(offer.decidedAt)}` : ''}</Text>
      {offer.status === 'pending' && role === 'seller' && !confirmation &&
        <View style={s.actions}>
          <Button title={`Accept ${money} for ${offer.listingTitle}`} disabled={!!busy} onPress={() => setConfirmation(offer)} />
          <Button title={`Decline ${money} for ${offer.listingTitle}`} disabled={!!busy} onPress={() => { void run(offer, 'decline'); }} />
        </View>}
      {offer.status === 'pending' && role === 'buyer' &&
        <View style={s.actions}>
          <Button title={`Withdraw ${money} for ${offer.listingTitle}`} disabled={!!busy} onPress={() => { void run(offer, 'withdraw'); }} />
        </View>}
      {confirmation?.id === offer.id &&
        <View style={s.confirm}>
          <Text style={s.confirmTitle}>Accept this offer?</Text>
          <Text style={s.meta}>The listing becomes Reserved, every other pending offer is declined, and you can still message the buyer.</Text>
          <View style={s.actions}>
            <Button title={`Confirm accept ${money}`} disabled={!!busy} onPress={() => { void run(offer, 'accept'); }} />
            <Button title="Cancel offer decision" disabled={!!busy} onPress={() => setConfirmation(null)} />
          </View>
        </View>}
    </View>;
  }

  return <ScrollView contentContainerStyle={s.page}>
    <Button title="Back to my listings" onPress={p.onBack} />
    <Text style={s.heading}>Offers</Text>
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {!board && !error && <ActivityIndicator accessibilityLabel="Loading offers" />}
    {board && <>
      <Text style={s.section}>Received</Text>
      {board.received.length === 0
        ? <Text style={s.empty}>No offers yet. Offers on your listings show up here.</Text>
        : board.received.map(offer => card(offer, 'seller'))}
      <Text style={s.section}>Sent</Text>
      {board.sent.length === 0
        ? <Text style={s.empty}>You have not made an offer yet.</Text>
        : board.sent.map(offer => card(offer, 'buyer'))}
    </>}
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 16, gap: 12 },
  heading: { fontSize: 30, fontWeight: '700', color: '#152f52' },
  section: { fontSize: 18, fontWeight: '700', color: '#152f52', marginTop: 8 },
  card: { borderRadius: 12, backgroundColor: 'white', padding: 14, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: '#152f52' },
  badge: { color: '#3b4a57', fontSize: 13 },
  good: { color: '#0b7a3b' },
  bad: { color: '#b3261e' },
  amount: { color: '#152f52', fontSize: 16, fontWeight: '600' },
  note: { color: '#263745', fontSize: 15, fontStyle: 'italic' },
  meta: { color: '#5b6b7a', fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  confirm: { gap: 8, borderTopWidth: 1, borderTopColor: '#e2e8ef', paddingTop: 10 },
  confirmTitle: { color: '#152f52', fontSize: 15, fontWeight: '700' },
  empty: { color: '#5b6b7a', fontSize: 15 },
  error: { color: '#b3261e', fontSize: 15 },
});
