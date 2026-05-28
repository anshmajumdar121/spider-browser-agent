// ErrorBoundary.tsx
// Catches any unhandled React render error and shows a recovery UI instead
// of a white screen. Without this, a single `.map()` on undefined kills
// the entire extension panel with no recovery path.

import { Component, type ReactNode } from 'react';

interface Props { children: ReactNode }
interface State { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  handleReload = () => {
    this.setState({ error: null });
    // Force extension panel reload
    try { window.location.reload(); } catch { /* ignore */ }
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 px-6 py-10 text-center">
        {/* Spider icon in error state */}
        <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
               className="text-red-500">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="12" strokeLinecap="round"/>
            <line x1="12" y1="16" x2="12.01" y2="16" strokeLinecap="round"/>
          </svg>
        </div>

        <div className="flex flex-col gap-1">
          <p className="text-[13px] font-semibold text-ink-800 dark:text-ink-100">
            Something went wrong
          </p>
          <p className="text-[11px] text-ink-400 max-w-[220px]">
            {error.message.length > 80 ? error.message.slice(0, 77) + '…' : error.message}
          </p>
        </div>

        <button
          onClick={this.handleReload}
          className="px-4 py-2 rounded-xl text-[12px] font-medium bg-amber-500 text-white
                     hover:bg-amber-400 transition-colors cursor-pointer"
        >
          Reload Spider
        </button>

        <details className="w-full max-w-[280px] text-left">
          <summary className="text-[10px] text-ink-400 cursor-pointer hover:text-ink-600 transition-colors">
            Show error details
          </summary>
          <pre className="mt-2 text-[9px] font-mono text-ink-500 bg-black/10 dark:bg-white/5
                          rounded-lg p-2 overflow-auto max-h-32 whitespace-pre-wrap break-words">
            {error.stack ?? error.message}
          </pre>
        </details>
      </div>
    );
  }
}
