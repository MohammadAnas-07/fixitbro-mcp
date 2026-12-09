import { IssueStatusSchema, IssueTypeSchema } from '@fixitbro/shared/wire';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react';
import type { Api } from '../lib/api';
import { parseStoredFilters, type StoredFilters } from '../lib/filters';
import { initialUi, uiReducer, type UiAction, type UiState } from '../state/ui';

const ApiContext = createContext<Api | null>(null);
const UiContext = createContext<{ ui: UiState; dispatch: Dispatch<UiAction> } | null>(null);

/** Filters are remembered between visits (with the theme, the only things kept in storage). */
const FILTERS_KEY = 'fixitbro-filters';

function loadUi(): UiState {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    if (raw === null) return initialUi;
    const stored = parseStoredFilters(JSON.parse(raw), {
      types: IssueTypeSchema.options,
      statuses: IssueStatusSchema.options,
    });
    return { ...initialUi, filters: { ...initialUi.filters, ...stored } };
  } catch {
    // Storage blocked or the value is not JSON: start from the defaults.
    return initialUi;
  }
}

export function Providers({ api, children }: { api: Api; children: ReactNode }) {
  const [ui, dispatch] = useReducer(uiReducer, undefined, loadUi);
  const value = useMemo(() => ({ ui, dispatch }), [ui]);
  const { severity, type, status, sort, text, file } = ui.filters;
  const json = JSON.stringify({ severity, type, status, sort, text, file } satisfies StoredFilters);
  useEffect(() => {
    try {
      localStorage.setItem(FILTERS_KEY, json);
    } catch {
      // Storage blocked: filters still work for this visit.
    }
  }, [json]);
  return (
    <ApiContext.Provider value={api}>
      <UiContext.Provider value={value}>{children}</UiContext.Provider>
    </ApiContext.Provider>
  );
}

export function useApi(): Api {
  const api = useContext(ApiContext);
  if (api === null) throw new Error('useApi outside Providers');
  return api;
}

export function useUi() {
  const ctx = useContext(UiContext);
  if (ctx === null) throw new Error('useUi outside Providers');
  return ctx;
}
