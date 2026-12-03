import { navigate } from '../hooks/useRoute';

export const NAV = [
  { path: '/', label: 'Overview' },
  { path: '/issues', label: 'All issues' },
  { path: '/issues/console', label: 'Console' },
  { path: '/issues/network', label: 'Network' },
  { path: '/issues/server', label: 'Server logs' },
  { path: '/issues/security', label: 'Security' },
  { path: '/issues/seo', label: 'SEO' },
  { path: '/issues/assets', label: 'Assets' },
  { path: '/history', label: 'History' },
  { path: '/settings', label: 'Settings' },
] as const;

/** Sidebar on desktop, bottom tabs (scrollable) on mobile. */
export function Sidebar({
  route,
  openCounts,
}: {
  route: string;
  openCounts: Record<string, number>;
}) {
  return (
    <nav
      aria-label="Sections"
      className="z-30 border-line bg-panel max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:border-t md:min-h-dvh md:w-52 md:border-r"
    >
      <p className="hidden px-4 py-4 text-base font-bold md:block">FixItBro</p>
      <ul className="flex gap-1 overflow-x-auto p-2 md:flex-col">
        {NAV.map((item) => {
          const current = route === item.path;
          const count = openCounts[item.path];
          return (
            <li key={item.path} className="shrink-0">
              <a
                href={item.path}
                aria-current={current ? 'page' : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  navigate(item.path);
                }}
                className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 text-sm ${current ? 'bg-raised font-semibold text-fg' : 'text-muted hover:bg-raised hover:text-fg'}`}
              >
                {item.label}
                {count !== undefined && count > 0 && (
                  <span className="text-xs text-muted">{count}</span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
