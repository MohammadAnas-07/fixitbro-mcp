import { SeveritySchema } from '@fixitbro/shared';
import { describe, expect, it } from 'vitest';
import { CORE_PACKAGE } from './index.js';

describe('core smoke', () => {
  it('loads and resolves @fixitbro/shared', () => {
    expect(CORE_PACKAGE).toBe('@fixitbro/core');
    expect(SeveritySchema.options).toContain('critical');
  });
});
