/*
 * conversation-avatar.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify portrait refresh in the inbox and thread.
 * Inputs: Local fixtures and simulated client events.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Node.js test runner.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const React = require('react');
const { createRoot } = require('test-renderer');
const { createAppLoader } = require('./load-app.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

const conversation = {
  id: 'thread', listingId: 'desk', listingTitle: 'Desk', listingStatus: 'active',
  peerDisplayName: 'Kai Brown', peerAvatarURL: '/avatars/kai.jpg',
  thumbnail: '/photos/desk.jpg', canMessage: true, blockedByMe: false,
};

function harness(t, fetch) {
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      expo: { uuid: { v4: require('node:crypto').randomUUID } },
      'expo-image': { Image: 'ListingImage' },
      'react-native': {
        Platform: { OS: 'ios' }, StyleSheet: { create: value => value },
        AppState: { currentState: 'active' },
        ...Object.fromEntries(['View', 'Text', 'Image', 'Modal', 'Pressable', 'ScrollView',
          'ActivityIndicator', 'KeyboardAvoidingView', 'TextInput'].map(name => [name, name])),
        FlatList: ({ data, renderItem }) => data.map((item, index) =>
          React.createElement(React.Fragment, { key: index }, renderItem({ item, index }))),
      },
    },
    globals: { fetch },
  });
  const screens = load(path.resolve(__dirname, '../src/MessageScreens.tsx'));
  const ui = createRoot({ textComponentTypes: ['Text'] });
  t.after(async () => { await React.act(async () => ui.unmount()); });
  const session = { token: 'token', user: { id: 'me', avatarURL: '/avatars/me.jpg' } };
  const noop = () => {};
  const render = (screen, tick = 0) => React.act(async () => {
    ui.render(React.createElement(screen ? screens.ThreadScreen : screens.InboxScreen, {
      screen, session, onExpired: noop, back: noop, open: noop,
      poll: { tick, active: true, refresh: noop, queueReads: noop },
    }));
  });
  const nodes = type => ui.container.queryAll(node => node.type === type);
  const images = type => nodes(type).map(node => node.props.source?.uri).filter(Boolean);
  const text = value => nodes('Text').some(node => node.children.includes(value));
  return { render, nodes, images, text };
}

test('inbox keeps the item thumbnail alongside the peer photo and falls back to initials', async t => {
  const ui = harness(t, async () => Response.json([
    conversation, { ...conversation, id: 'other', peerDisplayName: 'Sam Lee', peerAvatarURL: undefined },
  ]));
  await ui.render();
  assert.deepEqual(ui.images('Image'), ['http://marketplace.test:8080/avatars/kai.jpg']);
  assert.ok(ui.images('ListingImage').includes('http://marketplace.test:8080/photos/desk.jpg'));
  assert.ok(ui.text('SL'));
  await React.act(async () => ui.nodes('Image')[0].props.onError());
  assert.ok(ui.text('KB'));
});

test('new conversation uses the seller profile before any message is sent', async t => {
  const ui = harness(t, async () => assert.fail('New threads have no history yet'));
  await ui.render({ kind: 'new', listing: {
    id: 'desk', title: 'Desk', sellerDisplayName: 'Kai Brown',
    sellerAvatarURL: '/avatars/kai.jpg', photoURLs: ['/photos/desk.jpg'],
  } });
  assert.deepEqual(ui.images('Image'), ['http://marketplace.test:8080/avatars/kai.jpg']);
  assert.ok(ui.text('Kai Brown'));
  assert.equal(ui.text('Met in person?'), false);
});

// Simulate a profile change without a new message to exercise metadata-only polling.
test('empty history polls update the peer profile and honor meetup eligibility', async t => {
  const page = { ...conversation, offers: [], items: [], hasOlder: false, hasNewer: false };
  const requests = [];
  const ui = harness(t, async url => {
    const path = new URL(url).pathname;
    requests.push(path);
    return Response.json(path.endsWith('/meetup') ?
      { offerId: 'accepted', isBuyer: true, confirmedByMe: false, confirmedByPeer: false } : page);
  });
  const screen = { kind: 'thread', conversation };
  await ui.render(screen);
  assert.deepEqual(ui.images('Image'), ['http://marketplace.test:8080/avatars/kai.jpg']);
  assert.deepEqual(requests, ['/api/v1/conversations/thread/messages']);
  page.peerAvatarURL = '/avatars/changed.jpg';
  page.listingStatus = 'reserved';
  await ui.render(screen, 1);
  assert.deepEqual(ui.images('Image'), ['http://marketplace.test:8080/avatars/changed.jpg']);
  assert.ok(requests.includes('/api/v1/conversations/thread/meetup'));
  assert.ok(ui.text('Met in person?'));
  delete page.peerAvatarURL;
  page.peerDisplayName = 'Alex Smith';
  page.listingStatus = 'sold';
  page.canMessage = false;
  await ui.render(screen, 2);
  assert.deepEqual(ui.images('Image'), []);
  assert.ok(ui.text('AS') && ui.text('Alex Smith'));
  assert.ok(ui.text('Met in person?'));
  page.blockedByMe = true;
  await ui.render(screen, 3);
  assert.equal(ui.text('Met in person?'), false);
});
