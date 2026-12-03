import { useCallback, useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';
const KEY = 'fixitbro-theme';
const listeners = new Set<() => void>();

const read = (): Theme => (document.documentElement.classList.contains('light') ? 'light' : 'dark');

/** Dark by default. Only the theme is kept in localStorage (public/theme.js applies it pre-paint). */
export function setTheme(theme: Theme): void {
  document.documentElement.classList.toggle('light', theme === 'light');
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Storage blocked: the theme still applies for this page.
  }
  listeners.forEach((l) => {
    l();
  });
}

export function useTheme() {
  const theme = useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
  const toggle = useCallback(() => {
    setTheme(read() === 'dark' ? 'light' : 'dark');
  }, []);
  return { theme, toggle };
}
