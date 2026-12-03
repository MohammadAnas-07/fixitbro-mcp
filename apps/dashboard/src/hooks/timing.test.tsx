// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCountdown, useDebounced, useDelayedFlag } from './timing';

describe('timing hooks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('useDebounced only updates after the delay', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 200), {
      initialProps: { v: 'a' },
    });
    rerender({ v: 'ab' });
    expect(result.current).toBe('a');
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe('ab');
  });

  it('useDelayedFlag stays false for waits under 200 ms', () => {
    const { result, rerender } = renderHook(({ on }) => useDelayedFlag(on), {
      initialProps: { on: true },
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe(true);
    rerender({ on: false });
    expect(result.current).toBe(false);
  });

  it('useCountdown counts whole seconds down to 0', () => {
    const until = Date.now() + 3000;
    const { result } = renderHook(() => useCountdown(until));
    expect(result.current).toBe(3);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current).toBe(1);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(result.current).toBe(0);
  });
});
