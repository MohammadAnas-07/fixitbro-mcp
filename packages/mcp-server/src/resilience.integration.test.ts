import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

type Mode = 'ok' | 'slow' | 'hang';
let mode: Mode = 'ok';
let server: Server;
let port: number;
let h: Harness;

const PAGES: Record<'ok' | 'hang', string> = {
  ok: '<!doctype html><html lang="en"><title>ok</title><p>ok</p></html>',
  // Loads, then the main thread spins forever: evaluate() never answers.
  hang: '<!doctype html><title>hang</title><script>setTimeout(() => { for (;;) {} }, 50)</script>',
};

const listen = () =>
  new Promise<void>((r) => {
    server = createServer((req, res) => {
      if (mode === 'slow') return; // Never answers.
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/' ? PAGES[mode] : '');
    });
    server.listen(port, '127.0.0.1', r);
  });
const stop = () =>
  new Promise<void>((r) => {
    server.closeAllConnections();
    server.close(() => {
      r();
    });
  });

beforeAll(async () => {
  port = 0;
  await listen();
  port = (server.address() as AddressInfo).port;
  h = await startHarness(
    'clean-app',
    { TARGET_URL: `http://127.0.0.1:${String(port)}/` },
    { stepTimeoutMs: 4000, navTimeoutMs: 2000 },
  );
}, 60_000);

afterAll(async () => {
  await h.close();
  await stop();
});

describe('resilience against a bad target', () => {
  it('slow target: a clear timeout error, not a hang', async () => {
    mode = 'slow';
    const t0 = Date.now();
    const res = await h.call('get_console_errors', { reload: true, waitMs: 0 });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/did not finish loading within 2s/);
    expect(Date.now() - t0).toBeLessThan(10_000);
  }, 30_000);

  it('hung page: the scan step times out, reports it, and the next scan works', async () => {
    mode = 'hang';
    const t0 = Date.now();
    const res = await h.call('scan_seo', {});
    expect(Date.now() - t0).toBeLessThan(15_000);
    const out = res.json as { notes?: string[] } | null;
    expect(res.isError ? res.text : JSON.stringify(out?.notes)).toMatch(/timed out/);
    mode = 'ok';
    const again = await h.call('scan_seo', {});
    expect(again.isError, again.text).toBe(false);
  }, 60_000);

  it('target down: after repeated failures the breaker answers fast with "target unavailable"', async () => {
    await stop();
    for (let i = 0; i < 3; i++) {
      const res = await h.call('get_console_errors', { reload: true, waitMs: 0 });
      expect(res.isError).toBe(true);
    }
    const t0 = Date.now();
    const fast = await h.call('get_console_errors', { reload: true, waitMs: 0 });
    expect(fast.text).toMatch(/Target unavailable/);
    expect(Date.now() - t0).toBeLessThan(500);
    await listen(); // Back up; the breaker retries after its backoff.
  }, 120_000);
});
