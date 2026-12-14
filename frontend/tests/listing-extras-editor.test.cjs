/*
 * listing-extras-editor.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify editing and clearing listing metadata.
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

const listing = {
  id: 'desk', title: 'Desk', description: 'Oak desk', priceCents: 2500, category: 'Furniture',
  condition: 'Good', pickupArea: 'Watson Library', photoURLs: [], sellerDisplayName: 'Seller',
};

async function editor(t, extras) {
  const owned = { listing: { ...listing, ...extras }, revision: 'r1', status: 'active' };
  const writes = [];
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      'expo-image': { Image: 'Image' }, 'expo-file-system': {}, 'expo-image-picker': {},
      '@expo-google-fonts/plus-jakarta-sans': { useFonts: () => [true] },
      'react-native': {
        Platform: { OS: 'ios' }, StyleSheet: { create: value => value },
        ...Object.fromEntries(['View', 'Text', 'TextInput', 'Image', 'Pressable', 'Button', 'ScrollView',
          'Modal', 'ActivityIndicator'].map(name => [name, name])),
      },
    },
    globals: {
      fetch: async (url, request) => {
        const route = new URL(url).pathname;
        if (route === '/api/v1/me/listings') return Response.json(extras ? [owned] : []);
        if (route === '/api/v1/me/listings/desk') return Response.json(owned);
        writes.push({ route, method: request.method, draft: JSON.parse(request.body) });
        return Response.json(extras ? owned : listing);
      },
    },
  });
  const { MyListings } = load(path.resolve(__dirname, '../src/MyListings.tsx'));
  const ui = createRoot({ textComponentTypes: ['Text'] });
  t.after(async () => React.act(async () => ui.unmount()));
  await React.act(async () => {
    ui.render(React.createElement(MyListings, {
      displayName: 'Seller', token: 'test', offers: { rows: [] }, footer: React.createElement('View'),
      onOpen: () => {},
    }));
  });
  const control = label => ui.container.queryAll(node => node.props.accessibilityLabel === label)[0].props;
  const fill = (label, text) => React.act(async () => control(label).onChangeText(text));
  const press = label => React.act(async () => {
    assert.ok(!control(label).disabled);
    control(label).onPress();
  });
  await press(extras ? 'Edit Desk' : 'Create listing');
  if (!extras) {
    await fill('Title', listing.title);
    await fill('Description', listing.description);
    await fill('Price in dollars', '25');
    await fill('Category', listing.category);
  }
  return { control, fill, press, writes };
}

test('publish rejects invalid extras, converts dollars to cents and deduplicates trimmed tags', async t => {
  const { fill, press, writes } = await editor(t);
  for (const invalid of ['24.99', '25.003', '100000.01', 'invalid']) {
    await fill('Original price ($)', invalid);
    await press('Publish listing');
    assert.equal(writes.length, 0);
  }
  await fill('Original price ($)', '39.09');
  for (const invalid of ['1,2,3,4,5,6,7', 'x'.repeat(33)]) {
    await fill('Feature tags', invalid);
    await press('Publish listing');
    assert.equal(writes.length, 0);
  }
  await fill('Feature tags', ' Solid oak, , Folding , solid OAK,');
  await press('Publish listing');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, 'POST');
  assert.equal(writes[0].route, '/api/v1/listings');
  assert.equal(writes[0].draft.originalPriceCents, 3909);
  assert.deepEqual(writes[0].draft.featureTags, ['Solid oak', 'Folding']);
});

test('publishing without optional fields keeps the original request shape', async t => {
  const { press, writes } = await editor(t);
  await press('Publish listing');
  assert.ok(!('originalPriceCents' in writes[0].draft));
  assert.ok(!('featureTags' in writes[0].draft));
});

test('edit validates a changed asking price and can explicitly clear both saved fields', async t => {
  const { control, fill, press, writes } = await editor(t, { originalPriceCents: 3005, featureTags: ['Oak', 'Wide'] });
  assert.equal(control('Original price ($)').value, '30.05');
  assert.equal(control('Feature tags').value, 'Oak, Wide');
  await fill('Price in dollars', '30.06');
  assert.equal(control('Save changes').disabled, true);
  await fill('Original price ($)', '');
  await fill('Feature tags', '');
  await press('Save changes');
  assert.equal(writes[0].method, 'PATCH');
  assert.equal(writes[0].route, '/api/v1/listings/desk');
  assert.equal(writes[0].draft.originalPriceCents, null);
  assert.deepEqual(writes[0].draft.featureTags, []);
});

// Preserve the wire distinction between untouched optional fields and explicit removal.
test('an unrelated edit omits absent prices and leaves stored tags intact', async t => {
  const { fill, press, writes } = await editor(t, { featureTags: ['Red, white and blue'] });
  await fill('Title', 'New title');
  await press('Save changes');
  assert.ok(!('originalPriceCents' in writes[0].draft));
  assert.ok(!('featureTags' in writes[0].draft));
});

test('legacy listings accept equal original prices and new tags', async t => {
  const { fill, press, writes } = await editor(t, {});
  await fill('Original price ($)', '25.00');
  await fill('Feature tags', 'Wide');
  await press('Save changes');
  assert.equal(writes[0].draft.originalPriceCents, 2500);
  assert.deepEqual(writes[0].draft.featureTags, ['Wide']);
});
