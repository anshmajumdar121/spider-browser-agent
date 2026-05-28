// hooks/useChatHistory.ts
// IDB-backed chat history.
//
// We keep an in-memory copy in React state for instant renders and sync
// to IDB in the background after each mutation. Reads on mount load
// the persisted history so a panel-close/reopen feels seamless.

import { useCallback, useEffect, useState } from 'react';
import { envelope, sendToBackground } from '../shared/messages';
import { newChatMessage, type ChatMessage, type ChatRole } from '../shared/types';

export function useChatHistory() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);

  // Load history from IDB on mount.
  useEffect(() => {
    let cancelled = false;
    sendToBackground(envelope('chat.history.get', {}))
      .then((res) => {
        if (cancelled) return;
        // Guard: `messages` may be undefined on first install before DB is seeded
        if (res.ok) setMessages(res.data.messages ?? []);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  /** Add a message locally + persist to IDB. */
  const addMessage = useCallback(async (
    role: ChatRole,
    content: string,
    status: ChatMessage['status'] = 'complete',
  ): Promise<ChatMessage> => {
    const msg = newChatMessage(role, content, status);
    setMessages((prev) => [...prev, msg]);
    // Fire-and-forget persist — we don't block the UI on IDB writes.
    sendToBackground(envelope('chat.message.append', msg)).catch(console.error);
    return msg;
  }, []);

  /** Update an existing message in-place (used during streaming). */
  const updateMessage = useCallback((id: string, patch: Partial<ChatMessage>) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    );
  }, []);

  /** Persist the final state of a streaming message to IDB. */
  const persistMessage = useCallback((msg: ChatMessage) => {
    sendToBackground(envelope('chat.message.append', msg)).catch(console.error);
  }, []);

  const clearHistory = useCallback(async () => {
    setMessages([]);
    await sendToBackground(envelope('chat.history.clear', {}));
  }, []);

  return {
    messages,
    loading,
    addMessage,
    updateMessage,
    persistMessage,
    clearHistory,
  };
}
