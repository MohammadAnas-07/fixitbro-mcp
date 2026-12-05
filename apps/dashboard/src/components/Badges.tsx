import type { IssueStatus, Severity } from '@fixitbro/shared/wire';
import { SEVERITY_LABEL, STATUS_LABEL } from '../lib/format';
import { Icon, SEVERITY_ICON, STATUS_ICON } from './Icon';

const SEVERITY_CLASS: Record<Severity, string> = {
  critical: 'text-sev-critical bg-sev-critical-bg',
  high: 'text-sev-high bg-sev-high-bg',
  medium: 'text-sev-medium bg-sev-medium-bg',
  low: 'text-sev-low bg-sev-low-bg',
  info: 'text-muted bg-raised',
};

/** Severity = color + icon + text, never color alone. */
export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-pill px-2 py-1 text-xs font-medium ${SEVERITY_CLASS[severity]}`}
    >
      <Icon name={SEVERITY_ICON[severity]} className="size-3.5" />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function StatusBadge({ status }: { status: IssueStatus }) {
  const tone =
    status === 'verified' || status === 'fixed'
      ? 'text-ok'
      : status === 'failed'
        ? 'text-sev-critical'
        : 'text-muted';
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${tone}`}>
      {status === 'fixing' ? (
        <span className="pulse-dot size-2 rounded-pill bg-current" aria-hidden="true" />
      ) : (
        <Icon name={STATUS_ICON[status]} className="size-3.5" />
      )}
      {STATUS_LABEL[status]}
    </span>
  );
}
