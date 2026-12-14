/*
 * mobile.spec.cjs | KU Marketplace | EECS 581
 * Purpose: Check listing and chat tasks at phone widths.
 * Inputs: Test account, fixture listing and browser or connected device.
 * Outputs: Interaction, overflow and tap-target assertions.
 * First tracked: 2026-12-01 by Kodai Nakae. See Git history for contributors.
 * Maintenance: KU Marketplace team, 2026-12-13. OpenAI Codex assisted release work.
 * Dependencies: Playwright, Node and a running marketplace.
 */

const { test: base, expect } = require('@playwright/test');

// A connected Android test device supplies its own viewport and software keyboard.
const test = base.extend({
  page: async ({ page, playwright }, use, info) => {
    if (info.project.name !== 'Android Chrome') return use(page);
    const browser = await playwright.chromium.connectOverCDP(process.env.E2E_ANDROID_CDP, { noDefaults: true });
    try {
      const origin = new URL(process.env.E2E_BASE_URL).origin;
      const tab = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith(origin + '/'));
      if (!tab) throw new Error('Open the test site in Android Chrome before starting the device check.');
      await tab.bringToFront();
      await use(tab);
    } finally {
      await browser.close();
    }
  },
});
const { randomUUID } = require('node:crypto');

// Check individual controls as well as the page width. Clipped labels can fit inside a narrow page.
async function checkLayout(page, width) {
  const problems = await page.evaluate(expected => {
    const problems = [];
    const root = document.documentElement;
    if (Math.abs(root.clientWidth - expected) > 1 || root.scrollWidth > expected + 1) {
      problems.push(`page width ${root.clientWidth}, content width ${root.scrollWidth}`);
    }
    for (const el of document.querySelectorAll('[role="button"], button, a, input:not([type=hidden]), textarea, select')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const label = el.getAttribute('aria-label') || el.textContent || el.tagName;
      if (rect.width < 43.99 || rect.height < 43.99 || rect.left < -1 || rect.right > expected + 1) {
        problems.push(`${label}: ${rect.width}×${rect.height} at x=${rect.left}`);
      }
      if (el.matches('[role="button"], button, a') && el.scrollWidth > el.clientWidth + 1) {
        problems.push(`${label}: label overflows`);
      }
    }
    return problems;
  }, width);
  expect(problems).toEqual([]);
}

