import { defineConfig, devices } from '@playwright/test';

// Dashboard e2e against the broken-app fixture. Needs `pnpm build` first (uses dist).
// Every test runs in both themes (tests/e2e/theme.ts reads metadata.theme).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
  projects: [
    { name: 'dark', metadata: { theme: 'dark' } },
    // Screenshots cover both themes inside screens.spec.ts; the controls crawl does not depend on
    // the theme. Both run once.
    { name: 'light', metadata: { theme: 'light' }, testIgnore: /(screens|controls)\.spec\.ts/ },
  ],
});
