// hooks/useStreamingChat.ts
// Manages the LLM stream port.
//
// Lifecycle:
//   1. submit(text) called with current message list
//   2. Add user message to history (persisted)
//   3. Add ONE assistant placeholder (status: 'streaming', content: '')
//   4. Open/reuse port → send { t:'start', messages: context }
//   5. Each { t:'chunk' } → append delta to placeholder via updateMessage
//   6. { t:'end' } → finalize (status: 'complete') + persist to IDB
//   7. { t:'error' } → mark error on placeholder
//   8. stop() → send cancel, mark placeholder as cancelled

import { useCallback, useEffect, useRef, useState } from 'react';
import { LLM_STREAM_PORT, type PortMessage } from '../shared/messages';
import type { ChatMessage } from '../shared/types';
import type { useChatHistory } from './useChatHistory';

type HistoryAPI = ReturnType<typeof useChatHistory>;

export type StreamStatus = 'idle' | 'streaming' | 'error';

export function useStreamingChat(history: HistoryAPI) {
  const [status, setStatus] = useState<StreamStatus>('idle');
  const [streamError, setStreamError] = useState<string | null>(null);

  // Refs — avoid stale closures inside port listeners.
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const streamingIdRef = useRef<string | null>(null);
  const accRef = useRef<string>('');        // accumulated content during stream
  // Keep a live reference to history so port listeners don't capture a stale one.
  const historyRef = useRef(history);
  useEffect(() => { historyRef.current = history; }, [history]);

  // ── Port management ──────────────────────────────────────────────────────

  function connectPort(): chrome.runtime.Port {
    const port = chrome.runtime.connect({ name: LLM_STREAM_PORT });

    port.onMessage.addListener((msg: PortMessage) => {
      const h = historyRef.current;
      const id = streamingIdRef.current;

      if (msg.t === 'chunk') {
        accRef.current += msg.delta;
        if (id) h.updateMessage(id, { content: accRef.current });

      } else if (msg.t === 'end') {
        if (id) {
          h.updateMessage(id, { content: msg.finalContent, status: 'complete' });
          // Persist the finalised message to IDB. Build the full shape the db needs.
          const finalised: ChatMessage = {
            id,
            role: 'assistant',
            content: msg.finalContent,
            createdAt: Date.now(),
            status: 'complete',
          };
          h.persistMessage(finalised);
        }
        streamingIdRef.current = null;
        accRef.current = '';
        setStatus('idle');
        setStreamError(null);

      } else if (msg.t === 'error') {
        if (id) {
          // If there was accumulated content before the error, keep it.
          // If not, leave content empty — the error card in MessageBubble
          // will handle display. This avoids showing the error text twice
          // (once as content and once as the error footer).
          h.updateMessage(id, {
            status: 'error',
            error: msg.error,
            content: accRef.current || '',
          });
        }
        streamingIdRef.current = null;
        accRef.current = '';
        setStatus('error');
        setStreamError(msg.error);
      }
    });

    port.onDisconnect.addListener(() => {
      portRef.current = null;
      const id = streamingIdRef.current;
      if (id) {
        historyRef.current.updateMessage(id, {
          status: 'cancelled',
          content: accRef.current || '(connection lost)',
        });
        streamingIdRef.current = null;
        accRef.current = '';
        setStatus('idle');
      }
    });

    portRef.current = port;
    return port;
  }

  function getPort(): chrome.runtime.Port {
    return portRef.current ?? connectPort();
  }

  // ── Public API ───────────────────────────────────────────────────────────

  /**
   * Submit a user message and start streaming the assistant reply.
   * `allMessages` is the current history BEFORE this new message.
   * `pageContext` is an optional DOM snapshot injected into the system prompt for this turn.
   */
  const submit = useCallback(async (text: string, allMessages: ChatMessage[], pageContext?: string) => {
    if (status === 'streaming') return;
    setStreamError(null);
    setStatus('streaming');
    accRef.current = '';

    // 1. Persist user message + add to state.
    const userMsg = await history.addMessage('user', text, 'complete');

    // 2. Add ONE streaming placeholder. Track its id.
    const placeholder = await history.addMessage('assistant', '', 'streaming');
    streamingIdRef.current = placeholder.id;

    // 3. Context = previous messages + the new user message (not the placeholder).
    const context: ChatMessage[] = [...allMessages, userMsg];

    // 4. Fire the stream.
    const startMsg: PortMessage = {
      t: 'start',
      messages: context,
      ...(pageContext !== undefined ? { pageContext } : {}),
    };
    try {
      getPort().postMessage(startMsg);
    } catch {
      // Port died — reconnect and retry once.
      portRef.current = null;
      connectPort().postMessage(startMsg);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);   // history intentionally via ref to avoid stale closure

  /** Cancel an in-flight stream immediately. */
  const stop = useCallback(() => {
    try {
      portRef.current?.postMessage({ t: 'cancel' } satisfies PortMessage);
    } catch { /* port might be dead */ }

    const id = streamingIdRef.current;
    if (id) {
      historyRef.current.updateMessage(id, {
        status: 'cancelled',
        content: accRef.current || '(stopped)',
      });
      streamingIdRef.current = null;
      accRef.current = '';
    }
    setStatus('idle');
  }, []);

  // Disconnect on unmount.
  useEffect(() => {
    return () => {
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, []);

  return { submit, stop, status, streamError, getStreamingId: () => streamingIdRef.current };
}
