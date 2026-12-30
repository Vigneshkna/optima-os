import { defineConfig, devices } from '@playwright/test';

const PORT = 5173;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `pnpm dev --host 127.0.0.1 --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: 'iphone-17-webkit',
      use: {
        ...devices['iPhone 15 Pro'],
        browserName: 'webkit',
        viewport: { width: 402, height: 874 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'mba-m2-default-webkit',
      use: {
        browserName: 'webkit',
        viewport: { width: 1470, height: 956 },
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'mba-m2-compact-webkit',
      use: {
        browserName: 'webkit',
        viewport: { width: 1280, height: 832 },
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'mba-m2-firefox',
      use: {
        browserName: 'firefox',
        viewport: { width: 1470, height: 956 },
        deviceScaleFactor: 2,
      },
    },
  ],
});
