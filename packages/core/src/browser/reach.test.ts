import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveTarget } from './reach.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** A fixture dev server bound to exactly one loopback address. */
async function listenOn(host: string, port = 0): Promise<number> {
  const srv = createServer((_req, res) => res.end('ok'));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(port, host, r));
  return (srv.address() as AddressInfo).port;
}

describe('resolveTarget', () => {
  it('uses ::1 when the dev server listens only there (Vite on Windows)', async () => {
    const port = await listenOn('::1');
    const r = await resolveTarget(`http://localhost:${String(port)}/`);
    expect(r.url).toBe(`http://[::1]:${String(port)}/`);
  });

  it('uses 127.0.0.1 when the dev server listens only there', async () => {
    const port = await listenOn('127.0.0.1');
    const r = await resolveTarget(`http://localhost:${String(port)}/app?x=1`);
    expect(r.url).toBe(`http://127.0.0.1:${String(port)}/app?x=1`);
  });

  it('keeps the URL as given when it already answers', async () => {
    const port = await listenOn('127.0.0.1');
    const r = await resolveTarget(`http://127.0.0.1:${String(port)}/`);
    expect(r.url).toBe(`http://127.0.0.1:${String(port)}/`);
  });

  it('offline: names every address tried and suggests --host 127.0.0.1', async () => {
    const port = await listenOn('127.0.0.1');
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
    const r = await resolveTarget(`http://localhost:${String(port)}/`);
    expect(r.url).toBeNull();
    for (const a of ['localhost', '127.0.0.1', '[::1]']) expect(r.message).toContain(a);
    expect(r.message).toContain('--host 127.0.0.1');
  });

  it('never probes a non-local host', async () => {
    await expect(resolveTarget('http://example.com/')).rejects.toThrow(/localhost/i);
  });
});
