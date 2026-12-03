import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectSecretsScanner } from './projectSecrets.js';
import { runCommand } from './runCommand.js';
import { fakeHex, fakeStripeSecret, testContext } from './testing.js';

const git = (root: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], {
    cwd: root,
    stdio: 'ignore',
  });

describe('project secrets scanner', () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-proj-')));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const scan = async () => {
    const ctx = testContext({ projectRoot: root, run: runCommand });
    const found = await projectSecretsScanner.scan(ctx);
    return { found, notes: ctx.notes, json: JSON.stringify(found) };
  };

  it('finds a committed .env, a missing .gitignore rule, a hardcoded key and a real-looking .env.example value', async () => {
    const key = fakeStripeSecret();
    const sessionValue = `${fakeHex('session', 28)}Zk`;
    git(root, 'init', '-q');
    writeFileSync(join(root, '.gitignore'), 'node_modules\n');
    writeFileSync(join(root, '.env'), `SESSION_SECRET=${sessionValue}\n`);
    writeFileSync(join(root, '.env.example'), `SESSION_SECRET=${sessionValue}\nPORT=3000\n`);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'pay.ts'), `export const key = "${key}";\n`);
    mkdirSync(join(root, 'node_modules', 'lib'), { recursive: true });
    writeFileSync(join(root, 'node_modules', 'lib', 'index.js'), `const k = "${key}";\n`);
    git(root, 'add', '-A', '-f');

    const { found, json } = await scan();
    const titles = found.map((d) => d.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        '.env is committed to git',
        '.gitignore does not ignore .env, .env.local',
        'Stripe secret key hardcoded in src/pay.ts',
        '.env.example holds a real-looking value for SESSION_SECRET',
      ]),
    );
    expect(titles.some((t) => t.includes('node_modules'))).toBe(false);
    const hardcoded = found.find((d) => d.title.startsWith('Stripe secret key'));
    expect(hardcoded).toMatchObject({ severity: 'critical', fix_kind: 'manual', line: 1 });
    expect(hardcoded?.fix_hint).toMatch(/rotate this key first/i);
    expect(json).not.toContain(key);
    expect(json).not.toContain(sessionValue);
  });

  it('is quiet on a tidy project', async () => {
    git(root, 'init', '-q');
    writeFileSync(join(root, '.gitignore'), '.env*\n!.env.example\n');
    writeFileSync(join(root, '.env'), `SESSION_SECRET=${fakeHex('s', 30)}\n`);
    writeFileSync(join(root, '.env.example'), 'SESSION_SECRET=\nAPI_KEY=your-api-key-here\n');
    writeFileSync(join(root, 'app.ts'), 'const key = process.env.API_KEY;\n');
    git(root, 'add', '-A');
    expect((await scan()).found).toEqual([]);
  });

  it('flags a real .env.* file the .gitignore does not cover', async () => {
    git(root, 'init', '-q');
    writeFileSync(join(root, '.gitignore'), '.env\n.env.local\n');
    writeFileSync(join(root, '.env.production'), `SESSION_SECRET=${fakeHex('p', 30)}\n`);
    const titles = (await scan()).found.map((d) => d.title);
    expect(titles).toContain('.gitignore does not ignore .env.production');
  });

  it('notes when the project is not a git repository', async () => {
    writeFileSync(join(root, '.gitignore'), '.env*\n');
    const { notes } = await scan();
    expect(notes.join(' ')).toMatch(/Not a git repository/);
  });
});
