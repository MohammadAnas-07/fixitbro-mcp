import { describe, expect, it } from 'vitest';
import { initialLive } from '../state/live';
import {
  copyForAi,
  fixCommand,
  fixFirst,
  healthLabel,
  healthScore,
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

  it('fix first: open issues from every category, most severe first, info and closed left out', () => {
    const header = makeIssue({ type: 'header', severity: 'medium' });
    const consoleHigh = makeIssue({ type: 'console', severity: 'high' });
    const closed = makeIssue({ type: 'header', severity: 'high', status: 'ignored' });
    const low = makeIssue({ type: 'seo', severity: 'low' });
    const info = makeIssue({ type: 'seo', severity: 'info' });
    const crit = makeIssue({ type: 'secret', severity: 'critical' });
    expect(fixFirst([low, header, info, closed, consoleHigh, crit]).map((i) => i.id)).toEqual([
      crit.id,
      consoleHigh.id,
      header.id,
      low.id,
    ]);
  });

  it('fix first: same severity ranks by times seen, then quick wins; at most five', () => {
    const once = makeIssue({ severity: 'high', count: 1 });
    const often = makeIssue({ severity: 'high', count: 9 });
    const auto = makeIssue({ severity: 'high', count: 1, fix_kind: 'autofix' });
    expect(fixFirst([once, auto, often]).map((i) => i.id)).toEqual([often.id, auto.id, once.id]);
    const many = Array.from({ length: 8 }, () => makeIssue({ severity: 'medium' }));
    expect(fixFirst(many)).toHaveLength(5);
  });

  it('health label: plain words, never Healthy without a finished scan', () => {
    expect(healthLabel('none', 100).grade).toBe('No data');
    expect(healthLabel('offline', 100).grade).toBe('No data');
    expect(healthLabel('done', 100).grade).toBe('Healthy');
    expect(healthLabel('done', 70).grade).toBe('Needs attention');
    expect(healthLabel('done', 20).grade).toBe('At risk');
  });
});
