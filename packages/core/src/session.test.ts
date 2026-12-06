import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, loadConfig, type FixItBroEvent } from '@fixitbro/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Session } from './session.js';

async function closedPort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => {
        resolve(typeof addr === 'object' && addr !== null ? addr.port : 1);
      });
    });
  });
}

describe('Session scan lifecycle', () => {
  let root: string;
  let session: Session;
  let events: FixItBroEvent[];

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-session-')));
    // A `*` range gives the offline dependency scanner one finding.
    writeFileSync(join(root, 'package.json'), '{"dependencies":{"left-pad":"*"}}');
    const config = loadConfig({
      TARGET_URL: `http://127.0.0.1:${String(await closedPort())}/`,
      PROJECT_ROOT: root,
      LOG_LEVEL: 'error',
    });
    session = new Session(config, createLogger({ level: 'error', write: () => undefined }));
    await session.start();
    events = [];
    for (const type of [
      'scan.started',
      'scan.progress',
      'scan.finished',
      'issue.found',
      'target.offline',
    ] as const) {
      session.bus.on(type, (e) => events.push(e));
    }
  });

  afterEach(async () => {
    await session.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('emits scan.started before the scanners run, progress per scanner, then scan.finished', async () => {
    await session.scan('dependencies', { confirm: false });
    const types = events.map((e) => e.type);
    expect(types[0]).toBe('scan.started');
    expect(types.at(-1)).toBe('scan.finished');
    expect(types.indexOf('scan.progress')).toBeGreaterThan(0);
    expect(types.indexOf('scan.progress')).toBeLessThan(types.indexOf('issue.found'));
  });

  it('scans a dev server that listens only on ::1 when TARGET_URL says localhost', async () => {
    const paths: string[] = [];
    const v6 = createHttpServer((req, res) => {
      paths.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>v6</title><p>hi</p>');
    });
    await new Promise<void>((r) => v6.listen(0, '::1', r));
    const port = String((v6.address() as { port: number }).port);
    const other = new Session(
      loadConfig({
        TARGET_URL: `http://localhost:${port}/`,
        PROJECT_ROOT: root,
        LOG_LEVEL: 'error',
      }),
      createLogger({ level: 'error', write: () => undefined }),
    );
    try {
      await other.start();
      await other.scan('seo', { confirm: false });
      expect(paths).toContain('/robots.txt'); // the HTTP probes reached ::1 too, not just the browser
    } finally {
      await other.close();
      await new Promise((r) => v6.close(r));
    }
  }, 60_000);

  it('emits target.offline and a failed scan.finished when the target is down', async () => {
    await expect(session.scan('seo', { confirm: false })).rejects.toThrow(/not reachable/);
    const finished = events.find((e) => e.type === 'scan.finished');
    expect(finished).toMatchObject({ run: { status: 'failed' } });
    expect(events.some((e) => e.type === 'target.offline')).toBe(true);
  }, 30_000);

  it('keeps an ignored issue ignored on re-scan; un-ignore reopens it', async () => {
    const [issue] = (await session.scan('dependencies', { confirm: false })).issues;
    if (issue === undefined) throw new Error('expected a finding');
    expect((await session.setIgnored(issue.id, true)).status).toBe('ignored');
    await session.scan('dependencies', { confirm: false });
    expect(session.getIssue(issue.id).status).toBe('ignored');
    expect((await session.setIgnored(issue.id, false)).status).toBe('found');
  });
});

describe('Session start after a crash', () => {
  it('closes fixes and fix runs a killed process left in progress', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-crash-')));
    const config = loadConfig({
      TARGET_URL: `http://127.0.0.1:${String(await closedPort())}/`,
      PROJECT_ROOT: root,
      LOG_LEVEL: 'error',
    });
    const logger = createLogger({ level: 'error', write: () => undefined });
    const now = new Date().toISOString();
    const first = new Session(config, logger);
    await first.start();
    const runId = randomUUID();
    const fixId = randomUUID();
    await first.store.putFixRun({
      id: runId,
      status: 'running',
      total: 2,
      done: 0,
      fix_ids: [fixId],
      started_at: now,
      finished_at: null,
    });
    await first.store.putFix({
      id: fixId,
      issue_id: randomUUID(),
      run_id: runId,
      plan_id: randomUUID(),
      source: 'autofix',
      summary: 'x',
      risk: 'low',
      needs_review: false,
      diff: '',
      files: [{ path: 'index.html', before: 'a'.repeat(64), after: null }],
      backup_path: `.fixitbro/backups/${fixId}`,
      status: 'fixing',
      step: 'Applying',
      reason: null,
      created_at: now,
      updated_at: now,
    });
    await first.close();

    const second = new Session(config, logger);
    await second.start();
    expect(second.store.getFixRun(runId)).toMatchObject({ status: 'done' });
    const fix = second.store.getFix(fixId);
    expect(fix).toMatchObject({ status: 'failed', step: null });
    expect(fix?.reason).toContain(`.fixitbro/backups/${fixId}`);
    await second.close();
    rmSync(root, { recursive: true, force: true });
  });
});

describe('Session: dev server still starting', () => {
  it('does not report the refused loads of the startup retry as network issues', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-late-')));
    const port = await closedPort();
    const session = new Session(
      loadConfig({
        TARGET_URL: `http://127.0.0.1:${String(port)}/`,
        PROJECT_ROOT: root,
        LOG_LEVEL: 'error',
      }),
      createLogger({ level: 'error', write: () => undefined }),
    );
    await session.start();
    // The dev server starts listening 1.5 s after the first page load is attempted.
    const server = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>late</title><p>up</p>');
    });
    const timer = setTimeout(() => server.listen(port, '127.0.0.1'), 1500);
    try {
      const issues = await session.collectBrowser({ reload: true, waitMs: 300 });
      expect(issues.filter((i) => i.type === 'network')).toEqual([]);
    } finally {
      clearTimeout(timer);
      await session.close();
      await new Promise((r) => server.close(r));
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
