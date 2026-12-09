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
import { Icon } from './Icon';
import { PromptButton } from './PromptButton';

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
  return { copied, copy, note: setCopied };
}

const COPIED: Record<string, string> = {
  failed: 'Copy failed. Select the text and copy it by hand.',
  prompt: 'Prompt copied.',
  evidence: 'Evidence copied.',
  id: 'Issue id copied.',
  path: 'Path copied.',
  command: 'Fix command copied. Paste it into your AI tool.',
  ignored: 'Issue ignored. Set Status to Ignored to see it again.',
  restored: 'Issue is back in the list.',
};

/** One mono value with a small copy button (issue id, file path). */
function CopyRow({
  label,
  value,
  testId,
  onCopy,
}: {
  label: string;
  value: string;
  testId: string;
  onCopy: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-16 shrink-0 label-mono">{label}</span>
      <code className="min-w-0 flex-1 font-mono text-sm break-all" data-testid={testId}>
        {value}
      </code>
      <Button variant="ghost" onClick={onCopy} aria-label={`Copy ${label.toLowerCase()}`}>
        <Icon name="copy" />
      </Button>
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
  const { copied, copy, note } = useCopy();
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
      className="anim-panel flex flex-col gap-4 overflow-y-auto border-line bg-panel p-6 max-lg:fixed max-lg:inset-0 max-lg:z-40 lg:sticky lg:top-topbar lg:max-h-panel lg:self-start lg:border-l"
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
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={issue.severity} />
        <StatusBadge status={issue.status} />
        <span className="font-mono text-xs text-muted">{TYPE_LABEL[issue.type]}</span>
        {issue.count > 1 && (
          <span className="font-mono text-xs text-muted">Seen {issue.count} times</span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {loc !== null && (
          <CopyRow
            label="Path"
            value={loc}
            testId="location"
            onCopy={() => {
              copy('path', loc);
            }}
          />
        )}
        <CopyRow
          label="Issue id"
          value={issue.id}
          testId="issue-id"
          onCopy={() => {
            copy('id', issue.id);
          }}
        />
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

      {/* Actions stay in reach at the bottom of the panel while its content scrolls. */}
      <div className="sticky bottom-0 -mx-6 mt-auto -mb-6 flex flex-wrap gap-2 border-t border-line bg-panel px-6 py-4">
        <FixActions
          key={issue.id}
          issue={issue}
          fix={latestFix(state, issue.id)}
          busy={state.fixing}
          onCopyForAi={() => {
            copy('prompt', copyForAi(issue));
          }}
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
                copy('command', fixCommand(issue));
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
                      note(ignored ? 'restored' : 'ignored');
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
          {copied === null ? '' : COPIED[copied]}
        </p>
      </div>
    </aside>
  );
}
