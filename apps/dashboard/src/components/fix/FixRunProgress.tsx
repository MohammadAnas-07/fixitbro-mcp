import type { FixRun } from '@fixitbro/shared/wire';
import { runLine } from '../../lib/fixes';

/** Progress bar for a running fix_all ("3 of 8 fixed"). Width animates with transform only. */
export function FixRunProgress({ run }: { run: FixRun | null }) {
  if (run === null) return null;
  const ratio = run.total === 0 ? 0.05 : Math.max(0.05, run.done / run.total);
  const text = runLine(run);
  return (
    <div className="border-b border-line bg-panel" data-testid="fix-progress">
      <div
        role="progressbar"
        aria-label="Fix all progress"
        aria-valuemin={0}
        aria-valuemax={Math.max(run.total, 1)}
        aria-valuenow={run.done}
        aria-valuetext={text}
        className="h-1 overflow-hidden bg-raised"
      >
        <div
          className="h-full origin-left bg-ok transition-transform duration-(--duration-progress)"
          style={{ transform: `scaleX(${String(ratio)})` }}
        />
      </div>
      <p className="px-4 py-1 text-xs text-muted">Fixing… {text}</p>
    </div>
  );
}
