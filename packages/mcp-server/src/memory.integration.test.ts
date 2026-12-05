import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { descendantMemoryBytes, startHarness, type Harness } from './test-helpers.js';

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

  it('100 scans keep the Chromium process tree flat (context recycled every 25 loads)', async () => {
    for (let i = 0; i < 10; i++) await h.call('run_full_scan', {}); // Warm-up.
    // Chromium's whole tree (browser, GPU, network, renderers); the PID stays the same across recycles.
    const pid = await h.app.session.browserPid();
    expect(pid).not.toBeNull();
    const mb = () => Math.round(descendantMemoryBytes(pid ?? 0, true) / (1024 * 1024));
    const base = mb();
    const samples: number[] = [];
    for (let i = 1; i <= 100; i++) {
      await h.call('run_full_scan', {});
      if (i % 10 === 0) samples.push(mb());
    }
    process.stderr.write(
      `chromium tree MB: base ${String(base)}, per 10 scans ${samples.join(', ')}\n`,
    );
    // The long benchmark saw the tree jump to ~1.3 GB after ~110 scans; allow normal cache jitter.
    expect(Math.max(...samples) - base).toBeLessThan(250);
  }, 900_000);
});
