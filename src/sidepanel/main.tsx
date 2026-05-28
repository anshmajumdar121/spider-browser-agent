// sidepanel/main.tsx
// Mounts the React tree and sets up theme detection (light/dark/system).
//
// We deliberately don't use a heavy theme library — a class on <html> is
// enough for Tailwind's `dark:` variants, and we listen to the OS once.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

// Apply theme as early as possible so there's no white flash on dark systems.
applyTheme();
watchSystemTheme();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Spider: #root element missing from sidepanel/index.html');
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// ─────────────────────────────────────────────────────────────────────────
function applyTheme(): void {
  // Phase 1: just follow the OS. Later phases let the user override in settings.
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', prefersDark);
}

function watchSystemTheme(): void {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', (e) => {
    document.documentElement.classList.toggle('dark', e.matches);
  });
}
