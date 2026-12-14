/*
 * listing-sharing.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify listing URL construction and scan validation.
 * Inputs: Local fixtures and simulated client events.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Node.js test runner.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const React = require('react');
const { createRoot } = require('test-renderer');
const { createAppLoader } = require('./load-app.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

function app(OS, globals = {}) {
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      'expo-image': { Image: 'Image' },
      'react-native': {
        Platform: { OS }, StyleSheet: { create: styles => styles },
        ...Object.fromEntries(['View', 'Text', 'Image', 'Pressable', 'ScrollView', 'ActivityIndicator'].map(k => [k, k])),
      },
    },
    globals,
  });
  return name => load(path.resolve(__dirname, '../src/' + name + '.tsx'));
}

// Pair valid round trips with unrelated hosts to check the boundary for scanned links.
test('listing links round trip on web and native and cannot redirect or supply arbitrary paths', () => {
  const origin = 'https://market.test';
  const web = app('web', { window: { location: { origin, href: origin + '/?token=secret' } } })('ListingLinks');
  const native = app('ios')('ListingLinks');
  assert.equal(web.listingLink('desk-lamp'), origin + '/?listing=desk-lamp');
  assert.equal(native.listingLink('desk-lamp'), 'kumarketplace://listing/desk-lamp');
  assert.equal(web.listingFromLink(native.listingLink('desk-lamp')), 'desk-lamp');
  assert.equal(web.listingFromLink(' ' + web.listingLink('desk-lamp') + ' '), 'desk-lamp');
  for (const input of ['https://other.test/?listing=desk', 'javascript:alert(1)', origin + '/?listing=../auth',
    origin + '/?listing=%2f', 'kumarketplace://listing/', 'kumarketplace://listing/a?secret=1']) {
    assert.equal(web.listingFromLink(input), null);
  }
});

test('listing detail displays real discounts and feature tags and expands long copy', async t => {
  const listing = {id: 'lamp', title: 'Lamp', sellerDisplayName: 'Seller', priceCents: 2500, originalPriceCents: 5000,
    description: 'Adjustable lamp. '.repeat(20), featureTags: ['Dimmable'], condition: 'Good', category: 'Dorm', pickupArea: 'Campus'};
  const { ListingDetail, discountLabel } = app('ios', { fetch: async url =>
    url.endsWith('/lamp') ? Response.json(listing) : new Response(null, {status:404}) })('ListingDetail');
  assert.equal(discountLabel(1000, 1), '>99% off');
  assert.equal(discountLabel(1000, 0), '100% off');
  assert.equal(discountLabel(1000, 999), '<1% off');
  const ui = createRoot({textComponentTypes:['Text']});
  t.after(async () => { await React.act(async () => ui.unmount()); });
  await React.act(async () => ui.render(React.createElement(ListingDetail, {id:listing.id,offers:{rows:[]}})));
  const label = value => ui.container.queryAll(n => n.type === 'Text' && n.children.includes(value))[0];
  assert.ok(label('50% off') && label('Dimmable') && label('$50'));
  assert.equal(label(listing.description).props.numberOfLines, 4);
  const toggle = () => ui.container.queryAll(n => n.type === 'Pressable' && n.props.accessibilityState?.expanded !== undefined)[0];
  await React.act(async () => toggle().props.onPress());
  assert.equal(label(listing.description).props.numberOfLines, undefined);
  assert.ok(label('Show less'));
  await React.act(async () => toggle().props.onPress());
  assert.equal(label(listing.description).props.numberOfLines, 4);
});
