import { promptKindOf, type Issue } from '@fixitbro/shared/wire';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useIgnore } from '../hooks/useActions';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { latestFix } from '../lib/fixes';
import { FixActions } from './fix/FixActions';
import { TYPE_LABEL, where } from '../lib/format';
import { copyForAi, fixCommand } from '../lib/report';
import { SeverityBadge, StatusBadge } from './Badges';
import { Button } from './Button';
import { COPIED_MS, CopyButton, useCopy } from './Copy';
import { Icon } from './Icon';
import { PromptButton } from './PromptButton';

const DiffView = lazy(() => import('./DiffView').then((m) => ({ default: m.DiffView })));

/** Short status after Ignore / Stop ignoring; copies report through the shared copy toast. */
function useNote() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (note === null) return;
    const t = setTimeout(() => {
      setNote(null);
    }, COPIED_MS);
    return () => {
      clearTimeout(t);
    };
  }, [note]);
  return { note, setNote };
}

/** One mono value with a small copy button (issue id, file path). */
function CopyRow({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-16 shrink-0 label-mono">{label}</span>
      <code className="min-w-0 flex-1 font-mono text-sm break-all" data-testid={testId}>
        {value}
      </code>
      <CopyButton text={value} what={label} aria-label={`Copy ${label.toLowerCase()}`} />
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="label-mono">{title}</h3>
      {children}
    </section>
  );
}

/** Right panel on wide (lg) screens; a full-screen overlay below that. */
export function DetailPanel({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const ignore = useIgnore();
  const state = useLoadedDashboard();
  const { note, setNote } = useNote();
  const copy = useCopy();
  const ignored = issue.status === 'ignored';
  const loc = where(issue);
  useEffect(() => {
    heading.current?.focus();
  }, [issue.id]);

  return (
    <aside
      id="detail"
      aria-labelledby="detail-title"
      data-testid="detail"
      className="anim-panel flex flex-col border-line bg-panel max-lg:fixed max-lg:inset-0 max-lg:z-40 lg:sticky lg:top-topbar lg:max-h-panel lg:self-start lg:border-l"
    >
      {/* Header, scrolling body, footer: the footer takes its own space, so it never covers the body. */}
      <div className="flex items-start gap-2 px-6 pt-6 pb-4">
        <h2
          id="detail-title"
          ref={heading}
          tabIndex={-1}
          className="flex-1 text-lg font-medium break-words outline-none"
        >
          {issue.title}
        </h2>
        <Button onClick={onClose} aria-label="Close issue details">
          <Icon name="close" />
        </Button>
      </div>
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6"
        data-testid="detail-body"
      >
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={issue.severity} />
          <StatusBadge status={issue.status} />
          <span className="font-mono text-xs text-muted">{TYPE_LABEL[issue.type]}</span>
          {issue.count > 1 && (
            <span className="font-mono text-xs text-muted">Seen {issue.count} times</span>
          )}
        </div>
        <div className="flex flex-col gap-1">
          {loc !== null && <CopyRow label="Path" value={loc} testId="location" />}
          <CopyRow label="Issue id" value={issue.id} testId="issue-id" />
        </div>

        <Card title="Evidence (redacted)">
          {issue.evidence_redacted === '' ? (
            <p className="text-sm text-muted">No evidence captured.</p>
          ) : (
            <>
              <pre
                className="max-h-48 overflow-auto rounded-card border border-line bg-bg p-4 font-mono text-xs whitespace-pre-wrap break-words"
                data-testid="evidence"
              >
                {issue.evidence_redacted}
              </pre>
              <CopyButton className="self-start" text={issue.evidence_redacted} what="Evidence">
                Copy evidence
              </CopyButton>
            </>
          )}
        </Card>

        <Card title="Why it matters">
          <p className="text-sm">{issue.prod_risk}</p>
        </Card>
        <Card title="What to do">
          <p className="text-sm">{issue.fix_hint}</p>
          <PromptButton
            kind={promptKindOf(issue.type)}
            findingIds={[issue.id]}
            className="self-start"
          />
        </Card>
        <Card title="Suggested fix">
          {issue.suggestion === undefined ? (
            <p className="text-sm text-muted">
              No suggestion yet. Ask your AI tool to run{' '}
              <code className="font-mono">read_file_and_fix</code> on this issue.
            </p>
          ) : (
            <>
              <p className="text-sm">{issue.suggestion.cause}</p>
              {issue.suggestion.diff !== null && (
                <Suspense
                  fallback={<div className="skeleton h-24 rounded-card" aria-hidden="true" />}
                >
                  <DiffView diff={issue.suggestion.diff} label="Suggested change, scrollable" />
                </Suspense>
              )}
            </>
          )}
        </Card>
      </div>

      {/* Actions stay in reach below the body while it scrolls. */}
      <div
        className="flex flex-wrap gap-2 border-t border-line px-6 py-4"
        data-testid="detail-footer"
      >
        <FixActions
          key={issue.id}
          issue={issue}
          fix={latestFix(state, issue.id)}
          busy={state.fixing}
          issueDetails={copyForAi(issue)}
          menu={[
            {
              id: 'command',
              label: (
                <>
                  <Icon name="copy" />
                  Copy fix command
                </>
              ),
              onSelect: () => {
                void copy(fixCommand(issue), { what: 'Fix command' });
              },
            },
            {
              id: 'ignore',
              label: ignored ? 'Stop ignoring' : 'Ignore issue',
              disabled: ignore.isPending,
              onSelect: () => {
                ignore.mutate(
                  { id: issue.id, ignored: !ignored },
                  {
                    onSuccess: () => {
                      setNote(
                        ignored
                          ? 'Issue is back in the list.'
                          : 'Issue ignored. Set Status to Ignored to see it again.',
                      );
                    },
                  },
                );
              },
            },
          ]}
        />
        {ignore.isError && (
          <p role="alert" className="w-full text-xs text-sev-critical">
            Could not update the issue. Try again.
          </p>
        )}
        <p role="status" className="w-full text-xs text-muted">
          {note ?? ''}
        </p>
      </div>
    </aside>
  );
}
