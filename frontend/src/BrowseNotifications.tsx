/*
 * BrowseNotifications.tsx | KU Marketplace | EECS 581
 * Purpose: Match unread counts to conversations.
 * Inputs: Session and unread thread summaries.
 * Outputs: Selectable alerts on Browse.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: TypeScript and the Expo project.
 */

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ApiError } from './api';
import { inbox, type Conversation } from './messaging';
import { fetchUnread } from './unread';
import { Action, Icon, u } from './MarketUI';

type Notification = { conversation: Conversation; count: number };

function messageTime(iso?: string) {
  const date = iso && new Date(iso);
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';
}

export function BrowseNotifications({ token, open }: { token: string; open: (thread: Conversation) => void }) {
  const [rows, setRows] = useState<Notification[]>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setError('');
    Promise.all([inbox(token, request.signal), fetchUnread(token, request.signal)])
      .then(([threads, unread]) => {
        if (request.signal.aborted) return;
        const counts = new Map(unread.threads.map(row => [row.conversationId, row.unreadCount]));
        const notifications = threads.flatMap(conversation => {
          const count = counts.get(conversation.id);
          return count && Number.isSafeInteger(count) && count > 0 ? [{ conversation, count }] : [];
        });
        // A conversation can disappear between the two reads.
        if (!notifications.length && unread.total > 0) setError('Your inbox changed. Refresh notifications.');
        else setRows(notifications);
      })
      .catch(cause => {
        if (!request.signal.aborted) setError(cause instanceof ApiError && cause.status === 401
          ? 'Your session has expired. Please log in again.'
          : 'Could not load notifications.');
      });
    return () => request.abort();
  }, [token, attempt]);

  if (error) return <>
    <Text accessibilityRole="alert" style={u.error}>{error}</Text>
    <Action label="Retry notifications" onPress={() => retry(value => value + 1)} />
  </>;
  if (!rows) return <ActivityIndicator accessibilityLabel="Loading notifications" />;
  if (!rows.length) return <Text style={u.body}>No unread messages.</Text>;
  return <>{rows.map(({ conversation, count }) => {
    const time = messageTime(conversation.latestAt);
    const summary = count + ' unread ' + (count === 1 ? 'message' : 'messages');
    return (
      <Pressable key={conversation.id} accessibilityRole="button" onPress={() => open(conversation)}
        accessibilityLabel={[`${summary} about ${conversation.listingTitle}`, conversation.peerDisplayName, time].filter(Boolean).join(', ')}
        style={[u.card, u.row]}>
        <Icon name="Messages" size={20} />
        <View style={{ flex: 1 }}>
          <Text style={u.label} numberOfLines={2}>{conversation.listingTitle}</Text>
          <Text style={u.small}>{conversation.peerDisplayName} · {summary}</Text>
          {!!time && <Text style={u.small}>{time}</Text>}
        </View>
      </Pressable>
    );
  })}</>;
}
