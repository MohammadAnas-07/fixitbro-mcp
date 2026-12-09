import { describe, expect, it } from 'vitest';
import { initialLive } from '../state/live';
import {
  copyForAi,
  fixCommand,
  healthScore,
  productionRisks,
  scanStatus,
  scoreIssues,
} from './report';
import { makeIssue, makeRun, makeState } from './testing';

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

  it('fix command: preview_fix for autofix, read_file_and_fix otherwise', () => {
    const auto = makeIssue({ fix_kind: 'autofix' });
    expect(fixCommand(auto)).toBe(`preview_fix {"issueId":"${auto.id}"}`);
    expect(fixCommand(makeIssue({ fix_kind: 'assisted' }))).toMatch(
      /^read_file_and_fix \{"issueId":"/,
    );
  });

  it('scores health from open issues by severity, 0-100', () => {
    expect(healthScore(makeState().counts)).toBe(100);
    const s = makeState([makeIssue({ severity: 'critical' }), makeIssue({ severity: 'low' })]);
    expect(healthScore(s.counts)).toBe(73);
  });

  it('scoreIssues ignores dev-server header findings', () => {
    const dev = makeIssue({ severity: 'low', details: { dev_server: true } });
    expect(scoreIssues([dev, makeIssue({ severity: 'low' })])).toBe(98);
  });

  it('scanStatus: none before a completed scan, offline when the target is down, else done', () => {
    const done = makeRun({ status: 'done', finished_at: new Date().toISOString() });
    const failed = makeRun({ status: 'failed', finished_at: new Date().toISOString() });
    const live = { ...makeState(), live: initialLive };
    expect(scanStatus(live)).toBe('none');
    expect(scanStatus({ ...live, runs: [makeRun()] })).toBe('none');
    expect(scanStatus({ ...live, runs: [failed] })).toBe('offline');
    expect(scanStatus({ ...live, runs: [done] })).toBe('done');
    expect(scanStatus({ ...live, runs: [done], live: { ...initialLive, offline: true } })).toBe(
      'offline',
    );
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
