// hooks/useMessageBus.ts
// Thin React hook over the typed envelope helpers in shared/messages.
// Returns a stable `send` function plus the most recent error (if any).
//
// The point of this hook is to keep components free of the verbose
// `envelope()` + `sendToBackground()` pair — the hook composes them.

import { useCallback, useState } from 'react';
import {
  envelope,
  sendToBackground,
  type Kind,
  type Payloads,
  type Responses,
  type Result,
} from '../shared/messages';

export function useMessageBus() {
  const [lastError, setLastError] = useState<string | null>(null);

  const send = useCallback(
    async <K extends Kind>(kind: K, payload: Payloads[K]): Promise<Result<Responses[K]>> => {
      const env = envelope(kind, payload);
      const result = await sendToBackground(env);
      setLastError(result.ok ? null : result.error);
      return result;
    },
    [],
  );

  return { send, lastError };
}
