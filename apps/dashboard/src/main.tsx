import './lib/zodConfig';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, NoSession } from './App';
import { CopyProvider } from './components/Copy';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Providers } from './hooks/context';
import { ApiError, createApi } from './lib/api';
import { takeToken } from './lib/token';
// Self-hosted OFL fonts, bundled by Vite and served from the dashboard origin.
import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/geist-mono/wght.css';
import '@fontsource/instrument-serif/400.css';
import './index.css';

const el = document.getElementById('root');
if (el === null) throw new Error('Missing #root element');

const token = takeToken();
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: (count, error) =>
        !(error instanceof ApiError && (error.status === 401 || error.status === 0)) && count < 2,
    },
    mutations: { retry: false },
  },
});

createRoot(el).render(
  <StrictMode>
    <ErrorBoundary>
      {token === null ? (
        <NoSession />
      ) : (
        <QueryClientProvider client={queryClient}>
          <Providers api={createApi(token)}>
            <CopyProvider>
              <App />
            </CopyProvider>
          </Providers>
        </QueryClientProvider>
      )}
    </ErrorBoundary>
  </StrictMode>,
);
