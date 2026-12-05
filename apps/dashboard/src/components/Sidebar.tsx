import { navigate } from '../hooks/useRoute';
import { Menu } from './Menu';

/** `tab`: one of the four bottom tabs on mobile (with its short label); the rest go under More. */
export const NAV = [
  { path: '/', label: 'Overview', tab: 'Overview' },
  { path: '/issues', label: 'All issues', tab: 'Issues' },
  { path: '/issues/console', label: 'Console' },
  { path: '/issues/network', label: 'Network' },
  { path: '/issues/server', label: 'Server logs' },
  { path: '/issues/security', label: 'Security', tab: 'Security' },
  { path: '/issues/seo', label: 'SEO' },
  { path: '/issues/assets', label: 'Assets' },
  { path: '/history', label: 'History', tab: 'History' },
  { path: '/settings', label: 'Settings' },
] as const;

const OVERFLOW = NAV.filter((item) => !('tab' in item));

/** Sidebar on desktop; on mobile four bottom tabs plus a More menu with the other sections. */
export function Sidebar({
  route,
  openCounts,
}: {
  route: string;
  openCounts: Record<string, number>;
}) {
  const inMore = OVERFLOW.some((item) => item.path === route);
  return (
    <nav
      aria-label="Sections"
      className="z-30 border-line bg-bg max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:border-t md:min-h-dvh md:w-52 md:border-r"
    >
      <p className="hidden px-4 pt-6 pb-4 font-display text-xl md:block">FixItBro</p>
      <ul className="flex gap-1 p-2 md:flex-col">
        {NAV.map((item) => {
          const current = route === item.path;
          const count = openCounts[item.path];
          const tab = 'tab' in item ? item.tab : null;
          return (
            <li key={item.path} className={tab === null ? 'max-md:hidden' : 'max-md:flex-1'}>
              <a
                href={item.path}
                aria-current={current ? 'page' : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  navigate(item.path);
                }}
                className={`flex min-h-11 items-center justify-between gap-2 rounded-pill px-3 text-sm max-md:justify-center max-md:gap-1 max-md:px-1 max-md:text-xs ${current ? 'bg-raised font-medium text-fg' : 'text-muted hover:bg-raised hover:text-fg'}`}
              >
                {tab === null ? (
                  item.label
                ) : (
                  <>
                    <span className="max-md:hidden">{item.label}</span>
                    <span className="md:hidden">{tab}</span>
                  </>
                )}
                {count !== undefined && count > 0 && (
                  <span className="font-mono text-xs text-muted tabular-nums">{count}</span>
                )}
              </a>
            </li>
          );
        })}
        <li className="flex-1 md:hidden">
          <Menu
            label="More"
            align="end"
            variant="ghost"
            className={`w-full max-md:gap-1 max-md:px-1 max-md:text-xs ${inMore ? 'max-md:bg-raised' : 'max-md:font-normal max-md:text-muted'}`}
            items={OVERFLOW.map((item) => ({
              id: item.path,
              label: item.label,
              current: item.path === route,
              onSelect: () => {
                navigate(item.path);
              },
            }))}
          />
        </li>
      </ul>
    </nav>
  );
}
