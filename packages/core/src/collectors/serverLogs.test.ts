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
