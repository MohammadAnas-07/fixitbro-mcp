import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanStore } from './clean.js';

describe('fixitbro-mcp clean', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const project = () => {
    const root = mkdtempSync(join(tmpdir(), 'fixitbro-clean-'));
    dirs.push(root);
    mkdirSync(join(root, '.fixitbro', 'backups', 'x'), { recursive: true });
    writeFileSync(join(root, '.fixitbro', 'runs.json'), '[]');
    writeFileSync(join(root, 'keep.js'), 'ok');
    return root;
  };
  const run = (root: string, yes: boolean, answer: string | null) => {
    const lines: string[] = [];
    const code = cleanStore({
      root,
      yes,
      ask: answer === null ? null : () => Promise.resolve(answer),
      out: (l) => lines.push(l),
    });
    return code.then((c) => ({ code: c, text: lines.join('\n') }));
  };

  it('deletes .fixitbro only after "y", and nothing else', async () => {
    const root = project();
    expect((await run(root, false, 'n')).text).toMatch(/Cancelled/);
    expect(existsSync(join(root, '.fixitbro'))).toBe(true);
    expect((await run(root, false, 'y')).code).toBe(0);
    expect(existsSync(join(root, '.fixitbro'))).toBe(false);
    expect(existsSync(join(root, 'keep.js'))).toBe(true);
  });

  it('refuses without a terminal unless --yes', async () => {
    const root = project();
    expect(await run(root, false, null)).toMatchObject({ code: 1 });
    expect(existsSync(join(root, '.fixitbro'))).toBe(true);
    expect(await run(root, true, null)).toMatchObject({ code: 0 });
    expect(existsSync(join(root, '.fixitbro'))).toBe(false);
  });

  it('does not follow a symlinked .fixitbro', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fixitbro-clean-'));
    const outside = mkdtempSync(join(tmpdir(), 'fixitbro-outside-'));
    dirs.push(root, outside);
    writeFileSync(join(outside, 'precious.txt'), 'keep');
    symlinkSync(outside, join(root, '.fixitbro'), 'junction');
    expect(await run(root, true, null)).toMatchObject({ code: 1 });
    expect(existsSync(join(outside, 'precious.txt'))).toBe(true);
  });

  it('says so when there is nothing to clean', async () => {
    const root = mkdtempSync(join(tmpdir(), 'fixitbro-clean-'));
    dirs.push(root);
    expect((await run(root, true, null)).text).toMatch(/Nothing to clean/);
  });
});
