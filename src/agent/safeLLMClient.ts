// agent/safeLLMClient.ts
// Hardened LLM client that sits between the agent loop and the raw HTTP call.
//
// Responsibilities:
// 1. Normalize all messages — never send content:null, always valid structure
// 2. Validate history — no orphaned tool results, no broken tool_call pairings
// 3. Safe trimming — drop whole exchange groups, never split pairs
// 4. Compress heavy tool results — DOM snapshots capped at ~3000 chars
// 5. Classify errors — auth, rate limit, format, fatal
// 6. Auto-retry transient failures (503, 529, network)
//
// The agent loop calls `safeClient.call()` instead of `runWithTools()` directly.

import type { Settings } from '../shared/types';
import type { ChatTool, ToolCall, ToolMessage } from '../llm/tools';
import { BROWSER_TOOLS } from '../llm/tools';

// ── Error classification ────────────────────────────────────────────────────

export class SafeLLMError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly isFatal: boolean,
    public readonly isRateLimit: boolean,
    public readonly isAuth: boolean,
    public readonly isFormat: boolean,
    public readonly isOverloaded: boolean,
    public readonly hint: string,
  ) {
    super(message);
    this.name = 'SafeLLMError';
  }

  static from(status: number, detail: string): SafeLLMError {
    const m = detail.toLowerCase();
    const isAuth      = status === 401 || status === 403 || m.includes('authentication') || m.includes('unauthorized');
    const isRate      = status === 429 || m.includes('rate limit') || m.includes('rate_limit');
    const isOverload  = status === 529 || status === 503 || m.includes('overloaded') || m.includes('service unavailable');
    const isFormat    = status === 400 && (m.includes('message') || m.includes('tool_call') || m.includes('content'));
    const isContext   = m.includes('context') || m.includes('token') || m.includes('length') || m.includes('too long');
    const isTooBig    = status === 413 || m.includes('request body') || m.includes('too large') || m.includes('tier limit') || m.includes('3mb');
    const isFatal     = isAuth; // only auth errors can't be retried

    let hint: string;
    if (isAuth) hint = 'Check your API key in Settings.';
    else if (isRate) hint = 'Rate limit hit — wait 30 seconds then retry.';
    else if (isOverload) hint = 'Model is overloaded — retry in a few seconds.';
    else if (isFormat) hint = 'Message format error — auto-fixed. Retry the task.';
    else if (isTooBig) hint = 'Task history too large — Spider has trimmed it. Retry the task.';
    else if (isContext) hint = 'Task too long — try breaking it into smaller steps.';
    else hint = 'Retry the task, or try a different model in Settings.';

    return new SafeLLMError(
      `LLM API ${status}: ${detail}`,
      status, isFatal, isRate, isAuth, isFormat, isOverload, hint,
    );
  }
}

// ── Unsupported-model cache ─────────────────────────────────────────────────

const UNSUPPORTED_KEY = 'spider.toolCallUnsupported';

async function loadUnsupportedCache(): Promise<Record<string, boolean>> {
  try {
    const r = await chrome.storage.local.get(UNSUPPORTED_KEY);
    return (r[UNSUPPORTED_KEY] as Record<string, boolean>) ?? {};
  } catch { return {}; }
}

async function markUnsupported(pid: string, model: string): Promise<void> {
  try {
    const c = await loadUnsupportedCache();
    c[`${pid}|${model}`] = true;
    await chrome.storage.local.set({ [UNSUPPORTED_KEY]: c });
  } catch { /* ignore */ }
}

export async function isToolCallSupported(pid: string, model: string): Promise<boolean> {
  return !(await loadUnsupportedCache())[`${pid}|${model}`];
}

// ── Response type ───────────────────────────────────────────────────────────

export interface SafeCallResult {
  toolCalls: ToolCall[];
  content: string;
  unsupportedTools: boolean;
}

// ── Main client ─────────────────────────────────────────────────────────────

interface SafeCallOptions {
  settings: Settings;
  systemPrompt: string;
  messages: ToolMessage[];
  signal?: AbortSignal;
  withTools?: boolean;
}

