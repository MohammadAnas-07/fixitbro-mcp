import { withTimeout } from '../timeout.js';
import type { Logger } from '@fixitbro/shared';
import type { IssueDraft } from '../issues/build.js';
import { assetsScanner } from './assets.js';
import { browserSecretsScanner } from './browserSecrets.js';
import type { ScanContext, Scanner, ScannerName } from './context.js';
import { dependenciesScanner } from './dependencies.js';
import { exposureScanner } from './exposure.js';
import { headersScanner } from './headers.js';
import { prodRiskScanner } from './prodRisk.js';
import { projectSecretsScanner } from './projectSecrets.js';
import { seoScanner } from './seo.js';

export const SCANNERS: Record<ScannerName, Scanner> = {
  browser_secrets: browserSecretsScanner,
  project_secrets: projectSecretsScanner,
  exposure: exposureScanner,
  headers: headersScanner,
  seo: seoScanner,
  assets: assetsScanner,
  dependencies: dependenciesScanner,
  prod_risk: prodRiskScanner,
};

export type ScanGroup = 'security' | 'seo' | 'assets' | 'dependencies' | 'full';

const SECURITY: ScannerName[] = [
  'browser_secrets',
  'project_secrets',
  'exposure',
  'headers',
  'prod_risk',
];

/** Scanners per tool. `full` adds dependencies only when the network audit is opted in. */
export function scannersFor(group: ScanGroup, networkAudit: boolean): ScannerName[] {
  switch (group) {
    case 'security':
      return SECURITY;
    case 'seo':
      return ['seo'];
    case 'assets':
      return ['assets'];
    case 'dependencies':
      return ['dependencies'];
    case 'full':
      return [...SECURITY, 'seo', 'assets', ...(networkAudit ? (['dependencies'] as const) : [])];
  }
}

/**
 * Runs scanners in parallel on one shared context (one page snapshot, one response cache).
 * A failing scanner adds a note and does not stop the others.
 */
export interface ScannerRun {
  drafts: IssueDraft[];
  /** Scanners that threw; their findings are unknown, not absent. */
  failed: ScannerName[];
}

/**
 * Runs scanners in parallel, each capped at `timeoutMs`. A failing or timed-out scanner adds a note
 * and is listed in `failed` (its findings are unknown, not absent).
 */
export async function runScanners(
  names: readonly ScannerName[],
  ctx: ScanContext,
  logger: Logger,
  timeoutMs: number,
  onDone: (name: ScannerName, done: number, total: number) => void = () => undefined,
): Promise<ScannerRun> {
  const failed: ScannerName[] = [];
  let done = 0;
  const finish = (name: ScannerName) => {
    done += 1;
    onDone(name, done, names.length);
  };
  const results = await Promise.all(
    names.map(async (name) => {
      try {
        const drafts = await withTimeout(SCANNERS[name].scan(ctx), timeoutMs, `Scanner ${name}`);
        finish(name);
        return drafts;
      } catch (error) {
        logger.warn('scanner failed', { scanner: name, error });
        failed.push(name);
        ctx.notes.push(
          `Scanner ${name} failed (${error instanceof Error ? error.message : 'unknown error'}).`,
        );
        finish(name);
        return [];
      }
    }),
  );
  return { drafts: results.flat(), failed };
}

export { AUDIT_SKIPPED, parseAudit, type Advisory } from './dependencies.js';
export { PROBE_PATHS } from './exposure.js';
export { LocalFetcher, type FetchFn, type FetchResult } from './fetcher.js';
export { runCommand } from './runCommand.js';
export {
  SEVERITY_RANK,
  type CommandRunner,
  type ScanContext,
  type ScannerName,
} from './context.js';
export { PageRecorder, takeSnapshot, type PageSnapshot } from './snapshot.js';
