import type { ReactNode } from 'react';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

export function StateBox({
  icon,
  title,
  children,
  action,
  role,
  page = false,
}: {
  icon: IconName;
  title: string;
  /** Full-page states (404, crash) set the title in the display serif like other page titles. */
  page?: boolean;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'alert' | 'status';
}) {
  return (
    <div role={role} className="flex max-w-lg flex-col items-start gap-2 px-6 py-20">
      <Icon name={icon} className="size-6 text-icon" />
      {page ? (
        <h1 className="font-display text-title">{title}</h1>
      ) : (
        <h2 className="text-lg font-medium">{title}</h2>
      )}
      {children !== undefined && <div className="text-sm text-muted">{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({
  title,
  onRetry,
  children,
  page,
}: {
  title: string;
  page?: boolean;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <StateBox
      icon="triangle"
      title={title}
      page={page}
      role="alert"
      action={onRetry && <Button onClick={onRetry}>Retry</Button>}
    >
      {children}
    </StateBox>
  );
}

/** The dashboard API could not be reached on load: what to run, what to ask, then Retry. */
export function LoadError({ timeout, onRetry }: { timeout: boolean; onRetry: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div
        role="alert"
        className="flex w-full max-w-lg flex-col gap-4 rounded-card border border-line bg-panel p-6"
      >
        <Icon name="triangle" className="size-6 text-icon" />
        <h1 className="font-display text-title">
          {timeout ? 'FixItBro is not answering' : 'FixItBro is not running'}
        </h1>
        <p className="text-sm text-muted">
          {timeout
            ? 'The dashboard server is busy or stopped.'
            : 'This page could not reach the dashboard server.'}{' '}
          Start it one of two ways:
        </p>
        <ol className="flex list-decimal flex-col gap-2 pl-6 text-sm">
          <li>
            In the FixItBro folder, run{' '}
            <code className="rounded-card bg-raised px-1 font-mono">pnpm dashboard</code>
          </li>
          <li>
            Or ask your AI tool: <q className="font-medium">open the fixitbro dashboard</q>
          </li>
        </ol>
        <p className="text-sm text-muted">Then retry. This page keeps its address.</p>
        <Button variant="primary" className="self-start" onClick={onRetry}>
          <Icon name="refresh" />
          Retry
        </Button>
      </div>
    </main>
  );
}

/** Only at first boot, and only after 200 ms (the caller delays it). */
export function FullScreenLoader() {
  return (
    <div className="grid min-h-dvh place-items-center" aria-busy="true">
      <div className="flex flex-col items-center gap-2">
        <span
          className="spinner size-8 rounded-pill border-2 border-accent border-t-transparent"
          aria-hidden="true"
        />
        <p className="font-mono text-xs text-muted" role="status">
          Loading FixItBroâ€¦
        </p>
      </div>
    </div>
  );
}

/** Skeleton rows shaped like the real feed/history rows. */
export function SkeletonRows({ rows = 6, label }: { rows?: number; label: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-2 p-4">
      <span className="sr-only" role="status">
        {label}
      </span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-14 rounded-card" aria-hidden="true" />
      ))}
    </div>
  );
}
