/*
 * meetup.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify pickup confirmation and review controls.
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
const { act } = React;
const { createRoot } = require('test-renderer');
const { createAppLoader } = require('./load-app.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;
const thread = { token: 'buyer-session', conversationId: 'desk', onExpired: assert.fail };
const meetup = { offerId: 'offer-1', isBuyer: true, confirmedByMe: false, confirmedByPeer: false };
const confirmed = { ...meetup, confirmedByMe: true, confirmedByPeer: true };
const endpoint = '/api/v1/conversations/desk/meetup';

function harness(t, name) {
  const requests = [];
  const replies = [];
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'expo-image': { Image: 'Image' },
      'react-native': {
        Platform: { OS: 'ios' }, StyleSheet: { create: value => value },
        ...Object.fromEntries(['View', 'Text', 'TextInput', 'Pressable', 'ActivityIndicator',
          'Modal', 'ScrollView'].map(host => [host, host])),
      },
    },
    globals: { fetch: async (url, init) => {
      requests.push(new Request(url, init));
      return replies.shift();
    } },
  });
  const Component = load(path.resolve(__dirname, '../src/' + name + '.tsx'))[name];
  const ui = createRoot({ textComponentTypes: ['Text'] });
  t.after(async () => { await act(async () => ui.unmount()); });
  const text = node => typeof node === 'object' ? node.children.map(text).join('') : String(node);
  const find = label => ui.container.queryAll(node => node.props?.accessibilityLabel === label)[0]?.props;
  return {
    requests, find,
    reply: (value, status = 200) => replies.push(Response.json(value, { status })),
    show: props => act(async () => { ui.render(props ? React.createElement(Component, props) : React.createElement(React.Fragment)); }),
    hasText: value => ui.container.queryAll(node => node.type === 'Text').some(node => text(node).includes(value)),
    async press(label) {
      const button = find(label);
      assert.ok(button && !button.disabled, 'Expected enabled ' + label);
      await act(async () => { await button.onPress(); });
    },
  };
}

test('buyer confirms the accepted offer, waits for the seller, and can publish only once across reloads', async t => {
  const h = harness(t, 'MeetupPanel');
  h.reply(meetup);
  await h.show(thread);
  assert.equal(h.find('Publish review'), undefined);
  h.reply({ ...meetup, confirmedByMe: true });
  await h.press('Confirm we met');
  assert.equal(h.find('Confirm we met'), undefined);
  assert.equal(h.find('Rate 4 stars'), undefined);
  h.reply(confirmed);
  await h.press('Refresh meetup');
  await h.press('Rate 4 stars');
  const comment = 'On time and helpful.';
  await act(async () => { h.find('Review (optional)').onChangeText(comment); });
  h.reply({ ...confirmed, rating: 4 });
  await h.press('Publish review');
  assert.equal(h.find('Publish review'), undefined);
  await h.show(null);
  h.reply({ ...confirmed, rating: 4 });
  await h.show(thread);
  assert.equal(h.find('Rate 4 stars'), undefined);
  assert.equal(h.find('Publish review'), undefined);
  assert.deepEqual(h.requests.map(req => [req.method, new URL(req.url).pathname]), [
    ['GET', endpoint], ['POST', endpoint + '/confirm'], ['GET', endpoint],
    ['POST', endpoint + '/review'], ['GET', endpoint],
  ]);
  for (const req of h.requests) assert.equal(req.headers.get('Authorization'), 'Bearer ' + thread.token);
  assert.deepEqual(await h.requests[1].json(), { offerId: meetup.offerId });
  assert.deepEqual(await h.requests[3].json(), { offerId: meetup.offerId, rating: 4, comment });
});

// Render the same deal from the seller side to verify that only the buyer gets a review form.
test('seller can confirm but cannot review, and a different ineligible thread hides meetup actions', async t => {
  const h = harness(t, 'MeetupPanel');
  const seller = { ...thread, token: 'seller-session' };
  h.reply({ ...meetup, isBuyer: false, confirmedByPeer: true });
  await h.show(seller);
  h.reply({ ...confirmed, isBuyer: false });
  await h.press('Confirm we met');
  assert.equal(h.find('Rate 4 stars'), undefined);
  assert.equal(h.find('Publish review'), undefined);
  h.reply({}, 404);
  await h.show({ ...seller, conversationId: 'ineligible' });
  assert.equal(new URL(h.requests.at(-1).url).pathname, '/api/v1/conversations/ineligible/meetup');
  for (const label of ['Confirm we met', 'Refresh meetup', 'Publish review']) assert.equal(h.find(label), undefined);
});

test('revoked session during confirmation invokes the session expiry handler', async t => {
  const h = harness(t, 'MeetupPanel');
  let expired = 0;
  h.reply(meetup);
  await h.show({ ...thread, onExpired: () => expired++ });
  h.reply({}, 401);
  await h.press('Confirm we met');
  assert.equal(expired, 1);
  assert.equal(h.find('Publish review'), undefined);
});

test('public reviews show real seller totals and clear the previous seller when a listing has no reviews', async t => {
  const h = harness(t, 'SellerReviews');
  const comment = 'Helpful with pickup.';
  h.reply({ confirmedMeetups: 2, reviewCount: 2, averageRating: 4.5, reviews: [{ rating: 4, comment }, { rating: 5 }] });
  await h.show({ listingId: 'desk' });
  assert.ok(h.hasText('2 confirmed meetups'));
  assert.ok(h.hasText(comment));
  assert.ok(h.hasText('4.5'));
  h.reply({ confirmedMeetups: 1, reviewCount: 0, reviews: [] });
  await h.show({ listingId: 'chair' });
  assert.ok(h.hasText('1 confirmed meetup'));
  assert.ok(h.hasText('No reviews yet'));
  assert.ok(!h.hasText(comment));
  assert.deepEqual(h.requests.map(req => new URL(req.url).pathname), [
    '/api/v1/listings/desk/seller-reviews', '/api/v1/listings/chair/seller-reviews',
  ]);
  for (const req of h.requests) assert.equal(req.headers.has('Authorization'), false);
});

test('invalid review data cannot render misleading stars and a retry can recover', async t => {
  const h = harness(t, 'SellerReviews');
  h.reply({ confirmedMeetups: 1, reviewCount: 1, averageRating: 5, reviews: [{ rating: 6 }] });
  await h.show({ listingId: 'desk' });
  assert.ok(h.hasText('Reviews unavailable'));
  h.reply({ confirmedMeetups: 0, reviewCount: 0, reviews: [] });
  await h.press('Retry seller reviews');
  assert.ok(h.hasText('No reviews yet'));
  assert.ok(h.hasText('0 confirmed meetups'));
});
