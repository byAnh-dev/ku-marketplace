import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { ListingFilters, ListingSort } from './src/api';
import { AuthScreen } from './src/AuthScreen';
import { logout, restoreSession, Session } from './src/auth';
import { RulesScreen } from './src/RulesScreen';
import { MyListings } from './src/MyListings';
import { InboxScreen, ThreadScreen, useMessageRefresh, type MessageScreen } from './src/MessageScreens';
import { MarketplaceStateScreen } from './src/MarketplaceStateScreen';
import { Action, Icon, TabBar, type Tab, u } from './src/MarketUI';
import { MarketFeed } from './src/MarketFeed';
import { ListingDetail } from './src/ListingDetail';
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
  const [tab, setTab] = useState<Tab>('Browse'),
    [id, setId] = useState<string | null>(null),
    [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ListingFilters>({}),
    [sort, setSort] = useState<ListingSort>('newest');
  const [authOpen, setAuthOpen] = useState(false),
    [gate, setGate] = useState<'expired' | 'signIn' | null>(null);
  const [session, setSession] = useState<Session | null>(null),
    [message, setMessage] = useState<MessageScreen | null>(null);
  const [restoring, setRestoring] = useState(true),
    [attempt, retry] = useState(0),
    [restoreError, setRestoreError] = useState('');
  const [authError, setAuthError] = useState(''),
    [signingOut, setSigningOut] = useState(false);
  const device = useDeviceSaves(session?.user.id);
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
  const sessionExpired = useCallback(() => {
    setSession(null);
    setMessage(null);
    setTab('Browse');
    setRulesOpen(false);
    setId(null);
    setGate('expired');
  }, []);
  const favorites = useFavorites(session?.token, tab === 'Saved' && !id, tab === 'Listings', sessionExpired);
  const saved = session ? favorites : device;
  const owned = session ? favorites.owned : [];
  const saving = !!session && (favorites.busy || !favorites.items);
  const poll = useMessageRefresh(session, sessionExpired);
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
      else setAuthOpen(true);
      return;
    }
    setId(null);
    setTab(next);
    setMessage(next === 'Messages' ? { kind: 'inbox' } : null);
  }
  const footer = (
    <TabBar active={message ? 'Messages' : tab} change={navigate} unread={poll.counts?.total || 0} guest={!session} />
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
  if (authOpen)
    return (
      <>
        <StatusBar style="dark" />
        <AuthScreen
          onBack={() => setAuthOpen(false)}
          onLogin={(value) => {
            setSession(value);
            setAuthError('');
            setAuthOpen(false);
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
            setAuthOpen(true);
          }}
        />
      </SafeAreaView>
    );
  let content;
  if (rulesOpen) content = <RulesScreen onBack={() => setRulesOpen(false)} />;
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
          id={id}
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
        token={session.token}
        displayName={session.user.displayName}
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
  else if (tab === 'Profile' && session)
    content = (
      <>
        <ScrollView contentContainerStyle={u.page}>
          <Text accessibilityRole="header" style={u.heading}>
            Profile
          </Text>
          <View style={u.card}>
            <Icon name="Profile" size={32} />
            <Text style={u.title}>{'Signed in as ' + session.user.displayName}</Text>
            <Text style={u.body}>{session.user.email}</Text>
            <Text style={u.small}>Verified KU student</Text>
          </View>
          <Action label="Log out" disabled={signingOut} onPress={signOut} />
          {!!authError && (
            <Text accessibilityRole="alert" style={u.error}>
              {authError}
            </Text>
          )}
        </ScrollView>
        {footer}
      </>
    );
  else
    content = (
      <>
        <MarketFeed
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
