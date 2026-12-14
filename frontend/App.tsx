/*
 * App.tsx | KU Marketplace | EECS 581
 * Purpose: Coordinate session restoration, tabs and detail navigation.
 * Inputs: Session state, deep links and navigation actions.
 * Outputs: Current screen and account-scoped state.
 * First tracked: 2026-11-03 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { ApiError, ListingFilters, ListingSort, myOffers, type OfferView } from './src/api';
import { AuthScreen } from './src/AuthScreen';
import { ProfileScreen } from './src/ProfileScreen';
import { logout, restoreSession, Session } from './src/auth';
import { RulesScreen } from './src/RulesScreen';
import { MyListings } from './src/MyListings';
import { InboxScreen, ThreadScreen, useMessageRefresh, usePoll, type MessageScreen } from './src/MessageScreens';
import { inbox } from './src/messaging';
import { MarketplaceStateScreen } from './src/MarketplaceStateScreen';
import { Action, TabBar, type Tab, u } from './src/MarketUI';
import { MarketFeed } from './src/MarketFeed';
import { ListingDetail } from './src/ListingDetail';
import { ScanListing, useListingLinks } from './src/ListingLinks';
import { useFavorites } from './src/Favorites';
import { SavedListings, useDeviceSaves } from './src/SavedListings';

export default function App() {
  useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });
  const [rulesOpen, setRulesOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [liveToday, setLiveToday] = useState(false);
  const [tab, setTab] = useState<Tab>('Browse'),
    [id, setId] = useState<string | null>(null),
    [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ListingFilters>({}),
    [sort, setSort] = useState<ListingSort>('newest');
  const [authTarget, setAuthTarget] = useState<'Profile' | 'current' | null>(null),
    [gate, setGate] = useState<'expired' | 'signIn' | null>(null);
  const [session, setSession] = useState<Session | null>(null),
    [message, setMessage] = useState<MessageScreen | null>(null);
  const [offerThread, setOfferThread] = useState<string | null>(null);
  const openShared = useCallback((listingId: string) => {
    setScanning(false);
    setRulesOpen(false);
    setMessage(null);
    setOfferThread(null);
    setTab('Browse');
    setId(listingId);
  }, []);
  useListingLinks(openShared);
  const [threadError, setThreadError] = useState('');
  const [threadAttempt, retryThread] = useState(0);
  const [restoring, setRestoring] = useState(true),
    [attempt, retry] = useState(0),
    [restoreError, setRestoreError] = useState('');
  const [authError, setAuthError] = useState(''),
    [signingOut, setSigningOut] = useState(false);
  const device = useDeviceSaves(session?.user.id);
  // Keep public browsing available while trying to recover the previous sign-in.
  useEffect(() => {
    let active = true;
    setRestoring(true);
    setRestoreError('');
    restoreSession()
      .then((value) => {
        if (active) setSession(value);
      })
      .catch(() => {
        if (active) setRestoreError('Could not restore your session. You can keep browsing and retry when connected.');
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  // A profile tap can arrive while the stored session is still being restored.
  // Resume the protected destination once authentication has finished.
  useEffect(() => {
    if (!session || !authTarget) return;
    if (authTarget === 'Profile') {
      setId(null);
      setTab('Profile');
    }
    setAuthTarget(null);
  }, [session, authTarget]);
  const sessionExpired = useCallback(() => {
    setSession(null);
    setMessage(null);
    setOfferThread(null);
    setTab('Browse');
    setRulesOpen(false);
    setId(null);
    setScanning(false);
    setAuthTarget(null);
    setGate('expired');
  }, []);
  const favorites = useFavorites(session?.token, tab === 'Saved' && !id, tab === 'Listings', sessionExpired);
  const saved = session ? favorites : device;
  const owned = session ? favorites.owned : [];
  const saving = !!session && (favorites.busy || !favorites.items);
  const poll = useMessageRefresh(session, sessionExpired);
  const [received, setReceived] = useState<OfferView[]>([]);
  const [offerError, setOfferError] = useState('');
  const showSeller = !!session && !message && !offerThread &&
    (tab === 'Listings' || (!!id && owned.includes(id)));
  // Limit incoming offer data to seller views and discard it on departure.
  useEffect(() => {
    if (!showSeller) { setReceived([]); setOfferError(''); }
  }, [showSeller]);
  usePoll(showSeller && poll.active, poll.tick, useCallback(async signal => {
    if (!session) return;
    try {
      const board = await myOffers(session.token, signal);
      if (!signal.aborted) { setReceived(board.received); setOfferError(''); }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setOfferError('Could not refresh offers.');
    }
  }, [session, sessionExpired]));

  // Once a POST succeeds, opening the chat can be retried without resending the offer.
  const sellerOffers = { rows: received, error: offerError, refresh: poll.refresh, openThread: setOfferThread };
  // Resolve an offer against the current inbox before opening its private conversation.
  useEffect(() => {
    if (!session || !offerThread) return;
    const request = new AbortController();
    setThreadError('');
    inbox(session.token, request.signal).then(threads => {
      if (request.signal.aborted) return;
      const conversation = threads.find(thread => thread.id.toLowerCase() === offerThread.toLowerCase());
      if (!conversation) { setThreadError('This conversation is unavailable.'); return; }
      setMessage({ kind: 'thread', conversation });
      setOfferThread(null);
      setId(null);
      setTab('Messages');
      poll.refresh();
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setThreadError('Could not open the conversation. Your offer is still in Messages.');
    });
    return () => request.abort();
  }, [offerThread, session, threadAttempt, sessionExpired, poll.refresh]);

  async function signOut() {
    if (!session) return;
    setSigningOut(true);
    setAuthError('');
    try {
      await logout(session.token);
      setSession(null);
      setMessage(null);
      setTab('Browse');
      setId(null);
    } catch {
      setAuthError('Could not finish logging out. Check your connection and try again.');
    } finally {
      setSigningOut(false);
    }
  }
  function navigate(next: Tab) {
    if (!session && (next === 'Profile' || next === 'Listings' || next === 'Messages')) {
      if (next === 'Messages') setGate('signIn');
      else setAuthTarget(next === 'Profile' ? 'Profile' : 'current');
      return;
    }
    setId(null);
    setTab(next);
    setMessage(next === 'Messages' ? { kind: 'inbox' } : null);
  }
  const footer = (
    <TabBar active={message ? 'Messages' : tab} change={navigate} unread={poll.counts?.total || 0} guest={!session} disabled={signingOut} />
  );
  const sessionNotice = restoring ? (
    <ActivityIndicator accessibilityLabel="Restoring session" />
  ) : restoreError ? (
    <View>
      <Text accessibilityRole="alert" style={u.error}>
        {restoreError}
      </Text>
      <Action label="Retry session" onPress={() => retry((n) => n + 1)} />
    </View>
  ) : undefined;
  if (authTarget && (restoring || session))
    return <SafeAreaView style={u.fill}><ActivityIndicator accessibilityLabel="Opening account" /></SafeAreaView>;
  if (authTarget)
    return (
      <>
        <StatusBar style="dark" />
        <AuthScreen
          onBack={() => setAuthTarget(null)}
          onLogin={(value) => {
            setSession(value);
            setAuthError('');
            setRestoreError('');
          }}
        />
      </>
    );
  if (gate)
    return (
      <SafeAreaView style={u.fill}>
        <MarketplaceStateScreen
          kind={gate}
          onAction={() => {
            setGate(null);
            if (!session) setAuthTarget('current');
          }}
        />
      </SafeAreaView>
    );
  let content;
  if (session && (session.user.needsProfileSetup || tab === 'Profile'))
    content = (
      <ProfileScreen
        key={session.token}
        session={session}
        onSaved={(user) => {
          setSession(current => current?.token === session.token ? { ...current, user } : current);
          setAuthError('');
        }}
        onExpired={sessionExpired}
        onListings={() => navigate('Listings')}
        onSignOut={signOut}
        signingOut={signingOut}
        authError={authError}
        footer={footer}
      />
    );
  else if (offerThread && session)
    content = <View style={[u.fill, u.page, { justifyContent: 'center' }]}>
      {threadError ? <>
        <Text accessibilityRole="alert" style={u.error}>{threadError}</Text>
        <Action label="Retry opening chat" onPress={() => retryThread(n => n + 1)} />
      </> : <ActivityIndicator accessibilityLabel="Opening conversation" />}
      <Action label="Go to messages" onPress={() => { setOfferThread(null); navigate('Messages'); }} />
    </View>;
  else if (rulesOpen) content = <RulesScreen onBack={() => setRulesOpen(false)} />;
  else if (scanning) content = <ScanListing open={openShared} back={() => setScanning(false)} />;
  else if (session && message?.kind === 'inbox')
    content = (
      <InboxScreen
        key={session.token}
        session={session}
        poll={poll}
        onExpired={sessionExpired}
        back={() => navigate('Browse')}
        open={(conversation) => setMessage({ kind: 'thread', conversation })}
        footer={footer}
      />
    );
  else if (session && message && message.kind !== 'inbox')
    content = (
      <ThreadScreen
        key={session.token}
        screen={message}
        session={session}
        poll={poll}
        onExpired={sessionExpired}
        back={(sent) => {
          if (sent || message.kind === 'thread') {
            setTab('Messages');
            setMessage({ kind: 'inbox' });
          } else setMessage(null);
        }}
      />
    );
  else if (id)
    content = (
      <>
        <ListingDetail
          key={id}
          id={id}
          offers={sellerOffers}
          ownerToken={tab === 'Listings' ? session?.token : undefined}
          token={session?.token}
          onExpired={sessionExpired}
          back={() => setId(null)}
          saved={saved.ids.includes(id)}
          own={owned.includes(id)}
          saving={saving}
          saveError={saved.error}
          toggle={() => saved.toggle(id)}
          contact={(listing, existing) => {
            if (!session) setGate('signIn');
            else setMessage(existing ? { kind: 'thread', conversation: existing } : { kind: 'new', listing });
          }}
        />
        {footer}
      </>
    );
  else if (tab === 'Listings' && session)
    content = (
      <MyListings
        key={session.token}
        defaultPickup={session.user.defaultPickup}
        offers={sellerOffers}
        token={session.token}
        displayName={session.user.displayName}
        avatarURL={session?.user.avatarURL}
        onBack={() => navigate('Browse')}
        onViewOwned={setId}
        onOpen={(listing) => {
          setTab('Browse');
          setId(listing.id);
        }}
        onSessionExpired={sessionExpired}
        footer={footer}
      />
    );
  else if (tab === 'Saved')
    content = (
      <>
        <SavedListings key={session?.token ?? 'guest'} device={device} account={session ? favorites : undefined} open={setId} />
        {footer}
      </>
    );
  else
    content = (
      <>
        <MarketFeed
          liveToday={liveToday}
          onLiveTodayChange={setLiveToday}
          token={session?.token}
          unreadCount={poll.counts?.total ?? 0}
          scan={() => setScanning(true)}
          openThread={(conversation) => {
            setTab('Messages');
            setMessage({ kind: 'thread', conversation });
          }}
          openRules={() => setRulesOpen(true)}
          query={query}
          setQuery={setQuery}
          filters={filters}
          setFilters={setFilters}
          sort={sort}
          setSort={setSort}
          open={setId}
          owned={owned}
          saving={saving}
          saved={saved.ids}
          toggle={saved.toggle}
          notice={saved.error}
          sessionNotice={sessionNotice}
          profile={() => navigate('Profile')}
          messages={() => navigate('Messages')}
          name={session?.user.displayName}
          avatarURL={session?.user.avatarURL}
          footer={footer}
        />
      </>
    );
  return (
    <SafeAreaView style={u.fill}>
      <StatusBar style="dark" />
      {content}
    </SafeAreaView>
  );
}
