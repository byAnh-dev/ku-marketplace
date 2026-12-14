/*
 * listing-extras-api.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify serialization of optional prices and tags.
 * Inputs: Local fixtures and simulated client events.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Node.js test runner.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { createAppLoader } = require('./load-app.cjs');

function loadAPI(requests) {
  const load = createAppLoader({
    modules: { 'react-native': { Platform: { OS: 'web' } } },
    globals: {
      FormData,
      fetch: async (url, options) => {
        requests.push({ url: new URL(url), ...options });
        return Response.json([]);
      },
    },
  });
  return load(path.resolve(__dirname, '../src/api.ts'));
}

test('search opts into Live Today without changing ordinary searches', async () => {
  const requests = [];
  const { search } = loadAPI(requests);
  const signal = new AbortController().signal;
  const args = ['A&B', 2, { category: 'Books' }, 'price_asc', signal];
  await search(...args);
  await search(...args, false);
  await search(...args, true);
  const original = '?q=A%26B&page=2&per=20&sort=price_asc&category=Books';
  assert.deepEqual(requests.map(r => r.url.search), [original, original, original + '&liveToday=true']);
  assert.ok(requests.every(r => r.signal === signal));
});

// Compare both encodings so attaching a photo cannot silently drop discounts or tags.
test('JSON and multipart publish include extras, while edits distinguish omission and clearing', async () => {
  const requests = [];
  const { createListing, editListing } = loadAPI(requests);
  const draft = { title: 'Desk', description: 'Oak', priceCents: 1200,
    category: 'Furniture', condition: 'Good', pickupArea: 'Kansas Union' };
  const extras = { ...draft, originalPriceCents: 2000, featureTags: ['Solid wood'] };
  const cleared = { ...draft, originalPriceCents: null, featureTags: [] };
  await createListing(extras, 'token');
  await createListing(extras, 'token', [new Blob(['photo'])]);
  await editListing('desk', draft, 'initial', 'token');
  await editListing('desk', cleared, 'next', 'token');
  assert.deepEqual(JSON.parse(requests[0].body), extras);
  assert.deepEqual(JSON.parse(requests[1].body.get('listing')), extras);
  assert.deepEqual(JSON.parse(requests[2].body), draft);
  assert.deepEqual(JSON.parse(requests[3].body), cleared);
  assert.equal(requests[3].headers['If-Match'], 'next');
});
