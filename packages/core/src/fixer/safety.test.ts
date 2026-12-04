import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixRefusedError } from '../errors.js';
import { isLeakedSecret, resolveWritable, ROTATE_FIRST } from './safety.js';

describe('resolveWritable', () => {
  let root: string;
  let outside: string;
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-safety-')));
    outside = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-outside-')));
    writeFileSync(join(root, 'index.html'), '<html></html>');
    writeFileSync(join(outside, 'victim.js'), 'x');
    writeFileSync(join(root, 'big.js'), 'x'.repeat(200 * 1024 + 1));
    mkdirSync(join(root, 'src'));
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('accepts a project file and a new file in an existing project folder', () => {
    expect(resolveWritable(root, 'index.html')).toEqual({
      abs: join(root, 'index.html'),
      path: 'index.html',
      exists: true,
    });
    expect(resolveWritable(root, 'src/new.js').exists).toBe(false);
  });

  it.each(['../victim.js', 'src/../../victim.js', '/etc/passwd', 'C:\\Windows\\win.ini', 'a\0b'])(
    'refuses traversal or absolute path %j',
    (path) => {
      expect(() => resolveWritable(root, path)).toThrow(FixRefusedError);
    },
  );

  it.each([
    '.env',
    '.env.local',
    'certs/server.pem',
    'id.key',
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    '.git/config',
    'node_modules/x/index.js',
    'dist/app.js',
    'build/index.html',
    '.next/server.js',
    '.fixitbro/issues.json',
  ])('refuses protected file %j', (path) => {
    expect(() => resolveWritable(root, path)).toThrow(/protected/);
  });

  it('refuses files over 200 KB', () => {
    expect(() => resolveWritable(root, 'big.js')).toThrow(/200 KB/);
  });

  it('refuses a symlink that escapes the root', (ctx) => {
    try {
      symlinkSync(join(outside, 'victim.js'), join(root, 'link.js'));
    } catch (error) {
      // Windows needs Developer Mode or admin for symlinks; Linux CI runs this.
      if ((error as NodeJS.ErrnoException).code === 'EPERM') ctx.skip();
      throw error;
    }
    expect(() => resolveWritable(root, 'link.js')).toThrow(/outside PROJECT_ROOT/);
  });
});

describe('isLeakedSecret', () => {
  const issue = (rule: string): Issue =>
    ({ type: 'secret', details: { scanner: 'project_secrets', rule } }) as unknown as Issue;

  it('treats every secret finding as leaked except .gitignore coverage and stored tokens', () => {
    expect(isLeakedSecret(issue('aws_access_key'))).toBe(true);
    expect(isLeakedSecret(issue('tracked_env'))).toBe(true);
    expect(isLeakedSecret(issue('gitignore_env'))).toBe(false);
    expect(isLeakedSecret(issue('storage_token'))).toBe(false);
    expect(ROTATE_FIRST).toMatch(/rotate the key first.*server env/i);
  });
});
