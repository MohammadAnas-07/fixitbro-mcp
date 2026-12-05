import type { Fix, Issue } from '@fixitbro/shared/wire';
import { fixLine } from '../lib/fixes';
import { groupBySeverity } from '../lib/filters';
import { SEVERITY_LABEL, TYPE_LABEL, where } from '../lib/format';
import { SeverityBadge, StatusBadge } from './Badges';

const STAGGER_MS = 35;
const MAX_STAGGER = 8;

/** Live issue feed grouped by severity. Rows are real buttons; new rows slide in. */
export function Feed({
  issues,
  selectedId,
  fresh,
  fixes,
  onOpen,
}: {
  issues: readonly Issue[];
  selectedId: string | null;
  fresh: readonly string[];
  /** Newest fix per issue id; its step shows on the row while it runs. */
  fixes: ReadonlyMap<string, Fix>;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-6 p-4" data-testid="feed">
      {groupBySeverity(issues).map((group) => (
        <section key={group.severity} aria-labelledby={`sev-${group.severity}`}>
          <h2 id={`sev-${group.severity}`} className="mb-2 px-1 label-mono">
            {SEVERITY_LABEL[group.severity]} ({group.issues.length})
          </h2>
          <ul className="flex flex-col gap-2">
            {group.issues.map((issue) => {
              const freshAt = fresh.indexOf(issue.id);
              const fix = fixes.get(issue.id);
              const loc = where(issue);
              return (
                <li
                  key={issue.id}
                  className={freshAt === -1 ? '' : 'anim-slide'}
                  style={
                    freshAt === -1
                      ? undefined
                      : {
                          animationDelay: `${String(Math.min(freshAt, MAX_STAGGER) * STAGGER_MS)}ms`,
                        }
                  }
                >
                  <button
                    type="button"
                    data-issue-row={issue.id}
                    aria-current={issue.id === selectedId ? 'true' : undefined}
                    onClick={() => {
                      onOpen(issue.id);
                    }}
                    className={`press flex w-full min-h-11 flex-col gap-2 rounded-card border px-4 py-3 text-left ${issue.id === selectedId ? 'border-accent bg-raised' : 'border-line bg-panel hover:bg-raised'}`}
                  >
                    <span className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
                      <SeverityBadge severity={issue.severity} />
                      <span className="font-mono text-xs text-muted">{TYPE_LABEL[issue.type]}</span>
                      {/* "Found" is every new row's state; only progress is worth a badge. */}
                      {issue.status !== 'found' && (
                        <span className="ml-auto">
                          <StatusBadge status={issue.status} />
                        </span>
                      )}
                    </span>
                    <span className="text-sm font-medium break-words" data-testid="issue-title">
                      {issue.title}
                    </span>
                    {loc !== null && (
                      <span className="font-mono text-xs break-all text-muted">{loc}</span>
                    )}
                    {fix?.step != null && (
                      <span
                        key={fix.step}
                        className="anim-slide font-mono text-xs text-muted"
                        data-testid="row-fix-step"
                      >
                        {fixLine(fix)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