// H-4 fix: increased from 30→50. The 30-message cap fired after just 2 full
// planning cycles (each cycle ≈ 14 messages), forcing the agent to lose all
// context of what it already did on cycle 3+. Multi-step tasks (auth flows,
// form validation, multi-page navigation) silently re-did completed steps.
// The MAX_BODY_BYTES guard (1.5 MB) provides the real 413 protection — the
// message count cap is a secondary safety rail, not the primary one.
const MAX_HISTORY     = 50;
// Reduced from 3000→1200 for read_page. The model only needs the element
// list header + interactive elements — not the full DOM dump. Smaller
// tool results → faster planning → fewer timeouts.
const MAX_RESULT_CHARS = 3000; // default for non-DOM tools
const MAX_DOM_CHARS    = 1200; // read_page / browser_snapshot
// Byte size of the JSON body we never want to exceed. Anthropic tier-0 = 3 MB.
// We target 1.5 MB so there's comfortable headroom for the tool schema payload.
const MAX_BODY_BYTES   = 1_500_000;
const MAX_RETRIES     = 2;
const RETRY_DELAYS    = [1500, 3000]; // ms

export async function safeCall(opts: SafeCallOptions): Promise<SafeCallResult> {
  const { settings, systemPrompt, signal, withTools = true } = opts;

  // 1. Normalize + validate + trim history
  let messages = safeTrimHistory(
    normalizeMessages(opts.messages),
    MAX_HISTORY,
  );
  validateHistory(messages);

  // P-413: Strip screenshot images from all history messages except the
  // most recent one. Each cycle pushes a user message with a base64 JPEG
  // image; over many cycles these accumulate and easily push the request
  // body past the 3 MB tier-0 limit. Old images have zero value — the LLM
  // already processed that page state and the current screenshot is all
  // that matters for the next decision.
  messages = stripImagesFromOldMessages(messages);

  // 2. Build wire payload
  function buildBody(msgs: ToolMessage[]): Record<string, unknown> {
    const fullMessages: ToolMessage[] = [
      { role: 'system', content: systemPrompt },
      ...msgs,
    ];
    const b: Record<string, unknown> = {
      model: settings.model,
      stream: false,
      temperature: settings.temperature,
      messages: fullMessages,
    };
    if (withTools) {
      b.tools = BROWSER_TOOLS as ChatTool[];
      b.parallel_tool_calls = true;
    }
    return b;
  }

  // P-413: Enforce byte-size cap BEFORE sending.
  // If the JSON body would exceed 1.5 MB, drop oldest exchange groups until
  // it fits. This is a last-resort safety net — the MAX_DOM_CHARS reduction
  // in compressToolResult should prevent this from being needed often.
  messages = trimToByteLimit(messages, buildBody);

  // Final safety net: re-validate after all trimming/stripping operations.
  // trimToByteLimit and stripImagesFromOldMessages can theoretically reorder
  // or drop messages, re-creating orphans that validateHistory already fixed.
  validateHistory(messages);

  const headers = buildHeaders(settings);

  // BUG-1 safety net: if the API returns 400 with "tool_call_id" in the error
  // it means we have orphaned tool_calls in the history. Strip the tail (keep
  // only the last 2 complete user/assistant pairs) and allow ONE retry.
  // This prevents a single history corruption from killing the entire run.
  let historyCorruptionRetried = false;

  // P-413: if the API returns 413 (body too large) we emergency-trim and retry once.
  let size413Retried = false;

  // 3. Send with retry for transient errors
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    try {
      const response = await fetch(settings.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(messages)),
        signal,
      });

      if (!response.ok) {
        const detail = await parseErrorResponse(response);

        // Tool unsupported → mark and signal caller
        if (response.status === 400 && withTools && isToolUnsupportedError(detail)) {
          await markUnsupported(settings.providerId, settings.model);
          return { toolCalls: [], content: '', unsupportedTools: true };
        }

        // BUG-1: orphaned tool_call_id → strip corrupted tail and retry once.
        // Different providers phrase this error differently:
        //   OpenAI:     "tool_call_id ... did not have response messages"
        //   Anthropic:  "No tool output found for function call call_..."
        //   OpenRouter:  "tool_calls must be followed by tool messages"
        const lowerDetail = detail.toLowerCase();
        const isToolCallOrphanError =
          lowerDetail.includes('tool_call_id') ||
          lowerDetail.includes('tool output') ||
          lowerDetail.includes('function call call_') ||
          (lowerDetail.includes('tool_calls') && lowerDetail.includes('tool messages'));
        if (
          response.status === 400 &&
          isToolCallOrphanError &&
          !historyCorruptionRetried
        ) {
          historyCorruptionRetried = true;
          console.warn('[SafeLLMClient] 400 tool_call orphan — stripping tail and retrying once.');
          messages = stripCorruptedTail(messages);
          // Re-validate after stripping so the fix is clean
          validateHistory(messages);
          continue;
        }

        // P-413: request body too large → emergency trim and retry once
        if (response.status === 413 && !size413Retried) {
          size413Retried = true;
          console.warn('[SafeLLMClient] 413 request too large — emergency trimming history to last 3 groups and retrying.');
          messages = emergencyTrim(messages);
          continue;
        }

        const err = SafeLLMError.from(response.status, detail);

        // Retry transient errors (overloaded, rate limit)
        if ((err.isOverloaded || err.isRateLimit) && attempt < MAX_RETRIES) {
          lastError = err;
          await delay(RETRY_DELAYS[attempt] ?? 3000);
          continue;
        }

        throw err;
      }

      // 4. Parse and normalize response
      // Some providers return SSE format (`data: {...}`) even when stream:false
      // was requested. parseJsonOrSSE handles both plain JSON and SSE.
      const data = await parseJsonOrSSE(response) as {
        choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[] } }>;
      };
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new SafeLLMError('LLM returned no message', 0, false, false, false, false, false, 'Retry the task.');

      return {
        toolCalls: msg.tool_calls ?? [],
        content: msg.content ?? '',
        unsupportedTools: false,
      };

    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      if (err instanceof SafeLLMError) throw err;

      // Network errors — retry
      if (attempt < MAX_RETRIES) {
        lastError = err as Error;
        await delay(RETRY_DELAYS[attempt] ?? 3000);
        continue;
      }
      throw err;
    }
  }

  throw lastError ?? new Error('SafeLLMClient: all retries exhausted');
}

