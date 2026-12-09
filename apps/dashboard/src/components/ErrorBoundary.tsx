import { Component, type ReactNode } from 'react';
import { ErrorState } from './States';

/** The 500 page: a render error never leaves a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="min-h-dvh">
        <ErrorState title="Something went wrong" page>
          <p>The dashboard hit an unexpected error. Your data is safe.</p>
          <p className="mt-2">
            <a className="link" href="/">
              Back to Overview
            </a>
          </p>
        </ErrorState>
      </main>
    );
  }
}
