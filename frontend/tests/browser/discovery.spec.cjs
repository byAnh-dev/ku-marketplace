/**
 * discovery.spec.cjs | KU Marketplace | EECS 581 | 2026-12-13
 * Authors: KU Marketplace team with OpenAI Codex.
 * Inputs: Expo web export, Playwright phone viewport and a local listing fixture.
 * Outputs: Assertions on the pickup query and the displayed QR code round trip.
 * Purpose: Verify that a filtered search and an image scan resolve the same listing.
 * Dependencies: Node, Playwright and the Expo web export.
 */
const { test, expect } = require('@playwright/test');
const path = require('node:path');

test('narrow the feed by pickup and open a listing from its rendered QR code', async ({ page }, info) => {
  test.skip(info.project.name === 'Android Chrome', 'Requires an isolated browser context');
  const root = path.resolve(__dirname, '../../dist');
  const origin = 'http://discovery.test';
  const lamp = {
    id: 'desk-lamp', title: 'Desk lamp', category: 'Electronics', condition: 'Good',
    priceCents: 1500, pickupArea: 'Watson Library', description: 'Blue lamp',
    photoURLs: [], sellerDisplayName: 'Test Seller',
  };
  const requests = [];
  // Keep this test independent of seller accounts, real cameras and a running API.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/v1/listings') {
      const pickup = url.searchParams.get('pickupArea');
      requests.push(pickup);
      return route.fulfill({ json: !pickup || pickup === lamp.pickupArea ? [lamp] : [] });
    }
    if (url.pathname === '/api/v1/listings/' + lamp.id) return route.fulfill({ json: lamp });
    if (url.pathname.startsWith('/api/v1/')) return route.fulfill({ status: 404 });
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep)) return route.abort();
    return route.fulfill({ path: file });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const tap = name => button(name).tap();
  await page.goto(origin);
  await tap('Filters');
  await tap('Kansas Union');
  await tap('Apply filters');
  await expect(page.getByText('No listings match these filters.')).toBeVisible();
  await tap('Remove pickup filter');
  await tap('Filters');
  await tap('Watson Library');
  await tap('Apply filters');
  await expect.poll(() => requests.at(-1)).toBe('Watson Library');
  await tap(lamp.title);
  await tap('Share listing');
  await expect(page.getByText(origin + '/?listing=' + lamp.id)).toBeVisible();

  // Pass rendered pixels through the normal file picker and jsQR decoder.
  const code = page.getByRole('img', { name: 'Listing QR code' });
  await expect(code).toBeVisible();
  const png = await code.screenshot();
  await tap('Done');
  await tap('Back to marketplace');
  await tap('Scan listing');
  await page.getByLabel('Choose a QR image').setInputFiles({
    name: 'listing.png', mimeType: 'image/png', buffer: png,
  });
  await expect(page.getByRole('heading', { name: lamp.title })).toBeVisible();
  await expect(button('Share listing')).toBeVisible();
});
