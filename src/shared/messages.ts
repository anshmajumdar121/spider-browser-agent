// shared/messages.ts
// The typed message envelope used by every cross-context call.
//
// Phase 2 fleshes out:
//   - settings.get / settings.set
//   - chat.history.get / chat.message.append / chat.history.clear
//   - llm.stream.* via a runtime Port (not sendMessage)
//
// The Port-based streaming uses its own message protocol — see PortMessage
// at the bottom. Envelopes are for one-shot request/response only.

import type { ChatMessage, Settings } from './types';

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

// ─────────────────────────────────────────────────────────────────────────────
//  One-shot message kinds (sendMessage)
// ─────────────────────────────────────────────────────────────────────────────
export type Kind =
  | 'ping'
  | 'settings.get'
  | 'settings.set'
  | 'chat.history.get'
  | 'chat.history.clear'
  | 'chat.message.append'
  | 'oauth.openrouter'
  | 'dom.execute'
  | 'dom.extract'
  | 'dom.snapshot'
  | 'selector.save'
  | 'selector.resolve'
  | 'agent.run'
  | 'agent.stop'
  | 'agent.answer'
  | 'learning.getTraceCount'
  | 'learning.getPolicy'
  | 'learning.toggleRule'
  | 'learning.exportTraces'
  | 'learning.resetPolicy'
  | 'learning.importPolicy';

// `Record<string, never>` is the type-safe way to say "no payload" while still
// requiring callers to pass `{}` explicitly. Avoids the `void`-vs-`undefined`
// confusion in generic helpers.
export interface Payloads {
  ping: { at: number };
  'settings.get': Record<string, never>;
  'settings.set': Partial<Settings>;
  'chat.history.get': { limit?: number };
  'chat.history.clear': Record<string, never>;
  'chat.message.append': ChatMessage;
  'oauth.openrouter': Record<string, never>;
  'dom.execute': { tabId: number; action: Record<string, unknown> };
  'dom.extract': unknown;
  'dom.snapshot': { tabId: number };
  'selector.save': unknown;
  'selector.resolve': unknown;
  'agent.run': { task: string; tabId: number };
  'agent.stop': { jobId: string };
  'agent.answer': { jobId: string; answer: string };
  'learning.getTraceCount': Record<string, never>;
  'learning.getPolicy': Record<string, never>;
  'learning.toggleRule': { ruleId: string; enabled: boolean };
  'learning.exportTraces': Record<string, never>;
  'learning.resetPolicy': Record<string, never>;
  'learning.importPolicy': { json: string };
}

export interface Responses {
  ping: { pong: true; from: 'background'; at: number; rtt: number };
  'settings.get': Settings;
  'settings.set': Settings;
  'chat.history.get': { messages: ChatMessage[] };
  'chat.history.clear': { cleared: number };
  'chat.message.append': { id: string };
  'oauth.openrouter': { apiKey: string; model: string; modelOptions: Array<{ id: string; label: string; contextLength: number; isFree: boolean }> };
  'dom.execute': { ok: boolean; result?: unknown; error?: string };
  'dom.extract': unknown;
  'dom.snapshot': { ok: boolean; result?: unknown; error?: string };
  'selector.save': unknown;
  'selector.resolve': unknown;
  'agent.run': { jobId: string };
  'agent.stop': { stopped: boolean };
  'agent.answer': { ok: boolean };
  'learning.getTraceCount': { count: number };
  'learning.getPolicy': { version: string; toolRules: Array<{ id: string; description: string; learnedAt: number; source: string; enabled: boolean }> };
  'learning.toggleRule': Record<string, never>;
  'learning.exportTraces': { json: string };
  'learning.resetPolicy': Record<string, never>;
  'learning.importPolicy': Record<string, never>;
}

export interface Envelope<K extends Kind = Kind> {
  kind: K;
  payload: Payloads[K];
  meta: { requestId: string; sentAt: number; v: 1 };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────────────────────────────────────

export function envelope<K extends Kind>(kind: K, payload: Payloads[K]): Envelope<K> {
  return {
    kind,
    payload,
    meta: {
      requestId: cryptoRandomId(),
      sentAt: Date.now(),
      v: 1,
    },
  };
}

function cryptoRandomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Send a typed envelope and await a Result. */
export async function sendToBackground<K extends Kind>(
  env: Envelope<K>,
): Promise<Result<Responses[K]>> {
  try {
    const reply = (await chrome.runtime.sendMessage(env)) as Result<Responses[K]> | undefined;
    if (!reply) {
      return { ok: false, error: 'No response from background', code: 'NO_REPLY' };
    }
    return reply;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      code: 'SEND_FAILED',
    };
  }
}

export function isEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<Envelope>;
  return (
    typeof v.kind === 'string' &&
    typeof v.meta === 'object' &&
    v.meta !== null &&
    typeof v.meta.requestId === 'string' &&
    v.meta.v === 1
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Port-based streaming protocol (for LLM)
// ─────────────────────────────────────────────────────────────────────────────
//
// Why a port? `sendMessage` is one-shot. Token streams need a long-lived
// channel. We open a port named 'llm.stream', send a `start`, then receive
// a series of `chunk` messages, then exactly one `end` or `error`.
//
// Cancellation: the client can send `cancel` at any time to abort the stream
// (e.g. when the user clicks a Stop button or closes the side panel).

export const LLM_STREAM_PORT   = 'llm.stream'   as const;
export const AGENT_EVENTS_PORT = 'agent.events' as const;

export type PortMessage =
  /** Client → server: start a new streaming completion. */
  | {
      t: 'start';
      messages: ChatMessage[];
      modelOverride?: string;
      /** Optional page snapshot injected into the system prompt for one turn. */
      pageContext?: string;
    }
  /** Server → client: a token (or several) was produced. */
  | { t: 'chunk'; delta: string }
  /** Server → client: stream finished normally. */
  | { t: 'end'; finalContent: string; messageId: string }
  /** Server → client: stream failed. */
  | { t: 'error'; error: string }
  /** Client → server: cancel an in-flight stream. */
  | { t: 'cancel' };
