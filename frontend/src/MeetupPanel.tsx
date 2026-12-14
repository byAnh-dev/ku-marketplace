/*
 * MeetupPanel.tsx | KU Marketplace | EECS 581
 * Purpose: Guide participants through pickup and review actions.
 * Inputs: Conversation, offer and session.
 * Outputs: Confirmation controls and review feedback.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, authenticatedRequest } from './api';
import { Action, colors, Sheet, u } from './MarketUI';

type Props = { token: string; conversationId: string; onExpired: () => void };
type Meetup = {
  offerId: string;
  isBuyer: boolean;
  confirmedByMe: boolean;
  confirmedByPeer: boolean;
  rating?: number;
};

export function MeetupPanel(props: Props) {
  // Never carry a draft or an in-flight response into another conversation or session.
  return <ConversationMeetup key={props.conversationId + ':' + props.token} {...props} />;
}

function ConversationMeetup({ token, conversationId, onExpired }: Props) {
  const [meetup, setMeetup] = useState<Meetup>();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const path = 'conversations/' + encodeURIComponent(conversationId) + '/meetup';

  async function request(action?: 'confirm' | 'review') {
    if (pending.current || (action && !meetup)) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const body = action && JSON.stringify({
        offerId: meetup?.offerId,
        ...(action === 'review' ? { rating, comment: comment.trim() || null } : {}),
      });
      const next = await authenticatedRequest<Meetup>(path + (action ? '/' + action : ''), token,
        body, controller.signal, { messaging: true });
      if (controller.signal.aborted) return;
      // Discard a draft rating when the active deal changes or the server has already accepted feedback.
      if (next?.offerId !== meetup?.offerId || next?.rating) {
        setRating(0);
        setComment('');
      }
      setMeetup(next?.offerId ? next : undefined);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && [401, 403, 404, 409].includes(err.status)) {
        setMeetup(undefined);
        setComment('');
        setRating(0);
        if (err.status === 401) onExpired();
        if (err.status === 409) setError(err.message);
      } else {
        setError(err instanceof ApiError && err.status === 422 ? err.message :
          'Could not update the meetup. Try again.');
      }
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    void request();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, []);

  const refresh = <Action kind="quiet" label="Refresh meetup" title="Refresh" disabled={busy} onPress={() => request()} />;
  const alert = !!error && <Text accessibilityRole="alert" style={[u.error, s.copy]}>{error}</Text>;
  if (!meetup) return error ? <View style={[s.panel, u.between]}>{alert}{refresh}</View> : null;

  // Both participants must independently confirm before the buyer can rate the pickup.
  if (!meetup.confirmedByMe || !meetup.confirmedByPeer) {
    const peer = meetup.isBuyer ? 'seller' : 'buyer';
    return <View style={s.panel}>
      <View style={u.between}>
        <View style={s.copy}>
          <Text style={u.label}>{meetup.confirmedByMe ? 'You confirmed the meetup' : 'Met in person?'}</Text>
          <Text style={u.small}>{meetup.confirmedByMe ? 'Waiting for the ' + peer + ' to confirm.' :
            meetup.confirmedByPeer ? 'The ' + peer + ' confirmed. Only confirm if you met.' : 'Only confirm after meeting the ' + peer + '.'}</Text>
        </View>
        {meetup.confirmedByMe ? refresh :
          <Action label="Confirm we met" kind="primary" disabled={busy} onPress={() => request('confirm')} />}
      </View>
      {alert}
    </View>;
  }

  const stars = <View style={s.stars}>
    {[1, 2, 3, 4, 5].map(value =>
      <Pressable key={value} accessibilityRole="button" disabled={busy}
        accessibilityLabel={'Rate ' + value + (value === 1 ? ' star' : ' stars')}
        accessibilityState={{ selected: value === rating }}
        onPress={() => setRating(value)} style={s.target}>
        <Text style={s.star}>{value <= rating ? '★' : '☆'}</Text>
      </Pressable>)}
  </View>;
  return <View style={s.panel}>
    <Text style={s.success}>✓ Meetup confirmed{meetup.rating ? '  ·  ' + meetup.rating + '/5 stars' : ''}</Text>
    {meetup.isBuyer && !meetup.rating && <>
      <Text style={u.label}>Rate your seller</Text>
      {rating === 0 ? stars : <Sheet title="Review your seller" onClose={() => { if (!busy) setRating(0); }}>
        {stars}
        <Text style={u.body}>Your rating and review will be public. Leave out names and contact details.</Text>
        <TextInput accessibilityLabel="Review (optional)" placeholder="Review (optional)" multiline
          style={[u.input, s.input]} value={comment} onChangeText={setComment} editable={!busy} maxLength={300} />
        <Text style={u.small}>{comment.length}/300 · You can publish once per meetup.</Text>
        {alert}
        <Action label="Publish review" kind="primary" disabled={busy} onPress={() => request('review')} />
        <Action label="Cancel" disabled={busy} onPress={() => setRating(0)} />
      </Sheet>}
    </>}
  </View>;
}

const s = StyleSheet.create({
  panel: { paddingHorizontal: 16, paddingVertical: 9, backgroundColor: '#f2f8ff', gap: 4 },
  success: { ...u.label, color: '#196347' },
  copy: { flexShrink: 1 },
  stars: { flexDirection: 'row', flexWrap: 'wrap' },
  target: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  star: { fontSize: 30, color: colors.blue },
  input: { minHeight: 86, textAlignVertical: 'top', paddingVertical: 12 },
});
