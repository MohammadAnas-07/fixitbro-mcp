import { describe, expect, it } from 'vitest';
import { TargetUnreachableError } from '../errors.js';
import { TargetBreaker } from './breaker.js';

describe('TargetBreaker', () => {
  const down = () => Promise.reject(new TargetUnreachableError('down'));

  it('opens after N failures, fails fast, retries with growing backoff, closes on success', async () => {
    let t = 0;
    const b = new TargetBreaker({ threshold: 3, baseMs: 1000, maxMs: 4000 }, () => t);
    let calls = 0;
    const slowDown = () => {
      calls += 1;
      return down();
    };
    for (let i = 0; i < 3; i++) await expect(b.run(slowDown)).rejects.toThrow('down');
    expect(b.open).toBe(true);

    const t0 = performance.now();
    await expect(b.run(slowDown)).rejects.toThrow(/Target unavailable/);
    expect(performance.now() - t0).toBeLessThan(20);
    expect(calls).toBe(3); // Not even tried.

    t = 1000; // Half-open: one trial, fails, backoff doubles to 2000.
    await expect(b.run(slowDown)).rejects.toThrow('down');
    expect(calls).toBe(4);
    t = 2500;
    await expect(b.run(slowDown)).rejects.toThrow(/Target unavailable/);
    t = 3000;
    await expect(b.run(() => Promise.resolve('up'))).resolves.toBe('up');
    expect(b.open).toBe(false);
  });

  it('does not count other errors', async () => {
    const b = new TargetBreaker({ threshold: 1, baseMs: 1000, maxMs: 1000 });
    await expect(b.run(() => Promise.reject(new Error('bug')))).rejects.toThrow('bug');
    expect(b.open).toBe(false);
  });

  it('reset() closes an open breaker immediately', async () => {
    const b = new TargetBreaker({ threshold: 1, baseMs: 60_000, maxMs: 60_000 });
    await expect(b.run(down)).rejects.toThrow('down');
    expect(b.open).toBe(true);
    b.reset();
    expect(b.open).toBe(false);
    await expect(b.run(() => Promise.resolve('up'))).resolves.toBe('up');
  });
});
