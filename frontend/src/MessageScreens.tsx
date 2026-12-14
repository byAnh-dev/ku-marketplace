/*
 * MessageScreens.tsx | KU Marketplace | EECS 581
 * Purpose: Show the inbox and synchronize an open conversation.
 * Inputs: Session, peer data and message events.
 * Outputs: Thread history, offer actions and read receipts.
 * First tracked: 2026-11-22 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { messageId } from './messageId';
import { ActivityIndicator, AppState, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { OfferCard } from './OfferCard';
import { MeetupPanel } from './MeetupPanel';
import { ProfileAvatar } from './ProfileAvatar';
import { ApiError, photoURL, type Listing, type OfferView } from './api';
import { MarketplaceStateScreen } from './MarketplaceStateScreen';
import type { Session } from './auth';
import { setBlocked } from './blocks';
import { history, inbox, mergeMessages, sendMessage, type Conversation, type Message } from './messaging';
import { fetchUnread, markDisplayed } from './unread';

export type MessageScreen = { kind: 'inbox' } | { kind: 'thread'; conversation: Conversation } | { kind: 'new'; listing: Listing };

// A slow foreground request can finish across ticks. Leaving the screen, backgrounding,
// or changing accounts cancels it and prevents stale results from reaching the UI.
export function usePoll(active: boolean, tick: number, load: (signal: AbortSignal) => Promise<void>) {
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, [active, load]);
  useEffect(() => {
    if (!active || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    void load(request.signal).finally(() => { if (pending.current === request) pending.current = null; });
  }, [active, tick, load]);
}

// The inbox, open thread, and badges share one foreground clock per signed-in session.
export function useMessageRefresh(session: Session | null, onExpired: () => void) {
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [tick, setTick] = useState(0);
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof fetchUnread>> | null>(null);
  const refresh = useCallback(() => setTick(value => value + 1), []);
  // Receipts belong to the viewing session and can finish after leaving a thread.
  const receipts = useMemo(() => ({
    live: true,
    threads: new Map<string, { pending: Set<number>; sending: boolean }>(),
  }), [session?.token]);
  const [readRevision, setReadRevision] = useState(0);
  useEffect(() => {
    receipts.live = true;
    return () => { receipts.live = false; };
  }, [receipts]);
  const queueReads = useCallback((id: string, sequences: number[]) => {
    if (!sequences.length || !receipts.live) return;
    let thread = receipts.threads.get(id);
    if (!thread) {
      thread = { pending: new Set(), sending: false };
      receipts.threads.set(id, thread);
    }
    for (const sequence of sequences) thread.pending.add(sequence);
    setReadRevision(value => value + 1);
  }, [receipts]);
  useEffect(() => {
    if (!session || !active || AppState.currentState !== 'active') return;
    for (const [id, thread] of receipts.threads) {
      if (thread.sending) continue;
      const batch = [...thread.pending].slice(0, 100);
      thread.sending = true;
      markDisplayed(session.token, id, batch).then(() => {
        if (!receipts.live) return;
        for (const sequence of batch) thread.pending.delete(sequence);
        if (!thread.pending.size) receipts.threads.delete(id);
        thread.sending = false;
        refresh();
      }).catch(error => {
        thread.sending = false;
        if (receipts.live && error instanceof ApiError && error.status === 401) onExpired();
      });
    }
  }, [session, active, tick, readRevision, receipts, refresh, onExpired]);
  useEffect(() => {
    if (!session) return;
    const change = (state: string | null | undefined) => setActive(state === 'active');
    change(AppState.currentState);
    const subscription = AppState.addEventListener('change', change);
    return () => subscription.remove();
  }, [session]);
  useEffect(() => {
    if (!session || !active) return;
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [session, active, refresh]);
  useEffect(() => { setCounts(null); }, [session]);
  usePoll(!!session && active, tick, useCallback(async signal => {
    if (!session) return;
    await fetchUnread(session.token, signal).then(result => {
      if (!signal.aborted) setCounts(result);
    }).catch(error => {
      if (!signal.aborted && error instanceof ApiError && error.status === 401) onExpired();
    });
  }, [session, onExpired]));
  return { active, tick, counts, refresh, queueReads };
}

type Shared = { session: Session; poll: ReturnType<typeof useMessageRefresh>; back: () => void; onExpired: () => void };

function Backdrop() {
  return <Image source={require('../assets/market-design/backdrop.svg')} style={s.background} contentFit="fill" accessible={false} />;
}

function StatusBadge({ status }: { status: Conversation['listingStatus'] }) {
  return <Text style={[s.status, status === 'active' && s.active]}>{status === 'active' ? '●  ' : ''}{status[0].toUpperCase() + status.slice(1)}</Text>;
}

function Thumbnail({ uri, inset = false }: { uri?: string; inset?: boolean }) {
  return uri ? <Image source={{ uri: photoURL(uri) }} style={inset ? s.insetPhoto : s.photo} contentFit="cover" accessible={false} /> :
    <View style={s.photo} />;
}

function timeLabel(value?: string, calendar = false) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  if (calendar && date.toDateString() !== new Date().toDateString()) {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function InboxScreen({ session, poll, back, onExpired, open, footer }: Shared & { open: (conversation: Conversation) => void; footer?: React.ReactNode }) {
  const [rows, setRows] = useState<Conversation[] | null>(null);
  const [error, setError] = useState('');
  usePoll(poll.active, poll.tick, useCallback(async signal => {
    await inbox(session.token, signal).then(result => {
      if (!signal.aborted) { setRows(result); setError(''); }
    }).catch(cause => {
      if (signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 401) onExpired();
      else setError(cause.message);
    });
  }, [session.token, onExpired]));
  const unread = new Map(poll.counts?.threads.map(row => [row.conversationId, row.unreadCount]));
  if (error && !rows) return <MarketplaceStateScreen kind="error" onAction={poll.refresh} />;
  return <View style={s.page}><Backdrop />
    <View style={s.inboxHeader}>
      <View style={s.between}><Text accessibilityRole="header" style={s.heading}>Messages</Text>
        {!!poll.counts?.total && <Text style={s.unread}>{poll.counts.total} unread</Text>}</View>
      <Text style={s.subheading}>Chat with verified Jayhawks</Text>
    </View>
    {!!error && <Pressable accessibilityRole="button" onPress={poll.refresh}><Text style={s.link}>Retry inbox</Text></Pressable>}
    {rows ? <FlatList data={rows} keyExtractor={row => row.id}
      style={s.flex} contentContainerStyle={s.inboxList}
      ListEmptyComponent={<View style={s.empty}>
        <View style={s.emptyIcon}><Image source={require('../assets/market-design/messages.svg')} style={{ width: 36, height: 36 }} accessible={false} /></View>
        <Text style={s.emptyHeading}>No conversations yet</Text>
        <Text style={s.emptyCopy}>Browse verified listings and start a safe campus exchange.</Text>
        <Pressable accessibilityRole="button" onPress={back} style={s.primary}><Text style={s.primaryText}>Browse listings</Text></Pressable>
      </View>}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`Conversation with ${item.peerDisplayName} about ${item.listingTitle}`}
        style={[s.conversation, (item.blockedByMe || item.listingStatus === 'deleted') && s.mutedRow]} onPress={() => open(item)}>
        <View style={s.portrait}>
          <ProfileAvatar name={item.peerDisplayName} avatarURL={item.peerAvatarURL} size={48} />
          {(!!item.thumbnail || item.blockedByMe) && <View style={s.inset}>
            {item.thumbnail ? <Thumbnail uri={item.thumbnail} inset /> :
              <Image source={require('../assets/market-design/box.svg')} style={s.insetPhoto} accessible={false} />}
          </View>}
        </View>
        <View style={s.flex}><View style={s.line}><Text numberOfLines={1} style={s.peer}>{item.peerDisplayName} <Text style={s.check}>✓</Text></Text>
          {item.listingStatus !== 'active' && <StatusBadge status={item.listingStatus} />}
          {item.blockedByMe && <Image source={require('../assets/market-design/blocked.svg')} style={{ width: 14, height: 14 }} accessible={false} />}</View>
          <Text numberOfLines={1} style={s.listingLabel}>{item.listingTitle}</Text>
          <Text numberOfLines={2} style={[s.preview, !!unread.get(item.id) && s.bold]}>
            {item.blockedByMe ? 'You blocked this contact.' : item.listingStatus === 'deleted' ? 'Listing was removed. History is read-only.' : item.latestMessage}
          </Text></View>
        <View style={s.rowEnd}><Text style={s.time}>{timeLabel(item.latestAt, true)}</Text>
          {!!unread.get(item.id) && <Text style={s.unread}>{unread.get(item.id)}</Text>}</View>
      </Pressable>} /> : <ActivityIndicator accessibilityLabel="Loading conversations" />}
    {footer ?? <Pressable accessibilityRole="button" onPress={back} style={s.centerButton}><Text style={s.link}>Back to marketplace</Text></Pressable>}
  </View>;
}

export function ThreadScreen({ screen, session, poll, back, onExpired }: Omit<Shared, 'back'> & { back: (sent: boolean) => void; screen: Exclude<MessageScreen, { kind: 'inbox' }> }) {
  const existing = screen.kind === 'thread' ? screen.conversation : null;
  const listing = screen.kind === 'new' ? screen.listing : null;
  const [id, setId] = useState(existing?.id);
  const [messages, setMessages] = useState<Message[]>([]);
  const [offers, setOffers] = useState<Map<string, OfferView>>(new Map());
  const [hasOlder, setHasOlder] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [state, setState] = useState({ canMessage: existing?.canMessage ?? true, blockedByMe: existing?.blockedByMe ?? false,
    listingStatus: existing?.listingStatus ?? 'active',
    peerDisplayName: existing?.peerDisplayName ?? listing?.sellerDisplayName ?? '',
    peerAvatarURL: existing?.peerAvatarURL ?? listing?.sellerAvatarURL });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [denied, setDenied] = useState(false);
  const [showBlockSheet, setShowBlockSheet] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const cooldown = Math.max(0, Math.ceil((retryAt - now) / 1000));
  useEffect(() => {
    if (!retryAt) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= retryAt) setRetryAt(0);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const olderRequest = useRef<AbortController | null>(null);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const lastFetched = useRef<number | undefined>(undefined);
  const policyGeneration = useRef(0);
  const visibleIncoming = useRef(new Set<number>());
  const submitted = useRef(new Set<number>());
  const userId = session.user.id.toLowerCase();
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; olderRequest.current?.abort(); };
  }, []);
  const failed = useCallback((cause: unknown, display: (message: string) => void) => {
    if (!mounted.current) return;
    if (cause instanceof ApiError && cause.status === 401) onExpired();
    else display(cause instanceof Error ? cause.message : 'Please try again.');
  }, [onExpired]);

  usePoll(!!id && !denied && poll.active, poll.tick, useCallback(async signal => {
    if (!id) return;
    const generation = policyGeneration.current;
    async function load(conversationId: string) {
      // Only fetched pages advance this cursor. A send response may skip another participant's message.
      let after = lastFetched.current;
      while (!signal.aborted) {
        const page = await history(session.token, conversationId, after === undefined ? undefined : { after }, signal);
        if (signal.aborted) return;
        if (policyGeneration.current === generation) {
          setState(current => ({
            blockedByMe: page.blockedByMe, canMessage: page.canMessage, listingStatus: page.listingStatus,
            peerDisplayName: page.peerDisplayName ?? current.peerDisplayName,
            // Older servers omit both fields. A name without a photo means the photo was removed.
            peerAvatarURL: page.peerDisplayName === undefined ? current.peerAvatarURL : page.peerAvatarURL,
          }));
          // Decisions can change an older card even when this page contains no new messages.
          if (page.offers) setOffers(new Map(page.offers.map(offer => [offer.id, offer])));
        }
        if (after === undefined) setHasOlder(page.hasOlder);
        setMessages(current => mergeMessages(current, page.items));
        setHistoryError('');
        const newest = page.items.at(-1)?.sequence;
        if (newest === undefined || (after !== undefined && newest <= after)) return;
        lastFetched.current = newest;
        after = newest;
        if (!page.hasNewer) return;
      }
    }
    await load(id).catch(cause => {
      if (signal.aborted) return;
      if (cause instanceof ApiError && [403, 404].includes(cause.status)) {
        setDenied(true); setMessages([]); setDraft('');
      } else failed(cause, setHistoryError);
    });
  }, [id, session.token, failed]));

  async function loadOlder() {
    if (!id || !messages.length || olderRequest.current) return;
    const request = new AbortController();
    olderRequest.current = request;
    setOlderBusy(true);
    try {
      const page = await history(session.token, id, { before: messages[0].sequence }, request.signal);
      if (!request.signal.aborted) {
        setMessages(current => mergeMessages(current, page.items)); setHasOlder(page.hasOlder); setHistoryError('');
      }
    } catch (cause) { if (!request.signal.aborted) failed(cause, setHistoryError); }
    finally { olderRequest.current = null; if (mounted.current) setOlderBusy(false); }
  }

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;
  const queueVisible = useCallback(() => {
    if (!id || AppState.currentState !== 'active') return;
    const batch: number[] = [];
    for (const sequence of visibleIncoming.current) {
      if (submitted.current.has(sequence)) continue;
      submitted.current.add(sequence);
      batch.push(sequence);
    }
    poll.queueReads(id, batch);
  }, [id, poll.queueReads]);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ReadonlyArray<{ isViewable: boolean; item: Message }> }) => {
    visibleIncoming.current = new Set(viewableItems.filter(row => row.isViewable && row.item.recipientId.toLowerCase() === userId)
      .map(row => row.item.sequence));
    if (mounted.current) queueVisible();
  }, [userId, queueVisible]);
  useEffect(() => {
    if (poll.active) queueVisible();
  }, [poll.active, queueVisible]);

  async function send() {
    if (inFlight.current || !state.canMessage || retryAt > Date.now() || !draft.trim()) return;
    inFlight.current = true; setBusy(true); setSendError('');
    try {
      if (pending.current?.body !== draft) pending.current = { body: draft, key: messageId() };
      const to = id ? { conversationId: id } : { listingId: screen.kind === 'new' ? screen.listing.id : screen.conversation.listingId };
      const result = await sendMessage(session.token, to, draft, pending.current.key);
      if (!mounted.current) return;
      pending.current = null; setDraft(''); setId(result.conversationId);
      setMessages(current => mergeMessages(current, [result.message]));
      poll.refresh();
    } catch (cause) {
      failed(cause, setSendError);
      if (mounted.current && cause instanceof ApiError && cause.status === 429 && cause.retryAfterSeconds) {
        const time = Date.now();
        setNow(time); setRetryAt(time + cause.retryAfterSeconds * 1000);
      }
      if (mounted.current && cause instanceof ApiError && (cause.status === 403 || cause.status === 409)) poll.refresh();
    } finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  }

  async function toggleBlock() {
    if (!id || inFlight.current) return;
    inFlight.current = true; setBusy(true); setSendError('');
    policyGeneration.current++;
    try {
      const next = await setBlocked(session.token, id, !state.blockedByMe);
      if (mounted.current) {
        setState(current => ({ ...current, ...next, canMessage: next.canMessage && current.listingStatus !== 'sold' && current.listingStatus !== 'deleted' }));
        setShowBlockSheet(false);
      }
    } catch (cause) { failed(cause, setSendError); }
    finally {
      policyGeneration.current++; inFlight.current = false;
      if (mounted.current) { setBusy(false); poll.refresh(); }
    }
  }
  const peer = state.peerDisplayName;
  const title = listing?.title ?? existing?.listingTitle;
  const price = listing?.priceCents ?? existing?.priceCents;
  const isInactive = state.listingStatus === 'sold' || state.listingStatus === 'deleted';
  const blockAction = state.blockedByMe ? 'Unblock' : 'Block';
  const reversed = useMemo(() => [...messages].reverse(), [messages]);
  const pendingSend = pending.current;
  const outstanding = [...offers.values()].find(offer => offer.status === 'pending');
  const outsideHistory = outstanding && !messages.some(message => message.offer?.id === outstanding.id);
  function offerCard(offer: OfferView) {
    return <OfferCard offer={offers.get(offer.id) ?? offer} token={session.token} asking={price}
      canRespond={state.canMessage && state.listingStatus === 'active'}
      refresh={poll.refresh} onExpired={onExpired} onChanged={next => {
        policyGeneration.current++;
        setOffers(current => new Map(current).set(next.id, next));
        if (next.status === 'accepted') setState(current => ({ ...current, listingStatus: 'reserved' }));
      }} />;
  }
  if (denied) return <MarketplaceStateScreen kind="conversationDenied" onAction={() => back(true)} />;
  return <KeyboardAvoidingView style={s.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Backdrop />
    <View style={s.threadHeader}>
      <Pressable accessibilityRole="button" accessibilityLabel={id ? 'Back to messages' : 'Back to listing'} onPress={() => back(!!id)} disabled={busy} style={s.iconButton}><Image source={require('../assets/market-design/back.svg')} style={s.glyph} accessible={false} /></Pressable>
      <View style={s.threadPeer}>
        <ProfileAvatar name={peer} avatarURL={state.peerAvatarURL} size={34} />
        <Text style={[s.peer, { flexShrink: 1 }]} numberOfLines={1}>{peer}</Text>
      </View>
      {!!id && <Pressable accessibilityRole="button" accessibilityLabel={blockAction + ' user'} disabled={busy}
        onPress={() => { setSendError(''); setShowBlockSheet(true); }} style={s.iconButton}><Image source={require('../assets/market-design/menu.svg')} style={s.glyph} accessible={false} /></Pressable>}
    </View>
    <View style={s.pin}>
      <Thumbnail uri={listing?.photoURLs[0] ?? existing?.thumbnail} />
      <View style={s.flex}><Text style={s.pinTitle} numberOfLines={2}>{title}</Text>
        <Text style={s.listingLabel}>{price !== undefined ? '$' + (price / 100).toLocaleString() + ' • ' : ''}{state.listingStatus[0].toUpperCase() + state.listingStatus.slice(1)}</Text></View>
      <StatusBadge status={state.listingStatus} />
    </View>
    {id && !state.blockedByMe && (state.listingStatus === 'reserved' || state.listingStatus === 'sold') &&
      <MeetupPanel token={session.token} conversationId={id} onExpired={onExpired} />}
    {!state.canMessage && <View style={s.banner}><Text style={s.peer}>{state.blockedByMe ? 'You blocked this user' : isInactive ? 'This item is no longer available' : 'This conversation is read-only.'}</Text>
      {state.blockedByMe ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => setShowBlockSheet(true)}><Text style={s.listingLabel}>Unblock to send messages. <Text style={s.link}>Unblock</Text></Text></Pressable>
        : isInactive && <Text style={s.listingLabel}>History is read-only.</Text>}</View>}
    {!!historyError && <Pressable accessibilityRole="button" onPress={poll.refresh} style={s.centerButton}><Text accessibilityRole="alert" style={s.error}>{historyError} · Retry</Text></Pressable>}
    {hasOlder && <Pressable accessibilityRole="button" onPress={loadOlder} disabled={olderBusy} style={s.centerButton}><Text style={s.link}>Load older messages</Text></Pressable>}
    <FlatList keyboardShouldPersistTaps="handled" style={s.flex} contentContainerStyle={s.history} inverted data={reversed} keyExtractor={item => String(item.sequence)}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }} viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
      ListFooterComponent={outsideHistory ? offerCard(outstanding) : undefined}
      ListHeaderComponent={pendingSend && !messages.some(message => message.clientMessageId === pendingSend.key) ? <View style={s.sentWrap}>
        <View style={[s.bubble, s.sentBubble]}><Text style={s.sentText}>{pendingSend.body}</Text></View>
        {sendError ? <Pressable accessibilityRole="button" accessibilityLabel="Retry send" disabled={busy || !state.canMessage || !!cooldown || pendingSend.body !== draft}
          onPress={send} style={s.line}><Image source={require('../assets/market-design/send-failed.svg')} style={{ width: 12, height: 12 }} accessible={false} />
            <Text style={s.error}>Not sent. Tap to retry</Text></Pressable> : <Text style={s.time}>◷ Pending</Text>}
      </View> : undefined}
      renderItem={({ item, index }) => {
        const mine = item.senderId.toLowerCase() === userId;
        const day = new Date(item.createdAt);
        const previous = reversed[index + 1];
        const startsDay = !previous || day.toDateString() !== new Date(previous.createdAt).toDateString();
        return <View>
          {startsDay && <View style={s.dateRow}><View style={s.rule} /><Text style={s.time}>
            {day.toDateString() === new Date().toDateString() ? 'Today' : day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          </Text><View style={s.rule} /></View>}
          <View style={mine ? s.sentWrap : s.receivedWrap}>
            {item.offer ? offerCard(item.offer) :
              <View style={[s.bubble, mine ? s.sentBubble : s.receivedBubble]}><Text style={mine ? s.sentText : s.messageText}>{item.body}</Text></View>}
            <Text style={s.time}>{timeLabel(item.createdAt)}{mine && ' · ✓ Sent'}</Text>
          </View></View>;
      }} />
    {!!sendError && !cooldown && !showBlockSheet && <Text accessibilityRole="alert" style={s.errorLine}>{sendError}</Text>}
    {state.canMessage && <View style={s.composer}>
      <TextInput multiline numberOfLines={1} accessibilityLabel="Message" placeholder={'Message ' + peer} placeholderTextColor="#737780" style={s.input} editable={!busy}
        value={draft} onChangeText={setDraft} />
      <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={busy || !draft.trim() || !!cooldown}
        style={[s.send, !!draft.trim() && !cooldown && s.sendReady]} onPress={send}><Image source={require('../assets/market-design/send.svg')}
          tintColor={draft.trim() && !cooldown ? 'white' : '#17181c'} style={s.glyph} accessible={false} /></Pressable>
    </View>}
    {!!cooldown && <Text accessibilityLiveRegion="polite" style={s.errorLine}>You're sending too fast. Try again in {cooldown}s.</Text>}
    {showBlockSheet && <View style={s.overlay} accessibilityViewIsModal>
      <Pressable style={s.scrim} accessibilityRole="button" accessibilityLabel="Dismiss options" disabled={busy} onPress={() => setShowBlockSheet(false)} />
      <View style={s.sheet}><View style={s.handle} /><Text accessibilityRole="header" style={s.sheetTitle}>{blockAction} {peer}?</Text>
        <Text style={s.sheetBody}>{state.blockedByMe ? 'They will be able to message you again on active listings.' :
          "They won't be able to message you on any listing. Your chat history stays visible, read-only."}</Text>
        {!!sendError && <Text accessibilityRole="alert" style={s.error}>{sendError}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={toggleBlock} style={[s.sheetAction, state.blockedByMe ? s.primary : s.destructive]}>
          <Text style={state.blockedByMe ? s.primaryText : s.dangerText}>{blockAction}</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={busy} style={s.sheetAction} onPress={() => setShowBlockSheet(false)}><Text style={s.peer}>Cancel</Text></Pressable>
      </View></View>}
  </KeyboardAvoidingView>;
}

const regular = 'PlusJakartaSans_400Regular', semibold = 'PlusJakartaSans_600SemiBold', bold = 'PlusJakartaSans_700Bold';
const topInset = 0;
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: 'white' }, flex: { flex: 1 },
  background: { position: 'absolute', width: '100%', height: '100%', top: 0, left: 0 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  inboxHeader: { paddingTop: topInset + 12, paddingBottom: 12, paddingHorizontal: 20, gap: 2 },
  heading: { fontFamily: bold, color: '#17181c', fontSize: 32, lineHeight: 43, letterSpacing: -1.5 },
  subheading: { fontFamily: regular, fontSize: 14, lineHeight: 21, color: '#616777' },
  inboxList: { paddingHorizontal: 20, paddingBottom: 18, flexGrow: 1 },
  conversation: { backgroundColor: 'white', borderRadius: 20, borderWidth: 1, borderColor: '#e7e8ec', minHeight: 87,
    padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  mutedRow: { opacity: 0.56 }, line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  portrait: { width: 54, height: 54 },
  inset: { position: 'absolute', right: 0, bottom: 0, borderWidth: 2, borderColor: 'white', borderRadius: 9 },
  insetPhoto: { width: 24, height: 24, borderRadius: 7, backgroundColor: '#f5f5f7' },
  photo: { width: 46, height: 46, borderRadius: 12, backgroundColor: '#f5f5f7' },
  peer: { fontFamily: bold, fontSize: 14, color: '#17181c' }, check: { color: '#00865a' },
  listingLabel: { fontFamily: regular, color: '#5f6675', fontSize: 11, lineHeight: 16 },
  preview: { fontFamily: regular, color: '#5d6474', fontSize: 12, lineHeight: 17, marginTop: 4 }, bold: { fontFamily: bold, color: '#17181c' },
  rowEnd: { alignItems: 'center', gap: 8 }, time: { fontFamily: regular, fontSize: 10, color: '#788294' },
  unread: { color: 'white', backgroundColor: '#0051ba', borderRadius: 12, overflow: 'hidden', fontFamily: bold, fontSize: 11, paddingHorizontal: 7, paddingVertical: 3 },
  empty: { minHeight: 499, paddingHorizontal: 20, justifyContent: 'center', gap: 12, alignItems: 'center' },
  emptyIcon: { width: 84, height: 84, borderRadius: 42, backgroundColor: '#f1f5ff', alignItems: 'center', justifyContent: 'center' },
  emptyHeading: { fontSize: 20, color: '#17181c', fontFamily: bold },
  emptyCopy: { color: '#626978', fontFamily: regular, textAlign: 'center', fontSize: 14, maxWidth: 260, lineHeight: 21 },
  primary: { backgroundColor: '#0051ba', paddingHorizontal: 20, minHeight: 48, borderRadius: 28, justifyContent: 'center', alignItems: 'center' },
  primaryText: { fontFamily: bold, color: 'white', fontSize: 14 },
  threadHeader: { marginTop: topInset, height: 52, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  threadPeer: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconButton: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  glyph: { width: 20, height: 20 },
  pin: { minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: '#e7e8ec', backgroundColor: 'white',
    flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 20, marginBottom: 8, padding: 10 },
  pinTitle: { fontFamily: bold, fontSize: 16, lineHeight: 21, color: '#17181c' },
  status: { backgroundColor: '#f5f5f7', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 9, overflow: 'hidden', color: '#535969', fontSize: 11, fontFamily: semibold },
  active: { backgroundColor: '#e5f8ef', color: '#008459' },
  banner: { marginHorizontal: 20, marginBottom: 6, borderWidth: 1, borderColor: '#e7e8ec', padding: 12, gap: 4, borderRadius: 14, backgroundColor: '#f5f5f7' },
  centerButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' }, link: { color: '#0051ba', fontFamily: bold, fontSize: 14 },
  history: { paddingHorizontal: 20, paddingVertical: 12 },
  sentWrap: { alignItems: 'flex-end', gap: 4, marginVertical: 5 }, receivedWrap: { alignItems: 'flex-start', gap: 4, marginVertical: 5 },
  bubble: { borderRadius: 18, paddingVertical: 11, paddingHorizontal: 14, maxWidth: '84%' },
  sentBubble: { backgroundColor: '#17181c', borderBottomRightRadius: 6 }, receivedBubble: { backgroundColor: '#f5f5f7', borderBottomLeftRadius: 6 },
  sentText: { fontFamily: regular, fontSize: 13, lineHeight: 19, color: 'white' }, messageText: { fontFamily: regular, fontSize: 13, lineHeight: 19, color: '#17181c' },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }, rule: { flex: 1, height: 1, backgroundColor: '#e7e8ec' },
  error: { fontSize: 12, color: '#bd243a' }, errorLine: { color: '#b02036', paddingHorizontal: 20, paddingVertical: 5, fontSize: 13 },
  composer: { paddingHorizontal: 20, paddingVertical: 12, backgroundColor: 'white', borderTopWidth: 1, borderColor: '#e7e8ec', flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 50, maxHeight: 110, backgroundColor: '#f5f5f7', borderRadius: 25, color: '#17181c', fontFamily: regular, fontSize: 13, paddingHorizontal: 16, paddingVertical: 14 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#f5f5f7', justifyContent: 'center', alignItems: 'center' },
  sendReady: { backgroundColor: '#0051ba' },
  overlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', width: '100%', height: '100%', backgroundColor: 'rgba(15,18,25,0.36)' },
  sheet: { backgroundColor: 'white', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingBottom: 32, paddingTop: 9, gap: 8 },
  handle: { width: 44, height: 5, alignSelf: 'center', borderRadius: 3, backgroundColor: '#e7e8ec', marginBottom: 10 },
  sheetTitle: { fontFamily: bold, color: '#17181c', fontSize: 22, letterSpacing: -0.8 },
  sheetBody: { fontFamily: regular, fontSize: 14, lineHeight: 21, color: '#626978', marginVertical: 10 },
  sheetAction: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 26, backgroundColor: '#f5f5f7' },
  destructive: { backgroundColor: '#fff0f2' }, dangerText: { color: '#cf1835', fontFamily: bold, fontSize: 14 },
});
