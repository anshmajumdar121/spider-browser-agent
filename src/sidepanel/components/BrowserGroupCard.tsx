// src/sidepanel/components/BrowserGroupCard.tsx
// Browser tab card — shows favicon + title + hostname + open-in-tab link.
// Auto-fix toggle removed — Spider now handles complexity via SILK/FANG modes.

import { useState, useEffect } from 'react';
import { ExternalLink, ChevronRight } from 'lucide-react';
import type { BrowserContextGroup } from '../../types/automate';
import { RunBundle } from './RunBundle';

interface Props {
  group:    BrowserContextGroup;
  onRepeat: (task: string) => void;
}

export function BrowserGroupCard({ group, onRepeat }: Props) {
  // N-7 fix: persist collapse state per-tab in sessionStorage so it survives
  // the unmount/remount that happens when the user switches panels and returns.
  const storageKey = `spider.group.${group.tabId}.collapsed`;
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const stored = sessionStorage.getItem(storageKey);
      if (stored !== null) return stored === 'true';
    } catch { /* ignore */ }
    return !group.isActive && group.runs.length === 0;
  });

  // Persist collapse state on change.
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, String(collapsed)); } catch { /* ignore */ }
  }, [storageKey, collapsed]);

  useEffect(() => {
    if (group.isActive || group.runs.length > 0) {
      setCollapsed(false);
    }
  }, [group.isActive, group.runs.length]);

  let hostname = group.url;
  try { hostname = new URL(group.url).hostname; } catch { /* ignore */ }

  return (
    <div className={`rounded-2xl border overflow-hidden ${
      group.isActive
        ? 'border-amber-500/25 bg-amber-500/[0.025]'
        : 'border-[var(--spider-border)] bg-[rgba(0,0,0,0.03)] dark:bg-[rgba(255,255,255,0.02)]'
    }`}>
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2">

        {/* Left zone: collapse toggle */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setCollapsed((c) => !c)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setCollapsed((c) => !c); }}
          className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer"
        >
          {group.favicon ? (
            <img
              src={group.favicon} alt="" width={13} height={13}
              className="rounded-[2px] shrink-0"
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
            />
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-ink-400 shrink-0">
              <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/>
              <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"/>
            </svg>
          )}

          <div className="flex-1 min-w-0">
            <div className="text-[11px] font-medium text-ink-800 dark:text-ink-100 truncate leading-tight">
              {group.title}
            </div>
            <div className="text-[9px] font-mono text-ink-400 truncate leading-tight">
              {hostname}
            </div>
          </div>

          <ChevronRight
            size={10}
            className="text-ink-400 shrink-0 transition-transform duration-200"
            style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
          />
        </div>

        {/* Right zone: open-in-tab link only */}
        <a
          href={group.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center text-ink-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors px-1 shrink-0"
          title="Open in tab"
        >
          <ExternalLink size={11} />
        </a>
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="px-2 pb-2 flex flex-col gap-2">
          {group.runs.length === 0 ? (
            <p className="text-[11px] text-ink-400 text-center py-4">No tasks run on this page yet.</p>
          ) : (
            // Render oldest-first so previous tasks stay above and the newest
            // or currently-running task always lands at the bottom.
            [...group.runs].sort((a, b) => a.startedAt - b.startedAt).map((run) => (
              <RunBundle key={run.id} run={run} onRepeat={onRepeat} />
            ))
          )}
        </div>
      )}
    </div>
  );
}
