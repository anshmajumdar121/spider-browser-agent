// llm/toolCallClient.ts
// Non-streaming client used by the Spider agent loop.
//
// Sends a chat-completions request with the `tools` parameter populated.
// Returns the parsed tool_calls (and any prose content). Detects providers
// that reject the tools parameter and persists that fact in chrome.storage
// so the agent loop can fall back to legacy XML mode for those models.

import type { Settings } from '../shared/types';
import type { ChatTool, ToolCall, ToolMessage } from './tools';
import { BROWSER_TOOLS } from './tools';

// ── Public types ──────────────────────────────────────────────────────────────

/** Result of a single non-streaming LLM call. */
export interface ToolCallResult {
  /** Tool calls the model wants Spider to execute, in order. */
  toolCalls: ToolCall[];
  /** Any prose the model emitted alongside (or instead of) tool calls. */
  content: string;
  /** Set to true if the server rejected the `tools` parameter. */
  unsupportedTools: boolean;
}

export interface ToolCallOptions {
  settings: Settings;
  systemPrompt: string;
  messages: ToolMessage[];
  signal?: AbortSignal;
  /** Pass false to skip the tools parameter (legacy mode after fallback). */
  withTools?: boolean;
}

// ── Unsupported-model cache (persisted in chrome.storage.local) ───────────────

const UNSUPPORTED_KEY = 'spider.toolCallUnsupported';

/** `${providerId}|${model}` → true means this model rejected `tools`. */
async function loadUnsupportedCache(): Promise<Record<string, boolean>> {
  try {
    const result = await chrome.storage.local.get(UNSUPPORTED_KEY);
    return (result[UNSUPPORTED_KEY] as Record<string, boolean>) ?? {};
  } catch {
    return {};
  }
}

async function markUnsupported(providerId: string, model: string): Promise<void> {
  try {
    const cache = await loadUnsupportedCache();
    cache[`${providerId}|${model}`] = true;
    await chrome.storage.local.set({ [UNSUPPORTED_KEY]: cache });
  } catch { /* storage may be unavailable in some contexts */ }
}

/** Check whether a given model has been marked as not supporting tools. */
export async function isToolCallSupported(
  providerId: string,
  model: string,
): Promise<boolean> {
  const cache = await loadUnsupportedCache();
  return !cache[`${providerId}|${model}`];
}

// ── Main entry point ──────────────────────────────────────────────────────────

/**
 * Send a non-streaming chat completion with the `tools` parameter.
 * Returns parsed tool_calls + any prose content. On HTTP 400 with a tool-
 * related error message, marks the model unsupported and returns
 * { unsupportedTools: true } so the caller can fall back to legacy mode.
 */
export async function runWithTools(opts: ToolCallOptions): Promise<ToolCallResult> {
  const { settings, systemPrompt, messages, signal, withTools = true } = opts;

  // Build the full message array with the system prompt at the head.
  const fullMessages: ToolMessage[] = [
    { role: 'system', content: systemPrompt },
    ...messages,
  ];

  const body: Record<string, unknown> = {
    model: settings.model,
    stream: false,
    temperature: settings.temperature,
    messages: fullMessages,
  };

  if (withTools) {
    body.tools = BROWSER_TOOLS as ChatTool[];
    // Note: parallel_tool_calls is OpenAI-specific; some providers ignore it,
    // others reject unknown params. Only set it for OpenAI-compatible
    // endpoints; harmless when ignored.
    body.parallel_tool_calls = true;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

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

  const response = await fetch(settings.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    // Read body once — we may need it to detect tool-related errors.
    let errorText = '';
    let errorDetail = response.statusText;
    try {
      errorText = await response.text();
      try {
        const parsed = JSON.parse(errorText) as { error?: string | { message?: string } };
        if (parsed.error) {
          errorDetail = typeof parsed.error === 'string'
            ? parsed.error
            : (parsed.error.message ?? errorText);
        }
      } catch {
        errorDetail = errorText;
      }
    } catch { /* ignore */ }

    // HTTP 400 + tool-related error string → mark model unsupported and
    // signal the caller to retry without `tools`.
    if (response.status === 400 && withTools && isToolUnsupportedError(errorDetail)) {
      await markUnsupported(settings.providerId, settings.model);
      return { toolCalls: [], content: '', unsupportedTools: true };
    }

    throw new Error(`LLM API ${response.status}: ${errorDetail}`);
  }

  const data = await response.json() as ChatCompletionResponse;
  const message = data.choices?.[0]?.message;

  if (!message) {
    throw new Error('LLM returned no message in response');
  }

  return {
    toolCalls: message.tool_calls ?? [],
    content:   message.content ?? '',
    unsupportedTools: false,
  };
}

// ── Internals ─────────────────────────────────────────────────────────────────

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?:    string | null;
      tool_calls?: ToolCall[];
    };
  }>;
}

/**
 * Heuristic: does an error string indicate the provider doesn't support the
 * `tools` / `functions` parameter? Different providers phrase it differently.
 */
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
