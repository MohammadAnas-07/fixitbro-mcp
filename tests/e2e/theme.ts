import { test as base } from '@playwright/test';

export { expect, type Page } from '@playwright/test';

export type Theme = 'dark' | 'light';

/**
 * Every e2e runs once per theme. The project's `metadata.theme` is stored before the dashboard's
 * pre-paint script reads it; a theme the test itself picks (toggle, axe loop) is left alone.
 */
export const test = base.extend<{ theme: Theme }>({
  theme: [
    async ({ page }, use, testInfo) => {
      const theme: Theme = testInfo.project.metadata.theme === 'light' ? 'light' : 'dark';
      await page.addInitScript((t) => {
        if (localStorage.getItem('fixitbro-theme') === null) {
          localStorage.setItem('fixitbro-theme', t);
        }
      }, theme);
      await use(theme);
    },
    { auto: true },
  ],
});
