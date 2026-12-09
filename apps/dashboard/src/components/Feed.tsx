import type { Fix } from '@fixitbro/shared/wire';
import { fixLine } from '../lib/fixes';
import type { FeedGroup } from '../lib/filters';
import { TYPE_LABEL, where } from '../lib/format';
import { SeverityBadge, StatusBadge } from './Badges';

const STAGGER_MS = 35;
const MAX_STAGGER = 8;

/**
 * Live issue feed, grouped by severity or one sorted list. Rows are real buttons that open and
 * close the detail panel; new rows slide in.
 */
export function Feed({
  groups,
  selectedId,
  fresh,
  fixes,
  onToggle,
}: {
  groups: readonly FeedGroup[];
  selectedId: string | null;
  fresh: readonly string[];
  /** Newest fix per issue id; its step shows on the row while it runs. */
  fixes: ReadonlyMap<string, Fix>;
  /** Opens the issue, or closes it when it is already open. */
  onToggle: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-6 p-4" data-testid="feed">
      {groups.map((group) => (
        <section
          key={group.key}
          aria-labelledby={group.label === null ? undefined : `group-${group.key}`}
          aria-label={group.label === null ? 'Issues' : undefined}
        >
          {group.label !== null && (
            <h2 id={`group-${group.key}`} className="mb-2 px-1 label-mono">
              {group.label} ({group.issues.length})
            </h2>
          )}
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
                    aria-expanded={issue.id === selectedId}
                    aria-controls={issue.id === selectedId ? 'detail' : undefined}
                    onClick={() => {
                      onToggle(issue.id);
                    }}
                    className={`press flex w-full min-h-11 cursor-pointer flex-col gap-2 rounded-card border px-4 py-2 text-left ${issue.id === selectedId ? 'border-accent bg-raised' : 'border-line bg-panel hover:bg-raised'}`}
                  >
                    <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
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
