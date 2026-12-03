import { describe, expect, it } from 'vitest';
import { tokenFromHash } from './token';

describe('tokenFromHash', () => {
  const good = 'a'.repeat(40) + '-_1';
  it('reads a well-formed token', () => {
    expect(tokenFromHash(`#token=${good}`)).toBe(good);
  });
  it('rejects missing or malformed tokens', () => {
    expect(tokenFromHash('')).toBeNull();
    expect(tokenFromHash('#token=short')).toBeNull();
    expect(tokenFromHash(`#token=${good}<script>`)).toBeNull();
  });
});
