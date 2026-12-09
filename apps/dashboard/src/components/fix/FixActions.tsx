import type { Fix, Issue } from '@fixitbro/shared/wire';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { fixErrorText, useFixIssue, useUndo } from '../../hooks/useFixes';
import { fixActionState, fixLine, fixTone, type FixTone } from '../../lib/fixes';
import { Button } from '../Button';
import { CopyButton, useCopy } from '../Copy';
import { Icon } from '../Icon';
import { Menu, type MenuItem } from '../Menu';

const DiffView = lazy(() => import('../DiffView').then((m) => ({ default: m.DiffView })));

export const TONE_CLASS: Record<FixTone, string> = {
  bad: 'text-sev-critical',
  good: 'text-ok',
  neutral: 'text-muted',
};

/** Live status of the newest fix: step while running, reason + Retry when it failed. */
function FixStatus({ fix, onRetry }: { fix: Fix; onRetry: () => void }) {
  const failed = fixTone(fix) === 'bad';
  const tone = TONE_CLASS[fixTone(fix)];
  return (
    <div data-testid="fix-status" className="flex w-full flex-col gap-1">
      <p className={`inline-flex items-center gap-2 text-sm ${tone}`}>
        {fix.step !== null && (
          <span
            className="spinner size-spinner-sm rounded-pill border-2 border-current border-t-transparent"
            aria-hidden="true"
          />
        )}
        {fixLine(fix)}
      </p>
      {failed && fix.reason !== null && <p className="text-xs text-muted">{fix.reason}</p>}
      {failed && (
        <Button className="self-start" onClick={onRetry}>
          <Icon name="refresh" />
          Retry
        </Button>
      )}
    </div>
  );
}

/**
 * Autofix issues: Preview fix (shows the diff, writes nothing), then Apply fix; More holds Undo,
 * Copy issue details, Copy fix command and Ignore. Assisted and manual issues: Copy issue details as the primary
 * and More; no disabled Fix.
 */
export function FixActions({
  issue,
  fix,
  busy,
  menu,
  issueDetails,
}: {
  issue: Issue;
  fix: Fix | null;
  /** Another fix or fix_all is running. */
  busy: boolean;
  menu: readonly MenuItem[];
  /** The issue report for the AI tool (Copy issue details). */
  issueDetails: string;
}) {
  const flow = useFixIssue(issue.id);
  const undo = useUndo();
  const { canFix, canUndo, nextStep } = fixActionState(issue, fix, busy);
  const undoItem: MenuItem = {
    id: 'undo',
    label: (
      <>
        <Icon name="undo" />
        Undo fix
      </>
    ),
    disabled: !canUndo,
    onSelect: () => {
      if (fix !== null) undo.mutate(fix.id);
    },
  };
  // Only autofix issues can be fixed here; the rest lead with the prompt for the AI tool.
  const autofix = issue.fix_kind === 'autofix';
  const copy = useCopy();
  const copyItem: MenuItem = {
    id: 'copy',
    label: (
      <>
        <Icon name="copy" />
        Copy issue details
      </>
    ),
    onSelect: () => {
      void copy(issueDetails, { what: 'Issue details' });
    },
  };
  const nextStepId = nextStep === null ? undefined : 'fix-next-step';
  const error = flow.error ?? undo.error;
  // The plan renders above the buttons: move focus to it so Tab reaches "Apply fix" next.
  const planRef = useRef<HTMLElement>(null);
  const hasPlan = flow.plan !== null;
  useEffect(() => {
    if (hasPlan) planRef.current?.focus();
  }, [hasPlan]);

  return (
    <div className="flex w-full flex-col gap-2">
      {fix !== null && <FixStatus fix={fix} onRetry={flow.preview} />}
      {flow.plan !== null && (
        <section
          ref={planRef}
          tabIndex={-1}
          aria-label="Planned change"
          data-testid="fix-plan"
          className="flex flex-col gap-2 rounded-card outline-offset-4"
        >
          <p className="text-sm">{flow.plan.summary}</p>
          <p className="text-xs text-muted">
            Risk {flow.plan.risk}. Files: {flow.plan.files.join(', ')}.
            {flow.plan.needs_review && ' Review the placeholder text after applying.'}
            {flow.plan.needs_restart && ' Restart the dev server to see it.'} A backup is made
            first; Undo restores it.
          </p>
          <Suspense fallback={<div className="skeleton h-24 rounded-card" aria-hidden="true" />}>
            <DiffView diff={flow.plan.diff} label="Planned change, scrollable" />
          </Suspense>
          <div className="flex gap-2">
            <Button variant="primary" onClick={flow.apply} loading={flow.applying} disabled={busy}>
              <Icon name="check" />
              Apply fix
            </Button>
            <Button onClick={flow.cancel}>Cancel</Button>
          </div>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        {autofix ? (
          <Button
            variant={flow.plan === null ? 'primary' : 'secondary'}
            onClick={flow.preview}
            loading={flow.planning}
            disabled={!canFix}
          >
            <Icon name="wrench" />
            Preview fix
          </Button>
        ) : (
          <CopyButton
            variant="primary"
            text={issueDetails}
            what="Issue details"
            aria-describedby={nextStepId}
          >
            Copy issue details
          </CopyButton>
        )}
        <Menu label="More" items={autofix ? [undoItem, copyItem, ...menu] : [undoItem, ...menu]} />
      </div>
      {nextStep !== null && (
        <p id="fix-next-step" className="text-xs text-muted">
          {nextStep}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="text-xs text-sev-critical">
          {fixErrorText(error)}
        </p>
      )}
    </div>
  );
}
