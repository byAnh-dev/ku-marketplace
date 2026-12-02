const { defineConfig, devices } = require('@playwright/test');

const projects = [360, 375].flatMap(width => {
  const viewport = { width, height: 667 };
  return [
    { name: `Chrome-${width}`, use: { ...devices['Pixel 7'], channel: 'chrome', viewport } },
    { name: `WebKit-${width}`, use: { ...devices['iPhone 13'], viewport } },
  ];
});

if (process.env.E2E_ANDROID_CDP) {
  projects.push({ name: 'Android Chrome', use: { channel: 'chrome', viewport: { width: 375, height: 667 } } });
}

module.exports = defineConfig({
  testDir: './tests/browser',
  workers: 1,
  timeout: 90000,
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:8081' },
  projects,
});
