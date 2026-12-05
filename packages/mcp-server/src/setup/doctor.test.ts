import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDoctor } from './doctor.js';

describe('runDoctor', () => {
  it('broken setup: every failed check gets a fix hint and the exit code is 1', async () => {
    const lines: string[] = [];
    const code = await runDoctor({
      nodeVersion: '18.19.0',
      projectRoot: join(tmpdir(), 'fixitbro-does-not-exist'),
      target: 'http://localhost:5999',
      claudePath: null,
      run: () => Promise.reject(new Error('must not run without claude')),
      chromiumInstalled: () => false,
      reachable: () => Promise.resolve(false),
      out: (line) => lines.push(line),
    });
    expect(code).toBe(1);
    const text = lines.join('\n').split('\n');
    expect(text.filter((l) => l.startsWith('[fail]'))).toHaveLength(7);
    expect(text.filter((l) => l.trim().startsWith('fix:'))).toHaveLength(7);
    expect(lines.join('\n')).toContain('npx playwright install chromium');
  });

  it('healthy setup exits 0', async () => {
    const lines: string[] = [];
    const code = await runDoctor({
      nodeVersion: '22.12.0',
      projectRoot: tmpdir(),
      target: 'http://localhost:5173',
      claudePath: '/bin/claude',
      run: () => Promise.resolve({ code: 0, stdout: 'Status: ✔ Connected', stderr: '' }),
      chromiumInstalled: () => true,
      reachable: () => Promise.resolve(true),
      out: (line) => lines.push(line),
    });
    expect(lines.filter((l) => l.startsWith('[fail]'))).toEqual([]);
    expect(code).toBe(0);
  });
});
