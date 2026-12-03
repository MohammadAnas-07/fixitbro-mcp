import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Severity } from '@fixitbro/shared';
import { z } from 'zod';
import type { IssueDraft } from '../issues/build.js';
import { finding, type ScanContext, type Scanner } from './context.js';

export const AUDIT_SKIPPED =
  'npm/pnpm audit skipped, opt-in: set ALLOW_NETWORK_AUDIT=true and call with confirm: true (it contacts the npm registry).';

const LOCKFILES = {
  pnpm: 'pnpm-lock.yaml',
  npm: 'package-lock.json',
  yarn: 'yarn.lock',
  bun: 'bun.lockb',
} as const;
type Manager = keyof typeof LOCKFILES;

const PackageJson = z.looseObject({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

const AUDIT_SEVERITY: Record<string, Severity> = {
  critical: 'critical',
  high: 'high',
  moderate: 'medium',
  medium: 'medium',
  low: 'low',
  info: 'info',
};

/** Lockfile + unpinned ranges offline; `npm audit` / `pnpm audit` only when networkAudit is allowed. */
export const dependenciesScanner: Scanner = {
  name: 'dependencies',
  usesTarget: false,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const pkgPath = join(ctx.projectRoot, 'package.json');
    if (!existsSync(pkgPath)) {
      ctx.notes.push('dependencies: no package.json at PROJECT_ROOT.');
      return [];
    }
    const out: IssueDraft[] = [];
    const manager = detectManager(ctx.projectRoot);
    if (manager === null) out.push(missingLockfile());
    out.push(...unpinned(pkgPath));
    if (!ctx.networkAudit) {
      ctx.notes.push(AUDIT_SKIPPED);
      return out;
    }
    if (manager !== 'npm' && manager !== 'pnpm') {
      ctx.notes.push(
        `dependencies: audit supports npm and pnpm lockfiles only (found ${manager ?? 'none'}).`,
      );
      return out;
    }
    const res = await ctx.run(manager, ['audit', '--json'], ctx.projectRoot);
    const parsed = parseAudit(res.stdout);
    if (parsed === null) {
      ctx.notes.push(
        `dependencies: ${manager} audit failed or returned no JSON (exit ${String(res.code)}).`,
      );
      return out;
    }
    return [...out, ...parsed.map(advisoryIssue)];
  },
};

export function detectManager(root: string): Manager | null {
  for (const [manager, file] of Object.entries(LOCKFILES) as [Manager, string][]) {
    if (existsSync(join(root, file))) return manager;
  }
  return null;
}

function missingLockfile(): IssueDraft {
  return finding('dependencies', {
    type: 'dependency',
    severity: 'medium',
    key: 'lockfile_missing',
    title: 'No lockfile (package-lock.json / pnpm-lock.yaml / yarn.lock)',
    evidence: 'package.json without a lockfile at PROJECT_ROOT',
    fixKind: 'manual',
    fixHint: 'Run your package manager install once and commit the lockfile.',
    prodRisk: 'Every install can pull different, untested (or compromised) dependency versions.',
  });
}

function unpinned(pkgPath: string): IssueDraft[] {
  let pkg: z.infer<typeof PackageJson>;
  try {
    pkg = PackageJson.parse(JSON.parse(readFileSync(pkgPath, 'utf8')));
  } catch {
    return [];
  }
  const all = { ...pkg.devDependencies, ...pkg.dependencies };
  const loose = Object.entries(all).filter(([, range]) => /^\s*(?:\*|latest|x|)\s*$/i.test(range));
  return loose.map(([name, range]) =>
    finding('dependencies', {
      type: 'dependency',
      severity: 'medium',
      key: `unpinned|${name}`,
      title: `Dependency "${name}" is not pinned ("${range}")`,
      evidence: `package.json: "${name}": "${range}"`,
      file: 'package.json',
      fixKind: 'assisted',
      fixHint: 'Pin to an exact or caret version (e.g. "^1.2.3").',
      prodRisk: 'A new major or malicious release can land in production without review.',
      details: { name, range },
    }),
  );
}

export interface Advisory {
  name: string;
  severity: Severity;
  title: string;
  range: string;
  url: string | null;
}

// npm v7+ (`vulnerabilities`) and pnpm / npm v6 (`advisories`) JSON shapes.
const NpmAudit = z.looseObject({
  vulnerabilities: z.record(
    z.string(),
    z.looseObject({
      name: z.string(),
      severity: z.string(),
      range: z.string().optional(),
      via: z.array(
        z.union([
          z.string(),
          z.looseObject({ title: z.string().optional(), url: z.string().optional() }),
        ]),
      ),
    }),
  ),
});
const LegacyAudit = z.looseObject({
  advisories: z.record(
    z.string(),
    z.looseObject({
      module_name: z.string(),
      severity: z.string(),
      title: z.string(),
      vulnerable_versions: z.string().optional(),
      url: z.string().optional(),
    }),
  ),
});

/** Maps npm or pnpm `audit --json` output to advisories; null when it is not audit JSON. */
export function parseAudit(stdout: string): Advisory[] | null {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return null;
  }
  const npm = NpmAudit.safeParse(json);
  if (npm.success) {
    return Object.values(npm.data.vulnerabilities).map((v) => {
      const first = v.via.find((x) => typeof x !== 'string');
      return {
        name: v.name,
        severity: AUDIT_SEVERITY[v.severity] ?? 'medium',
        title:
          (typeof first === 'object' ? first.title : undefined) ??
          `Vulnerable via ${v.via.filter((x) => typeof x === 'string').join(', ')}`,
        range: v.range ?? '',
        url: (typeof first === 'object' ? first.url : undefined) ?? null,
      };
    });
  }
  const legacy = LegacyAudit.safeParse(json);
  if (legacy.success) {
    return Object.values(legacy.data.advisories).map((a) => ({
      name: a.module_name,
      severity: AUDIT_SEVERITY[a.severity] ?? 'medium',
      title: a.title,
      range: a.vulnerable_versions ?? '',
      url: a.url ?? null,
    }));
  }
  return null;
}

function advisoryIssue(a: Advisory): IssueDraft {
  return finding('dependencies', {
    type: 'dependency',
    severity: a.severity,
    key: `audit|${a.name}|${a.title}`,
    title: `${a.name}: ${a.title}`,
    evidence: `${a.name} ${a.range}${a.url === null ? '' : ` (${a.url})`}`,
    fixKind: 'assisted',
    fixHint: `Upgrade ${a.name} to a patched version (npm audit fix / pnpm update ${a.name}).`,
    prodRisk: 'A known, published vulnerability ships with your app.',
    details: { rule: 'audit', name: a.name, range: a.range },
  });
}
