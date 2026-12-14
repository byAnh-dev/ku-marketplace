/*
 * listing-avatar.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify seller portrait rendering on listing details.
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

// Render through the listing detail screen to cover the handoff from the API to the avatar control.
test('listing detail shows the seller portrait or initials for guests and owners', async t => {
  const listing = {
    id: 'desk', title: 'Desk', description: 'Oak desk', priceCents: 2000,
    category: 'Furniture', condition: 'Good', pickupArea: 'Campus', photoURLs: [],
    sellerDisplayName: 'Maya Tran', sellerAvatarURL: '/avatars/maya.jpg',
  };
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      'expo-image': { Image: 'Image' },
      'react-native': {
        Platform: { OS: 'ios' }, StyleSheet: { create: value => value },
        ...Object.fromEntries(['View', 'Text', 'Image', 'Modal', 'Pressable', 'ScrollView',
          'ActivityIndicator'].map(name => [name, name])),
      },
    },
    globals: {
      fetch: async url => {
        switch (new URL(url).pathname) {
          case '/api/v1/listings/desk': return Response.json(listing);
          case '/api/v1/me/listings/desk': return Response.json({ listing, status: 'active', revision: '1' });
          case '/api/v1/listings/seed':
            return Response.json({ ...listing, id: 'seed', sellerDisplayName: 'Sam Lee', sellerAvatarURL: undefined });
          default: throw new Error('Unexpected URL ' + url);
        }
      },
    },
  });
  const { ListingDetail } = load(path.resolve(__dirname, '../src/ListingDetail.tsx'));
  const ui = createRoot({ textComponentTypes: ['Text'] });
  t.after(async () => { await React.act(async () => ui.unmount()); });
  const show = (id, ownerToken) => React.act(async () => {
    ui.render(React.createElement(ListingDetail, { id, ownerToken, own: !!ownerToken, offers: { rows: [] } }));
  });
  const portrait = () => ui.container.queryAll(node => node.type === 'Image' && node.props.source?.uri)[0];
  const hasText = value => ui.container.queryAll(node => node.type === 'Text' && node.children.includes(value)).length > 0;

  await show('desk');
  assert.ok(hasText('Maya Tran'));
  assert.ok(hasText('Log in to message seller'));
  assert.equal(portrait().props.source.uri, 'http://marketplace.test:8080/avatars/maya.jpg');
  await React.act(async () => portrait().props.onError());
  assert.ok(hasText('MT'));
  assert.equal(portrait(), undefined);

  await show('seed');
  assert.ok(hasText('Sam Lee') && hasText('SL'));
  assert.equal(portrait(), undefined);

  await show('desk', 'owner-token');
  assert.ok(hasText('Maya Tran'));
  assert.equal(portrait().props.source.uri, 'http://marketplace.test:8080/avatars/maya.jpg');
  assert.equal(hasText('Log in to message seller'), false);
});
