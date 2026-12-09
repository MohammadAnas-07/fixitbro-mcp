// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRun, makeState } from '../lib/testing';
import { withLive, type LiveState } from '../state/live';
import { Announcer } from './Announcer';

const summary = {
  by_severity: { critical: 2, high: 1, medium: 1, low: 1, info: 0 },
  by_status: { found: 5, fixing: 0, fixed: 0, verified: 0, failed: 0, ignored: 0 },
};

function done(at: string) {
  return makeRun({ status: 'done', started_at: at, finished_at: at, summary });
}

function stateWith(patch: Partial<LiveState>): LiveState {
  return { ...withLive(makeState()), ...patch };
}

afterEach(cleanup);

describe('Announcer', () => {
  it('says nothing on page load', () => {
    render(<Announcer state={stateWith({ runs: [done('2026-01-01T00:00:00Z')] })} fixText="" />);
    expect(screen.getByTestId('scan-announcer').textContent).toBe('');
  });

  it('announces a finished scan even when every issue was already stored', () => {
    const first = done('2026-01-01T00:00:00Z');
    const view = render(<Announcer state={stateWith({ runs: [first] })} fixText="" />);
    const running = makeRun();
    view.rerender(
      <Announcer state={stateWith({ scanning: true, runs: [running, first] })} fixText="" />,
    );
    expect(screen.getByTestId('scan-announcer').textContent).toBe('Scan started.');

    // Same findings as last time: no issue.found event, nothing new in live.fresh.
    const again = { ...done('2026-01-01T00:01:00Z'), id: running.id };
    view.rerender(<Announcer state={stateWith({ runs: [again, first] })} fixText="" />);
    expect(screen.getByTestId('scan-announcer').textContent).toBe(
      'Scan finished: 5 issues, 2 critical',
    );
    expect(screen.getByTestId('announcer').textContent).toBe('');
  });

  it('speaks again when the next scan ends with the same line', () => {
    const first = done('2026-01-01T00:00:00Z');
    const view = render(<Announcer state={stateWith({ runs: [first] })} fixText="" />);
    const second = done('2026-01-01T00:01:00Z');
    view.rerender(<Announcer state={stateWith({ runs: [second, first] })} fixText="" />);
    const line = screen.getByTestId('scan-announcer').firstElementChild;
    expect(line?.textContent).toBe('Scan finished: 5 issues, 2 critical');

    // Batched started + finished events: scanning never flips in a render, the run id still changes.
    const third = done('2026-01-01T00:02:00Z');
    view.rerender(<Announcer state={stateWith({ runs: [third, second, first] })} fixText="" />);
    const next = screen.getByTestId('scan-announcer').firstElementChild;
    expect(next?.textContent).toBe('Scan finished: 5 issues, 2 critical');
    // A new node, so screen readers read the identical line again.
    expect(next).not.toBe(line);
  });

  it('reports a failed scan', () => {
    const view = render(<Announcer state={stateWith({ runs: [] })} fixText="" />);
    const failed = makeRun({ status: 'failed', finished_at: '2026-01-01T00:00:00Z' });
    view.rerender(<Announcer state={stateWith({ runs: [failed] })} fixText="" />);
    expect(screen.getByTestId('scan-announcer').textContent).toBe(
      'Scan failed: your app is not responding.',
    );
  });
});
