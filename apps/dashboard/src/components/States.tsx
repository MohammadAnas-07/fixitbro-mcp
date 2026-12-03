import type { ReactNode } from 'react';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

export function StateBox({
  icon,
  title,
  children,
  action,
  role,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'alert' | 'status';
}) {
  return (
    <div
      role={role}
      className="anim-enter mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-12 text-center"
    >
      <Icon name={icon} className="size-8 text-muted" />
      <h2 className="text-lg font-semibold">{title}</h2>
      {children !== undefined && <div className="text-sm text-muted">{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({
  title,
  onRetry,
  children,
}: {
  title: string;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <StateBox
      icon="triangle"
      title={title}
      role="alert"
      action={onRetry && <Button onClick={onRetry}>Retry</Button>}
    >
      {children}
    </StateBox>
  );
}

/** Only at first boot, and only after 200 ms (the caller delays it). */
export function FullScreenLoader() {
  return (
    <div className="grid min-h-dvh place-items-center" aria-busy="true">
      <div className="flex flex-col items-center gap-3">
        <span
          className="spinner size-8 rounded-full border-4 border-accent border-t-transparent"
          aria-hidden="true"
        />
        <p className="text-sm text-muted" role="status">
          Loading FixItBro…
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
        <div key={i} className="skeleton h-14 rounded-lg" aria-hidden="true" />
      ))}
    </div>
  );
}
