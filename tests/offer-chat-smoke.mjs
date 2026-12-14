/*
 * offer-chat-smoke.mjs | KU Marketplace | EECS 581
 * Purpose: Exercise private negotiations against a disposable server.
 * Inputs: Loopback API URL and development verification container.
 * Outputs: Assertions on chat history, decisions and access across three accounts.
 * First tracked: 2026-12-13 by AnhHoang23. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Node, Docker and the running Vapor API.
 */

// Run only against an isolated, disposable API with DEV_EMAIL_VERIFICATION=true.
// API_URL=http://127.0.0.1:18080 SMOKE_CONTAINER=offer-test node tests/offer-chat-smoke.mjs
// Discard the test database afterwards. Records stay available for browser checks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const { API_URL, SMOKE_CONTAINER } = process.env;
assert.match(API_URL ?? '', /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/, 'Set API_URL to a disposable local API');
assert.match(SMOKE_CONTAINER ?? '', /^[\w][\w.-]*$/, 'Set SMOKE_CONTAINER to the disposable API container name');
const base = new URL('/api/v1/', API_URL);

export async function call(token, path, body, expected = 200, headers = {}) {
  const response = await fetch(new URL(path, base), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, expected, path.split('?')[0] + ' returned HTTP ' + response.status);
  if (response.headers.get('content-type')?.includes('application/json')) return response.json();
  await response.text();
}

export async function account(displayName) {
  const email = 'offer-' + randomUUID() + '@ku.edu';
  const password = randomUUID();
  await call(null, 'auth/register', { displayName, email, password, passwordConfirmation: password });
  for (let i = 0; i < 10; i++) {
    const logs = spawnSync('docker', ['logs', '--tail', '150', SMOKE_CONTAINER], { encoding: 'utf8', timeout: 10000 });
    assert.equal(logs.status, 0, 'Cannot read verification logs from the test container');
    const line = (logs.stdout + '\n' + logs.stderr).split('\n').find(l => l.includes('DEVELOPMENT verification link for ' + email + ':'));
    const verification = line?.match(/auth\/verify\?token=[\w-]+/);
    if (verification) {
      await call(null, verification[0]);
      return { email, password, ...await call(null, 'auth/login', { email, password }) };
    }
    await delay(300);
  }
  assert.fail('The development API did not log a verification link for the disposable account.');
}

