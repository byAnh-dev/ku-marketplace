/*
 * avatar-picker.test.cjs | KU Marketplace | EECS 581
 * Purpose: Verify photo decoding, size checks and picker cancellation.
 * Inputs: Local fixtures and simulated client events.
 * Outputs: Pass or failure details for each test case.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Node.js test runner.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { createAppLoader } = require('./load-app.cjs');
const picker = path.resolve(__dirname, '../src/avatarPicker');

test('native avatar selection uses the edited image rather than the original HEIC', async () => {
  let result = { canceled: false, assets: [{ uri: 'file:///avatar.jpg', fileName: 'IMG_0001.HEIC', fileSize: 230000 }] };
  const load = createAppLoader({ modules: { 'expo-image-picker': {
    async launchImageLibraryAsync(options) {
      assert.equal(options.allowsEditing, true);
      assert.deepEqual([...options.aspect], [1, 1]);
      assert.ok(options.quality < 1);
      return result;
    },
  } } });
  const { pickAvatar } = load(picker);
  assert.equal((await pickAvatar()).uri, 'file:///avatar.jpg');
  result.assets[0].fileSize = 5 * 1024 * 1024 + 1;
  await assert.rejects(pickAvatar(), /5 MiB/);
  result = { canceled: true };
  assert.equal(await pickAvatar(), null);
});

// Control the decoder and canvas outputs so the test can inspect image sizing and cleanup.
test('web HEIC detection uses actual contents, saves a JPEG preview and limits the avatar size', async () => {
  const bitmap = { width: 4032, height: 3024, close() { this.closed = true; } };
  let drawn;
  const canvas = {
    getContext: () => ({ drawImage: (...args) => { drawn = args; } }),
    toBlob: (done, type) => done(new Blob([new Uint8Array([255, 216, 255])], { type })),
  };
  const load = createAppLoader({
    modules: { 'react-native': { Platform: { OS: 'web' } } },
    globals: { File, document: { createElement: () => canvas }, createImageBitmap: async () => bitmap },
  });
  const { prepareAvatar } = load(picker);
  const original = new File(['0000ftypheic'], 'portrait', {type: ''});
  const converted = await prepareAvatar(original);
  try {
    assert.equal(converted.file.type, 'image/jpeg');
    assert.equal(converted.file.name, 'avatar.jpg');
    assert.ok(bitmap.closed);
    assert.deepEqual(drawn.slice(1), [504, 0, 3024, 3024, 0, 0, 1024, 1024]);
    const preview = await fetch(converted.uri);
    assert.deepEqual(await preview.arrayBuffer(), await converted.file.arrayBuffer());
  } finally { URL.revokeObjectURL(converted.uri); }
  const jpeg = new File([new Uint8Array([255, 216, 255])], 'actually-jpeg.heic');
  const unchanged = await prepareAvatar(jpeg);
  assert.equal(unchanged.file, jpeg);
  URL.revokeObjectURL(unchanged.uri);
  await assert.rejects(prepareAvatar(new File(['invalid'], 'bad.heic')), /readable/);
  await assert.rejects(prepareAvatar(new File([new Uint8Array(5242881)], 'huge.heic')), /5 MiB/);
});
