import { describe, expect, it } from 'vitest';
import { makeIssue, makeRun, makeState } from '../lib/testing';
import { applyEvent, initialLive } from './live';

describe('applyEvent', () => {
  it('adds a found issue, updates counts and replaces an updated one', () => {
    const issue = makeIssue({ severity: 'high' });
    let state = applyEvent(makeState(), { type: 'issue.found', issue });
    expect(state.issues).toHaveLength(1);
    expect(state.counts.open).toBe(1);
    expect(state.counts.by_severity.high).toBe(1);
    state = applyEvent(state, { type: 'issue.updated', issue: { ...issue, status: 'ignored' } });
    expect(state.issues).toHaveLength(1);
    expect(state.counts.open).toBe(0);
    expect(state.counts.by_status.ignored).toBe(1);
  });

  it('tracks scan start, progress and finish', () => {
    const run = makeRun();
    let state = applyEvent(makeState(), { type: 'scan.started', run });
    expect(state.scanning).toBe(true);
    expect(state.live.progress).toEqual({ done: 0, total: 0, scanner: null });
    state = applyEvent(state, {
      type: 'scan.progress',
      run_id: run.id,
      scanner: 'seo',
      done: 2,
      total: 5,
    });
    expect(state.live.progress).toEqual({ done: 2, total: 5, scanner: 'seo' });
    state = applyEvent(state, { type: 'scan.finished', run: { ...run, status: 'done' } });
    expect(state.scanning).toBe(false);
    expect(state.live.progress).toBeNull();
    expect(state.runs[0]?.status).toBe('done');
    expect(state.runs).toHaveLength(1);
  });

  it('keeps the newest background fix failure as a notice', () => {
    const issue = makeIssue();
    const state = applyEvent(makeState(), {
      type: 'fix.failed',
      issue_id: issue.id,
      reason: 'File changed, re-plan.',
      at: new Date().toISOString(),
    });
    expect(state.live.fixFailure).toMatchObject({
      issue_id: issue.id,
      reason: 'File changed, re-plan.',
    });
  });

  it('records the target going offline until the next successful scan', () => {
    let state = applyEvent(makeState(), {
      type: 'target.offline',
      target_url: 'http://localhost:3000/',
      reason: 'down',
    });
    expect(state.live.offline).toBe(true);
    state = applyEvent(state, { type: 'scan.finished', run: { ...makeRun(), status: 'done' } });
    expect(state.live.offline).toBe(false);
  });

  it('keeps the last AI tool call', () => {
    const at = new Date().toISOString();
    const state = applyEvent(makeState(), {
      type: 'tool.called',
      tool: 'scan_seo',
      status: 'started',
      at,
    });
    expect(state.live.tool).toEqual({ tool: 'scan_seo', status: 'started', at });
    expect(initialLive.tool).toBeNull();
  });
});