// ── BUG-1 helper: strip corrupted tail ────────────────────────────────────────
// Called after a 400 with "tool_call_id" — walks backward and keeps only the
// last 2 complete user→assistant pairs (no dangling tool results).

function stripCorruptedTail(messages: ToolMessage[]): ToolMessage[] {
  // Build exchange groups: [user, assistant, ...tools]
  const task0 = messages[0];
  const groups: ToolMessage[][] = [];
  let i = 1;
  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === 'user') {
      const group: ToolMessage[] = [msg];
      i++;
      if (i < messages.length && messages[i].role === 'assistant') {
        group.push(messages[i]); i++;
        while (i < messages.length && messages[i].role === 'tool') {
          group.push(messages[i]); i++;
        }
      }
      groups.push(group);
    } else { i++; }
  }
  // Keep only the last 2 complete groups (those without dangling tool_calls)
  const safe = groups
    .filter((g) => {
      const asst = g.find((m) => m.role === 'assistant');
      if (!asst || !asst.tool_calls || asst.tool_calls.length === 0) return true;
      const toolIds = new Set(g.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
      return asst.tool_calls.every((tc) => toolIds.has(tc.id));
    })
    .slice(-2);
  return [task0, ...safe.flat()];
}

// ── Message normalization ───────────────────────────────────────────────────
// Fixes:
// - content:null → content:""
// - content:undefined → content:""
// - Ensures every tool_call has a matching tool result

function normalizeMessages(messages: ToolMessage[]): ToolMessage[] {
  return messages.map((msg) => {
    if (msg.role === 'assistant') {
      return {
        role: 'assistant' as const,
        // CRITICAL: never send content:null — many providers reject it
        content: msg.content ?? '',
        ...(msg.tool_calls && msg.tool_calls.length > 0
          ? { tool_calls: msg.tool_calls }
          : {}),
      };
    }
    if (msg.role === 'tool') {
      return {
        role: 'tool' as const,
        tool_call_id: msg.tool_call_id,
        content: msg.content ?? '',
      };
    }
    return msg;
  });
}

