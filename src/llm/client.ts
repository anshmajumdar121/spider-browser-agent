// llm/client.ts
// Streaming LLM client. Speaks OpenAI-compatible /v1/chat/completions.
//
// Design:
//   - Pure fetch + ReadableStream — no SDK, no extra bytes in the bundle.
//   - Returns an AsyncIterable<string> of token deltas so the caller can do:
//       for await (const delta of stream) { ... }
//   - Accepts an AbortSignal for clean cancellation.
//   - Handles server-sent events (SSE) parsing manually — robust to partial
//     chunks and multi-line data fields.
//   - Builds the correct auth header per provider auth scheme.

import type { ChatMessage, Settings } from '../shared/types';
import { buildSystemPrompt } from './prompts';
import { LIMITS } from '../shared/types';

// API message content — plain string for text, array for vision (image + text).
type ApiMessageContent =
  | string
  | Array<
      | { type: 'text';      text: string }
      | { type: 'image_url'; image_url: { url: string } }
    >;

type ApiMessage = { role: string; content: ApiMessageContent };

export interface StreamOptions {
  settings: Settings;
  messages: ChatMessage[];
  signal?: AbortSignal;
  /**
   * When set, completely replaces the built system prompt.
   * Used by the agent loop to inject the full ReAct prompt directly without
   * it being wrapped by the chat-mode base prompt in prompts.ts.
   */
  systemPromptOverride?: string;
  /**
   * Optional page snapshot text injected into the system prompt for this turn only.
   * Used by the Chat scan feature (CH-2) to give the LLM live page awareness.
   */
  pageContext?: string;
  /**
   * Raw base64 JPEG (no data-URL prefix) of the current page screenshot.
   * When provided the last user message is automatically converted to a
   * multi-modal content array so vision-capable models can see the page.
   */
  screenshotBase64?: string;
}

/**
 * Stream a completion. Yields token deltas as they arrive.
 * Throws on non-2xx responses with a descriptive error message.
 */
export async function* streamCompletion(opts: StreamOptions): AsyncIterable<string> {
  const { settings, messages, signal } = opts;

  // Build context: system prompt + last N turns.
  // If caller provides a full override (e.g. the agent loop's ReAct prompt),
  // use it directly so the chat-mode base prompt doesn't contaminate it.
  const systemContent = opts.systemPromptOverride ?? buildSystemPrompt(settings.systemPrompt);
  const systemMsg: ApiMessage = {
    role: 'system',
    content: opts.pageContext
      ? `${systemContent}\n\n--- Current Page ---\n${opts.pageContext}`
      : systemContent,
  };

  const context: ApiMessage[] = messages
    .filter((m) => m.role !== 'system' && m.status !== 'error' && m.status !== 'cancelled')
    .slice(-LIMITS.CONTEXT_MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content }));

  // ── Vision: attach screenshot to the last user turn ─────────────────────────
  // If a screenshot is provided we upgrade the last user message to a multi-modal
  // content array so vision-capable models (claude-3.5, gpt-4o, etc.) can see the
  // current state of the browser alongside the text description.
  if (opts.screenshotBase64) {
    const lastUserIdx = [...context].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx >= 0) {
      const realIdx = context.length - 1 - lastUserIdx;
      const existing = context[realIdx];
      const textContent = typeof existing.content === 'string'
        ? existing.content
        : (existing.content as Array<{ type: string; text?: string }>)
            .filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
      context[realIdx] = {
        role: 'user',
        content: [
          { type: 'text' as const, text: textContent },
          { type: 'image_url' as const, image_url: { url: `data:image/jpeg;base64,${opts.screenshotBase64}` } },
        ],
      };
    }
  }

  const body = {
    model: settings.model,
    stream: true,
    temperature: settings.temperature,
    messages: [systemMsg, ...context],
  };

  // Build auth headers — most providers use Bearer, some differ.
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };

  if (settings.apiKey) {
    // Google AI Studio uses x-goog-api-key header
    if (settings.endpoint.includes('generativelanguage.googleapis.com')) {
      headers['x-goog-api-key'] = settings.apiKey;
    } else {
      headers['Authorization'] = `Bearer ${settings.apiKey}`;
    }
    // OpenRouter also wants a site URL for rate-limit tiers.
    if (settings.endpoint.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://spider-extension.local';
      headers['X-Title'] = 'Spider';
    }
  }

  const response = await fetch(settings.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    // Try to parse an error body; fall back to status text.
    let detail = response.statusText;
    try {
      const err = await response.json() as { error?: { message?: string } };
      if (err.error?.message) detail = err.error.message;
    } catch { /* ignore parse failure */ }
    throw new Error(`LLM API ${response.status}: ${detail}`);
  }

  if (!response.body) {
    throw new Error('LLM API returned an empty body');
  }

  // ── SSE parsing ────────────────────────────────────────────────────────────
  // Each SSE event looks like:
  //   data: {"choices":[{"delta":{"content":"Hello"}}]}
  //   data: [DONE]
  //
  // We read the stream in chunks and manually split on newlines.
  // A chunk may contain multiple events, or an event may span multiple chunks.

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Split on double-newline (SSE event separator) or single newline.
      const lines = buffer.split('\n');
      // Keep the last (possibly incomplete) line in the buffer.
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === ':') continue;            // heartbeat / blank
        if (!trimmed.startsWith('data:')) continue;          // ignore non-data
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') return;                        // stream complete

        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          // Malformed JSON in one chunk — skip it and continue.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
