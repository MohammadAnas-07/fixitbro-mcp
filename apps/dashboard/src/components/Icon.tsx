import type { IssueStatus, Severity } from '@fixitbro/shared/wire';

const PATHS = {
  octagon: 'M8 2h8l6 6v8l-6 6H8l-6-6V8z M12 7v6 M12 16.5v.5',
  triangle: 'M12 3 2 20h20z M12 9v5 M12 17v.5',
  circle: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 8v5 M12 16v.5',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 11v6 M12 7.5v.5',
  dot: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z M15.5 15.5 21 21',
  check: 'M4 12.5 9.5 18 20 6',
  shield: 'M12 3 4 6v6c0 4.5 3.4 8 8 9c4.6-1 8-4.5 8-9V6z M8.5 12l2.5 2.5 4.5-5',
  x: 'M6 6l12 12 M18 6 6 18',
  eyeOff:
    'M3 3l18 18 M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-3 3.5 M6.6 6.6C4.3 8 3 12 3 12s4 6 9 6a8.6 8.6 0 0 0 4-1',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 5v6h-6',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  close: 'M6 6l12 12 M18 6 6 18',
  command: 'M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z',
  wrench:
    'M14.7 6.3a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.7-7.7a4 4 0 0 0-5-5l2.3 2.3-.7 2.1-2.1.7z',
  undo: 'M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  chevron: 'M9 6l6 6-6 6',
  pause: 'M8 5v14 M16 5v14',
  play: 'M7 4l13 8-13 8z',
  sync: 'M4 12a8 8 0 0 1 14-5.3 M18 3v4h-4 M20 12a8 8 0 0 1-14 5.3 M6 21v-4h4',
  // Navigation.
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  list: 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
  terminal: 'M4 5h16v14H4z M7 9l3 3-3 3 M12 15h5',
  globe:
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M3 12h18 M12 3c3 3.5 3 14.5 0 18 M12 3c-3 3.5-3 14.5 0 18',
  server: 'M4 4h16v6H4z M4 14h16v6H4z M8 7h.01 M8 17h.01',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 2-2 5 5 M15.5 9a.5.5 0 1 0 0 .01',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7v5l3 2',
  gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9l2.1 2.1 M17 17l2.1 2.1 M4.9 19.1 7 17 M17 7l2.1-2.1',
  sidebar: 'M4 4h16v16H4z M9 4v16',
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative unless `label` is given; meaning is always also carried by visible text. */
export function Icon({ name, className = 'size-4' }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export const SEVERITY_ICON: Record<Severity, IconName> = {
  critical: 'octagon',
  high: 'triangle',
  medium: 'circle',
  low: 'info',
  info: 'info',
};

export const STATUS_ICON: Record<IssueStatus, IconName> = {
  found: 'search',
  fixing: 'dot',
  fixed: 'check',
  verified: 'shield',
  failed: 'x',
  ignored: 'eyeOff',
};
