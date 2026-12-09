import { useState } from 'react';
import { navigate } from '../hooks/useRoute';
import { BUTTON, NAV_CURRENT, NAV_ITEM } from './Button';
import { Icon, type IconName } from './Icon';
import { Menu } from './Menu';

/**
 * `tab`: one of the four bottom tabs on mobile (with its short label); the rest go under More.
 * `group`: the heading the item starts in the sidebar (chunks of at most seven).
 */
export const NAV = [
  { path: '/', label: 'Overview', icon: 'grid', tab: 'Overview' },
  { path: '/issues', label: 'All issues', icon: 'list', tab: 'Issues', group: 'Issues' },
  { path: '/issues/console', label: 'Console', icon: 'terminal' },
  { path: '/issues/network', label: 'Network', icon: 'globe' },
  { path: '/issues/server', label: 'Server logs', icon: 'server' },
  { path: '/issues/security', label: 'Security', icon: 'shield', tab: 'Security' },
  { path: '/issues/seo', label: 'SEO', icon: 'search' },
  { path: '/issues/assets', label: 'Assets', icon: 'image' },
  { path: '/history', label: 'History', icon: 'clock', tab: 'History', group: 'Workspace' },
  { path: '/settings', label: 'Settings', icon: 'gear' },
] as const satisfies readonly {
  path: string;
  label: string;
  icon: IconName;
  tab?: string;
  group?: string;
}[];

const OVERFLOW = NAV.filter((item) => !('tab' in item));

/**
 * Desktop: a sidebar that collapses to icons (labels stay for screen readers and as tooltips).
 * Mobile: four bottom tabs plus a More menu with the other sections.
 */
export function Sidebar({
  route,
  openCounts,
}: {
  route: string;
  openCounts: Record<string, number>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const inMore = OVERFLOW.some((item) => item.path === route);
  const hideWhenCollapsed = collapsed ? 'md:sr-only' : '';
  return (
    <nav
      aria-label="Sections"
      className={`z-30 border-line bg-bg max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:border-t md:sticky md:top-0 md:flex md:h-dvh md:shrink-0 md:flex-col md:overflow-y-auto md:border-r ${collapsed ? 'md:w-16' : 'md:w-56'}`}
    >
      <div className="hidden items-center gap-2 px-2 pt-4 pb-2 md:flex">
        <p className={`flex-1 px-2 text-lg font-medium ${hideWhenCollapsed}`}>FixItBro</p>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => {
            setCollapsed((c) => !c);
          }}
          className={`grid size-11 shrink-0 place-items-center rounded-pill ${BUTTON.secondary}`}
        >
          <Icon name="sidebar" />
        </button>
      </div>
      <ul className="flex gap-1 p-2 md:flex-col">
        {NAV.map((item) => {
          const current = route === item.path;
          const count = openCounts[item.path];
          const tab = 'tab' in item ? item.tab : null;
          const group = 'group' in item ? item.group : null;
          return [
            group !== null && (
              <li
                key={`group-${group}`}
                className={`mt-4 mb-1 px-4 label-mono max-md:hidden ${hideWhenCollapsed}`}
              >
                {group}
              </li>
            ),
            <li key={item.path} className={tab === null ? 'max-md:hidden' : 'max-md:flex-1'}>
              <a
                href={item.path}
                aria-current={current ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  navigate(item.path);
                }}
                className={`flex min-h-11 items-center gap-2 rounded-pill px-4 text-sm max-md:flex-col max-md:justify-center max-md:gap-1 max-md:px-1 max-md:py-1 max-md:text-xs ${NAV_ITEM} ${collapsed ? 'md:justify-center md:px-0' : ''} ${current ? NAV_CURRENT : 'text-muted'}`}
              >
                {/* currentColor: in the collapsed sidebar the icon is the only visible mark, so it keeps text contrast. */}
                <Icon name={item.icon} className="size-4" />
                {tab === null ? (
                  <span className={`flex-1 ${hideWhenCollapsed}`}>{item.label}</span>
                ) : (
                  <>
                    <span className={`flex-1 max-md:hidden ${hideWhenCollapsed}`}>
                      {item.label}
                    </span>
                    <span className="md:hidden">{tab}</span>
                  </>
                )}
                {count !== undefined && count > 0 && (
                  <span
                    className={`font-mono text-xs text-muted tabular-nums max-md:hidden ${hideWhenCollapsed}`}
                  >
                    {count}
                  </span>
                )}
              </a>
            </li>,
          ];
        })}
        <li className="flex-1 md:hidden">
          <Menu
            label="More"
            icon="more"
            align="end"
            variant="nav"
            className={`w-full max-md:gap-1 max-md:px-1 max-md:text-xs ${inMore ? NAV_CURRENT : 'text-muted max-md:font-normal'}`}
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
