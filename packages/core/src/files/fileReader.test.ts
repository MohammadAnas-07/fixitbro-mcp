import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readProjectFile } from './fileReader.js';

let base: string;
let root: string;
let outside: string;

beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'fixitbro-reader-')));
  root = join(base, 'project');
  outside = join(base, 'outside');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  const lines = Array.from(
    { length: 40 },
    (_, i) => `const line${String(i + 1)} = ${String(i + 1)};`,
  );
  writeFileSync(join(root, 'src', 'app.js'), lines.join('\n'));
  writeFileSync(join(root, 'src', 'config.js'), "const api_key = 'FAKE_API_KEY_EXAMPLE_123456';\n");
  writeFileSync(join(root, '.env'), 'API_KEY=FAKE_API_KEY_EXAMPLE\n');
  writeFileSync(join(root, '.env.local'), 'API_KEY=FAKE_API_KEY_EXAMPLE\n');
  writeFileSync(join(root, 'server.key'), 'FAKE_KEY_EXAMPLE\n');
  writeFileSync(join(root, '.git', 'config'), '[core]\n');
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'x\n');
  writeFileSync(join(root, 'big.js'), 'x'.repeat(201 * 1024));
  writeFileSync(join(outside, 'secret.txt'), 'outside\n');
  // Directory junctions need no admin rights on Windows; plain symlinks elsewhere.
  symlinkSync(outside, join(root, 'escape'), 'junction');
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('readProjectFile', () => {
  it('returns a numbered window around the target line', () => {
    const out = readProjectFile(root, 'src/app.js', 20, 3);
    expect(out).toMatchObject({ file: 'src/app.js', startLine: 17, endLine: 23, totalLines: 40 });
    expect(out.code.split('\n')).toHaveLength(7);
    expect(out.code).toContain('> 20 | const line20 = 20;');
    expect(out.code).toContain('  17 | const line17 = 17;');
  });

  it('redacts secrets in the returned code', () => {
    const out = readProjectFile(root, 'src/config.js', 1, 3);
    expect(out.code).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
  });

  it.each([
    ['../../etc/passwd', /outside PROJECT_ROOT/],
    ['src/../../outside/secret.txt', /outside PROJECT_ROOT/],
    ['/etc/passwd', /outside PROJECT_ROOT/],
    ['C:\\Windows\\win.ini', /outside PROJECT_ROOT/],
    ['escape/secret.txt', /outside PROJECT_ROOT/],
    ['.env', /blocked/],
    ['.env.local', /blocked/],
    ['server.key', /blocked/],
    ['.git/config', /blocked/],
    ['node_modules/pkg/index.js', /blocked/],
    ['big.js', /too large/],
    ['src/missing.js', /not found/],
    ['src/app.js\0.png', /invalid/],
  ])('refuses %s', (path, message) => {
    expect(() => readProjectFile(root, path, 1)).toThrow(message);
  });
});
