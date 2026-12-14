/**
 * profile.spec.cjs | KU Marketplace, Sprint 4 | Dec 13, 2026
 * Authors: KU Marketplace team with OpenAI Codex. First tracked 2026-12-13.
 * Inputs: Playwright phone viewport, exported site and simulated profile responses.
 * Outputs: Assertions on navigation, layout and form state.
 * Drives the profile editor at phone widths with a disposable API fixture.
 * Fails on clipped controls, lost preferences or incorrect profile actions.
 * Purpose: Check account edits and draft preferences at phone widths.
 * Dependencies: Node, Playwright and the Expo web export.
 */
const { test, expect } = require('@playwright/test');
const path = require('node:path');

test('profile editing fits a phone with the keyboard open', async ({ page }, info) => {
  test.skip(info.project.name === 'Android Chrome', 'Uses a private emulated browser context');
  const root = path.resolve(__dirname, '../../dist');
  const origin = 'http://profile.test';
  const account = { id: 'one', email: 'student@ku.edu', displayName: 'Test Student', verified: true };
  const fixtures = {
    'auth/me': account, 'me/listings': [], listings: [], 'me/seller-identity': { verifiedKUEmail: true },
    'me/favorites': { items: [], ownedListingIDs: [] }, 'me/offers': { sent: [], received: [] },
    'me/unread': { total: 0, threads: [] }, 'me/blocks': [{ id: 'two', displayName: 'Jay Lee' }],
  };
  // Serve the exported assets directly. No live account or network writes are needed.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/v1/')) {
      const key = url.pathname.slice('/api/v1/'.length);
      if (key === 'auth/profile') {
        const body = route.request().postData();
        expect(body).toContain('Watson Library');
        expect(body).toContain('owl');
        Object.assign(account, { displayName: 'Alex Kim', defaultPickup: 'Watson Library', avatarURL: 'preset:owl' });
        return route.fulfill({ json: account });
      }
      if (key === 'me/blocks/two' && route.request().method() === 'DELETE') return route.fulfill({ status: 204 });
      return key in fixtures ? route.fulfill({ json: fixtures[key] }) : route.fulfill({ status: 404 });
    }
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep)) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.addInitScript(() => sessionStorage.setItem('ku_marketplace_session', 'T'.repeat(72)));
  await page.goto(origin);
  const button = name => page.getByRole('button', { name, exact: true });
  const tap = name => button(name).tap();
  const { width } = page.viewportSize();
  async function reachable(control) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 0.98 });
    const rect = await control.boundingBox();
    expect(rect.x).toBeGreaterThanOrEqual(-1);
    expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1);
  }
  await tap('Profile');
  await tap('Edit Profile');
  await tap('Choose Owl avatar');
  await tap('Default pickup');
  await tap('Watson Library');
  // Approximate the keyboard by reducing the available viewport height.
  const name = page.getByLabel('Display name', { exact: true });
  await name.fill(' ');
  await page.setViewportSize({ width, height: 340 });
  await reachable(name);
  await reachable(button('Save'));
  await tap('Save');
  await reachable(page.getByText(/between 2 and 80/));
  await name.fill('Alex Kim');
  await tap('Save');
  await page.setViewportSize({ width, height: 667 });
  await expect(page.getByText('Alex Kim', { exact: false }).first()).toBeVisible();
  await tap('Blocked accounts');
  await tap('Unblock Jay Lee');
  await tap('Confirm unblock');
  await expect(page.getByText('You have no blocked accounts.')).toBeVisible();
  await tap('Done');
  await tap('Seller Studio');
  await tap('Create listing');
  await reachable(button('Watson Library (selected)'));
  await tap('Kansas Union');
  await reachable(button('Kansas Union (selected)'));
});
