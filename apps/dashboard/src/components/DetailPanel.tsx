import type { Issue } from '@fixitbro/shared/wire';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useIgnore } from '../hooks/useActions';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { latestFix } from '../lib/fixes';
import { FixActions } from './fix/FixActions';
import { TYPE_LABEL, where } from '../lib/format';
import { copyForAi } from '../lib/report';
import { SeverityBadge, StatusBadge } from './Badges';
import { Button } from './Button';
import { Icon } from './Icon';

const DiffView = lazy(() => import('./DiffView').then((m) => ({ default: m.DiffView })));

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const t = setTimeout(() => {
      setCopied(null);
    }, 2000);
    return () => {
      clearTimeout(t);
    };
  }, [copied]);
  const copy = (what: string, text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(what);
      },
      () => {
        setCopied('failed');
      },
    );
  };
  return { copied, copy };
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="label-mono">{title}</h3>
      {children}
    </section>
  );
}

/** Right panel (full screen on mobile). */
export function DetailPanel({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const ignore = useIgnore();
  const state = useLoadedDashboard();
  const { copied, copy } = useCopy();
  const ignored = issue.status === 'ignored';
  useEffect(() => {
    heading.current?.focus();
  }, [issue.id]);

  return (
    <aside
      aria-labelledby="detail-title"
      data-testid="detail"
      className="anim-panel flex flex-col gap-4 overflow-y-auto border-line bg-panel p-6 max-md:fixed max-md:inset-0 max-md:z-40 md:border-l"
    >
      <div className="flex items-start gap-2">
        <h2
          id="detail-title"
          ref={heading}
          tabIndex={-1}
          className="flex-1 text-lg font-medium break-words outline-none"
        >
          {issue.title}
        </h2>
        <Button variant="ghost" onClick={onClose} aria-label="Close issue details">
          <Icon name="close" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SeverityBadge severity={issue.severity} />
        <StatusBadge status={issue.status} />
        <span className="font-mono text-xs text-muted">{TYPE_LABEL[issue.type]}</span>
        {issue.count > 1 && (
          <span className="font-mono text-xs text-muted">Seen {issue.count} times</span>
        )}
      </div>
      <p className="font-mono text-sm" data-testid="location">
        {where(issue.file, issue.line)}
      </p>

      <Card title="Evidence (redacted)">
        {issue.evidence_redacted === '' ? (
          <p className="text-sm text-muted">No evidence captured.</p>
        ) : (
          <>
            <pre
              className="max-h-48 overflow-auto rounded-card border border-line bg-bg p-3 font-mono text-xs whitespace-pre-wrap break-all"
              data-testid="evidence"
            >
              {issue.evidence_redacted}
            </pre>
            <Button
              className="self-start"
              onClick={() => {
                copy('evidence', issue.evidence_redacted);
              }}
            >
              <Icon name="copy" />
              Copy evidence
            </Button>
          </>
        )}
      </Card>

      <Card title="Why it matters">
        <p className="text-sm">{issue.prod_risk}</p>
      </Card>
      <Card title="What to do">
        <p className="text-sm">{issue.fix_hint}</p>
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
                <DiffView diff={issue.suggestion.diff} />
              </Suspense>
            )}
          </>
        )}
      </Card>

      <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-4">
        <FixActions
          key={issue.id}
          issue={issue}
          fix={latestFix(state, issue.id)}
          busy={state.fixing}
          menu={[
            {
              id: 'copy',
              label: (
                <>
                  <Icon name="copy" />
                  Copy for AI
                </>
              ),
              onSelect: () => {
                copy('prompt', copyForAi(issue));
              },
            },
            {
              id: 'ignore',
              label: ignored ? 'Stop ignoring' : 'Ignore issue',
              disabled: ignore.isPending,
              onSelect: () => {
                ignore.mutate({ id: issue.id, ignored: !ignored });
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
          {copied === 'failed'
            ? 'Copy failed. Select the text and copy it by hand.'
            : copied === 'prompt'
              ? 'Prompt copied.'
              : copied === 'evidence'
                ? 'Evidence copied.'
                : ''}
        </p>
      </div>
    </aside>
  );
}
