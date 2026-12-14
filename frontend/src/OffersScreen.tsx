/*
 * OffersScreen.tsx | KU Marketplace | EECS 581
 * Purpose: Summarize pending negotiations on one seller listing.
 * Inputs: Listing and seller offer history.
 * Outputs: Ranked pending offers with links back to chat.
 * First tracked: 2026-12-04 by Rijul Poudel. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native and shared marketplace controls.
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Listing, OfferView } from './api';
import { Action, asMoney, colors, fonts, Sheet, u } from './MarketUI';
import { MarketplaceGlyph } from './MarketplaceGlyph';

export type SellerOffers = {
  rows: OfferView[];
  error: string;
  refresh: () => void;
  openThread: (id: string) => void;
};

export function ListingOffers({ listing, offers, disabled }: {
  listing: Listing; offers: SellerOffers; disabled?: boolean;
}) {
  const [show, setShow] = useState(false);
  const pending = offers.rows.filter(row => row.listingID === listing.id && row.status === 'pending')
    // A seller counter is waiting for a buyer. Exclude it when quoting the best incoming price.
    .sort((a, b) => b.amountCents - a.amountCents);
  const highest = pending.find(row => !row.isMine);
  if (!pending.length && !show) return null;

  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={'View offers for ' + listing.title}
      onPress={() => setShow(true)} disabled={disabled} style={s.summary}>
      <MarketplaceGlyph name="offer" color={colors.blue} size={22} />
      <View style={s.grow}>
        <Text style={s.summaryTitle}>{pending.length} pending {pending.length === 1 ? 'offer' : 'offers'}</Text>
        <Text style={u.small}>{highest ? 'Highest offer ' + asMoney(highest.amountCents) : 'Awaiting a reply'}</Text>
      </View>
      <Text style={u.actionText}>View offers</Text>
    </Pressable>
    {show && <Sheet title="Pending offers" onClose={() => setShow(false)}>
      <View style={u.between}>
        <Text style={[u.title, s.grow]} numberOfLines={2}>{listing.title}</Text>
        <Text style={u.small}>{asMoney(listing.priceCents)} asking</Text>
      </View>
      {!pending.length && <Text style={u.body}>No pending offers remain.</Text>}
      {pending.map(offer => (
        <Pressable key={offer.id} accessibilityRole="button"
          accessibilityLabel={`Message ${offer.counterparty} about ${listing.title}`}
          onPress={() => offers.openThread(offer.conversationId)} style={u.card}>
          <View style={u.between}>
            <Text style={[u.title, s.grow]} numberOfLines={1}>{offer.counterparty}</Text>
            <Text style={s.amount}>{asMoney(offer.amountCents)}</Text>
          </View>
          {!!offer.note && <Text style={u.body} numberOfLines={2}>{offer.note}</Text>}
          <View style={u.between}>
            <Text style={[u.small, s.grow]}>{offer.isMine ? 'Your counteroffer' : 'Awaiting your reply'}</Text>
            <View style={u.row}>
              <MarketplaceGlyph name="chat" color={colors.blue} size={16} />
              <Text style={u.actionText}>Open chat</Text>
            </View>
          </View>
        </Pressable>
      ))}
      <Action label="Close offers" kind="quiet" onPress={() => setShow(false)} />
    </Sheet>}
  </>;
}

// Distinguish an unavailable offer board from a successful empty result.
export function OfferLoadError({ offers }: { offers: SellerOffers }) {
  if (!offers.error) return null;
  return <View style={u.card}>
    <Text accessibilityRole="alert" style={u.error}>{offers.error}</Text>
    <Action label="Retry loading offers" onPress={offers.refresh} />
  </View>;
}

const s = StyleSheet.create({
  grow: { flex: 1 },
  summary: { flexDirection: 'row', gap: 9, alignItems: 'center', backgroundColor: colors.pale, borderRadius: 14, padding: 12 },
  summaryTitle: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 19, color: colors.ink },
  amount: { fontFamily: fonts.bold, fontSize: 20, color: colors.blue },
});