// ── History validation ──────────────────────────────────────────────────────
// Checks structural invariants that providers enforce:
// 1. Every tool result has a matching tool_call in a preceding assistant message
// 2. Every assistant with tool_calls has results for ALL of them
// 3. No content:null on any message

function validateHistory(messages: ToolMessage[]): void {
  // Collect all tool_call IDs from assistant messages
  const declaredCallIds = new Set<string>();
  const answeredCallIds = new Set<string>();

  for (const msg of messages) {
    if (msg.role === 'assistant' && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        declaredCallIds.add(tc.id);
      }
    }
    if (msg.role === 'tool') {
      answeredCallIds.add(msg.tool_call_id);
    }
  }

  // Fix: if there are orphaned tool results pointing to missing tool_calls,
  // convert them to user messages so the provider doesn't reject them.
  // We mutate in-place since this is called after normalizeMessages made copies.
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'tool' && !declaredCallIds.has(msg.tool_call_id)) {
      // BUG-1: warn so background page log shows exactly which ID is orphaned.
      // Never throw here — silently repair so the 400 never reaches the API.
      console.warn(
        `[SafeLLMClient] validateHistory: orphaned tool result for call_id="${msg.tool_call_id}" — converting to user message`,
      );
      // Orphaned tool result — convert to user message
      (messages as unknown[])[i] = {
        role: 'user',
        content: `[Tool result]: ${msg.content}`,
      };
    }
  }

  // Fix: if an assistant message has tool_calls but some are missing results,
  // inject placeholder results to satisfy the provider
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'assistant' && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        if (!answeredCallIds.has(tc.id)) {
          // Find the right insertion point (after this assistant message's tool results)
          let insertAt = i + 1;
          while (insertAt < messages.length && messages[insertAt].role === 'tool') {
            insertAt++;
          }
          messages.splice(insertAt, 0, {
            role: 'tool',
            tool_call_id: tc.id,
            content: '[No result — step was skipped]',
          });
          answeredCallIds.add(tc.id);
        }
      }
    }
  }
}

// ── Safe history trimming ───────────────────────────────────────────────────
// Groups messages into complete exchange units [user, assistant, ...tools]
// and drops oldest groups until under the limit. Never splits a pair.

function safeTrimHistory(messages: ToolMessage[], maxMessages: number): ToolMessage[] {
  if (messages.length <= maxMessages) return messages;

  const task0 = messages[0]; // always preserved
  const groups: ToolMessage[][] = [];
  let i = 1;

  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === 'user') {
      const group: ToolMessage[] = [msg];
      i++;
      if (i < messages.length && messages[i].role === 'assistant') {
        group.push(messages[i]);
        i++;
        while (i < messages.length && messages[i].role === 'tool') {
          group.push(messages[i]);
          i++;
        }
      }
      groups.push(group);
    } else {
      // Orphaned non-user message — attach to previous group
      if (groups.length > 0) groups[groups.length - 1].push(msg);
      else groups.push([msg]);
      i++;
    }
  }

  // Drop oldest groups until under limit
  while (groups.length > 1) {
    const total = 1 + groups.reduce((s, g) => s + g.length, 0);
    if (total <= maxMessages) break;
    groups.shift();
  }

  return [task0, ...groups.flat()];
}

// ── Tool result compression ─────────────────────────────────────────────────
// Call this before pushing tool results into history.

