import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import 'katex/dist/katex.min.css';
import './index.css';

if (typeof document !== 'undefined') {
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
}

if (typeof window !== 'undefined') {
  const reportedClientErrors = new Set<string>();
  const reportClientRuntimeError = (title: string, detail: string) => {
    const cleanDetail = detail.trim();
    if (!cleanDetail) return;
    if (/ResizeObserver loop|WebSocket.*failed|HMR|ChunkLoadError/i.test(cleanDetail)) return;
    const dedupeKey = `${title}:${cleanDetail.slice(0, 80)}`;
    if (reportedClientErrors.has(dedupeKey)) return;
    reportedClientErrors.add(dedupeKey);
    if (reportedClientErrors.size > 30) reportedClientErrors.clear();
    void fetch('/api/alerts/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType: 'system_error',
        title,
        message: `${cleanDetail.slice(0, 380)} · Route: ${window.location.pathname}`,
        source: 'Web App Runtime',
      }),
    }).catch(() => undefined);
  };

  window.addEventListener('error', (event) => {
    const msg = event.error instanceof Error ? event.error.message : event.message;
    if (msg) {
      reportClientRuntimeError('Uncaught Client Error', msg);
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '';
    if (msg && !/aborted|cancelled|failed to fetch/i.test(msg)) {
      reportClientRuntimeError('Unhandled Client Rejection', msg);
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
