import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@fixitbro/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { detectServerErrors, ServerLogs, type LogLine } from './serverLogs.js';

const lines = (...texts: string[]): LogLine[] =>
  texts.map((text, i) => ({ seq: i + 1, at: null, stream: 'stdout', text }));

describe('detectServerErrors', () => {
  it('finds each error kind and attaches stack lines to their header', () => {
    const found = detectServerErrors(
      lines(
        'server listening on 3000',
        'GET /api 200 4ms',
        'Error: listen EADDRINUSE: address already in use :::3000',
        "Error: Cannot find module 'express'",
        'Error [ERR_MODULE_NOT_FOUND]: Cannot find package',
        'TypeError: x is not a function',
        '    at handler (file:///app/server.js:16:9)',
        '    at Server.emit (node:events:518:28)',
        'request done',
        '[fixitbro] dev command exited with code 1',
        '[fixitbro] dev command exited with code 0',
      ),
    );
    expect(found.map((e) => e.kind)).toEqual([
      'port_in_use',
      'module_not_found',
      'module_not_found',
      'exception',
      'exit_code',
    ]);
    const typeError = found[3];
    expect(typeError?.frames.map((f) => f.line)).toEqual([16, 518]);
    expect(typeError?.stack.split('\n')).toHaveLength(3);
  });

  it('ignores ordinary lines', () => {
    expect(detectServerErrors(lines('ready in 300ms', 'errors: 0', 'GET /error-page 200'))).toEqual(
      [],
    );
  });
});

describe('ServerLogs with LOG_FILE', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-logs-')));
  const file = join(dir, 'dev.log');
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('tails the file, reads only new lines after a cursor and redacts', () => {
    writeFileSync(file, 'one\ntwo\nthree\n');
    const logs = new ServerLogs(
      { devCommand: null, logFile: file, cwd: dir },
      createLogger({ level: 'error', write: () => undefined }),
    );
    expect(logs.source).toBe('log_file');
    expect(logs.tail(2).map((l) => l.text)).toEqual(['two', 'three']);

    const cursor = logs.cursor();
    appendFileSync(file, 'four api_key=FAKE_API_KEY_EXAMPLE_123456\n');
    const fresh = logs.since(cursor);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]?.text).toMatch(/^four api_key=/);
    expect(fresh[0]?.text).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
  });
});

describe('ServerLogs with DEV_COMMAND', () => {
  const quiet = createLogger({ level: 'error', write: () => undefined });

  async function runToExit(devCommand: string[]): Promise<string[]> {
    const logs = new ServerLogs({ devCommand, logFile: null, cwd: process.cwd() }, quiet);
    logs.start();
    for (let i = 0; i < 200; i += 1) {
      const texts = logs.all().map((l) => l.text);
      if (texts.some((t) => t.includes('dev command exited'))) return texts;
      await new Promise((r) => setTimeout(r, 50));
    }
    await logs.stop();
    throw new Error('dev command did not exit');
  }

  // Bare `npm` is `npm.cmd` on Windows: plain spawn without a shell fails with ENOENT there.
  it.each(['npm', 'npx'])('runs %s through its platform shim without a shell', async (program) => {
    const texts = await runToExit([program, '--version']);
    expect(texts.some((t) => /^\d+\.\d+\.\d+/.test(t))).toBe(true);
    expect(texts.at(-1)).toContain('exited with code 0');
  });

  it('passes args literally (no shell expansion)', async () => {
    const texts = await runToExit(['node', '-e', 'console.log(process.argv[1])', '%PATH% $HOME']);
    expect(texts).toContain('%PATH% $HOME');
  });
});

describe.skipIf(process.platform === 'win32')('ServerLogs.stop on POSIX', () => {
  const quiet = createLogger({ level: 'error', write: () => undefined });
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('kills a child that ignores SIGTERM even when the wrapper exits on SIGTERM', async () => {
    // The wrapper prints its child's pid, exits on TERM; the child ignores TERM.
    const script =
      'sh -c \'trap "" TERM; while :; do sleep 1; done\' & echo "child $!"; trap "exit 0" TERM; wait';
    const logs = new ServerLogs(
      { devCommand: ['sh', '-c', script], logFile: null, cwd: process.cwd() },
      quiet,
    );
    logs.start();
    let pid = 0;
    for (let i = 0; i < 100 && pid === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const line = logs.all().find((l) => l.text.startsWith('child '));
      pid = Number(line?.text.slice(6) ?? 0);
    }
    expect(pid).toBeGreaterThan(0);
    await logs.stop(500);
    for (let i = 0; i < 20 && alive(pid); i += 1) await new Promise((r) => setTimeout(r, 50));
    const survived = alive(pid);
    if (survived) process.kill(pid, 'SIGKILL');
    expect(survived).toBe(false);
  }, 15_000);
});
