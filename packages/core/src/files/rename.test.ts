import { describe, expect, it } from 'vitest';
import { renameWithRetry } from './rename.js';

const fail = (code: string) => Object.assign(new Error(code), { code });

describe('renameWithRetry', () => {
  it('retries a file briefly locked by a watcher (EPERM, EBUSY) and then succeeds', async () => {
    const codes = ['EPERM', 'EBUSY', 'EACCES'];
    let calls = 0;
    await renameWithRetry('a', 'b', () => {
      calls += 1;
      const code = codes.shift();
      return code === undefined ? Promise.resolve() : Promise.reject(fail(code));
    });
    expect(calls).toBe(4);
  });

  it('does not retry other errors', async () => {
    let calls = 0;
    const res = renameWithRetry('a', 'b', () => {
      calls += 1;
      return Promise.reject(fail('ENOENT'));
    });
    await expect(res).rejects.toThrow('ENOENT');
    expect(calls).toBe(1);
  });

  it('gives up after about 2 s of locks', async () => {
    let calls = 0;
    const res = renameWithRetry('a', 'b', () => {
      calls += 1;
      return Promise.reject(fail('EPERM'));
    });
    await expect(res).rejects.toThrow('EPERM');
    expect(calls).toBe(9);
  });
});
