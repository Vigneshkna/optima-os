import '@xyflow/react/dist/style.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { AppCrashFallback, ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

const root = createRoot(rootEl);

async function mount() {
  if (import.meta.env.DEV && window.location.pathname === '/__qa') {
    const { QaWorkbench } = await import('./qa/QaWorkbench.tsx');
    root.render(
      <StrictMode>
        <ErrorBoundary fallback={(reset) => <AppCrashFallback onReset={reset} />}>
          <QaWorkbench />
        </ErrorBoundary>
      </StrictMode>,
    );
    return;
  }

  root.render(
    <StrictMode>
      <ErrorBoundary fallback={(reset) => <AppCrashFallback onReset={reset} />}>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

void mount();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration is best-effort for offline shell caching.
    });
  });
}
