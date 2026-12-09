import { useLayoutEffect, type RefObject } from 'react';

/**
 * Keeps --spacing-topbar equal to the pinned header's real height (it wraps on narrow screens and
 * grows while progress bars show), so the detail panel sticks right below it and fits the screen.
 */
export function useTopbarHeight(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const root = document.documentElement;
    const set = () => {
      root.style.setProperty('--spacing-topbar', `${String(el.offsetHeight)}px`);
    };
    set();
    const observer = new ResizeObserver(set);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--spacing-topbar');
    };
  }, [ref]);
}