export function compressToolResult(toolName: string, result: string): string {
  // DOM snapshots — much tighter limit (1200 chars) to prevent 413 errors.
  // The model only needs the interactive element list, not the full DOM dump.
  if (toolName === 'read_page' || toolName === 'browser_snapshot') {
    if (result.length <= MAX_DOM_CHARS) return result;
    // Keep the head — element list is at the top, which is what matters.
    return (
      result.slice(0, MAX_DOM_CHARS) +
      `\n\n[... ${result.length - MAX_DOM_CHARS} chars omitted — call read_page again if you need more elements ...]`
    );
  }
  if (result.length <= MAX_RESULT_CHARS) return result;
  if (toolName === 'browser_get_text' || toolName === 'evaluate') {
    return result.slice(0, MAX_RESULT_CHARS - 200) + `\n[... ${result.length - (MAX_RESULT_CHARS - 200)} chars truncated ...]`;
  }
  return result.slice(0, MAX_RESULT_CHARS) + '\n[truncated]';
}

// ── P-413 helpers ───────────────────────────────────────────────────────────

/**
 * Strip base64 screenshot images from all user messages except the most recent.
 * Each OBSERVE cycle appends a user message that may contain an image_url block.
 * Keeping images in history causes the JSON body to balloon to 3 MB+ for long runs.
 * Old screenshots have zero analytical value — the LLM already processed that state.
 */
function stripImagesFromOldMessages(messages: ToolMessage[]): ToolMessage[] {
  // Find the index of the LAST user message that contains image content
  let lastImageIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === 'user' && Array.isArray(msg.content)) {
      lastImageIdx = i;
      break;
    }
  }
  if (lastImageIdx === -1) return messages; // no images → nothing to strip

  return messages.map((msg, i) => {
    if (i === lastImageIdx) return msg; // keep the latest image intact
    if (msg.role === 'user' && Array.isArray(msg.content)) {
      // Collapse multimodal content down to text only
      const textParts = (msg.content as Array<{ type: string; text?: string }>)
        .filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('\n')
        .trim();
      return { ...msg, content: textParts } as ToolMessage;
    }
    return msg;
  });
}

/**
 * If the serialized request body would exceed MAX_BODY_BYTES, drop the oldest
 * exchange groups (while keeping task0) until it fits.
 */
function trimToByteLimit(
  messages: ToolMessage[],
  buildBody: (msgs: ToolMessage[]) => Record<string, unknown>,
): ToolMessage[] {
  // Quick check: if it fits, do nothing
  const bodyStr = JSON.stringify(buildBody(messages));
  if (bodyStr.length <= MAX_BODY_BYTES) return messages;

  console.warn(`[SafeLLMClient] Request body ${(bodyStr.length / 1024).toFixed(0)} KB — trimming to stay under ${(MAX_BODY_BYTES / 1024).toFixed(0)} KB.`);

  const task0 = messages[0];
  // Build exchange groups
  const groups: ToolMessage[][] = [];
  let i = 1;
  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === 'user') {
      const group: ToolMessage[] = [msg];
      i++;
      if (i < messages.length && messages[i].role === 'assistant') {
        group.push(messages[i]); i++;
        while (i < messages.length && messages[i].role === 'tool') {
          group.push(messages[i]); i++;
        }
      }
      groups.push(group);
    } else { i++; }
  }

  // Drop oldest groups until byte size fits or we're down to 1 group
  while (groups.length > 1) {
    groups.shift();
    const trimmed = [task0, ...groups.flat()];
    if (JSON.stringify(buildBody(trimmed)).length <= MAX_BODY_BYTES) {
      return trimmed;
    }
  }

  // Last resort: just return task0 + last group (even if still large)
  return [task0, ...groups.flat()];
}

/**
 * Emergency trim after a 413: keep task0 + last 3 complete exchange groups.
 * This is more aggressive than trimToByteLimit and is only used when the API
 * actually rejected the request.
 */
function emergencyTrim(messages: ToolMessage[]): ToolMessage[] {
  const task0 = messages[0];
  const groups: ToolMessage[][] = [];
  let i = 1;
  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === 'user') {
      const group: ToolMessage[] = [msg];
      i++;
      if (i < messages.length && messages[i].role === 'assistant') {
        group.push(messages[i]); i++;
        while (i < messages.length && messages[i].role === 'tool') {
          group.push(messages[i]); i++;
        }
      }
      groups.push(group);
    } else { i++; }
  }
  // Keep only the last 3 groups
  const kept = groups.slice(-3);
  // Also strip any remaining images from old messages
  const trimmed = [task0, ...kept.flat()];
  return stripImagesFromOldMessages(trimmed);
}

