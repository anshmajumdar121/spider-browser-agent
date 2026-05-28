// extract/LinksQueuePanel.tsx — EE-7: Links mode queue runner UI

import { motion } from 'framer-motion';
import type { QueueItem, QueueState } from './types';

// ─────────────────────────────────────────────────────────────────────────────
// State dot + label
// ─────────────────────────────────────────────────────────────────────────────

const STATE_STYLE: Record<QueueState, { dot: string; label: string }> = {
  queued:     { dot: 'bg-ink-300 dark:bg-ink-600',   label: 'queued'     },
  loading:    { dot: 'bg-blue-400 animate-pulse',     label: 'loading'    },
  scoring:    { dot: 'bg-violet-400 animate-pulse',   label: 'scoring'    },
  extracting: { dot: 'bg-amber-400 animate-pulse',    label: 'extracting' },
  done:       { dot: 'bg-green-500',                  label: 'done'       },
  failed:     { dot: 'bg-red-400',                    label: 'failed'     },
  canceled:   { dot: 'bg-ink-400',                    label: 'canceled'   },
};

// ─────────────────────────────────────────────────────────────────────────────
// Single queue row
// ─────────────────────────────────────────────────────────────────────────────

function QueueRow({ item, onRetry, onSkip, onCancel, onOpen }: {
  item:     QueueItem;
  onRetry:  (id: string) => void;
  onSkip:   (id: string) => void;
  onCancel: (id: string) => void;
  onOpen:   (url: string) => void;
}) {
  const s = STATE_STYLE[item.state];

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      className="flex items-start gap-2.5 py-2 border-b border-[var(--spider-border)] last:border-0"
    >
      {/* State dot */}
      <span className={`mt-1 h-2 w-2 rounded-full shrink-0 ${s.dot}`} />

      {/* URL + meta */}
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-mono text-ink-700 dark:text-[#f2e7d2] truncate" title={item.url}>
          {item.url.replace(/^https?:\/\//, '')}
        </p>
        <div className="flex items-center gap-2 mt-0.5">
          <span className="text-[10px] text-ink-400 dark:text-[rgba(242,231,210,0.4)] uppercase tracking-wider">{s.label}</span>
          {item.state === 'done' && item.rowsFound > 0 && (
            <span className="text-[10px] text-green-600 dark:text-green-400">
              {item.rowsFound} row{item.rowsFound !== 1 ? 's' : ''}
            </span>
          )}
          {item.score && (
            <span className={`text-[10px] font-medium
              ${item.score.decision === 'accept' ? 'text-green-600 dark:text-green-400'
                : item.score.decision === 'review' ? 'text-amber-600 dark:text-amber-400'
                : 'text-red-600 dark:text-red-400'}`}>
              ICP {Math.round(item.score.score * 100)}%
            </span>
          )}
          {item.error && (
            <span className="text-[10px] text-red-500 truncate max-w-[120px]" title={item.error}>
              {item.error.slice(0, 40)}
            </span>
          )}
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex gap-1.5 shrink-0 items-center">
        {(item.state === 'done' || item.state === 'failed') && (
          <button onClick={() => onOpen(item.url)}
            title="Open source page"
            className="text-[10px] text-ink-400 hover:text-ink-700 dark:hover:text-ink-200 cursor-pointer">
            ↗
          </button>
        )}
        {item.state === 'failed' && (
          <button onClick={() => onRetry(item.id)}
            className="text-[10px] text-amber-600 dark:text-amber-400 hover:underline cursor-pointer">
            Retry
          </button>
        )}
        {(item.state === 'queued') && (
          <button onClick={() => onSkip(item.id)}
            className="text-[10px] text-ink-400 hover:text-ink-600 cursor-pointer">
            Skip
          </button>
        )}
        {(item.state === 'loading' || item.state === 'scoring' || item.state === 'extracting') && (
          <button onClick={() => onCancel(item.id)}
            className="text-[10px] text-red-500 hover:text-red-400 cursor-pointer">
            Cancel
          </button>
        )}
      </div>
    </motion.div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Queue panel
// ─────────────────────────────────────────────────────────────────────────────

export function LinksQueuePanel({
  items,
  isPaused,
  onPause,
  onResume,
  onRetryFailed,
  onRetry,
  onSkip,
  onCancel,
  onOpen,
}: {
  items:         QueueItem[];
  isPaused:      boolean;
  onPause:       () => void;
  onResume:      () => void;
  onRetryFailed: () => void;
  onRetry:       (id: string) => void;
  onSkip:        (id: string) => void;
  onCancel:      (id: string) => void;
  onOpen:        (url: string) => void;
}) {
  const done   = items.filter((i) => i.state === 'done').length;
  const failed = items.filter((i) => i.state === 'failed').length;
  const active = items.find((i) =>
    i.state === 'loading' || i.state === 'scoring' || i.state === 'extracting',
  );
  const pct = items.length > 0 ? Math.round((done / items.length) * 100) : 0;

  return (
    <div className="border border-[var(--spider-border)] rounded-lg overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--spider-border)]">
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-semibold text-ink-700 dark:text-[#f2e7d2] uppercase tracking-widest">
            Queue — {done}/{items.length}
          </span>
          {failed > 0 && (
            <button onClick={onRetryFailed}
              className="text-[10px] text-amber-600 dark:text-amber-400 hover:underline cursor-pointer">
              Retry {failed} failed
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {active && !isPaused && (
            <button onClick={onPause}
              className="text-[10px] font-medium text-ink-500 dark:text-[rgba(242,231,210,0.55)] hover:text-ink-700 dark:hover:text-[#f2e7d2] cursor-pointer px-2 py-1 rounded border border-[var(--spider-border)]">
              ⏸ Pause
            </button>
          )}
          {isPaused && (
            <button onClick={onResume}
              className="text-[10px] font-medium text-amber-600 hover:text-amber-500 cursor-pointer px-2 py-1 rounded border border-amber-400">
              ▶ Resume
            </button>
          )}
        </div>
      </div>

      {/* Progress bar */}
      {items.length > 0 && (
        <div className="h-0.5 bg-ink-100 dark:bg-[#2a1d0e]">
          <motion.div
            className="h-full bg-amber-500"
            animate={{ width: `${pct}%` }}
            transition={{ type: 'spring', stiffness: 200, damping: 30 }}
          />
        </div>
      )}

      {/* Items */}
      <div className="px-4 max-h-[200px] overflow-y-auto">
        {items.map((item) => (
          <QueueRow key={item.id} item={item} onRetry={onRetry} onSkip={onSkip} onCancel={onCancel} onOpen={onOpen} />
        ))}
      </div>

      {/* Paused notice */}
      {isPaused && (
        <div className="border-t border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30
                        px-4 py-2 text-[11px] text-amber-700 dark:text-amber-300 text-center">
          Queue paused — click Resume to continue.
        </div>
      )}
    </div>
  );
}
