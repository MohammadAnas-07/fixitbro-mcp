import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@fixitbro/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonStore } from './jsonStore.js';

describe('JsonStore', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('keeps issues saved before fix_kind, fix_hint and prod_risk existed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixitbro-store-'));
    dirs.push(dir);
    const now = new Date().toISOString();
    const legacy = {
      id: randomUUID(),
      run_id: randomUUID(),
      fingerprint: 'fp',
      type: 'console',
      severity: 'high',
      title: 'TypeError',
      file: null,
      line: null,
      evidence_redacted: '',
      status: 'found',
      count: 1,
      details: {},
      created_at: now,
      updated_at: now,
    };
    writeFileSync(join(dir, 'issues.json'), JSON.stringify([legacy]));
    const store = new JsonStore(dir, createLogger({ level: 'error' }));
    await store.load();
    expect(store.getIssue(legacy.id)).toMatchObject({ title: 'TypeError', fix_kind: 'manual' });
  });
});
