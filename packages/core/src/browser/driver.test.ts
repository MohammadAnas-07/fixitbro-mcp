import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createLogger } from '@fixitbro/shared';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixItBroError, TargetUnreachableError } from '../errors.js';
import { TargetBreaker } from './breaker.js';
import { BrowserDriver } from './driver.js';

const logger = createLogger({ level: 'error' });
const noSession = () => Promise.resolve();
let server: Server;
let url: string;

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>ok</title><p>ok</p>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const launch = (targetUrl = url) =>
  new BrowserDriver(
    { browserMode: 'launch', cdpUrl: null, headless: true, targetUrl },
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
      { browserMode: 'launch', cdpUrl: null, headless: true, targetUrl: dead },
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
});