async function smoke() {
  const { token: seller } = await account('Seller');
  const { token: buyer } = await account('Buyer');
  const { token: other } = await account('Another buyer');
  const publish = title => call(seller, 'listings', {
    title, description: 'Offer chat integration check', priceCents: 5000, category: 'Electronics',
    condition: 'Good', pickupArea: 'Watson Library',
  }, 201);
  const propose = (actor, id, amountCents) =>
    call(actor, 'listings/' + id + '/offers', { amountCents, note: 'Meet at noon?' }, 201);
  const act = (actor, offer, action, code = 200, body = {}) =>
    call(actor, 'offers/' + offer.id + '/' + action, body, code);
  const history = (actor, offer, after = 0) =>
    call(actor, 'conversations/' + offer.conversationId + '/messages?after=' + after);
  const { id } = await publish('Desk lamp');
  const first = await propose(buyer, id, 4000);
  assert.ok(first.conversationId);
  assert.equal(first.isMine, true);
  const thread = 'conversations/' + first.conversationId;
  const inbox = await call(seller, 'conversations');
  assert.equal(inbox[0].id, first.conversationId);
  assert.match(inbox[0].latestMessage, /offer|\$40/i);
  assert.deepEqual((await call(seller, 'me/unread')).threads, [{ conversationId: first.conversationId, unreadCount: 1 }]);
  const { items } = await history(seller, first);
  assert.equal(items.length, 1);
  assert.equal(items[0].offer.id, first.id);
  assert.equal(items[0].offer.note, 'Meet at noon?');
  assert.equal(items[0].offer.isMine, false);
  await call(seller, thread + '/read', { sequences: [items[0].sequence] }, 204);
  assert.equal((await call(seller, 'me/unread')).total, 0);
  await call(other, thread + '/messages', undefined, 404);
  await act(other, first, 'accept', 404);
  await act(other, first, 'counter', 404, { amountCents: 4700 });
  assert.deepEqual(await call(other, 'conversations'), []);

  // Plain text, even when phrased like an offer, cannot create a financial action.
  const reply = await call(seller, thread + '/messages', { clientMessageId: randomUUID(), body: 'Offer: $45?' }, 201);
  assert.equal(reply.conversationId, first.conversationId);
  // Keep a second buyer in play to verify that acceptance also settles competing bids.
  const competing = await propose(other, id, 4200);
  assert.notEqual(competing.conversationId, first.conversationId);
  const board = (await call(seller, 'me/offers')).received.filter(o => o.listingID === id && o.status === 'pending');
  assert.deepEqual(board.map(o => o.conversationId).sort(), [first.conversationId, competing.conversationId].sort());
  assert.equal(Math.max(...board.map(o => o.amountCents)), 4200);
  const counter = await act(seller, first, 'counter', 201, { amountCents: 4500, note: 'Tomorrow works.' });
  assert.notEqual(counter.id, first.id);
  assert.equal(counter.conversationId, first.conversationId);
  assert.equal(counter.isCounter, true);
  const page = await history(buyer, first);
  assert.equal(page.items.find(m => m.body === 'Offer: $45?').offer ?? null, null);
  assert.equal(page.items.at(-1).offer.amountCents, 4500);
  assert.equal(page.items.at(-1).offer.isMine, false);
  assert.equal(page.items[0].offer.status, 'countered');
  await act(seller, first, 'accept', 409);
  await act(seller, counter, 'accept', 404);
  const accepted = await act(buyer, counter, 'accept');
  assert.equal(accepted.offer.status, 'accepted');
  assert.equal((await call(seller, 'me/listings/' + id)).status, 'reserved');
  // Check a delta poll from the previous cursor so the decision reaches an already open conversation.
  const delta = await history(buyer, first, page.items.at(-1).sequence);
  assert.equal(delta.offers.find(o => o.id === counter.id).status, 'accepted');
  assert.equal((await history(other, competing)).items[0].offer.status, 'declined');
  await act(seller, competing, 'accept', 409);

  const second = await publish('Desk fan');
  const pending = await propose(buyer, second.id, 3900);
  const owned = await call(seller, 'me/listings/' + second.id);
  await call(seller, 'listings/' + second.id + '/sold', {}, 200, { 'If-Match': owned.revision });
  const closed = await history(buyer, pending);
  assert.equal(closed.listingStatus, 'sold');
  assert.equal(closed.canMessage, false);
  assert.equal(closed.items[0].offer.status, 'closed');
  await act(seller, pending, 'accept', 409);

  // Start from an ordinary chat and verify that later proposals reuse its history.
  const third = await publish('Book stand');
  const chat = await call(other, 'listings/' + third.id + '/conversations',
    { body: 'Is this available?', clientMessageId: randomUUID() }, 201);
  const initial = await propose(other, third.id, 3500);
  assert.equal(initial.conversationId, chat.conversationId);
  await act(other, initial, 'withdraw');
  const next = await propose(other, third.id, 3750);
  assert.equal(next.conversationId, chat.conversationId);
  await act(seller, next, 'decline');
  const prior = await history(other, initial);
  assert.equal(prior.items[0].body, 'Is this available?');
  assert.equal(prior.offers.find(o => o.id === initial.id).status, 'withdrawn');
  assert.equal(prior.offers.find(o => o.id === next.id).status, 'declined');
  console.log('PASS: offer chat, unread receipts, privacy, counter, competing offers, stale decisions, sold history, withdrawal and decline.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await smoke();
