import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/kantumruy-pro/400.css';
import '@fontsource/kantumruy-pro/500.css';
import '@fontsource/kantumruy-pro/600.css';
import '@fontsource/kantumruy-pro/700.css';
import '@fontsource/noto-sans-khmer/400.css';
import '@fontsource/noto-sans-khmer/500.css';
import '@fontsource/noto-sans-khmer/600.css';
import '@fontsource/noto-sans-khmer/700.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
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
