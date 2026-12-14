/*
 * profile.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify account switching, profile editing and private preferences.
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
const token = 'T'.repeat(72);
const user = { id: 'student-1', displayName: 'Test Student', email: 'student@ku.edu', verified: true };
const avatarURL = '/avatars/photo.png';
const authPath = path.resolve(__dirname, '../src/auth.ts');

test('web uploads one file, keeps or removes it explicitly, and accepts only verified profile replies', async () => {
  const requests = [];
  let reply = { ...user, avatarURL, needsProfileSetup: false };
  const load = createAppLoader({
    modules: { 'react-native': { Platform: { OS: 'web' } } },
    globals: { FormData, File, fetch: async (url, init) => {
      requests.push(new Request(url, init));
      return Response.json(reply);
    } },
  });
  const { updateProfile } = load(authPath);
  const file = new File(['photo bytes'], 'portrait.png', { type: 'image/png' });
  const saved = await updateProfile(token, ' Test Student ', { uri: 'blob:preview', file });
  assert.deepEqual({ ...saved }, reply);
  const req = requests[0];
  assert.equal(req.url, 'http://marketplace.test:8080/api/v1/auth/profile');
  assert.equal(req.method, 'POST');
  assert.equal(req.headers.get('Authorization'), 'Bearer ' + token);
  assert.match(req.headers.get('Content-Type'), /^multipart\/form-data; boundary=/);
  const form = await req.formData();
  assert.deepEqual([...form.keys()].sort(), ['avatar', 'displayName']);
  assert.equal(form.get('displayName'), user.displayName);
  assert.equal(form.get('avatar').type, 'image/png');
  assert.equal(await form.get('avatar').text(), 'photo bytes');

  await updateProfile(token, user.displayName);
  assert.deepEqual([...(await requests[1].formData())], [['displayName', user.displayName]]);
  reply = user;
  const removed = await updateProfile(token, user.displayName, null);
  assert.equal(removed.needsProfileSetup, false);
  assert.deepEqual(Object.fromEntries(await requests[2].formData()), { displayName: user.displayName, removeAvatar: 'true' });
  for (const patch of [{ verified: false }, { avatarURL: 42 }, { needsProfileSetup: 'false' },
    { major: 23 }, { classYear: 'invalid' }, { gender: false }]) {
    reply = { ...user, ...patch };
    await assert.rejects(updateProfile(token, user.displayName), /invalid user/i);
  }
  const accented = 'e\u0301';
  reply = { ...user, displayName: accented.repeat(80) };
  await updateProfile(token, reply.displayName);
  assert.equal((await requests.at(-1).formData()).get('displayName'), reply.displayName);
  const before = requests.length;
  for (const name of [' x ', accented, 'a'.repeat(81)]) await assert.rejects(updateProfile(token, name));
  assert.equal(requests.length, before);
});

// Exercise the real app and Expo's native multipart encoder. Substitute only
// device APIs, host elements, and the HTTP boundary.
async function openProfile(t, account, listings = []) {
  const requests = [];
  const replies = [];
  let login = { token, user: account };
  const asset = { uri: 'file:///portrait.png', fileName: 'portrait.png', mimeType: 'image/png', fileSize: 5 };
  const hosts = ['ActivityIndicator', 'Button', 'FlatList', 'Image', 'KeyboardAvoidingView', 'Modal',
    'Pressable', 'SafeAreaView', 'ScrollView', 'Text', 'TextInput', 'View'];
  const load = createAppLoader({
    modules: {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      'react-native': {
        ...Object.fromEntries(hosts.map(name => [name, name])),
        Platform: { OS: 'ios' }, StyleSheet: { create: value => value },
        useWindowDimensions: () => ({ width: 402, height: 874 }),
        AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      },
      expo: { uuid: { v4: require('node:crypto').randomUUID } },
      'expo-status-bar': { StatusBar: 'StatusBar' }, 'expo-image': { Image: 'Image' },
      '@expo-google-fonts/plus-jakarta-sans': { useFonts: () => [true] },
      'expo-secure-store': { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} },
      'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: false, assets: [asset] }) },
      'expo-file-system': { File: class {
        constructor(uri) { this.name = new URL(uri).pathname.split('/').at(-1); this.type = 'image/png'; }
        async bytes() { return new TextEncoder().encode('photo'); }
      } },
    },
    globals: {
      setInterval, clearInterval, Blob, TextEncoder,
      FormData: class {
        parts = [];
        append(key, value) { this.parts.push([key, value]); }
        entries() { return this.parts.values(); }
      },
      fetch: async (url, init) => {
        const route = new URL(url).pathname;
        if (route === '/api/v1/auth/profile' || route.startsWith('/api/v1/me/blocks')) {
          requests.push(init);
          return replies.shift();
        }
        if (route === '/api/v1/auth/logout') return new Response(null, { status: 204 });
        const data = {
          '/api/v1/auth/login': login,
          '/api/v1/listings': [], '/api/v1/me/listings': listings,
          '/api/v1/me/offers': { sent: [], received: [] },
          '/api/v1/me/unread': { total: 0, threads: [] },
          '/api/v1/me/favorites': { items: [], ownedListingIDs: [] },
        };
        return Response.json(data[route]);
      },
    },
  });
  const App = load(path.resolve(__dirname, '../App.tsx')).default;
  const ui = createRoot({ textComponentTypes: ['Text'] });
  await act(async () => { ui.render(React.createElement(App)); });
  t.after(async () => { await act(async () => { ui.unmount(); }); });
  const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : (node.children ?? []).map(text).join('');
  const find = (type, label) => {
    const matches = ui.container.queryAll(node => node.type === type && (node.props.accessibilityLabel ?? text(node)) === label);
    assert.equal(matches.length, 1, 'Expected control ' + label);
    return matches[0].props;
  };
  const press = async label => {
    const button = find('Pressable', label);
    assert.ok(!button.disabled, label + ' is disabled');
    await act(async () => { await button.onPress(); });
  };
  const fill = async (label, value) => act(async () => { find('TextInput', label).onChangeText(value); });
  await press('Student login / register');
  await fill('KU email', user.email);
  await fill('Password', 'test-password');
  await press('Log In');
  return {
    requests, find, press, fill,
    nextAccount: next => { login = { token: 'B'.repeat(72), user: next }; },
    summary: () => ui.container.queryAll(node => node.type === 'View').map(text),
    hasText: value => ui.container.queryAll(node => node.type === 'Text').some(node => text(node).includes(value)),
    hasImage: uri => ui.container.queryAll(node => node.type === 'Image').some(node => node.props.source?.uri === uri),
    reply: (status, body) => replies.push(status === 204 ? new Response(null, { status }) : Response.json(body, { status })),
    async form(index) {
      const { convertFormDataAsync } = load(path.join(path.dirname(require.resolve('expo/package.json')),
        'src/winter/fetch/convertFormData.ts'));
      const { body, boundary } = await convertFormDataAsync(requests[index].body);
      return new Response(body, { headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary } }).formData();
    },
  };
}

test('profile separates active, reserved and sold counts and omits deleted listings', async t => {
  const rows = ['active', 'active', 'reserved', 'deleted'].map(status => ({ status }));
  const h = await openProfile(t, user, rows);
  assert.ok(h.summary().includes('2Active1Reserved0Sold'));
});

test('first verified login prefills setup, skip discards draft changes and returns to requested Profile', async t => {
  const h = await openProfile(t, { ...user, needsProfileSetup: true });
  assert.equal(h.find('TextInput', 'Display name').value, user.displayName);
  await h.fill('Display name', 'Unsaved draft');
  await h.fill('Gender', 'Unsaved');
  await h.fill('Major', 'Unsaved');
  await h.press('Class year');
  await h.press('Senior');
  await h.press('Add photo');
  h.reply(200, { ...user, needsProfileSetup: false });
  await h.press('Skip for now');
  assert.deepEqual([...(await h.form(0))], [['displayName', user.displayName]]);
  assert.ok(h.hasText('Signed in as Test Student'));
  assert.ok(h.hasText(user.email));
});

test('setup saves student details, editing prefills them and clearing sends empty parts', async t => {
  const h = await openProfile(t, { ...user, needsProfileSetup: true });
  await h.fill('Major', '  Computer Science  ');
  await h.fill('Gender', 'Nonbinary');
  await h.press('Class year');
  await h.press('Junior');
  const details = { major: 'Computer Science', gender: 'Nonbinary', classYear: 'Junior' };
  h.reply(200, { ...user, ...details, needsProfileSetup: false });
  await h.press('Save');
  assert.deepEqual(Object.fromEntries(await h.form(0)), { displayName: user.displayName, ...details });
  for (const value of Object.values(details)) assert.ok(h.hasText(value));
  await h.press('Edit Profile');
  assert.equal(h.find('TextInput', 'Gender').value, details.gender);
  assert.equal(h.find('TextInput', 'Major').value, details.major);
  assert.equal(h.find('Pressable', 'Class year').accessibilityValue.text, details.classYear);
  await h.fill('Major', '');
  await h.fill('Gender', '');
  await h.press('Class year');
  await h.press('Not set');
  h.reply(200, { ...user, needsProfileSetup: false });
  await h.press('Save');
  assert.deepEqual(Object.fromEntries(await h.form(1)), { displayName: user.displayName, major: '', gender: '', classYear: '' });
  for (const value of Object.values(details)) assert.ok(!h.hasText(value));
});

test('returning user can retry a rejected native portrait and see the saved name in Seller Studio', async t => {
  const h = await openProfile(t, user);
  await h.press('Edit Profile');
  await h.fill('Display name', ' New Name ');
  await h.press('Add photo');
  assert.ok(h.hasImage('file:///portrait.png'));
  h.reply(400, { reason: 'Invalid portrait.' });
  await h.press('Save');
  assert.ok(h.hasText('Invalid portrait.'));
  h.reply(200, { ...user, displayName: 'New Name', avatarURL, needsProfileSetup: false });
  await h.press('Save');
  const form = await h.form(1);
  assert.equal(form.get('displayName'), 'New Name');
  assert.equal(form.get('avatar').name, 'portrait.png');
  assert.equal(await form.get('avatar').text(), 'photo');
  assert.ok(h.hasText('Signed in as New Name'));
  const portrait = 'http://marketplace.test:8080' + avatarURL;
  assert.ok(h.hasImage(portrait));
  await h.press('Seller Studio');
  assert.ok(h.hasText('New Name'));
  assert.ok(h.hasImage(portrait));
  await h.press('Browse');
  assert.ok(h.hasImage(portrait));
});

test('setup translates a decoder rejection into an actionable avatar error and keeps the draft', async t => {
  const h = await openProfile(t, { ...user, needsProfileSetup: true });
  await h.fill('Display name', 'My Name');
  await h.press('Add photo');
  h.reply(422, { reason: 'Photo 1 is corrupt or invalid.' });
  await h.press('Save');
  assert.ok(h.hasText('Could not read this profile photo. Try a JPEG or PNG copy.'));
  assert.ok(!h.hasText('Photo 1'));
  assert.equal(h.find('TextInput', 'Display name').value, 'My Name');
  assert.ok(h.hasImage('file:///portrait.png'));
  await h.press('Remove photo');
  h.reply(200, { ...user, displayName: 'My Name', needsProfileSetup: false });
  await h.press('Save');
  assert.equal((await h.form(1)).has('avatar'), false);
});

test('cancel sends nothing and an expired profile save returns to the login gate', async t => {
  const h = await openProfile(t, { ...user, avatarURL });
  await h.press('Edit Profile');
  await h.press('Remove photo');
  await h.press('Cancel');
  assert.equal(h.requests.length, 0);
  await h.press('Edit Profile');
  await h.press('Remove photo');
  h.reply(401, { reason: 'Authentication required.' });
  await h.press('Save');
  assert.equal((await h.form(0)).get('removeAvatar'), 'true');
  assert.ok(h.hasText('Your session expired'));
  assert.ok(!h.hasText(user.email));
});

test('editing defaults previews a preset and seeds only new listing drafts', async t => {
  const h = await openProfile(t, user);
  await h.press('Edit Profile');
  await h.press('Choose Owl avatar');
  assert.ok(h.hasText('🦉'));
  await h.press('Default pickup');
  await h.press('Watson Library');
  h.reply(200, { ...user, defaultPickup: 'Watson Library', avatarURL: 'preset:owl' });
  await h.press('Save');
  const form = await h.form(0);
  assert.equal(form.get('avatarPreset'), 'owl');
  assert.equal(form.get('defaultPickup'), 'Watson Library');
  assert.equal(form.has('avatar'), false);
  await h.press('Seller Studio');
  await h.press('Create listing');
  h.find('Pressable', 'Watson Library (selected)');
  await h.press('Kansas Union');
  h.find('Pressable', 'Kansas Union (selected)');
  assert.equal(h.requests.length, 1);
});

test('resetting to initials follows the edited display name and clears the saved preset', async t => {
  const h = await openProfile(t, { ...user, avatarURL: 'preset:owl', defaultPickup: 'Watson Library' });
  await h.press('Edit Profile');
  await h.press('Use initials');
  await h.fill('Display name', 'Jay Lee');
  assert.ok(h.hasText('JL'));
  await h.press('Default pickup');
  await h.press('To be arranged');
  h.reply(200, { ...user, displayName: 'Jay Lee', defaultPickup: 'To be arranged' });
  await h.press('Save');
  const form = await h.form(0);
  assert.equal(form.get('removeAvatar'), 'true');
  assert.equal(form.get('defaultPickup'), 'To be arranged');
  assert.equal(form.has('avatarPreset'), false);
  assert.ok(h.hasText('JL'));
});

test('blocked accounts require confirmation, survive failure and disappear after retry', async t => {
  const h = await openProfile(t, user);
  h.reply(200, [{ id: 'peer', displayName: 'Other Student' }]);
  await h.press('Blocked accounts');
  await h.press('Unblock Other Student');
  await h.press('Cancel');
  assert.equal(h.requests.length, 1);
  await h.press('Unblock Other Student');
  h.reply(503, {});
  await h.press('Confirm unblock');
  assert.ok(h.hasText('Other Student'));
  assert.ok(h.hasText('Could not unblock'));
  h.reply(204);
  await h.press('Retry unblock');
  assert.equal(h.requests[2].method, 'DELETE');
  assert.ok(h.hasText('You have no blocked accounts.'));
});

test('switching accounts clears the previous name, pickup and avatar', async t => {
  const h = await openProfile(t, { ...user, defaultPickup: 'Watson Library', avatarURL: 'preset:owl' });
  assert.ok(h.hasText('Watson Library') && h.hasText('🦉'));
  await h.press('Log out');
  const other = { ...user, id: 'two', email: 'second@ku.edu', displayName: 'Second Student' };
  h.nextAccount(other);
  await h.press('Student login / register');
  await h.fill('KU email', other.email);
  await h.fill('Password', 'test-password');
  await h.press('Log In');
  assert.ok(h.hasText(other.displayName) && h.hasText('To be arranged'));
  assert.ok(!h.hasText('Watson Library') && !h.hasText('🦉') && !h.hasText(user.displayName));
});
