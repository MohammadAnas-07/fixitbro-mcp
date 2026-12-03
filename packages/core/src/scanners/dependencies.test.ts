import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandRunner } from './context.js';
import { AUDIT_SKIPPED, dependenciesScanner, parseAudit } from './dependencies.js';
import { testContext } from './testing.js';

const NPM_JSON = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    lodash: {
      name: 'lodash',
      severity: 'high',
      range: '<4.17.21',
      via: [{ title: 'Prototype Pollution', url: 'https://github.com/advisories/GHSA-x' }],
    },
    'dep-of-lodash': { name: 'dep-of-lodash', severity: 'moderate', via: ['lodash'] },
  },
});
const PNPM_JSON = JSON.stringify({
  advisories: {
    '1': {
      module_name: 'minimist',
      severity: 'critical',
      title: 'Prototype Pollution in minimist',
      vulnerable_versions: '<1.2.6',
      url: 'https://github.com/advisories/GHSA-y',
    },
  },
  metadata: {},
});

describe('parseAudit', () => {
  it('maps npm v7+ JSON', () => {
    expect(parseAudit(NPM_JSON)).toEqual([
      expect.objectContaining({ name: 'lodash', severity: 'high', title: 'Prototype Pollution' }),
      expect.objectContaining({
        name: 'dep-of-lodash',
        severity: 'medium',
        title: 'Vulnerable via lodash',
      }),
    ]);
  });

  it('maps pnpm (advisories) JSON', () => {
    expect(parseAudit(PNPM_JSON)).toEqual([
      expect.objectContaining({ name: 'minimist', severity: 'critical', range: '<1.2.6' }),
    ]);
  });

  it('returns null for non-audit output', () => {
    expect(parseAudit('npm ERR! network')).toBeNull();
    expect(parseAudit('{"error":{}}')).toBeNull();
  });
});

describe('dependencies scanner', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'fixitbro-deps-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('runs offline checks and skips the audit unless opted in (runner never called)', async () => {
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ dependencies: { a: '*', b: 'latest', c: '^1.2.3' } }),
    );
    const run = vi.fn<CommandRunner>();
    const ctx = testContext({ projectRoot: root, run, networkAudit: false });
    const found = await dependenciesScanner.scan(ctx);
    expect(run).not.toHaveBeenCalled();
    expect(ctx.notes).toContain(AUDIT_SKIPPED);
    expect(found.map((d) => d.title)).toEqual([
      'No lockfile (package-lock.json / pnpm-lock.yaml / yarn.lock)',
      'Dependency "a" is not pinned ("*")',
      'Dependency "b" is not pinned ("latest")',
    ]);
  });

  it('runs the detected manager audit without a shell when opted in', async () => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: {} }));
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    const run = vi.fn<CommandRunner>(() => Promise.resolve({ code: 1, stdout: PNPM_JSON }));
    const found = await dependenciesScanner.scan(
      testContext({ projectRoot: root, run, networkAudit: true }),
    );
    expect(run).toHaveBeenCalledWith('pnpm', ['audit', '--json'], root);
    expect(found).toEqual([
      expect.objectContaining({
        severity: 'critical',
        title: 'minimist: Prototype Pollution in minimist',
      }),
    ]);
  });
});
