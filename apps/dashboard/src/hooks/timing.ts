import { useEffect, useState } from 'react';

export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(value);
    }, ms);
    return () => {
      clearTimeout(t);
    };
  }, [value, ms]);
  return debounced;
}

/** True only once `on` has stayed true for `ms` (no loader flash for quick waits). */
export function useDelayedFlag(on: boolean, ms = 200): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => {
      setShown(true);
    }, ms);
    return () => {
      clearTimeout(t);
      setShown(false);
    };
  }, [on, ms]);
  return on && shown;
}

const secondsUntil = (at: number | null) =>
  at === null ? 0 : Math.max(0, Math.ceil((at - Date.now()) / 1000));

/** Whole seconds left until `at` (epoch ms); 0 when passed or null. */
export function useCountdown(at: number | null): number {
  const [left, setLeft] = useState(() => secondsUntil(at));
  useEffect(() => {
    setLeft(secondsUntil(at));
    if (at === null) return;
    const t = setInterval(() => {
      const s = secondsUntil(at);
      setLeft(s);
      if (s === 0) clearInterval(t);
    }, 250);
    return () => {
      clearInterval(t);
    };
  }, [at]);
  return left;
}

/** The current time, ticking every `everyMs` (for "3 min ago" labels). */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      clearInterval(t);
    };
  }, [everyMs]);
  return now;
}
