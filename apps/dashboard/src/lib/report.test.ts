import { describe, expect, it } from 'vitest';
import { copyForAi, healthScore, productionRisks } from './report';
import { makeIssue, makeState } from './testing';

describe('report helpers', () => {
  it('builds a compact prompt and redacts any secret that slipped through', () => {
    const issue = makeIssue({
      title: 'Key in bundle',
      file: 'src/a.ts',
      line: 4,
      evidence_redacted: 'const k = "sk_live_FAKEFAKEFAKEFAKEFAKE1234"',
    });
    const text = copyForAi(issue);
    expect(text).toContain('Key in bundle');
    expect(text).toContain('src/a.ts:4');
    expect(text).not.toContain('FAKEFAKEFAKEFAKEFAKE');
  });

  it('scores health from open issues by severity, 0-100', () => {
    expect(healthScore(makeState().counts)).toBe(100);
    const s = makeState([makeIssue({ severity: 'critical' }), makeIssue({ severity: 'low' })]);
    expect(healthScore(s.counts)).toBe(73);
  });

  it('lists every open medium+ issue from every category, not just a few types', () => {
    const header = makeIssue({ type: 'header', severity: 'medium' });
    const consoleHigh = makeIssue({ type: 'console', severity: 'high' });
    const closed = makeIssue({ type: 'header', severity: 'high', status: 'ignored' });
    const low = makeIssue({ type: 'header', severity: 'low' });
    expect(productionRisks([low, header, closed, consoleHigh]).map((i) => i.id)).toEqual([
      consoleHigh.id,
      header.id,
    ]);
  });
  it('shows only medium and above, most severe first', () => {
    const low = makeIssue({ type: 'seo', severity: 'low' });
    const info = makeIssue({ type: 'seo', severity: 'info' });
    const med = makeIssue({ type: 'seo', severity: 'medium' });
    const crit = makeIssue({ type: 'secret', severity: 'critical' });
    const high = makeIssue({ type: 'exposure', severity: 'high' });
    expect(productionRisks([low, med, info, high, crit]).map((x) => x.id)).toEqual([
      crit.id,
      high.id,
      med.id,
    ]);
  });
});
