import type { Run, RunStatus } from '@fixitbro/shared/wire';
import { useState } from 'react';
import { SEVERITIES } from '../lib/filters';
import { timeAgo } from '../lib/format';
import {
  nextSort,
  runIssues,
  runSeconds,
  sortRuns,
  type RunSort,
  type RunSortKey,
} from '../lib/runs';
import { SeverityBadge } from './Badges';
import { Button } from './Button';
import { Icon } from './Icon';

const RUN_LABEL: Record<RunStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const COLUMNS: readonly (readonly [RunSortKey, string])[] = [
  ['when', 'Started'],
  ['status', 'Status'],
  ['duration', 'Duration'],
  ['issues', 'Issues'],
];

const PER_PAGE = 10;

/**
 * Scans as a table: sticky header, sortable columns, row hover, and keyboard row selection
 * (Up/Down move, Enter or Space opens the row's breakdown). Ten rows a page.
 */
export function ScansTable({ runs }: { runs: readonly Run[] }) {
  const [sort, setSort] = useState<RunSort>({ key: 'when', dir: 'desc' });
  const [page, setPage] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const sorted = sortRuns(runs, sort);
  const pages = Math.ceil(sorted.length / PER_PAGE);
  const rows = sorted.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  const onRowKey = (e: React.KeyboardEvent<HTMLTableRowElement>, i: number, id: string) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
      setCursor(next);
      e.currentTarget.parentElement
        ?.querySelectorAll<HTMLTableRowElement>('tr[data-run-row]')
        [next]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelected((s) => (s === id ? null : id));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="max-h-table overflow-auto rounded-card border border-line bg-panel">
        <table role="grid" aria-label="Scans" className="w-full min-w-table-min text-left text-sm">
          <thead className="sticky top-0 z-10 bg-panel">
            <tr className="border-b border-line">
              {COLUMNS.map(([key, label]) => {
                const on = sort.key === key;
                const dir = sort.dir === 'asc' ? 'ascending' : 'descending';
                return (
                  <th
                    key={key}
                    scope="col"
                    aria-sort={on ? dir : 'none'}
                    className={`px-2 py-1 font-normal ${key === 'issues' ? 'text-right' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSort((s) => nextSort(s, key));
                        setPage(0);
                      }}
                      className={`press inline-flex min-h-11 items-center gap-1 rounded-pill px-2 label-mono hover:bg-raised hover:text-fg ${on ? 'text-fg' : ''}`}
                    >
                      {label}
                      <Icon
                        name="chevron"
                        className={`size-4 ${on ? '' : 'invisible'} ${sort.dir === 'asc' ? '-rotate-90' : 'rotate-90'}`}
                      />
                      <span className="sr-only">{on ? `, sorted ${dir}` : ''}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((run, i) => {
              const secs = runSeconds(run);
              const open = selected === run.id;
              return [
                <tr
                  key={run.id}
                  data-run-row={run.id}
                  tabIndex={i === Math.min(cursor, rows.length - 1) ? 0 : -1}
                  aria-selected={open}
                  onClick={() => {
                    setCursor(i);
                    setSelected(open ? null : run.id);
                  }}
                  onKeyDown={(e) => {
                    onRowKey(e, i, run.id);
                  }}
                  className={`h-11 cursor-pointer border-t border-line first:border-t-0 hover:bg-raised ${open ? 'bg-raised' : ''}`}
                >
                  <td className="px-4 py-2 whitespace-nowrap">{timeAgo(run.started_at)}</td>
                  <td className="px-4 py-2 font-medium">{RUN_LABEL[run.status]}</td>
                  <td className="px-4 py-2 font-mono text-xs text-muted tabular-nums">
                    {secs === null ? 'in progress' : `${String(secs)} s`}
                  </td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{runIssues(run)}</td>
                </tr>,
                open && (
                  <tr key={`${run.id}-detail`} className="bg-raised">
                    <td colSpan={4} className="px-4 pb-4">
                      <ul className="flex flex-wrap gap-4" aria-label="Found by severity">
                        {SEVERITIES.slice(0, 4).map((s) => (
                          <li key={s} className="flex items-center gap-2">
                            <SeverityBadge severity={s} />
                            <span className="font-mono tabular-nums">
                              {run.summary.by_severity[s]}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav aria-label="Scan pages" className="flex items-center gap-2">
          <Button
            disabled={page === 0}
            disabledReason="This is the first page"
            onClick={() => {
              setPage((p) => p - 1);
            }}
          >
            Previous
          </Button>
          <span className="font-mono text-xs text-muted" role="status">
            {page * PER_PAGE + 1}–{page * PER_PAGE + rows.length} of {sorted.length}
          </span>
          <Button
            disabled={page >= pages - 1}
            disabledReason="This is the last page"
            onClick={() => {
              setPage((p) => p + 1);
            }}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
