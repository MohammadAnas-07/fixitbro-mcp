import {
  createContext,
  useContext,
  useMemo,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react';
import type { Api } from '../lib/api';
import { initialUi, uiReducer, type UiAction, type UiState } from '../state/ui';

const ApiContext = createContext<Api | null>(null);
const UiContext = createContext<{ ui: UiState; dispatch: Dispatch<UiAction> } | null>(null);

export function Providers({ api, children }: { api: Api; children: ReactNode }) {
  const [ui, dispatch] = useReducer(uiReducer, initialUi);
  const value = useMemo(() => ({ ui, dispatch }), [ui]);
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
