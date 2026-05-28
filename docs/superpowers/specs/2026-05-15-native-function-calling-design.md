# Native Function Calling for Spider Agent

**Date:** 2026-05-15
**Status:** Approved, ready for implementation plan
**Author:** Ansh + Claude

## Problem

Spider's agent fails across every LLM provider (NVIDIA, OpenRouter, Google, Azure) with three correlated symptoms: cursor/ring never appears on the page, agent thinks forever without acting, agent acts but never reaches `finish`. Since failures span every provider, the bug is not in any specific LLM — it is in Spider's response-parsing layer.

The current loop asks the LLM to emit `<thought>…</thought><plan>[…json…]</plan>`. Different models naturally produce different shapes: markdown fences, leading prose ("Here's my plan:"), trailing commas, single quotes, alternate tag names. The strict regex parser silently drops any response that doesn't match exactly, which causes all three observed symptoms:

1. Plan fails to parse → no tools dispatched → no CDP calls → cursor never paints.
2. Parse fails → retry → retry fails → loop appears to think forever.
3. Eventually a partial plan parses → some steps run → `finish` is never emitted → task incomplete.

One root cause, three visible symptoms.

## Solution

Replace prompt-engineered XML+JSON with the OpenAI-compatible `tools` parameter that every modern provider supports. The model returns a structurally-validated `tool_calls` array. No XML, no regex, no parse failures.

Industry standard: every production agent framework (browser-use, LangChain, OpenAI Agents SDK, Anthropic Claude tool use) uses this approach. We are the outlier.

## Architecture

Two parallel code paths:

- **Chat tab** (free-text Q&A) — keeps existing streaming `streamCompletion` in `src/llm/client.ts`. Unchanged.
- **Automate tab** (agent) — new non-streaming `runWithTools` function in `src/llm/toolCallClient.ts`. Replaces the XML response path inside the agent loop.

Per planning cycle:

```
read_page → paint badges → screenshot (after delay)
   ↓
build messages: [system, history(trimmed), observation]
   ↓
POST /v1/chat/completions { tools: [...10...], parallel_tool_calls: true }
   ↓
response.choices[0].message.tool_calls = [
   { id, function: { name, arguments(json string) } },
   …
]
   ↓
for each tool_call: routeTool(name, JSON.parse(arguments))
   add { role:"tool", tool_call_id, content: result } to history
   ↓
if any call was finish → exit loop
otherwise → next cycle
```

Three files change:

| File | Change |
|---|---|
| `src/llm/tools.ts` | **NEW.** JSON schema definitions for all 10 tools. |
| `src/llm/toolCallClient.ts` | **NEW.** Non-streaming tools-aware client. Handles parallel tool calls and the unsupported-model fallback. |
| `src/agent/loop.ts` | **MODIFIED.** XML parser deleted. Plans now come from `tool_calls`. System prompt simplified (no format examples needed — schema does that work). Message history switched to the tool-call format. |

Two files unchanged:

| File | Why |
|---|---|
| `src/llm/client.ts` | Still serves chat mode with streaming. |
| `src/agent/toolRouter.ts` | Already accepts `(toolName, args, tabId)` — exact shape needed. |

## Tool Schema

Curated set of 10 tools (down from 14). Fewer tools = less confusion for the model. Text-based `click`/`type` and `fill_form` removed — indexed variants are strictly better.

| Tool | Purpose | Schema highlights |
|---|---|---|
| `click_element` | Click by index from snapshot | `{ index: integer >= 1 }` |
| `type_element` | Type into field by index | `{ index: integer >= 1, text: string }` |
| `select_option` | Pick dropdown by index | `{ index: integer >= 1, option: string }` |
| `navigate` | Go to URL | `{ url: string }` |
| `scroll` | Scroll page | `{ direction: "up"\|"down", amount?: integer }` |
| `press_key` | Keyboard key | `{ key: string }` |
| `wait_for` | Wait for text | `{ target: string, timeout?: integer }` |
| `read_page` | Re-snapshot | `{}` |
| `ask` | Sensitive prompts only | `{ question: string }` |
| `finish` | Mark complete | `{ summary: string }` |

Each tool definition includes a description that tells the model **when** to use it and **what to watch for**. Sample for `click_element`:

> "Click an interactive element by its [index] number from the most recent page snapshot. Always prefer this over text-based clicking — the index is exact, text matching is fragile. After this click navigates the page, call read_page before clicking again."

The description is doing real work — without it the model uses the tool incorrectly.

## Message Flow

Strict OpenAI-compatible format. Each tool call gets a unique `id`; each `tool` result references that id. Example conversation shape:

```jsonc
[
  { "role": "system", "content": "You are Spider..." },
  { "role": "user",   "content": "Task: Log into example.com" },
  { "role": "user",   "content": "URL: example.com/login\n[1] input[email] \"Email\"\n[2] input[password] \"Password\"\n[3] button \"Sign in\"" },
  { "role": "assistant",
    "tool_calls": [
      { "id": "c1", "type": "function",
        "function": { "name": "type_element",  "arguments": "{\"index\":1,\"text\":\"u@x.com\"}" } },
      { "id": "c2", "type": "function",
        "function": { "name": "type_element",  "arguments": "{\"index\":2,\"text\":\"pw\"}" } },
      { "id": "c3", "type": "function",
        "function": { "name": "click_element", "arguments": "{\"index\":3}" } }
    ]},
  { "role": "tool", "tool_call_id": "c1", "content": "Typed into [1] \"Email\"" },
  { "role": "tool", "tool_call_id": "c2", "content": "Typed into [2] \"Password\"" },
  { "role": "tool", "tool_call_id": "c3", "content": "Clicked [3] \"Sign in\"" },
  { "role": "user", "content": "URL: example.com/dashboard\n[1] a \"Profile\"\n[2] a \"Sign out\"" },
  { "role": "assistant",
    "tool_calls": [
      { "id": "c4", "type": "function",
        "function": { "name": "finish", "arguments": "{\"summary\":\"Logged in.\"}" } }
    ]}
]
```

