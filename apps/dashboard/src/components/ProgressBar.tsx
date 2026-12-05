import type { LiveInfo } from '../state/live';

/** Top progress bar + step text while a scan runs. Width animates with transform only. */
export function ProgressBar({ progress }: { progress: LiveInfo['progress'] }) {
  if (progress === null) return null;
  const { done, total, scanner } = progress;
  const ratio = total === 0 ? 0.05 : Math.max(0.05, done / total);
  const step =
    total === 0
      ? 'Starting scan…'
      : `Checking ${scanner ?? 'app'}… ${String(done)} of ${String(total)}`;
  return (
    <div className="border-b border-line bg-bg">
      <div
        role="progressbar"
        aria-label="Scan progress"
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={done}
        aria-valuetext={step}
        className="h-1 overflow-hidden bg-raised"
      >
        <div
          className="h-full origin-left bg-accent transition-transform duration-(--duration-panel) ease-move"
          style={{ transform: `scaleX(${String(ratio)})` }}
        />
      </div>
      <p className="px-4 py-1 font-mono text-xs text-muted">{step}</p>
    </div>
  );
}
