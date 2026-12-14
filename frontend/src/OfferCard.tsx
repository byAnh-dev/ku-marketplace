/*
 * OfferCard.tsx | KU Marketplace | EECS 581
 * Purpose: Display an offer in chat and handle decisions.
 * Inputs: Current offer, session, permissions and refresh callbacks.
 * Outputs: A settled card or an updated negotiation.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native and offer API methods.
 */

import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { acceptOffer, ApiError, counterOffer, declineOffer, withdrawOffer, type OfferView } from './api';
import { Action, asMoney, colors, fonts, Sheet, u } from './MarketUI';
import { MarketplaceGlyph } from './MarketplaceGlyph';
import { OfferSheet } from './OfferSheet';

type Props = {
  offer: OfferView;
  asking?: number;
  token: string;
  canRespond: boolean;
  onExpired: () => void;
  onChanged: (offer: OfferView) => void;
  refresh: () => void;
};
type Decision = 'accept' | 'decline' | 'withdraw' | 'counter';
const labels = {
  pending: 'Pending', declined: 'Declined', accepted: 'Accepted', withdrawn: 'Withdrawn',
  countered: 'Countered', closed: 'Closed',
};

export function OfferCard({ offer, asking, token, canRespond, onExpired, onChanged, refresh }: Props) {
  const [panel, setPanel] = useState<'accept' | 'counter' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const active = offer.status === 'pending' && canRespond;
  const value = '$' + (offer.amountCents / 100).toFixed(2);
  const accent = offer.status === 'accepted' ? '#067652' : active ? colors.blue : colors.muted;
  const kind = offer.isCounter ? 'Counteroffer' : 'Offer';

  useEffect(() => () => { pending.current = false; }, []);
  // Polling can settle a bid while its confirmation panel is open.
  useEffect(() => {
    if (!active) { setPanel(null); setError(''); }
  }, [active]);

  // Serialize decisions until the server responds, even if a second tap arrives before rendering.
  async function decide(action: Decision, amount?: number, note = '') {
    if (!active || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      let updated: OfferView;
      if (action === 'counter' && amount !== undefined) {
        await counterOffer(offer.id, amount, note, token);
        // The new proposal arrives in the ordinary message stream, with its own sequence.
        updated = { ...offer, status: 'countered' };
      } else if (action === 'accept') updated = (await acceptOffer(offer.id, token)).offer;
      else if (action === 'decline') updated = await declineOffer(offer.id, token);
      else if (action === 'withdraw') updated = await withdrawOffer(offer.id, token);
      else return;
      if (pending.current) { setPanel(null); onChanged(updated); }
    } catch (cause) {
      if (!pending.current) return;
      if (cause instanceof ApiError && cause.status === 401) onExpired();
      else setError(cause instanceof Error ? cause.message : 'Could not update this offer.');
    } finally {
      // A failed decision may mean the other participant acted first. Reconcile with the server.
      if (pending.current) {
        pending.current = false;
        setBusy(false);
        refresh();
      }
    }
  }

  const close = () => { if (!busy) { setError(''); setPanel(null); } };
  const failure = error ? <Text accessibilityRole="alert" style={u.error}>{error}</Text> : null;
  return (
    <View style={[u.card, s.card, active && s.active]}>
      <View style={u.between}>
        <View style={[u.row, s.flex]}>
          <MarketplaceGlyph name={offer.isCounter ? 'counter' : 'offer'} size={18} color={accent} />
          <Text style={[s.caption, s.flex]}>{kind} {offer.isMine ? 'sent' : 'received'}</Text>
        </View>
        <Text accessibilityLiveRegion="polite" style={[s.badge, { color: accent }]}>{labels[offer.status]}</Text>
      </View>
      <View>
        <Text style={s.amount}>{asMoney(offer.amountCents)}</Text>
        {asking !== undefined && <Text style={u.small}>Asking price {asMoney(asking)}</Text>}
      </View>
      {!!offer.note && <Text style={u.body}>{offer.note}</Text>}
      {!panel && failure}
      {active && (offer.isMine ?
        <Action label={`Withdraw ${value} for ${offer.listingTitle}`} title="Withdraw offer"
          disabled={busy} onPress={() => decide('withdraw')} /> :
        <View style={s.actions}>
          <View style={u.row}>
            <View style={s.flex}>
              <Action label={`Accept ${value} for ${offer.listingTitle}`} title="Accept" kind="primary"
                disabled={busy} onPress={() => { setError(''); setPanel('accept'); }} />
            </View>
            <View style={s.flex}>
              <Action label={`Counter offer of ${value}`} title="Counter"
                disabled={busy} onPress={() => { setError(''); setPanel('counter'); }} />
            </View>
          </View>
          <Action label={`Decline ${value} for ${offer.listingTitle}`} title="Decline" kind="quiet"
            disabled={busy} onPress={() => decide('decline')} />
        </View>
      )}
      {active && panel === 'counter' &&
        <OfferSheet title={offer.listingTitle} previous={offer.amountCents} asking={asking}
          error={error} busy={busy} onClose={close} onSubmit={(amount, note) => decide('counter', amount, note)} />}
      {active && panel === 'accept' &&
        <Sheet title={`Accept ${value}?`} onClose={close}>
          <Text style={u.title}>{offer.listingTitle}</Text>
          <Text style={u.body}>This reserves the listing and declines other pending offers. Arrange pickup and payment in this chat.</Text>
          {failure}
          <Action label={'Confirm accept ' + value} title="Accept and reserve" kind="primary"
            disabled={busy} onPress={() => decide('accept')} />
          <Action label="Cancel offer decision" title="Cancel" kind="quiet" disabled={busy} onPress={close} />
        </Sheet>}
    </View>
  );
}

const s = StyleSheet.create({
  card: { width: '96%', maxWidth: 380, gap: 12, padding: 14 },
  active: { borderColor: '#b7d3f6', backgroundColor: '#f7faff' },
  flex: { flex: 1 },
  caption: { color: colors.ink, fontFamily: fonts.bold, fontSize: 13 },
  amount: { color: colors.ink, fontFamily: fonts.bold, fontSize: 27, lineHeight: 36, letterSpacing: -0.8 },
  badge: { fontFamily: fonts.semibold, fontSize: 11, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: '#eef2f8' },
  actions: { gap: 2, borderTopColor: colors.line, borderTopWidth: 1, paddingTop: 12 },
});
