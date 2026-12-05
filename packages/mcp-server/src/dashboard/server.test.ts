import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { connect, createServer, type AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '@fixitbro/core';
import { createLogger, loadConfig, type Issue } from '@fixitbro/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardServer } from './server.js';

interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function closedPort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo;
      srv.close(() => {
        resolve(port);
      });
    });
  });
}

describe('DashboardServer', () => {
  let root: string;
  let staticDir: string;
  let session: Session;
  let dash: DashboardServer;
  let targetUrl: string;
  let scans: number;
  let finishScan: () => void;
  const stdout = vi.spyOn(process.stdout, 'write');

  const send = (
    path: string,
    opts: { method?: string; headers?: Record<string, string>; body?: string; auth?: boolean } = {},
  ): Promise<Res> =>
    new Promise((resolve, reject) => {
      const headers: Record<string, string> = {
        host: `127.0.0.1:${String(dash.port)}`,
        ...(opts.auth === false ? {} : { authorization: `Bearer ${dash.token}` }),
        ...(opts.body === undefined
          ? {}
          : {
              'content-type': 'application/json',
              origin: `http://127.0.0.1:${String(dash.port)}`,
            }),
        ...opts.headers,
      };
      const req = httpRequest(
        { host: '127.0.0.1', port: dash.port, path, method: opts.method ?? 'GET', headers },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => (body += c));
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
          });
        },
      );
      req.on('error', reject);
      req.end(opts.body);
    });

  /** Opens /api/events, collects raw text until `until` matches, then aborts. */
  const readEvents = (headers: Record<string, string>, until: RegExp): Promise<string> =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: dash.port,
          path: '/api/events',
          headers: {
            host: `127.0.0.1:${String(dash.port)}`,
            authorization: `Bearer ${dash.token}`,
            ...headers,
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => {
            text += c;
            if (until.test(text)) {
              req.destroy();
              resolve(text);
            }
          });
          res.on('end', () => {
            resolve(text);
          });
        },
      );
      req.on('error', (e: NodeJS.ErrnoException) => {
        if (e.code !== 'ECONNRESET') reject(e);
      });
      req.end();
    });

  const fakeIssue = async (): Promise<Issue> => {
    const now = new Date().toISOString();
    return session.store.putIssue({
      id: crypto.randomUUID(),
      run_id: crypto.randomUUID(),
      fingerprint: `fp-${crypto.randomUUID()}`,
      type: 'console',
      severity: 'high',
      title: 'TypeError: x is undefined',
      file: 'app.js',
      line: 3,
      evidence_redacted: 'api_key=FAKE_API_KEY_EXAMPLE_123456',
      fix_kind: 'assisted',
      fix_hint: 'Guard the access.',
      prod_risk: 'The page breaks for users.',
      status: 'found',
      count: 1,
      details: {},
      created_at: now,
      updated_at: now,
    });
  };

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-dash-')));
    // Outside the project root, so it is not mistaken for the app's HTML entry.
    staticDir = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-static-')));
    mkdirSync(join(staticDir, 'assets'), { recursive: true });
    writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>FixItBro</title>');
    writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log(1);');
    targetUrl = `http://127.0.0.1:${String(await closedPort())}/`;
    const config = loadConfig({
      TARGET_URL: targetUrl,
      PROJECT_ROOT: root,
      LOG_LEVEL: 'error',
    });
    const logger = createLogger({ level: 'debug', write: () => undefined });
    session = new Session(config, logger);
    await session.start();
    scans = 0;
    stdout.mockClear();
    dash = await DashboardServer.start({
      session,
      logger,
      port: 0,
      staticDir,
      scanCooldownMs: 60_000,
      maxClients: 2,
      startScan: () => {
        scans += 1;
        session.bus.emit({ type: 'scan.started', run: fakeRun() });
        return new Promise<void>((resolve) => {
          finishScan = () => {
            session.bus.emit({ type: 'scan.finished', run: { ...fakeRun(), status: 'done' } });
            resolve();
          };
        });
      },
    });
  });

  afterEach(async () => {
    await dash.close();
    await session.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(staticDir, { recursive: true, force: true });
  });

  const fakeRun = () => ({
    id: '00000000-0000-4000-8000-000000000001',
    target_url: targetUrl,
    started_at: new Date().toISOString(),
    finished_at: null,
    status: 'running' as const,
    summary: {
      by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      by_status: { found: 0, fixing: 0, fixed: 0, verified: 0, failed: 0, ignored: 0 },
    },
  });

  it('binds 127.0.0.1 only and returns a URL with the token in the fragment', async () => {
    expect(dash.address).toBe('127.0.0.1');
    // Not reachable on any other interface.
    const other = Object.values(networkInterfaces())
      .flat()
      .find((i) => i !== undefined && i.family === 'IPv4' && !i.internal);
    if (other !== undefined) {
      const reached = await new Promise<boolean>((resolve) => {
        const sock = connect({ host: other.address, port: dash.port, timeout: 1000 });
        sock.once('connect', () => {
          sock.destroy();
          resolve(true);
        });
        sock.once('error', () => {
          resolve(false);
        });
        sock.once('timeout', () => {
          sock.destroy();
          resolve(false);
        });
      });
      expect(reached).toBe(false);
    }
    expect(dash.url).toBe(`http://127.0.0.1:${String(dash.port)}/#token=${dash.token}`);
    expect(dash.token.length).toBeGreaterThanOrEqual(40);
  });

  it('falls back to a random port when the preferred one is busy', async () => {
    const other = await DashboardServer.start({
      session,
      logger: createLogger({ level: 'error', write: () => undefined }),
      port: dash.port,
      staticDir,
    });
    expect(other.port).not.toBe(dash.port);
    expect(other.token).not.toBe(dash.token);
    await other.close();
  });

  it('requires the token on every API route', async () => {
    for (const path of ['/api/state', '/api/events']) {
      expect((await send(path, { auth: false })).status).toBe(401);
      expect(
        (await send(path, { auth: false, headers: { authorization: 'Bearer nope' } })).status,
      ).toBe(401);
    }
    const res = await send('/api/scan', { method: 'POST', body: '{}', auth: false });
    expect(res.status).toBe(401);
    expect(res.body).not.toContain(dash.token);
  });

  it('rejects a foreign Host (DNS rebinding) and a foreign Origin with a generic 403', async () => {
    const rebinding = await send('/api/state', {
      headers: { host: `evil.example:${String(dash.port)}` },
    });
    expect(rebinding.status).toBe(403);
    expect(rebinding.body).toBe('{"error":"Forbidden"}');
    expect((await send('/', { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await send('/api/state', { headers: { host: '127.0.0.1:1' } })).status).toBe(403);
    expect((await send('/api/state', { headers: { origin: 'http://evil.example' } })).status).toBe(
      403,
    );
    expect((await send('/api/state', { headers: { origin: 'null' } })).status).toBe(403);
    // POST needs a matching Origin.
    const noOrigin = await send('/api/scan', {
      method: 'POST',
      body: '{}',
      headers: { origin: '' },
    });
    expect(noOrigin.status).toBe(403);
    expect(
      (await send('/api/state', { headers: { host: `localhost:${String(dash.port)}` } })).status,
    ).toBe(200);
  });

  it('serves state with runs, issues and counts, no-store', async () => {
    await fakeIssue();
    const res = await send('/api/state');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const state = JSON.parse(res.body) as {
      issues: Issue[];
      counts: { open: number; by_severity: Record<string, number> };
      scanning: boolean;
      last_event_id: number;
    };
    expect(state.issues).toHaveLength(1);
    expect(state.counts.open).toBe(1);
    expect(state.counts.by_severity.high).toBe(1);
    expect(state.scanning).toBe(false);
    expect(res.body).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
  });

  it('streams events and replays missed ones after Last-Event-ID', async () => {
    const at = () => new Date().toISOString();
    session.bus.emit({ type: 'tool.called', tool: 'scan_seo', status: 'started', at: at() });
    session.bus.emit({ type: 'tool.called', tool: 'scan_seo', status: 'ok', at: at() });
    session.bus.emit({ type: 'tool.called', tool: 'scan_assets', status: 'started', at: at() });
    const text = await readEvents({ 'last-event-id': '1' }, /scan_assets/);
    expect(text).not.toMatch(/^id: 1$/m);
    expect(text).toMatch(/^id: 2$/m);
    expect(text).toMatch(/^id: 3$/m);
    expect(text).toContain('"tool":"scan_assets"');
    // An id from a previous server start cannot be replayed: tell the client to refetch.
    expect(await readEvents({ 'last-event-id': '999' }, /event: reset/)).toContain('event: reset');
  });

  it('caps SSE connections', async () => {
    const open = [readEvents({}, /never/), readEvents({}, /never/)];
    await new Promise((r) => setTimeout(r, 100));
    expect((await send('/api/events')).status).toBe(503);
    await dash.close();
    await Promise.allSettled(open);
  });

  it('runs one scan at a time and rate limits with Retry-After', async () => {
    const first = await send('/api/scan', { method: 'POST', body: '{}' });
    expect(first.status).toBe(202);
    expect((await send('/api/scan', { method: 'POST', body: '{}' })).status).toBe(409);
    finishScan();
    const limited = await send('/api/scan', { method: 'POST', body: '{}' });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(scans).toBe(1);
  });

  it('blocks a dashboard scan while an MCP scan runs', async () => {
    session.bus.emit({ type: 'scan.started', run: fakeRun() });
    expect((await send('/api/scan', { method: 'POST', body: '{}' })).status).toBe(409);
    expect(scans).toBe(0);
  });

  it('starts with scanning=true when a session run is already in progress', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const putRun = session.store.putRun.bind(session.store);
    let calls = 0;
    const spy = vi.spyOn(session.store, 'putRun').mockImplementation(async (run) => {
      calls += 1;
      if (calls === 2) await gate; // hold finishRun: the run stays in progress
      return putRun(run);
    });
    const pending = session.collectServer([]);
    await vi.waitFor(() => {
      expect(calls).toBe(2);
    });
    await dash.close();
    dash = await DashboardServer.start({
      session,
      logger: createLogger({ level: 'error', write: () => undefined }),
      port: 0,
      staticDir,
    });
    const state = JSON.parse((await send('/api/state')).body) as { scanning: boolean };
    expect(state.scanning).toBe(true);
    release();
    await pending;
    spy.mockRestore();
  });

  describe('fix endpoints', () => {
    const langIssue = async (): Promise<Issue> => {
      writeFileSync(join(root, 'index.html'), '<!doctype html>\n<html>\n<head></head>\n</html>\n');
      const base = await fakeIssue();
      return session.store.putIssue({
        ...base,
        type: 'seo',
        severity: 'low',
        title: 'Missing lang on <html>',
        file: null,
        line: null,
        fix_kind: 'autofix',
        details: { scanner: 'seo', rule: 'lang_missing' },
      });
    };
    const post = (path: string, body: unknown, extra: Parameters<typeof send>[1] = {}) =>
      send(path, { method: 'POST', body: JSON.stringify(body), ...extra });

    it('dry run returns the diff and writes nothing', async () => {
      const issue = await langIssue();
      const res = await post(`/api/issues/${issue.id}/dry-run`, {});
      expect(res.status).toBe(200);
      const { plan } = JSON.parse(res.body) as { plan: { diff: string; files: string[] } };
      expect(plan.files).toEqual(['index.html']);
      expect(plan.diff).toContain('+<html lang="en">');
      expect(readFileSync(join(root, 'index.html'), 'utf8')).toContain('<html>\n');
    });

    it('applies only stored plans: raw edits are rejected, unknown plans are refused', async () => {
      const issue = await langIssue();
      const raw = await post(`/api/issues/${issue.id}/fix`, {
        edits: [{ path: 'index.html', find: '<html>', replace: '<html lang="x">' }],
      });
      expect(raw.status).toBe(400);
      const unknown = await post(`/api/issues/${issue.id}/fix`, { planId: crypto.randomUUID() });
      expect(unknown.status).toBe(404);
      expect(readFileSync(join(root, 'index.html'), 'utf8')).toContain('<html>\n');
    });

    it('answers 409 while another fix runs (mutex)', async () => {
      let release = (): void => undefined;
      const held = session.fixes.exclusive(() => new Promise<void>((r) => (release = r)));
      expect((await post('/api/fix-all', { confirm: true })).status).toBe(409);
      const issue = await langIssue();
      const { plan } = JSON.parse((await post(`/api/issues/${issue.id}/dry-run`, {})).body) as {
        plan: { planId: string };
      };
      expect((await post(`/api/issues/${issue.id}/fix`, { planId: plan.planId })).status).toBe(409);
      release();
      await held;
    });

    it('reports a fix that fails in the background as a fix.failed event', async () => {
      const issue = await langIssue();
      const { plan } = JSON.parse((await post(`/api/issues/${issue.id}/dry-run`, {})).body) as {
        plan: { planId: string };
      };
      // The file changes after the preview: apply refuses the stale plan after the 202.
      writeFileSync(join(root, 'index.html'), '<!doctype html>\n<html>\n<body></body>\n</html>\n');
      const failed: unknown[] = [];
      session.bus.on('fix.failed', (e) => failed.push(e));
      expect((await post(`/api/issues/${issue.id}/fix`, { planId: plan.planId })).status).toBe(202);
      await vi.waitFor(() => {
        expect(failed).toEqual([
          expect.objectContaining({ issue_id: issue.id, reason: 'File changed, re-plan.' }),
        ]);
      });
    });

    it('fix-all without confirm lists the files that will change', async () => {
      await langIssue();
      const res = await post('/api/fix-all', { confirm: false });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({ files: ['index.html'] });
    });

    it('undo: unknown id 404; token, Origin and rate limit apply', async () => {
      expect((await post(`/api/fixes/${crypto.randomUUID()}/undo`, {})).status).toBe(404);
      const id = crypto.randomUUID();
      expect((await post(`/api/fixes/${id}/undo`, {}, { auth: false })).status).toBe(401);
      const evil = await post(
        `/api/fixes/${id}/undo`,
        {},
        { headers: { origin: 'http://evil.test' } },
      );
      expect(evil.status).toBe(403);
      const replies = [];
      for (let i = 0; i < 25; i += 1) replies.push(await post('/api/fix-all', { confirm: false }));
      const limited = replies.find((r) => r.status === 429);
      expect(limited).toBeDefined();
      const wait = Number(limited?.headers['retry-after']);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(10);
    });
  });

  it('caps the body size and rejects bad input', async () => {
    const big = JSON.stringify({ ignored: true, pad: 'x'.repeat(5000) });
    const issue = await fakeIssue();
    const path = `/api/issues/${issue.id}/ignore`;
    expect((await send(path, { method: 'POST', body: big })).status).toBe(413);
    expect((await send(path, { method: 'POST', body: '{nope' })).status).toBe(400);
    expect((await send(path, { method: 'POST', body: '{"ignored":"yes"}' })).status).toBe(400);
    expect((await send(path, { method: 'POST', body: '{"ignored":true,"x":1}' })).status).toBe(400);
    expect((await send('/api/scan', { method: 'POST', body: '{"group":"all"}' })).status).toBe(400);
    expect(
      (
        await send(path, {
          method: 'POST',
          body: '{"ignored":true}',
          headers: { 'content-type': 'text/plain' },
        })
      ).status,
    ).toBe(415);
    expect(
      (await send('/api/issues/not-a-uuid/ignore', { method: 'POST', body: '{"ignored":true}' }))
        .status,
    ).toBe(400);
    const missing = `/api/issues/${crypto.randomUUID()}/ignore`;
    expect((await send(missing, { method: 'POST', body: '{"ignored":true}' })).status).toBe(404);
  });

  it('ignores and un-ignores an issue', async () => {
    const issue = await fakeIssue();
    const path = `/api/issues/${issue.id}/ignore`;
    const res = await send(path, { method: 'POST', body: '{"ignored":true}' });
    expect(res.status).toBe(200);
    expect(session.getIssue(issue.id).status).toBe('ignored');
    await send(path, { method: 'POST', body: '{"ignored":false}' });
    expect(session.getIssue(issue.id).status).toBe('found');
  });

  it('returns 404 for unknown routes and serves the app with strict headers', async () => {
    expect((await send('/api/nope')).status).toBe(404);
    expect(
      (
        await send('/api/state', {
          method: 'DELETE',
          headers: { origin: `http://127.0.0.1:${String(dash.port)}` },
        })
      ).status,
    ).toBe(404);
    expect((await send('/assets/missing.js', { auth: false })).status).toBe(404);
    expect((await send('/../package.json', { auth: false })).status).toBe(404);
    const page = await send('/', { auth: false });
    expect(page.status).toBe(200);
    expect(page.body).toContain('FixItBro');
    const csp = String(page.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    // Client-side routes fall back to the app shell.
    expect((await send('/issues', { auth: false })).body).toContain('FixItBro');
    const js = await send('/assets/app.js', { auth: false });
    expect(js.headers['content-type']).toContain('text/javascript');
  });

  it('never writes to stdout (MCP stdio owns it)', async () => {
    await send('/api/state');
    await send('/api/state', { auth: false });
    await send('/api/scan', { method: 'POST', body: '{bad' });
    await send('/nope.js', { auth: false });
    await readEvents({ 'last-event-id': '0' }, /:/);
    await dash.close();
    expect(stdout).not.toHaveBeenCalled();
  });
});
