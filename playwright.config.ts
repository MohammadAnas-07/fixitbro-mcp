import { defineConfig, devices } from '@playwright/test';

// Dashboard e2e against the broken-app fixture. Needs `pnpm build` first (uses dist).
export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
});
