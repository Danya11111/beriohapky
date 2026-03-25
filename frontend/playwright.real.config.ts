import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-real',
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4174',
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'npm run start:e2e',
      cwd: '../backend',
      url: 'http://127.0.0.1:3300/health',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'node scripts/start-e2e-frontend.cjs',
      cwd: '.',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});

