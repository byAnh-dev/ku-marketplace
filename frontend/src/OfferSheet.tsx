/*
 * OfferSheet.tsx | KU Marketplace | EECS 581
 * Purpose: Collect a buyer offer or a counteroffer.
 * Inputs: Price bounds, prior amount and submit callback.
 * Outputs: Validated cents, optional note and payment notice.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: React Native and shared marketplace controls.
 */

import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Action, asMoney, colors, fonts, paymentNotice, Sheet, u } from './MarketUI';
import { MarketplaceGlyph } from './MarketplaceGlyph';

type Props = {
  title: string;
  asking?: number;
  previous?: number;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (cents: number, note: string) => void;
};

export function OfferSheet({ title, asking, previous, busy, error, onClose, onSubmit }: Props) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [validation, setValidation] = useState('');
  const counter = previous !== undefined;
  const send = counter ? 'Send counteroffer' : 'Send offer';

  function submit() {
    if (busy) return;
    // Reject extra decimal places before conversion so the submitted price matches what the buyer typed.
    const value = amount.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(value)) {
      setValidation('Enter an amount in dollars, like 12.50.');
      return;
    }
    const cents = Math.round(Number(value) * 100);
    if (cents < 1) return setValidation('Offer must be at least $0.01.');
    if (asking !== undefined && cents > asking) return setValidation('Offer cannot be above the asking price.');
    if (cents > 10_000_000) return setValidation('Offer cannot exceed $100,000.');
    // Matching the last proposal is an acceptance decision and requires a separate confirmation.
    if (cents === previous) return setValidation('Choose a different amount or accept the current offer instead.');
    setValidation('');
    onSubmit(cents, note.trim());
  }

  return (
    <Sheet title={counter ? 'Counteroffer' : 'Make an offer'} onClose={() => { if (!busy) onClose(); }}>
      <View style={[u.row, s.listing]}>
        <MarketplaceGlyph name={counter ? 'counter' : 'offer'} size={24} />
        <View style={s.details}>
          <Text style={u.label} numberOfLines={2}>{title}</Text>
          <View style={u.wrap}>
            {asking !== undefined && <Text style={s.price}>Asking {asMoney(asking)}</Text>}
            {counter && <Text style={s.price}>Current offer {asMoney(previous)}</Text>}
          </View>
        </View>
      </View>
      <View style={s.group}>
        <Text style={u.label}>{counter ? 'Your counteroffer' : 'Your offer'}</Text>
        <View style={[u.row, s.amount, !!validation && s.invalid]}>
          <Text style={s.currency}>$</Text>
          <TextInput
            accessibilityLabel="Offer amount in dollars"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
            keyboardType="decimal-pad"
            editable={!busy}
            value={amount}
            onChangeText={value => { setAmount(value); setValidation(''); }}
            style={s.amountInput}
          />
          <Text style={u.small}>USD</Text>
        </View>
        {!!validation && <Text accessibilityRole="alert" style={u.error}>{validation}</Text>}
      </View>
      <View style={s.group}>
        <View style={u.between}>
          <Text style={u.label}>Message (optional)</Text>
          <Text style={u.small}>{note.length}/500</Text>
        </View>
        <TextInput
          accessibilityLabel="Offer note"
          placeholder="Suggest a time or place to meet"
          placeholderTextColor={colors.muted}
          multiline
          maxLength={500}
          editable={!busy}
          value={note}
          onChangeText={setNote}
          style={[u.input, s.note]}
        />
      </View>
      <View style={u.row}>
        <MarketplaceGlyph name="shield" size={20} />
        <Text style={[u.small, s.details]}>{paymentNotice}</Text>
      </View>
      {!!error && !validation && <Text accessibilityRole="alert" style={u.error}>{error}</Text>}
      <View style={s.group}>
        <Action label={send} title={busy ? 'Sending…' : send} kind="primary" disabled={busy} onPress={submit} />
        <Action label="Cancel offer" title="Cancel" kind="quiet" disabled={busy} onPress={onClose} />
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  listing: { padding: 14, borderRadius: 14, backgroundColor: colors.pale, gap: 12 },
  details: { flex: 1, gap: 3 },
  price: { fontFamily: fonts.semibold, fontSize: 13, color: colors.blue },
  group: { gap: 7 },
  amount: { minHeight: 60, borderRadius: 14, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14 },
  currency: { fontFamily: fonts.bold, color: colors.blue, fontSize: 22 },
  amountInput: { flex: 1, minHeight: 50, fontFamily: fonts.bold, fontSize: 24, color: colors.ink },
  invalid: { borderColor: colors.red },
  note: { minHeight: 84, maxHeight: 132, paddingVertical: 12, textAlignVertical: 'top' },
});
