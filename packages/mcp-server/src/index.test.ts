import { CORE_PACKAGE } from '@fixitbro/core';
import { IssueStatusSchema } from '@fixitbro/shared';
import { describe, expect, it } from 'vitest';
import { MCP_SERVER_PACKAGE } from './index.js';

describe('mcp-server smoke', () => {
  it('loads and resolves @fixitbro/core and @fixitbro/shared', () => {
    expect(MCP_SERVER_PACKAGE).toBe('@fixitbro/mcp-server');
    expect(CORE_PACKAGE).toBe('@fixitbro/core');
    expect(IssueStatusSchema.options).toContain('verified');
  });
});
