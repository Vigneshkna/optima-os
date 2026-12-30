import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Rendered instead of `children` after a render error; `reset` re-mounts the children. */
  fallback: (reset: () => void) => ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
}

/**
 * Catches render/lifecycle errors so one broken view never blanks the whole PWA. The fallback
 * deliberately receives no error object: stack traces and payload details stay out of the UI.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.error('[optima] view crashed', error, info.componentStack);
    }
  }

  private readonly reset = () => {
    this.setState({ failed: false });
  };

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback(this.reset) : this.props.children;
  }
}

export function AppCrashFallback({ onReset }: { onReset: () => void }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-nb-paper p-6">
      <div role="alert" className="card card-white max-w-md">
        <span className="tag text-[10px]">SOMETHING BROKE</span>
        <h1 className="mt-3 text-xl font-bold text-nb-black">Optima hit an unexpected error.</h1>
        <p className="mt-2 text-sm text-nb-black">
          Your data is safe on the server. Reload the view to continue.
        </p>
        <button type="button" onClick={onReset} className="button mt-4 px-4 py-2 text-xs uppercase">
          Reload View
        </button>
      </div>
    </div>
  );
}
