import { describe, expect, it } from 'vitest';
import { redactQuery } from '../collectors/network.js';
import { buildIssue } from './build.js';
import type { RawConsoleEvent, RawNetworkEvent } from './raw.js';

const ctx = { projectRoot: process.cwd(), targetOrigin: 'http://localhost:3000' };

const net = (url: string): RawNetworkEvent => ({
  source: 'network',
  method: 'GET',
  url,
  status: 500,
  resourceType: 'fetch',
  cause: 'server_error',
  errorText: null,
});

const consoleEvent = (message: string, line: number): RawConsoleEvent => ({
  source: 'console',
  kind: 'uncaught_exception',
  message,
  frames: [{ fn: null, url: 'http://localhost:3000/app.js', line, column: 3 }],
  stack: null,
});

describe('redactQuery', () => {
  it('masks query values and drops hash and credentials', () => {
    expect(redactQuery('http://u:p@localhost:3000/api?token=abc123&page=2#frag')).toBe(
      'http://localhost:3000/api?token=REDACTED&page=REDACTED',
    );
  });
});

describe('buildIssue', () => {
  it('marks calls to non-local origins as external', () => {
    expect(buildIssue(net('https://api.example.com/v1/x'), ctx).details).toMatchObject({
      external: true,
      same_origin: false,
      path: 'https://api.example.com/v1/x',
    });
    expect(buildIssue(net('http://localhost:3000/api/x'), ctx).details).toMatchObject({
      external: false,
      path: '/api/x',
    });
  });

  it('keeps one fingerprint when only the line or volatile numbers change', () => {
    const a = buildIssue(consoleEvent('Error: request 1234 failed', 10), ctx);
    const b = buildIssue(consoleEvent('Error: request 9876 failed', 42), ctx);
    expect(a.fingerprint).toBe(b.fingerprint);
    const other = buildIssue(consoleEvent('Error: other failure', 10), ctx);
    expect(other.fingerprint).not.toBe(a.fingerprint);
  });

  it('keeps one network fingerprint across query values', () => {
    const a = buildIssue(net(redactQuery('http://localhost:3000/api?id=1')), ctx);
    const b = buildIssue(net(redactQuery('http://localhost:3000/api?id=2')), ctx);
    expect(a.fingerprint).toBe(b.fingerprint);
  });
});
