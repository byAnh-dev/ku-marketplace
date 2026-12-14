/*
 * browse.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify feed controls and browse notifications.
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

// Exercise the production feed, inbox and request code. Only hosts and fetch are replaced.
async function mount(t, props, respond) {
  const requests = [];
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'expo-image': { Image: 'Image' },
      'react-native': {
        Platform: { OS: 'ios' }, StyleSheet: { create: value => value },
        ...Object.fromEntries(['View', 'Text', 'TextInput', 'Image', 'Modal', 'Pressable', 'ScrollView',
          'ActivityIndicator'].map(name => [name, name])),
      },
    },
    globals: {
      fetch: async (url, options) => {
        const { pathname, searchParams } = new URL(url);
        const route = pathname.replace('/api/v1/', '');
        requests.push({ route, searchParams, ...options });
        return respond?.(route, searchParams, options) ?? Response.json([]);
      },
    },
  });
  const { MarketFeed } = load(path.resolve(__dirname, '../src/MarketFeed.tsx'));
  const ui = createRoot({ textComponentTypes: ['Text'] });
  t.after(async () => { await React.act(async () => ui.unmount()); });
  let current = { filters: {}, query: '', saved: [], owned: [], sort: 'newest', ...props };
  const render = async changes => {
    current = { ...current, ...changes };
    await React.act(async () => ui.render(React.createElement(MarketFeed, current)));
  };
  await render();
  const all = type => ui.container.queryAll(node => node.type === type);
  const control = label => {
    const match = all('Pressable').find(node => node.props.accessibilityLabel === label);
    assert.ok(match, 'Missing ' + label);
    return match.props;
  };
  return {
    requests, render, control, all,
    text: () => all('Text').flatMap(node => node.children).join(' '),
    press: async label => { await React.act(async () => control(label).onPress()); },
  };
}

const thread = { id: 'a', listingTitle: 'Desk', latestAt: '2026-12-13T12:30:00Z', peerDisplayName: 'Jay' };
const summary = { total: 2, threads: [{ conversationId: 'a', unreadCount: 2 }, { conversationId: 'b', unreadCount: 0 }] };

test('only unread conversations appear, with the listing, time and a link to that chat', async t => {
  let opened;
  const ui = await mount(t, { token: 'A', unreadCount: 2, openThread: row => { opened = row; } }, route => {
    if (route === 'me/unread') return Response.json(summary);
    if (route === 'conversations') return Response.json([{ id: 'b', listingTitle: 'Read thread' }, thread]);
  });
  assert.match(ui.control('Open inbox').accessibilityHint, /2 unread/);
  assert.deepEqual(ui.requests.map(row => row.route), ['listings']);
  await ui.press('Open inbox');
  assert.doesNotMatch(ui.text(), /Read thread/);
  assert.match(ui.text(), /Desk.*2 unread messages.*:30/);
  for (const row of ui.requests.slice(1)) {
    assert.equal(row.headers.Authorization, 'Bearer A');
    assert.equal(row.method, 'GET');
  }
  const label = ui.all('Pressable').find(node => node.props.accessibilityLabel?.includes('about Desk')).props.accessibilityLabel;
  await ui.press(label);
  assert.equal(opened.id, thread.id);
  assert.doesNotMatch(ui.text(), /Notifications/);
});

test('a guest cannot see a stale badge or load private data and can reach sign-in', async t => {
  let signIn = false;
  const ui = await mount(t, { unreadCount: 8, messages: () => { signIn = true; } });
  assert.doesNotMatch(ui.text(), /8/);
  await ui.press('Open inbox');
  assert.match(ui.text(), /Sign in/);
  await ui.press('Sign in to view messages');
  assert.equal(signIn, true);
  assert.deepEqual(ui.requests.map(row => row.route), ['listings']);
});

test('a delayed response cannot expose the previous account’s conversations', async t => {
  const pending = Promise.withResolvers();
  const ui = await mount(t, { token: 'A', unreadCount: 2 }, (route, params, options) => {
    const first = options.headers.Authorization === 'Bearer A';
    if (route === 'me/unread') return Response.json(first ? summary : { total: 0, threads: [] });
    if (route === 'conversations' && first) return pending.promise;
  });
  await ui.press('Open inbox');
  await ui.render({ token: 'B', unreadCount: 0 });
  assert.equal(ui.requests.find(row => row.route === 'conversations').signal.aborted, true);
  await React.act(async () => pending.resolve(Response.json([thread])));
  assert.doesNotMatch(ui.text(), /Desk/);
  assert.match(ui.text(), /No unread messages/);
});

test('denied or mismatched inbox responses are retryable and never show a false empty state', async t => {
  let attempt = 0;
  const ui = await mount(t, { token: 'A' }, route => {
    if (route === 'me/unread') return Response.json(summary);
    if (route === 'conversations') return [
      Response.json({}, { status: 401 }), Response.json([]), Response.json([thread]),
    ][attempt++];
  });
  await ui.press('Open inbox');
  assert.match(ui.text(), /session has expired/);
  await ui.press('Retry notifications');
  assert.match(ui.text(), /inbox changed/);
  await ui.press('Retry notifications');
  assert.match(ui.text(), /Desk/);
});

const listings = [
  { id: '1', title: 'Lamp', category: 'Dorm' },
  { id: '2', title: 'Algebra', category: 'Textbooks' },
  { id: '3', title: 'Calculus', category: 'Textbooks' },
].map(item => ({ ...item, priceCents: 1000, photoURLs: [], condition: 'Good', pickupArea: 'Kansas Union' }));

test('Live Today resets pagination and keeps search, price sort and filters on the server', async t => {
  const ui = await mount(t, {
    query: 'book', filters: { condition: 'Good' }, sort: 'price_asc',
  }, () => Response.json(listings, { headers: { 'X-Has-More': 'true' } }));
  const current = () => Object.fromEntries(ui.requests.at(-1).searchParams);
  const params = { q: 'book', condition: 'Good', sort: 'price_asc', per: '20', page: '1' };
  assert.equal(ui.control('For You').accessibilityState.selected, true);
  await ui.press('Next page');
  assert.equal(current().page, '2');
  await ui.press('Live Today');
  assert.deepEqual(current(), { ...params, liveToday: 'true' });
  assert.equal(ui.control('Live Today').accessibilityState.selected, true);
  await ui.press('Next page');
  assert.deepEqual(current(), { ...params, liveToday: 'true', page: '2' });
  await ui.press('For You');
  assert.deepEqual(current(), params);
});

test('For You suggests saved categories only within the page and respects explicit sort choices', async t => {
  const ui = await mount(t, { setSort: () => {} }, () => Response.json(listings));
  const order = () => ui.all('Pressable').map(node => node.props.accessibilityLabel)
    .filter(label => listings.some(item => item.title === label));
  const newest = ['Lamp', 'Algebra', 'Calculus'];
  assert.deepEqual(order(), newest);
  await ui.render({ saved: ['missing'] });
  assert.deepEqual(order(), newest);
  await ui.render({ saved: ['3'] });
  assert.deepEqual(order(), ['Algebra', 'Calculus', 'Lamp']);
  assert.ok(ui.control('Unsave Calculus'));
  assert.equal(ui.requests.length, 1);
  await ui.press('Live Today');
  assert.deepEqual(order(), newest);
  await ui.press('For You');
  await ui.press('Sort');
  await ui.press('Newest');
  assert.deepEqual(order(), newest);
});

test('campus header retains account photo and invokes the scanner without changing the query', async t => {
  let scans = 0;
  const ui = await mount(t, {
    scan: () => { scans++; }, name: 'Jay', avatarURL: '/avatars/jay.jpg', query: 'cap',
  });
  assert.match(ui.text(), /Campus Pickup.*KU Lawrence Campus/);
  assert.ok(ui.all('Image').some(node => node.props.source?.uri?.endsWith('/avatars/jay.jpg')));
  await ui.press('Scan listing');
  assert.equal(scans, 1);
  assert.equal(ui.all('TextInput')[0].props.value, 'cap');
});

test('pickup can be applied, cancelled and removed without clearing other filters', async t => {
  let applied;
  const ui = await mount(t, {
    query: 'desk', filters: { condition: 'Good' }, sort: 'price_asc', setFilters: value => { applied = value; },
  }, () => Response.json([], { headers: { 'X-Has-More': 'true' } }));
  const params = () => Object.fromEntries(ui.requests.at(-1).searchParams);
  await ui.press('Next page');
  await ui.press('Filters');
  await ui.press('Watson Library');
  await ui.press('Close filters');
  assert.equal(applied, undefined);
  assert.equal(params().page, '2');
  await ui.press('Filters');
  assert.equal(ui.control('Any location').accessibilityState.selected, true);
  await ui.press('Watson Library');
  await ui.press('Apply filters');
  await ui.render({ filters: applied });
  const criteria = { q: 'desk', page: '1', per: '20', sort: 'price_asc', condition: 'Good' };
  assert.deepEqual(params(), { ...criteria, pickupArea: 'Watson Library' });
  await ui.press('Remove pickup filter');
  await ui.render({ filters: applied });
  assert.deepEqual(params(), criteria);
});
