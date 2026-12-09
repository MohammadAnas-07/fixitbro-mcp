import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runCommand } from '@fixitbro/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRows, parseScan, startHarness, type Harness } from './test-helpers.js';

const GIT_WRITES = new Set(['commit', 'push', 'add', 'stash', 'reset', 'checkout', 'rm', 'mv']);
const INSTALLS = new Set(['install', 'i', 'add', 'remove', 'ci', 'update']);

/** sha256 of every project file, skipping FixItBro's own store. */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      if (name === '.fixitbro' || name === 'node_modules') continue;
      if (statSync(abs).isDirectory()) walk(abs);
      else
        out.set(relative(root, abs), createHash('sha256').update(readFileSync(abs)).digest('hex'));
    }
  };
  walk(root);
  return out;
}

describe('fix tools end to end (broken-app copy)', () => {
  let h: Harness;
  const commands: string[][] = [];

  beforeAll(async () => {
    h = await startHarness(
      'broken-app',
      {},
      {
        run: (program, args, cwd) => {
          commands.push([program, ...args]);
          return runCommand(program, args, cwd);
        },
      },
    );
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('scan -> fix_all dry run -> fix_all(confirm) -> fewer issues -> undo_run -> byte-identical', async () => {
    const start = snapshot(h.root);
    const before = parseScan((await h.call('run_full_scan', {})).text);

    const dry = (await h.call('fix_all', {})).text;
    expect(dry).toMatch(/^dry run: \d+ fixes, \d+ files$/m);
    expect(dry).toContain('fix id | file | change | safe');
    expect(dry).toContain('Next: fix_all({confirm: true})');
    expect(snapshot(h.root)).toEqual(start);
    expect(parseRows(dry).some((r) => r[1] === 'index.html')).toBe(true);

    const runText = (await h.call('fix_all', { confirm: true })).text;
    const run = { runId: /^run ([0-9a-f-]{36}) \|/m.exec(runText)?.[1] };
    const fixed = parseRows(runText).filter((r) => r[2] === 'done');
    expect(fixed.length).toBeGreaterThan(0);
    expect(runText).toContain(`Undo: undo_fix({runId: "${run.runId ?? ''}"})`);
    expect(snapshot(h.root)).not.toEqual(start);

    const after = parseScan((await h.call('run_full_scan', {})).text);
    expect(after.total).toBeLessThan(before.total);
    process.stderr.write(`broken-app issues: ${String(before.total)} -> ${String(after.total)}\n`);

    const undo = (await h.call('undo_fix', { runId: run.runId })).json as {
      undone: unknown[];
      conflict: string | null;
    };
    expect(undo.conflict).toBeNull();
    expect(snapshot(h.root)).toEqual(start);

    // Never a git write, never an install.
    for (const [program = '', ...args] of commands) {
      const verb = args.find((a) => !a.startsWith('-')) ?? '';
      if (/git/i.test(program)) expect(GIT_WRITES.has(verb)).toBe(false);
      if (/^(?:npm|pnpm|yarn|bun)/i.test(program)) expect(INSTALLS.has(verb)).toBe(false);
    }
  }, 120_000);

  it('refuses AI edits on a leaked secret with the rotate-first message', async () => {
    const scan = parseScan((await h.call('scan_security', { limit: 50 })).text);
    const secret = scan.rows.find(
      (i) => /key|secret/i.test(i.title) && !/gitignore/i.test(i.title),
    );
    expect(secret).toBeDefined();
    const res = await h.call('apply_fix', {
      issueId: secret?.id,
      edits: [{ path: 'app.js', find: 'CORS_PORT', replace: 'X' }],
      confirm: true,
    });
    expect(res.json).toBeNull();
    expect(res.text).toMatch(/Rotate the key first/);
  }, 60_000);
});

describe('AI patch through apply_fix with a real VERIFY_COMMAND', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness('broken-app', { VERIFY_COMMAND: 'node check.mjs' });
    // A project check that the fix itself does not trip in the browser: fails on a marker.
    writeFileSync(
      join(h.root, 'check.mjs'),
      [
        "import { readFileSync } from 'node:fs';",
        "if (readFileSync('app.js', 'utf8').includes('BAD_MARKER')) process.exit(1);",
        '',
      ].join('\n'),
    );
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('rolls back an edit that fails VERIFY_COMMAND byte-identical, then verifies a good one', async () => {
    const found = parseRows((await h.call('get_console_errors', {})).text);
    const typeError = found
      .map(([id = '', , , message = '']) => ({ id, message }))
      .find((i) => i.message.includes("reading 'name'"));
    expect(typeError).toBeDefined();
    const original = readFileSync(join(h.root, 'app.js'));

    const bad = (
      await h.call('apply_fix', {
        issueId: typeError?.id,
        edits: [
          {
            path: 'app.js',
            find: 'user.profile.name',
            replace: 'user.profile?.name /* BAD_MARKER */',
          },
        ],
        confirm: true,
      })
    ).json as { status: string; reason: string | null };
    expect(bad.status).toBe('rolled_back');
    expect(bad.reason).toContain('VERIFY_COMMAND (node check.mjs) failed with exit code 1');
    expect(readFileSync(join(h.root, 'app.js')).equals(original)).toBe(true);

    const good = (
      await h.call('apply_fix', {
        issueId: typeError?.id,
        edits: [{ path: 'app.js', find: 'user.profile.name', replace: 'user.profile?.name' }],
        confirm: true,
      })
    ).json as { status: string; reason: string | null };
    expect(good, good.reason ?? '').toMatchObject({ status: 'verified' });
    expect(readFileSync(join(h.root, 'app.js'), 'utf8')).toContain('user.profile?.name');
  }, 90_000);
});
