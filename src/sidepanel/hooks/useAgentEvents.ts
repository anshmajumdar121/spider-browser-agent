// sidepanel/hooks/useAgentEvents.ts
// Connects to the 'agent.events' port in the background and surfaces
// a live stream of AgentEvents for the UI to render.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_EVENTS_PORT } from '../../shared/messages';
import { envelope, sendToBackground } from '../../shared/messages';
import type { AgentEvent } from '../../agent/loop';

export type AgentStatus = 'idle' | 'running' | 'waiting' | 'done' | 'incomplete' | 'error';

export function useAgentEvents() {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [status, setStatus] = useState<AgentStatus>('idle');
  const [jobId, setJobId] = useState<string | null>(null);
  const portRef     = useRef<chrome.runtime.Port | null>(null);
  // Tracks a Stop that was requested before the jobId came back from the background.
  // When the jobId finally arrives we fire the real stop immediately.
  const pendingStop = useRef(false);

  // Connect to the agent events port once on mount.
  useEffect(() => {
    const port = chrome.runtime.connect({ name: AGENT_EVENTS_PORT });
    portRef.current = port;

    port.onMessage.addListener((event: AgentEvent) => {
      setEvents((prev) => [...prev, event]);

      if (event.t === 'finish') {
        // Evidence-based completion: check the report status to distinguish
        // 'completed' (green) from 'incomplete' (amber) in the UI.
        const report = (event as { report?: { status?: string } }).report;
        if (report?.status === 'incomplete') {
          setStatus('incomplete');
        } else {
          setStatus('done');
        }
      }
      else if (event.t === 'error') {
        // Error events with 'incomplete' report should show as incomplete, not error
        const errReport = (event as { report?: { status?: string } }).report;
        if (errReport?.status === 'incomplete') {
          setStatus('incomplete');
        } else {
          setStatus('error');
        }
      }
      else if (event.t === 'ask')    setStatus('waiting');
      else if (
        event.t === 'user_task'  ||
        event.t === 'tool_start' ||
        event.t === 'thought'    ||
        event.t === 'step'       ||
        event.t === 'screenshot' ||
        event.t === 'plan'
      ) {
        setStatus('running');
      }
    });

    port.onDisconnect.addListener(() => {
      portRef.current = null;
    });

    return () => {
      port.disconnect();
      portRef.current = null;
    };
  }, []);

  /** Start an agent run on the currently active tab. Previous tasks remain in
   * the timeline as history; the agent loop emits a `user_task` event first
   * thing, which the timeline renders as a query bubble + "new task" divider. */
  const run = useCallback(async (task: string) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setEvents((prev) => [...prev, { t: 'error', error: 'No active tab found.' }]);
      setStatus('error');
      return;
    }

    // Do NOT wipe events — history of prior tasks stays visible.
    pendingStop.current = false;
    setStatus('running');
    setJobId(null);

    const res = await sendToBackground(envelope('agent.run', { task, tabId: tab.id }));
    if (!res.ok) {
      setEvents((prev) => [...prev, { t: 'error', error: res.error }]);
      setStatus('error');
      return;
    }
    const newJobId: string = res.data.jobId;
    setJobId(newJobId);

    // If Stop was pressed while we were waiting for the background to respond,
    // fire it now that we have the real jobId.
    if (pendingStop.current) {
      pendingStop.current = false;
      portRef.current?.postMessage({ t: 'stop', jobId: newJobId });
      await sendToBackground(envelope('agent.stop', { jobId: newJobId }));
      setStatus('idle');
    }
  }, []);

  /** Stop the active agent run.
   *
   * The jobId may not be available yet if Stop is clicked before the
   * background responds to agent.run. In that case we set pendingStop so the
   * real stop fires the moment the jobId arrives (inside `run` above). We also
   * send a fallback agent.stop with whatever jobId we have so the background
   * can at least stop the store run immediately.
   */
  const stop = useCallback(async () => {
    setStatus('idle');
    if (!jobId) {
      // Mark that stop was requested — `run` will fire it once jobId is known.
      pendingStop.current = true;
      // Still tell the background to stop any active store run it knows about.
      await sendToBackground(envelope('agent.stop', { jobId: '' })).catch(() => {});
      return;
    }
    portRef.current?.postMessage({ t: 'stop', jobId });
    await sendToBackground(envelope('agent.stop', { jobId }));
  }, [jobId]);

  /** Reply to an 'ask' pause. */
  const answer = useCallback(async (text: string) => {
    if (!jobId) return;
    await sendToBackground(envelope('agent.answer', { jobId, answer: text }));
    setStatus('running');
  }, [jobId]);

  const reset = useCallback(() => {
    setEvents([]);
    setStatus('idle');
    setJobId(null);
  }, []);

  return { events, status, jobId, run, stop, answer, reset };
}
