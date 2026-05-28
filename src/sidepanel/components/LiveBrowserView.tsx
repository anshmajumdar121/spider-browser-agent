// src/sidepanel/components/LiveBrowserView.tsx
// Pinned mini web-view: shows the latest screenshot from the agent's CDP
// broadcast (t: 'screenshot') while active, then polls captureVisibleTab as
// a fallback when the agent is idle so the last-frame persists.
//
// FIX: Multiple issues with the previous approach:
// 1. The "Screenshot unavailable" error showed after only 10s — but the first
//    OBSERVE cycle (which produces the first CDP screenshot) often takes 15-20s.
// 2. captureVisibleTab fails when the automated tab is in the background or
//    during active CDP sessions — so the fallback was unreliable.
// 3. lastCdpRef started at 0, making Date.now() - 0 > 3000 always true.
//
// New approach: be more patient during active runs, poll more aggressively,
// and never show "unavailable" if the agent is still working — show a
// calmer "waiting for first screenshot" instead.

import { useEffect, useRef, useState } from 'react';

interface Props {
  /** Pass true while the agent is running/waiting. */
  active: boolean;
  /** Tab being automated — used for fallback polling when idle. */
  tabId?: number;
  /** Latest screenshot data-URL from the agent's t:'screenshot' event.
   *  When provided + active, this is shown directly — no polling needed. */
  agentScreenshot?: string | null;
}

export function LiveBrowserView({ active, tabId, agentScreenshot }: Props) {
  const [src,       setSrc]       = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastCdpRef = useRef<number>(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // ── 1. Use CDP screenshot when agent is running ──────────────────────────────
  useEffect(() => {
    if (agentScreenshot) {
      setSrc(agentScreenshot);
      lastCdpRef.current = Date.now();
    }
  }, [agentScreenshot]);

  // ── 2. Fallback polling — covers both idle AND active-but-no-CDP cases ──────
  useEffect(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }

    if (!tabId) return;

    const capture = async () => {
      if (!mountedRef.current) return;
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'CAPTURE_TAB_SCREENSHOT',
          tabId,
        }) as { ok: boolean; dataUrl?: string };
        if (res?.ok && res.dataUrl && mountedRef.current) {
          setSrc(res.dataUrl);
        }
      } catch { /* tab may not be accessible — retry next interval */ }
    };

    if (active) {
      // Start polling immediately at 2s intervals. This covers:
      // - CDP bridge not yet attached (first 5-10s of a run)
      // - CDP bridge failed entirely (content-script fallback mode)
      // - Long gaps between OBSERVE cycles (15-20s each)
      // captureVisibleTab may fail if tab is background, but that's fine —
      // it will succeed if the tab IS visible, giving us something to show.
      capture(); // immediate first attempt
      timerRef.current = setInterval(capture, 2000);

      return () => {
        if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
      };
    } else {
      // Idle: one-shot capture for last-frame view
      if (!src) capture();
    }
  }, [active, tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 3. Stop fallback polling once CDP screenshots are flowing reliably ──────
  // If we got a CDP screenshot in the last 5s, the agent loop is handling it.
  // Stop the fallback poll to reduce overhead. Resume if CDP goes silent.
  useEffect(() => {
    if (agentScreenshot && timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;

      // Re-check in 8s — if no new CDP screenshot arrived, resume polling
      const resumeTimer = setTimeout(() => {
        if (mountedRef.current && active && Date.now() - lastCdpRef.current > 6000) {
          const capture = async () => {
            if (!mountedRef.current) return;
            try {
              const res = await chrome.runtime.sendMessage({
                type: 'CAPTURE_TAB_SCREENSHOT',
                tabId,
              }) as { ok: boolean; dataUrl?: string };
              if (res?.ok && res.dataUrl && mountedRef.current) {
                setSrc(res.dataUrl);
              }
            } catch { /* ignore */ }
          };
          timerRef.current = setInterval(capture, 2000);
        }
      }, 8000);

      return () => clearTimeout(resumeTimer);
    }
  }, [agentScreenshot, active, tabId]);

  // Don't render at all until we have at least one frame, or the agent is active
  if (!active && !src) return null;

  return (
    <div className="live-browser-view">
      {/* ── Header bar ──────────────────────────────────────────────────────── */}
      <div className="live-browser-view__header">
        <span className={`live-browser-view__dot ${active ? 'live-browser-view__dot--live' : ''}`} />
        <span className="live-browser-view__label">{active ? 'LIVE' : 'Last frame'}</span>
        <span className="live-browser-view__spacer" />
        <button
          onClick={() => setMinimized((m) => !m)}
          className="live-browser-view__toggle"
          aria-label={minimized ? 'Expand live view' : 'Minimize live view'}
        >
          {minimized ? '▲' : '▼'}
        </button>
      </div>

      {/* ── Viewport ────────────────────────────────────────────────────────── */}
      {!minimized && (
        <div className="live-browser-view__body">
          {src ? (
            <div className="live-browser-view__frame">
              <img
                src={src}
                className="live-browser-view__img"
                alt="Live page view"
                draggable={false}
              />
              {active && <div className="live-browser-view__cursor-pulse" aria-hidden />}
            </div>
          ) : (
            <div className="live-browser-view__loading">
              <span className="live-browser-view__spinner">⟳</span>
              {active ? 'Waiting for page view…' : 'Capturing…'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
