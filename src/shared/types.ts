// shared/types.ts
// Shared domain types used across contexts.

// ─────────────────────────────────────────────────────────────────────────────
//  Settings
// ─────────────────────────────────────────────────────────────────────────────

export interface Settings {
  /** Pre-baked provider key (see providers.ts) or 'custom'. */
  providerId: string;
  /** API endpoint, e.g. https://openrouter.ai/api/v1/chat/completions */
  endpoint: string;
  /** API key — stored in chrome.storage.local (per-machine). */
  apiKey: string;
  /** Model id understood by the endpoint, e.g. "openai/gpt-4o-mini". */
  model: string;
  /** Temperature for completions. 0 = deterministic, 2 = wild. */
  temperature: number;
  /** Theme preference. 'system' follows OS dark/light. */
  theme: 'system' | 'light' | 'dark';
  /** Optional system prompt prefix the user can customise. */
  systemPrompt?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  providerId: 'openrouter',
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  apiKey: '',
  model: 'openai/gpt-4o-mini',
  temperature: 0.7,
  theme: 'system',
};

// ─────────────────────────────────────────────────────────────────────────────
//  Chat
// ─────────────────────────────────────────────────────────────────────────────

export type ChatRole = 'system' | 'user' | 'assistant';

export type ChatStatus = 'pending' | 'streaming' | 'complete' | 'error' | 'cancelled';

export interface ChatMessage {
  /** Stable id; assigned at creation time. */
  id: string;
  role: ChatRole;
  content: string;
  /** Epoch ms when the message was created. */
  createdAt: number;
  /** Lifecycle status. Only relevant for assistant messages. */
  status: ChatStatus;
  /** Populated on error. Never shown raw — always prefixed in UI. */
  error?: string;
}

/** Factory — keeps id generation in one place. */
export function newChatMessage(
  role: ChatRole,
  content: string,
  status: ChatStatus = 'complete',
): ChatMessage {
  return {
    id: typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    role,
    content,
    createdAt: Date.now(),
    status,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
//  Providers (LLM)
// ─────────────────────────────────────────────────────────────────────────────

export type AuthScheme = 'bearer' | 'x-api-key';

export interface Provider {
  /** Stable id, matches Settings.providerId. */
  id: string;
  /** Human label for the dropdown. */
  label: string;
  /** Default endpoint (user can edit). */
  endpoint: string;
  /** Default model id (user can edit). */
  defaultModel: string;
  /** A few popular model presets the user can pick. Empty for 'custom'. */
  modelPresets: string[];
  /** Where the API key goes. Most use bearer; some (Anthropic) use a header. */
  auth: AuthScheme;
  /** Short helper text shown under the API-key field. */
  hint: string;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Limits / constants
// ─────────────────────────────────────────────────────────────────────────────

export const LIMITS = {
  AGENT_MAX_STEPS: 25,
  AGENT_RETRIES_PER_STEP: 2,
  ADAPTIVE_MIN_SIMILARITY: 40,
  RESULTS_VIRTUALIZE_THRESHOLD: 50,
  /** Max chat messages kept in IDB. Older ones are LRU-evicted. */
  HISTORY_MAX_MESSAGES: 500,
  /** Max messages sent to the LLM as context (we trim older ones). */
  CONTEXT_MAX_MESSAGES: 20,
} as const;
