/*
 * sellerIdentity.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify seller summary validation and display.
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
const { act } = React;
const { createRoot } = require('test-renderer');
const { createAppLoader } = require('./load-app.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

function harness(t, fetch) {
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      'expo-image': { Image: 'Image' }, 'expo-image-picker': {},
      'react-native': {
        Platform: { OS: 'web' }, StyleSheet: { create: styles => styles },
        Pressable: 'Pressable', View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
      },
    },
    globals: { fetch, FormData },
  });
  const ui = createRoot({ textComponentTypes: ['Text'] });
  t.after(async () => { await act(async () => { ui.unmount(); }); });
  const text = node => typeof node === 'object' ? (node.children ?? []).map(text).join('') : String(node);
  function control(type, label) {
    const matches = ui.container.queryAll(node => node.type === type && node.props.accessibilityLabel === label);
    assert.equal(matches.length, 1, label);
    return matches[0].props;
  }
  return {
    render: (name, props) => act(async () => {
      const component = load(path.resolve(__dirname, '../src/' + name + '.tsx'))[name];
      ui.render(React.createElement(component, props));
    }),
    text: () => ui.container.queryAll(node => node.type === 'Text').map(text).join(' '),
    press: label => act(async () => { await control('Pressable', label).onPress(); }),
    type: (label, value) => act(async () => { control('TextInput', label).onChangeText(value); }),
    value: label => control('TextInput', label).value,
  };
}

// Change the listing while the first request is outstanding to exercise stale-response handling.
test('listing identity ignores stale responses, private fields and invalid stats', async t => {
  let resolve;
  const old = new Promise(done => { resolve = done; });
  const requests = [];
  const h = harness(t, async (url, init) => {
    requests.push([new URL(url).pathname, init]);
    if (url.includes('/previous/')) return old;
    if (url.includes('/invalid/')) return Response.json({ verifiedKUEmail: true, responseRate: 130 });
    if (url.includes('/empty/')) return Response.json({ verifiedKUEmail: false });
    if (url.includes('/waiting/')) return Response.json({ verifiedKUEmail: false, responseRate: 0 });
    return Response.json({ verifiedKUEmail: true, school: 'Engineering', expectedGraduationYear: '2099',
      joinedMonth: '2025-01', responseRate: 200 / 3, averageResponseSeconds: 120,
      gender: 'Private', major: 'Private', email: 'private@ku.edu', classYear: 'Junior' });
  });
  await h.render('SellerIdentity', { listingId: 'previous' });
  await h.render('SellerIdentity', { listingId: 'current' });
  assert.equal(requests[0][1].signal.aborted, true);
  assert.equal(requests[1][0], '/api/v1/listings/current/seller-identity');
  assert.equal(new Headers(requests[1][1].headers).has('Authorization'), false);
  await act(async () => { resolve(Response.json({ verifiedKUEmail: false, school: 'Old school' })); });
  assert.match(h.text(), /Verified KU email.*Jan 2025.*Engineering.*2099.*67%.*2 min/);
  assert.doesNotMatch(h.text(), /private|Junior|Old school|verified KU student/i);
  await h.render('SellerIdentity', { listingId: 'waiting' });
  assert.match(h.text(), /0%.*No replies yet/);
  await h.render('SellerIdentity', { listingId: 'empty' });
  assert.match(h.text(), /first buyer inquiry/);
  assert.doesNotMatch(h.text(), /Joined|Verified|Engineering|0%/);
  await h.render('SellerIdentity', { listingId: 'invalid' });
  assert.match(h.text(), /unavailable/);
  assert.doesNotMatch(h.text(), /Verified|130%/);
});

test('setup and editor validate, save, prefill and clear public fields separately from private details', async t => {
  const forms = [];
  let user = { displayName: 'My Profile', id: 'me', email: 'me@ku.edu', major: 'Private', verified: true, needsProfileSetup: true };
  let ownerHeader;
  const h = harness(t, async (url, init) => {
    if (url.endsWith('/me/listings')) return Response.json([]);
    if (url.endsWith('/me/seller-identity')) {
      ownerHeader = new Headers(init.headers).get('Authorization');
      return Response.json({ verifiedKUEmail: true, school: user.school, expectedGraduationYear: user.expectedGraduationYear,
        responseRate: 50, averageResponseSeconds: 300 });
    }
    forms.push(Object.fromEntries(init.body));
    const reply = { ...user, ...forms.at(-1), needsProfileSetup: false };
    for (const key of Object.keys(reply)) if (reply[key] === '') delete reply[key];
    return Response.json(reply);
  });
  const render = () => h.render('ProfileScreen', { session: { user, token: 'mine' }, onSaved: updated => { user = updated; } });
  await render();
  assert.match(h.text(), /Public listing details.*optional.*Anyone/);
  assert.equal(h.value('School'), '');
  await h.type('School', '  Engineering  ');
  await h.type('Expected graduation year', '20xx');
  await h.press('Save');
  assert.equal(forms.length, 0);
  assert.match(h.text(), /four digits/);
  await h.type('Expected graduation year', '2099');
  await h.press('Save');
  assert.equal(forms[0].school, 'Engineering');
  assert.equal(forms[0].expectedGraduationYear, '2099');
  await render();
  assert.equal(ownerHeader, 'Bearer mine');
  assert.match(h.text(), /Public seller profile.*Engineering.*2099.*50%.*5 min.*Student details.*Private/);
  await h.press('Edit Profile');
  assert.equal(h.value('School'), 'Engineering');
  assert.equal(h.value('Expected graduation year'), '2099');
  await h.type('School', '');
  await h.type('Expected graduation year', '');
  await h.press('Save');
  assert.equal(forms[1].school, '');
  assert.equal(forms[1].expectedGraduationYear, '');
  assert.equal(forms[1].major, 'Private');
  assert.equal(user.school, undefined);
  assert.equal(user.expectedGraduationYear, undefined);
});
