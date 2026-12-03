import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
