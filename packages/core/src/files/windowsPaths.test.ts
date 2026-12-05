import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixItBroError } from '../errors.js';
import { resolveWritable } from '../fixer/safety.js';
import { resolveProjectFile } from './fileReader.js';
import { isInsideRoot, unsafePathReason } from './paths.js';

// Paths an AI client or a stack trace could send. Each must be refused by both the reader and the
// fix engine, on every OS (the checks are lexical first, then realpath + containment).
const REFUSED: [string, string][] = [
  ['backslash traversal', String.raw`..\outside\secret.txt`],
  ['backslash traversal inside', String.raw`src\..\..\outside\secret.txt`],
  ['mixed slashes', String.raw`src/..\../outside/secret.txt`],
  ['drive letter, lower case', String.raw`c:\Windows\win.ini`],
  ['drive letter, upper case', 'C:/Windows/win.ini'],
  ['drive-relative', String.raw`C:src\app.js`],
  ['extended-length prefix', String.raw`\\?\C:\Windows\win.ini`],
  ['UNC share', String.raw`\\server\share\file.js`],
  ['device namespace', String.raw`\\.\COM1`],
  ['8.3 short name', 'PNPM-L~1.YAM'],
  ['8.3 short folder', 'NODE_M~1/pkg/index.js'],
  ['alternate data stream', 'src/app.js::$DATA'],
  ['named stream', 'src/app.js:hidden'],
  ['reserved CON', 'CON'],
  ['reserved nul with extension', 'src/nul.txt'],
  ['reserved COM1', 'COM1.js'],
  ['reserved LPT9 folder', 'lpt9/x.js'],
  ['trailing dot', '.env.'],
  ['trailing space', 'pnpm-lock.yaml '],
  ['trailing dot on folder', '.git./config'],
  ['upper-case .ENV', '.ENV'],
  ['mixed-case .Env.Local', '.Env.Local'],
  ['upper-case .GIT folder', '.GIT/config'],
  ['upper-case node_modules', 'NODE_MODULES/pkg/index.js'],
  ['upper-case store', '.FIXITBRO/issues.json'],
  ['junction escape', 'escape/secret.txt'],
  ['control character', `src/app${String.fromCharCode(7)}.js`],
];

let base: string;
let root: string;

beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'fixitbro-win-')));
  root = join(base, 'project');
  const outside = join(base, 'outside');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  mkdirSync(join(root, '.fixitbro'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(root, 'src', 'app.js'), 'const a = 1;\n');
  writeFileSync(join(root, '.env'), 'API_KEY=FAKE_API_KEY_EXAMPLE\n');
  writeFileSync(join(root, '.env.local'), 'API_KEY=FAKE_API_KEY_EXAMPLE\n');
  writeFileSync(join(root, '.git', 'config'), '[core]\n');
  writeFileSync(join(root, '.fixitbro', 'issues.json'), '[]\n');
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'x\n');
  writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  writeFileSync(join(outside, 'secret.txt'), 'outside\n');
  // A directory junction needs no admin rights on Windows; on POSIX the type is ignored.
  symlinkSync(outside, join(root, 'escape'), 'junction');
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('Windows and path hardening', () => {
  it.each(REFUSED)('reader refuses %s', (_name, path) => {
    expect(() => resolveProjectFile(root, path)).toThrow(FixItBroError);
  });

  it.each(REFUSED)('fix engine refuses %s', (_name, path) => {
    expect(() => resolveWritable(root, path)).toThrow(FixItBroError);
  });

  it('flags each unsafe form lexically, before touching the disk', () => {
    const lexical = REFUSED.filter(
      ([name]) => !/upper-case|mixed-case|junction|traversal$/.test(name),
    );
    for (const [, path] of lexical) expect(unsafePathReason(path), path).not.toBeNull();
  });

  it('accepts normal paths with either slash', () => {
    expect(unsafePathReason('src/app.js')).toBeNull();
    expect(unsafePathReason(String.raw`src\app.js`)).toBeNull();
    expect(unsafePathReason('./src/app.js')).toBeNull();
    expect(resolveWritable(root, String.raw`src\app.js`).path).toBe('src/app.js');
    expect(readFileSync(resolveProjectFile(root, String.raw`src\app.js`), 'utf8')).toContain(
      'const a',
    );
  });

  it('compares a root whose drive letter differs only in case', () => {
    if (process.platform !== 'win32') return;
    const lower = root.charAt(0).toLowerCase() + root.slice(1);
    const upper = root.charAt(0).toUpperCase() + root.slice(1);
    expect(isInsideRoot(lower, join(upper, 'src', 'app.js'))).toBe(true);
    expect(resolveWritable(lower, 'src/app.js').path).toBe('src/app.js');
  });

  it('accepts a root given as an 8.3 short path (GitHub Windows runners use RUNNER~1)', () => {
    if (process.platform !== 'win32') return;
    const out = spawnSync('cmd', ['/d', '/s', '/c', `"for %I in ("${root}") do @echo %~sI"`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    const short = out.stdout.trim();
    // 8.3 names can be disabled per volume; then there is nothing to compare.
    if (short === '' || short.toLowerCase() === root.toLowerCase()) return;
    expect(short).toMatch(/~\d/);
    expect(resolveWritable(short, 'src/app.js').path).toBe('src/app.js');
    expect(resolveProjectFile(short, 'src/app.js')).toBe(join(root, 'src', 'app.js'));
  });
});