**Rules:**

1. **Parallel tool calls enabled.** `parallel_tool_calls: true` so the model can return up to 8 actions per response. Today's "batch planning" does this conceptually; the new format does it natively.
2. **History bound.** Keep the last 30 messages (~10 cycles). Trim from the start, always preserve the system message.
3. **Screenshot every cycle.** The observation user-message includes indexed text PLUS — for vision-capable models — a fresh screenshot with the colored numbered badges painted on it. The badges in the picture must match the indices in the text. This is critical: it's the LLM's eyes.

## Error Handling

Five distinct failure modes, each with a defined recovery path. The agent never silently freezes — every error becomes either an automatic recovery action or a clear user-facing message.

**1. Tool execution fails** — most common case (e.g. `Element [3] not found` after a page changed).

The error is added to history as `role: "tool"` with the error text. The model sees the structurally-paired error on the next cycle and recovers naturally (usually by calling `read_page` to refresh the index). No special retry logic in our code — the LLM handles replanning.

**2. Malformed tool arguments** — one parallel tool call has bad JSON (e.g. `{"idx": 3}` instead of `{"index": 3}`).

Skip the malformed call with an error message, **execute the others**. Add a `tool` response: `"ERROR: Bad arguments — expected 'index' got 'idx'"`. The model learns from it next cycle.

**3. Provider does not support `tools`**

- First call per `{provider, model}` pair: send with tools. If server returns HTTP 400 with a tool-related error message (`"tools is not supported"`, `"functions parameter not allowed"`, etc.), cache `{providerId, model} → unsupported` in `chrome.storage.local`.
- Subsequent calls for that model: skip the tools parameter, fall through to the existing XML parser path (kept as a fallback adapter for unsupported models).
- User-facing: a banner in the sidepanel: *"Phi-3 mini doesn't support function calling — using compatibility mode. Switch to Llama 3.3 or GPT-4o for better reliability."*

The detection is on-error, not whitelist-based, so it works correctly even when a provider adds tool support later.

**4. Model returns text content with no `tool_calls`**

Two sub-cases:

- **Implicit finish** — model writes a final answer in prose ("I've completed the task. Logged in successfully."). Treat as `finish` with the text as `summary` and exit the loop.
- **Confusion** — vague prose with no tool call. Add `role: "user", content: "You must respond by calling one of the provided tools."` and retry once. If it happens twice, surface a clear error to the user.

**5. Network / API errors**

- 5xx or network timeout: retry once with 1s backoff.
- 4xx (auth, quota, model not found): surface directly. Retries don't fix these.

The existing red error banner UI handles surfaced errors.

## Verification

**Automated (build-time):**

- `npm run build` must produce 0 TypeScript errors.
- New types (`ChatTool`, `ToolCall`, `ToolMessage`) checked by `tsc --noEmit`.

**Manual smoke matrix (run end-to-end after implementation):**

| # | Scenario | What it proves |
|---|----------|---------------|
| 1 | GPT-4o on github.com — "scroll down and click the first issue" | Vision + tool calling end-to-end |
| 2 | Llama 3.3 70B (OpenRouter) — same task | Non-vision model still works via indexed text |
| 3 | Kimi K2.6 (Azure) — same task | Confirms whether Kimi supports tools (if not → fallback adapter triggers) |
| 4 | Phi-3 mini (NVIDIA) — same task | Should trigger the "unsupported, use upgrade banner" path |
| 5 | Any working model — a 5-step form fill on a real site | Confirms parallel tool calls execute in order, `finish` is reached |

For every scenario: the yellow cursor + amber ring must appear on each action, colored numbered badges must paint after `read_page`, no infinite thinking, task must reach `finish`.

## Non-Goals

Explicitly NOT in this design — keep scope tight:

- **Streaming tool calls.** Possible but complex and adds little UX value (the user already sees thinking dots).
- **Multi-tab automation.** Spider currently controls one tab; that stays.
- **Stealth / anti-bot evasion.** Out of scope.
- **Chat-mode rewrite.** Chat tab keeps streaming `streamCompletion`. Untouched.
- **Memory / persistence between sessions.** Each task starts fresh.

## Open Questions

- **Tool description tuning.** First implementation uses descriptions written here; we may need to iterate them after the smoke tests if the model misuses any tool. Track which ones get misused.
- **History trim size (30).** Pulled from rough experience. May need to lower for cheap context-window models (Phi-3 ~4K tokens) or raise for long sites. Watch for "context length exceeded" errors and tune.

## Migration / Rollback

- Both code paths (function calling + legacy XML fallback) coexist after this lands. No feature flag — function calling is tried first by default.
- If function calling proves unstable, the `unsupported` cache can be force-populated for all models, immediately falling everyone back to legacy. This is the rollback lever.
- Once function calling is stable across all priority providers (Items 1–3 in smoke matrix), the legacy XML parser can be deleted in a follow-up cleanup. At that point, models that genuinely don't support tools (Phi-3 mini, some small open models) become unsupported with a clear error pointing to better model options. This trade-off is acceptable because the unsupported set is shrinking month over month as providers catch up.
