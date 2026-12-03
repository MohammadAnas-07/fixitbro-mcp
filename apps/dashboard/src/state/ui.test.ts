import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS } from '../lib/filters';
import { initialUi, nextIndex, uiReducer } from './ui';

describe('uiReducer', () => {
  it('opens one dialog at a time', () => {
    let s = uiReducer(initialUi, { type: 'dialog', dialog: 'palette' });
    expect(s.dialog).toBe('palette');
    s = uiReducer(s, { type: 'dialog', dialog: 'help' });
    expect(s.dialog).toBe('help');
    expect(uiReducer(s, { type: 'dialog', dialog: null }).dialog).toBeNull();
  });

  it('sets and clears filters, keeping the section', () => {
    let s = uiReducer(initialUi, { type: 'filter', patch: { severity: 'high', section: 'seo' } });
    expect(s.filters).toMatchObject({ severity: 'high', section: 'seo' });
    s = uiReducer(s, { type: 'clearFilters' });
    expect(s.filters).toEqual({ ...EMPTY_FILTERS, section: 'seo' });
  });

  it('moves the j/k cursor inside the list and clamps at the ends', () => {
    expect(nextIndex(-1, 1, 3)).toBe(0);
    expect(nextIndex(-1, -1, 3)).toBe(2);
    expect(nextIndex(2, 1, 3)).toBe(2);
    expect(nextIndex(0, -1, 3)).toBe(0);
    expect(nextIndex(1, -1, 3)).toBe(0);
    expect(nextIndex(-1, 1, 0)).toBe(-1);
  });
});