// ── SSE-aware response parser ────────────────────────────────────────────────
// Some providers (e.g. certain OpenRouter configs) return SSE-formatted bodies
// (`data: {...}\n\ndata: [DONE]\n\n`) even when `stream: false` is in the
// request. `response.json()` throws on these because `data: ` is not valid
// JSON. This helper reads the body as text, tries plain JSON first, then
// falls back to SSE parsing — reassembling streaming deltas if needed.

async function parseJsonOrSSE(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  const trimmed = text.trimStart();

  // Fast path: normal JSON response
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed) as Record<string, unknown>;
  }

  // SSE fallback
  if (trimmed.includes('data:')) {
    const dataLines = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('data:') && l !== 'data: [DONE]' && l !== 'data:[DONE]');

    if (dataLines.length === 0) {
      throw new SyntaxError(`Unexpected LLM response format: ${text.slice(0, 120)}`);
    }

    // Single data line: provider sent the full response as one SSE event
    if (dataLines.length === 1) {
      return JSON.parse(dataLines[0].slice(5).trim()) as Record<string, unknown>;
    }

    // Multiple data lines: genuine streaming — reassemble content + tool_calls
    type Delta = { role?: string; content?: string | null; tool_calls?: Array<{ index?: number; id?: string; type?: string; function?: { name?: string; arguments?: string } }> };
    type Chunk = { id?: string; choices?: Array<{ delta?: Delta }> };

    let firstId: string | undefined;
    let content = '';
    const tcAccum: Record<number, { id: string; type: string; function: { name: string; arguments: string } }> = {};

    for (const dl of dataLines) {
      const chunk = JSON.parse(dl.slice(5).trim()) as Chunk;
      if (!firstId) firstId = chunk.id;
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) content += delta.content;
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!tcAccum[idx]) {
            tcAccum[idx] = { id: tc.id ?? '', type: tc.type ?? 'function', function: { name: tc.function?.name ?? '', arguments: '' } };
          } else {
            if (tc.id) tcAccum[idx].id = tc.id;
            if (tc.function?.name) tcAccum[idx].function.name += tc.function.name;
          }
          if (tc.function?.arguments) tcAccum[idx].function.arguments += tc.function.arguments;
        }
      }
    }

    const toolCalls = Object.values(tcAccum).filter((tc) => tc.id);
    return {
      id: firstId,
      choices: [{
        message: {
          role: 'assistant',
          content: content || null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
      }],
    };
  }

  throw new SyntaxError(`Unexpected LLM response format: ${text.slice(0, 120)}`);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function buildHeaders(settings: Settings): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (settings.apiKey) {
    if (settings.endpoint.includes('generativelanguage.googleapis.com')) {
      headers['x-goog-api-key'] = settings.apiKey;
    } else {
      headers['Authorization'] = `Bearer ${settings.apiKey}`;
    }
    if (settings.endpoint.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://spider-extension.local';
      headers['X-Title'] = 'Spider';
    }
  }

  return headers;
}

async function parseErrorResponse(response: Response): Promise<string> {
  try {
    const text = await response.text();
    try {
      const parsed = JSON.parse(text) as { error?: string | { message?: string } };
      if (parsed.error) {
        return typeof parsed.error === 'string'
          ? parsed.error
          : (parsed.error.message ?? text);
      }
    } catch { /* not JSON */ }
    return text || response.statusText;
  } catch {
    return response.statusText;
  }
}

function isToolUnsupportedError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('tools')        && (m.includes('not supported') || m.includes('not allowed') || m.includes('invalid')) ||
    m.includes('function')     && (m.includes('not supported') || m.includes('not allowed') || m.includes('invalid')) ||
    m.includes('tool_calls')   && m.includes('not supported') ||
    m.includes("doesn't support") && (m.includes('tool') || m.includes('function')) ||
    m.includes('does not support') && (m.includes('tool') || m.includes('function')) ||
    m.includes('unrecognized')  && (m.includes('tools') || m.includes('functions'))
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
