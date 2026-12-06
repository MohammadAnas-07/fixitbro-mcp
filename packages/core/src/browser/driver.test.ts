import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createLogger } from '@fixitbro/shared';
import { chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixItBroError, TargetUnreachableError } from '../errors.js';
import { TargetBreaker } from './breaker.js';
import { NetworkCollector } from '../collectors/network.js';
import { BrowserDriver } from './driver.js';

const logger = createLogger({ level: 'error' });
const noSession = () => Promise.resolve();
let server: Server;
let url: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      req.url === '/third-party'
        ? '<!doctype html><title>tp</title><script src="http://third-party.invalid/x.js"></script><script src="/local.js"></script>'
        : '<!doctype html><title>ok</title><p>ok</p>',
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const launch = (targetUrl = url) =>
  new BrowserDriver(
    { browserMode: 'launch', cdpUrl: null, headless: true, targetUrl, blockExternal: false },
    noSession,
    logger,
  );

describe('BrowserDriver resilience', () => {
  it('restarts once after the tab crashes', async () => {
    const d = launch();
    try {
      await d.load();
      // Crash the renderer the way a page bug would.
      await d
        .currentPage()
        .goto('chrome://crash')
        .catch(() => undefined);
      await d.load();
      expect(await d.currentPage().title()).toBe('ok');
    } finally {
      await d.close();
    }
  }, 60_000);

  it('relaunches after the browser process dies', async () => {
    const d = launch();
    try {
      await d.load();
      const pid = await d.browserPid();
      expect(pid).not.toBeNull();
      process.kill(pid ?? 0);
      await expect.poll(() => d.browserPid().catch(() => null), { timeout: 10_000 }).toBeNull();
      await d.load();
      expect(await d.browserPid()).not.toBe(pid);
    } finally {
      await d.close();
    }
  }, 60_000);

  it('attach mode: a lost CDP connection is a clear error, not a silent relaunch', async () => {
    // A Chrome with a CDP port: attach to it, then close it under FixItBro.
    const port = 9300 + Math.floor(Math.random() * 500);
    const app = await chromium.launch({ args: [`--remote-debugging-port=${String(port)}`] });
    const d = new BrowserDriver(
      {
        browserMode: 'attach',
        cdpUrl: `http://127.0.0.1:${String(port)}`,
        headless: true,
        targetUrl: url,
        blockExternal: false,
      },
      noSession,
      logger,
    );
    try {
      await d.load();
      await app.close();
      const err = await d.load().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FixItBroError);
      expect((err as Error).message).toMatch(/Lost the connection to Chrome at CDP_URL/);
    } finally {
      await d.close().catch(() => undefined);
    }
  }, 60_000);

  it('target down: fails fast once the breaker is open', async () => {
    // A port that was just in use and is now closed: connection refused.
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    const dead = `http://127.0.0.1:${String(port)}/`;
    const t = 0;
    const d = new BrowserDriver(
      {
        browserMode: 'launch',
        cdpUrl: null,
        headless: true,
        targetUrl: dead,
        blockExternal: false,
      },
      noSession,
      logger,
      { breaker: new TargetBreaker({ threshold: 1, baseMs: 60_000, maxMs: 60_000 }, () => t) },
    );
    try {
      await expect(d.load()).rejects.toBeInstanceOf(TargetUnreachableError);
      const t0 = performance.now();
      await expect(d.load()).rejects.toThrow(/Target unavailable/);
      expect(performance.now() - t0).toBeLessThan(50);
    } finally {
      await d.close();
    }
  }, 60_000);

  it('localhost with a dev server only on ::1: loads, and exposes the address that answered', async () => {
    const v6 = createServer((_q, res) => res.end('<!doctype html><title>v6</title>'));
    await new Promise<void>((r) => v6.listen(0, '::1', r));
    const port = String((v6.address() as AddressInfo).port);
    const d = launch(`http://localhost:${port}/`);
    try {
      await d.load();
      expect(d.targetUrl).toBe(`http://[::1]:${port}/`);
      expect(d.isOnTarget()).toBe(true);
    } finally {
      await d.close();
      await new Promise((r) => v6.close(r));
    }
  }, 60_000);

  it('offline: names the addresses tried and suggests --host 127.0.0.1', async () => {
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = String((probe.address() as AddressInfo).port);
    await new Promise((r) => probe.close(r));
    const d = launch(`http://localhost:${port}/`);
    try {
      await expect(d.load()).rejects.toThrow(/\[::1\].*--host 127\.0\.0\.1/s);
    } finally {
      await d.close();
    }
  }, 60_000);

  it('an answering target resets an open breaker at once, without waiting out the backoff', async () => {
    const probe = createServer((_q, res) => res.end('<!doctype html><title>up</title>'));
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    const t = 0;
    const d = new BrowserDriver(
      {
        browserMode: 'launch',
        cdpUrl: null,
        headless: true,
        targetUrl: `http://127.0.0.1:${String(port)}/`,
        blockExternal: false,
      },
      noSession,
      logger,
      { breaker: new TargetBreaker({ threshold: 1, baseMs: 60_000, maxMs: 60_000 }, () => t) },
    );
    try {
      await expect(d.load()).rejects.toBeInstanceOf(TargetUnreachableError);
      await expect(d.load()).rejects.toThrow(/Target unavailable/);
      await new Promise<void>((r) => probe.listen(port, '127.0.0.1', r)); // dev server starts
      await d.load(); // clock never advanced: only a successful check can have closed the breaker
      expect(d.isOnTarget()).toBe(true);
    } finally {
      await d.close();
      await new Promise((r) => probe.close(r));
    }
  }, 60_000);

  it('BLOCK_EXTERNAL: aborts non-local requests in the browser and reports none as failures', async () => {
    const network = new NetworkCollector(() => undefined);
    const d = new BrowserDriver(
      {
        browserMode: 'launch',
        cdpUrl: null,
        headless: true,
        targetUrl: `${url}third-party`,
        blockExternal: true,
      },
      async (cdp, page) => {
        page.on('requestfailed', (r) => failed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
        await network.attach(cdp);
      },
      logger,
    );
    const failed: string[] = [];
    try {
      await d.load();
      await expect.poll(() => failed.length).toBeGreaterThan(0);
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatch(/^http:\/\/third-party\.invalid\/x\.js net::ERR_BLOCKED_BY_CLIENT/);
      // Our own block is not an app failure; the local script still loaded (200, no failure).
      expect(network.drain()).toEqual([]);
    } finally {
      await d.close();
    }
  }, 60_000);

  it('recycles the page and its context every N loads so Chromium caches do not pile up', async () => {
    const pages: Page[] = [];
    const d = new BrowserDriver(
      { browserMode: 'launch', cdpUrl: null, headless: true, targetUrl: url, blockExternal: false },
      (_cdp, page) => {
        pages.push(page);
        return Promise.resolve();
      },
      logger,
      { recycleEvery: 3 },
    );
    try {
      for (let i = 0; i < 7; i++) await d.load();
      // Loads 1, 4 and 7 open a fresh page (and context); the collectors attach to each.
      expect(pages).toHaveLength(3);
      expect(pages.slice(0, 2).every((p) => p.isClosed())).toBe(true);
      expect(d.currentPage()).toBe(pages[2]);
      expect(pages[2]?.context().browser()?.contexts()).toHaveLength(1);
    } finally {
      await d.close();
    }
  }, 60_000);
});