test('browse, filter, view, publish and message on a phone', async ({ page, request }, testInfo) => {
  const { E2E_EMAIL, E2E_PASSWORD, E2E_LISTING } = process.env;
  if (!E2E_EMAIL || !E2E_PASSWORD || !E2E_LISTING) {
    throw new Error('Set E2E_EMAIL, E2E_PASSWORD and E2E_LISTING for the disposable buyer and seller listing described in README.md.');
  }
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  const width = testInfo.project.use.viewport.width;
  const suffix = randomUUID().slice(0, 8);
  const title = `Mobile listing ${suffix}`;
  const body = `Is pickup available? ${suffix}`;
  const button = name => page.getByRole('button', { name, exact: true });
  const android = testInfo.project.name === 'Android Chrome';
  async function tap(control) {
    if (!android) return control.tap();
    // The CDP connection to Android uses an existing browser context, where
    // Playwright cannot set hasTouch. Dispatch a touch in viewport coordinates.
    await control.click({ trial: true });
    await control.evaluate(el => el.scrollIntoView({ block: 'center' }));
    // Animated Android keyboard and scroll transitions can move a target
    // after it becomes visible. Measure again once both have settled.
    let point;
    await expect.poll(async () => {
      const next = await control.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        return el.contains(document.elementFromPoint(x, y)) ? { x, y, height: visualViewport.height } : null;
      });
      const stable = next && point && next.x === point.x && next.y === point.y && next.height === point.height;
      point = next;
      return !!stable;
    }, { intervals: [160] }).toBe(true);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.detach();
    }
  }
  const back = () => tap(button('Back to marketplace'));
  const layout = () => checkLayout(page, width);
  const openSellerListing = () => tap(page.getByRole('button').filter({ hasText: E2E_LISTING }));
  let cleanup;
  try {
    await page.goto(process.env.E2E_BASE_URL || '/');
    await page.getByLabel('Search listings').fill(E2E_LISTING);
    if (android) await page.getByLabel('Search listings').blur();
    await tap(button('Filters'));
    await tap(button('Good'));
    await layout();
    await tap(button('Apply filters'));
    const [sorted] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).searchParams.get('sort') === 'price_asc' && r.ok()),
      page.getByRole('combobox', { name: 'Sort by' }).selectOption('price_asc'),
    ]);
    await sorted.finished();
    await openSellerListing();
    await expect(page.getByText('Status: Active')).toBeVisible();
    const photo = page.getByRole('img', { name: 'Listing photo' }).first();
    await expect.poll(() => photo.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    expect(await photo.evaluate(img => img.getBoundingClientRect().width <= document.documentElement.clientWidth &&
      getComputedStyle(img).objectFit === 'contain')).toBe(true);
    await layout();

    await tap(button('Log in to message seller'));
    await tap(button('Sign In'));
    await page.getByLabel('KU email').fill(E2E_EMAIL);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await tap(button('Log In'));
    await button('Message seller').waitFor();
    await back();
    await layout();
    await tap(button('My listings'));
    await tap(button('Create listing'));
    await page.getByLabel('Title', { exact: true }).fill(title);
    await page.getByLabel('Description').fill('Desk accessory for a student.');
    await page.getByLabel('Price in dollars').fill('12.50');
    await page.getByLabel('Category', { exact: true }).fill('Electronics');
    await layout();
    const [published] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/v1/listings') && r.request().method() === 'POST'),
      tap(button('Publish listing')),
    ]);
    expect(published.status()).toBe(201);
    const created = await published.json();
    const authorization = await published.request().headerValue('authorization');
    cleanup = async () => {
      const owned = await request.get(`/api/v1/me/listings/${created.id}`, { headers: { authorization } });
      expect(owned.ok()).toBe(true);
      const { revision } = await owned.json();
      const removed = await request.delete(`/api/v1/listings/${created.id}`, { headers: { authorization, 'If-Match': revision } });
      expect(removed.ok()).toBe(true);
    };
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await expect(page.getByText('$12.50', { exact: true })).toBeVisible();
    await back();
    await tap(button('My listings'));
    await button(`Edit ${title}`).waitFor();
    await layout();
    await tap(button(`Edit ${title}`));
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
    await layout();
    await tap(button('Cancel'));
    await back();
    await openSellerListing();
    await tap(button('Message seller'));
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    const fullHeight = await page.evaluate(() => window.visualViewport.height);
    if (android) await tap(composer);
    await composer.fill(body);
    // Desktop device emulators do not show a system keyboard. Exercise the
    // shorter visible area and check both controls before tapping Send.
    if (android) {
      await expect.poll(() => page.evaluate(() => window.visualViewport.height)).toBeLessThan(fullHeight - 80);
    } else {
      await page.setViewportSize({ width, height: 360 });
    }
    await expect(composer).toBeInViewport({ ratio: 1 });
    await expect(button('Send')).toBeInViewport({ ratio: 1 });
    for (const control of [composer, button('Send')]) {
      await expect.poll(() => control.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const view = window.visualViewport;
        return rect.top >= view.offsetTop - 1 && rect.bottom <= view.offsetTop + view.height + 1;
      })).toBe(true);
    }
    await layout();
    const [sent] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && /\/(conversations|messages)$/.test(new URL(r.url()).pathname)),
      tap(button('Send')),
    ]);
    expect(sent.ok()).toBe(true);
    expect((await sent.json()).message.body).toBe(body);
    await expect(page.getByText(body, { exact: true })).toBeVisible();
    if (!android) await page.setViewportSize({ width, height: 667 });
    await tap(button('Back to messages'));
    await page.getByRole('button').filter({ hasText: E2E_LISTING }).waitFor();
    await layout();
    expect(pageErrors).toEqual([]);
  } finally {
    if (cleanup) await cleanup();
  }
});
