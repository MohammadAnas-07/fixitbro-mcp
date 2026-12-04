import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

let h: Harness;

beforeAll(async () => {
  h = await startHarness('broken-app', { DASHBOARD_AUTOSTART: 'false' });
}, 60_000);

afterAll(async () => {
  await h.close();
});

describe('no memory growth', () => {
  it('50 scans keep every in-memory structure bounded and the heap flat', async () => {
    const { session } = h.app;
    const sizes = () => ({
      listeners: session.bus.listenerCount,
      plans: session.fixes.planCount,
      issues: session.store.listIssues().length,
      runs: session.store.listRuns().length,
      logs: session.logs.all().length,
    });
    const heap = () => process.memoryUsage().heapUsed;

    for (let i = 0; i < 5; i++) await h.call('scan_seo', {}); // Warm-up: caches, JIT, browser.
    const before = sizes();
    const heapBefore = heap();
    for (let i = 0; i < 50; i++) {
      const res = await (i % 2 === 0
        ? h.call('scan_seo', {})
        : h.call('get_console_errors', { reload: true }));
      expect(res.isError, res.text).toBe(false);
      await h.call('fix_all', { confirm: false }); // Stores plans.
    }
    const after = sizes();
    expect(after.listeners).toBe(before.listeners);
    expect(after.plans).toBeLessThanOrEqual(100);
    expect(after.issues).toBeLessThanOrEqual(1000);
    expect(after.runs).toBeLessThanOrEqual(20);
    expect(after.logs).toBeLessThanOrEqual(500);
    // Loose: GC timing varies. Real leaks over 50 scans of a page are far larger.
    expect(heap() - heapBefore).toBeLessThan(60 * 1024 * 1024);
  }, 300_000);
});
