// src/sidepanel/hooks/useAutomateState.ts
// Opens a persistent port to the background service worker.
//
// WHY this matters: MV3 service workers terminate after ~30 s of inactivity.
// A long LLM planning call (20-30 s) can exceed that budget, killing the agent
// loop before it ever starts executing tools.  A persistent chrome.runtime.Port
// keeps the SW alive for as long as the sidepanel has it open — no alarms, no
// extra permissions required.
//
// Bonus: the port gives us a direct push channel so state updates from the SW
// land in the panel immediately even when sendMessage has a short race window.

import { useEffect, useCallback, useState, useRef } from 'react';
import type { BrowserContextGroup } from '../../types/automate';

export function useAutomateState() {
  const [groups, setGroups]  = useState<BrowserContextGroup[]>([]);
  const portRef              = useRef<chrome.runtime.Port | null>(null);
  const timerRef             = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef           = useRef(true);

  const fetchGroups = useCallback(() => {
    chrome.runtime.sendMessage(
      { type: 'GET_BROWSER_GROUPS' },
      (res: { groups?: BrowserContextGroup[] }) => {
        if (chrome.runtime.lastError) return; // SW waking up — port will re-deliver
        if (res?.groups && mountedRef.current) setGroups(res.groups);
      },
    );
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    // ── 1. Persistent port (keeps SW alive + push from notifyPanel) ─────────────
    function connect() {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }

      try {
        const port = chrome.runtime.connect({ name: 'sidepanel.keepalive' });
        portRef.current = port;

        port.onMessage.addListener((msg: Record<string, unknown>) => {
          if (
            msg.type === 'AUTOMATE_STATE_UPDATED' ||
            msg.type === 'BROWSER_GROUPS_UPDATED'
          ) {
            fetchGroups();
          }
        });

        port.onDisconnect.addListener(() => {
          portRef.current = null;
          if (mountedRef.current) {
            // SW may be restarting — reconnect after a brief pause
            timerRef.current = setTimeout(connect, 1_500);
          }
        });
      } catch {
        if (mountedRef.current) {
          timerRef.current = setTimeout(connect, 2_000);
        }
      }
    }

    // ── 2. sendMessage listener (catches automateStore.persist() + notify()) ────
    // automateStore.persist() and browserGroupManager.notify() still use
    // sendMessage — they don't know about the port.  We need both listeners.
    const onMsg = (msg: Record<string, unknown>) => {
      if (
        msg.type === 'AUTOMATE_STATE_UPDATED' ||
        msg.type === 'BROWSER_GROUPS_UPDATED'
      ) {
        fetchGroups();
      }
    };
    chrome.runtime.onMessage.addListener(onMsg);

    connect();
    fetchGroups();

    return () => {
      mountedRef.current = false;
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      chrome.runtime.onMessage.removeListener(onMsg);
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [fetchGroups]);

  const clearHistory = useCallback(() => {
    chrome.runtime.sendMessage(
      { type: 'CLEAR_AUTOMATE_HISTORY' },
      () => {
        if (chrome.runtime.lastError) return;
        if (mountedRef.current) {
          setGroups([]);
          fetchGroups();
        }
      },
    );
  }, [fetchGroups]);

  return { groups, fetchGroups, clearHistory };
}
