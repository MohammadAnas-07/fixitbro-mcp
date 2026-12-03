import { EMPTY_FILTERS, type Filters } from '../lib/filters';

export type Dialog = 'palette' | 'help' | null;

export interface UiState {
  filters: Filters;
  selectedId: string | null;
  dialog: Dialog;
}

export type UiAction =
  | { type: 'filter'; patch: Partial<Filters> }
  | { type: 'clearFilters' }
  | { type: 'select'; id: string | null }
  | { type: 'dialog'; dialog: Dialog };

export const initialUi: UiState = { filters: EMPTY_FILTERS, selectedId: null, dialog: null };

/** j/k cursor: from nothing, j goes to the first row and k to the last; clamps at the ends. */
export function nextIndex(at: number, delta: 1 | -1, length: number): number {
  if (length === 0) return -1;
  if (at === -1) return delta === 1 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, at + delta));
}

export function uiReducer(state: UiState, action: UiAction): UiState {
  switch (action.type) {
    case 'filter':
      return { ...state, filters: { ...state.filters, ...action.patch } };
    case 'clearFilters':
      return { ...state, filters: { ...EMPTY_FILTERS, section: state.filters.section } };
    case 'select':
      return { ...state, selectedId: action.id };
    case 'dialog':
      return { ...state, dialog: action.dialog };
  }
}
