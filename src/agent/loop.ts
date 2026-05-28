// agent/loop.ts
// Batch-planning agent loop — Spider's execution engine.
//
// Architecture (browser-use style):
//   Old (slow): LLM call → 1 action → LLM call → 1 action → …  (N API calls)
//   New (fast): LLM call → 5-8 actions executed directly → LLM call if needed
//
// Each planning cycle:
//   1. OBSERVE  — capture screenshot + DOM snapshot (extension, no API)
//   2. PLAN     — one LLM call with screenshot; LLM returns a full action plan
//   3. EXECUTE  — run all plan steps directly via CDP (extension, no API)
//   4. REPEAT   — only if 'finish' was not in the plan

import { streamCompletion } from '../llm/client';
import { safeCall, isToolCallSupported, SafeLLMError, compressToolResult } from './safeLLMClient';
import { canonicalToolName, type ToolMessage } from '../llm/tools';
import type { Settings } from '../shared/types';
import { routeTool } from './toolRouter';
import { getPageSnapshot } from './snapshot';
import { CdpBridge, setSessionBridge } from './cdpBridge';
import { cdpClearOverlay, cdpInitOverlay, cdpScreenshot, cdpInjectConsoleCapture, cdpReadErrors } from './cdpAutomator';
import { humanReadableAction } from '../utils/humanReadableAction';
import { generateFinalReport, type ReportInput } from './finalReport';
import type { FinalRunReport, EvidenceSummary, RiskTier, VerificationStatus } from '../types/automate';
import { selectPlaybook, type Playbook } from './playbooks';
import { classifyRisk, riskExplanation } from './riskClassifier';
import { verifyStep } from './stepVerifier';

export const AGENT_EVENTS_PORT = 'agent.events' as const;

// Max planning cycles (each = one LLM call).
// Default: 12 cycles × up to 12 steps = 144 actions.
// Coding challenges get 20 cycles — they need read→code→test→fix→retest loops.
export const MAX_PLAN_CYCLES = 12;
export const MAX_PLAN_CYCLES_CODING = 20;

// Per-step (single tool call) timeout — selectors/waits should resolve fast.
export const PER_STEP_TIMEOUT_MS = 20_000;
// Single planning call (one LLM turn) — must not hang the run forever.
// Raised from 30 s → 60 s. Large models (Opus 4, GPT-4o, Gemini Pro) routinely
// take 20-45 s when the context is rich. 30 s was too aggressive and caused
// "Planning step timed out" errors on perfectly healthy runs.
// The context compression (smaller DOM snapshots, stripped images) means the
// model now receives less data, but slower hosted models still need room.
export const PLANNING_TIMEOUT_MS = 120_000;
export const PLANNING_TIMEOUT_CODING_MS = 180_000;
// Global timeout for the entire run — never hang forever on a single task.
// Default: 3 min. Coding challenges: 5 min (more cycles, test-fix loops).
export const GLOBAL_RUN_TIMEOUT_MS = 180_000;
export const GLOBAL_RUN_TIMEOUT_CODING_MS = 300_000;

/** Race a promise against a timeout. Resolves to the original value or rejects with `Error("Timeout: <label>")`. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label} exceeded ${ms}ms`)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

// ── Vision capability detection ────────────────────────────────────────────────
// Only send screenshots to models that accept image inputs.
// Llama, Mistral, DeepSeek, Qwen text models reject vision payloads with HTTP 400.
// P-5 fix: use substring patterns that catch new model versions automatically
// (e.g. "claude-3" catches claude-3.7, "gpt-4" catches gpt-4.1, gpt-4.5 etc).
function isVisionCapable(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.includes('claude-3')        ||  // claude-3-haiku, claude-3-5-sonnet, claude-3-7, etc.
    m.includes('claude-opus-4')   ||
    m.includes('claude-sonnet-4') ||
    m.includes('claude-haiku-4')  ||
    m.includes('gpt-4o')          ||
    m.includes('gpt-4.1')         ||  // GPT-4.1 / GPT-4.1-mini (vision capable)
    m.includes('gpt-4-vision')    ||
    m.includes('gemini')          ||  // all Gemini models support vision
    m.includes('vision')          ||  // nvidia/llama-3.2-11b-vision-instruct, phi-3-vision, etc.
    m.includes('pixtral')         ||  // Mistral's vision model
    m.includes('fuyu')            ||  // adept/fuyu-8b
    m.includes('llava')           ||  // llava family
    m.includes('qvq')             ||  // QwQ-VL family
    m.includes('internvl')            // InternVL family
  );
}
// Max steps the LLM can return in one plan.
// Raised from 8 → 12 to batch more work per LLM call, cutting round-trips by ~33%.
const MAX_STEPS_PER_PLAN = 12;

// Tools that edit code — after these we auto-read errors and append diagnostics
// to the tool result so the LLM always sees compile/runtime errors immediately.
// Declared at module level to avoid recreating the Set on every loop iteration.
const CODE_EDIT_TOOLS = new Set(['replace_editor_content', 'edit_editor_lines']);
// Retries before giving the LLM a different-approach hint.
const MAX_RETRIES = 2;

// ── Coding Brain Boost ──────────────────────────────────────────────────────
// Injected into the system prompt for coding challenges ONLY.
// Gives the LLM a structured approach to algorithmic problem-solving.
const CODING_BRAIN_BOOST = `## Coding Brain — Problem-Solving Guide (CRITICAL)
You have extended cycles for this coding task. Use them wisely — do NOT rush to finish.

### Systematic Approach
1. **READ EVERYTHING FIRST.** Read the full problem, ALL examples, ALL constraints, ALL edge cases. Missing one example = wrong solution.
2. **IDENTIFY THE PATTERN.** Before writing code, classify the problem:
   - String manipulation → regex, split/join, char-by-char iteration
   - Array/list → map, filter, reduce, sort, two pointers, sliding window
   - Math → modulo, floor/ceil, sum, product, GCD/LCM
   - Counting → frequency map (object/Map), Set for uniqueness
   - Sorting → custom comparator, stable sort
   - Search → binary search for sorted, linear for unsorted
   - Recursion → base case + recursive step, memoization for overlaps
3. **WRITE CLEAN CODE.** Use clear variable names. Add a comment for the approach.
4. **TEST MENTALLY** against EVERY example before running. Trace through with actual values.

### Common Pitfalls — Check Before Running
- Off-by-one errors (< vs <=, length vs length-1)
- Empty input / edge cases (empty string, empty array, 0, negative numbers)
- Return type mismatch (returning string when number expected, or vice versa)
- Forgetting to return a value
- Integer overflow in sum/product operations
- Case sensitivity (toLowerCase/toUpperCase when comparing)
- Whitespace handling (trim, split on spaces)

### When Tests Fail
1. Read the EXACT error message or failing test case — do NOT guess
2. Trace your code with the failing input BY HAND: what does each line do?
3. Fix ONLY the bug — do not rewrite everything
4. If the approach itself is wrong (fails multiple tests), reconsider the algorithm
5. NEVER submit/finish until ALL visible tests pass

### Algorithm Quick Reference
- **Sum of digits:** \`String(n).split('').reduce((s,d) => s + Number(d), 0)\`
- **Vowel check:** \`'aeiouAEIOU'.includes(char)\`
- **Reverse string:** \`str.split('').reverse().join('')\`
- **Unique values:** \`[...new Set(arr)]\`
- **Frequency map:** \`arr.reduce((m,x) => (m[x] = (m[x]||0)+1, m), {})\`
- **Flatten array:** \`arr.flat(Infinity)\`
- **Sort numbers:** \`arr.sort((a,b) => a - b)\`
- **GCD:** \`function gcd(a,b) { return b ? gcd(b, a%b) : a; }\`
- **isPrime:** \`function isPrime(n) { if (n<2) return false; for(let i=2;i*i<=n;i++) if(n%i===0) return false; return true; }\`
- **Capitalize first letter:** \`str[0].toUpperCase() + str.slice(1)\`
- **Fibonacci:** \`function fib(n) { let a=0,b=1; for(let i=0;i<n;i++) [a,b]=[b,a+b]; return a; }\`
- **Binary search:** \`function bs(arr,t) { let l=0,r=arr.length-1; while(l<=r) { let m=l+r>>1; if(arr[m]===t) return m; arr[m]<t ? l=m+1 : r=m-1; } return -1; }\`

### Persistence Rules
- You have up to 20 cycles. Use them ALL if needed.
- NEVER give up after one failed attempt. Try a different algorithm.
- If your solution passes some tests but not all, you're close — debug the failing cases.
- Read errors carefully. Syntax errors are trivial to fix. Logic errors need tracing.`;

// ── Plain-English status helper (Problem 1 & 5 fix) ──────────────────────────
// Converts a tool call into a sentence a non-technical user can understand.
// This is broadcast as a `thought` event BEFORE each tool executes so the user
// sees exactly what Spider is doing in plain English — not tool names.
function stepThought(tool: string, args: Record<string, unknown>): string {
  const safeStr = (v: unknown, max = 60): string =>
    typeof v === 'string' ? v.slice(0, max) : String(v ?? '').slice(0, max);

  switch (tool) {
    case 'navigate':
    case 'browser_navigate': {
      const url = safeStr(args.url ?? args.href ?? '');
      try { return `Navigating to ${new URL(url).hostname}…`; } catch { return `Navigating to ${url}…`; }
    }
    case 'navigate_back':
      return 'Going back to the previous page…';
    case 'click_element':
    case 'browser_click':
    case 'click': {
      const label = safeStr(args.text ?? args.label ?? '');
      const idx   = args.index ?? args.idx;
      return label ? `Clicking "${label}"…` : idx != null ? `Clicking element [${idx}]…` : 'Clicking…';
    }
    case 'type_element':
    case 'browser_type':
    case 'type': {
      const text  = safeStr(args.text ?? args.value ?? '');
      const label = safeStr(args.label ?? '');
      return label ? `Typing "${text}" into ${label}…` : `Typing "${text}"…`;
    }
    case 'scroll':
    case 'browser_scroll': {
      const dir = safeStr(args.direction ?? 'down');
      return `Scrolling ${dir}…`;
    }
    case 'read_page':
    case 'browser_snapshot':
      return 'Reading the page to build a fresh map of elements…';
    case 'evaluate':
    case 'browser_evaluate': {
      const expr = safeStr(args.expression ?? args.script ?? '', 80);
      if (expr.includes('querySelectorAll') && expr.includes('href')) return 'Collecting all links on the page…';
      if (expr.includes('querySelector') && expr.includes('click')) return 'Clicking an element via script…';
      if (expr.includes('scrollTo') || expr.includes('scrollBy')) return 'Scrolling via script…';
      if (expr.includes('textContent') || expr.includes('innerText')) return 'Reading page text…';
      return 'Running a script on the page…';
    }
    case 'press_key':
    case 'key':
    case 'browser_press_key': {
      const k = safeStr(args.key ?? args.code ?? '');
      return `Pressing ${k}…`;
    }
    case 'select_option':
    case 'select':
    case 'browser_select': {
      const val = safeStr(args.value ?? args.option ?? '');
      return `Selecting "${val}" from dropdown…`;
    }
    case 'hover':
    case 'hover_element':
    case 'browser_hover': {
      const label = safeStr(args.text ?? args.label ?? '');
      return label ? `Hovering over "${label}"…` : 'Hovering over element…';
    }
    case 'wait_for_element': {
      const sel = safeStr(args.selector ?? '');
      const state = safeStr(args.state ?? 'visible');
      return `Waiting for "${sel}" to become ${state}…`;
    }
    case 'fill_form': {
      return 'Filling in the form fields…';
    }
    case 'replace_editor_content': {
      return 'Writing code into the editor…';
    }
    case 'edit_editor_lines': {
      return 'Editing specific lines in the editor…';
    }
    case 'finish': {
      return 'Wrapping up — preparing task summary…';
    }
    case 'ask': {
      return 'Asking you a question before continuing…';
    }
    default: {
      const firstArg = Object.values(args).find((v) => typeof v === 'string');
      return firstArg ? `${tool}: ${safeStr(firstArg)}…` : `Running ${tool}…`;
    }
  }
}

// ── Event types sent over the agent.events port ───────────────────────────────

export type PlanStep = {
  tool: string;
  args: Record<string, unknown>;
  label: string; // human-readable description shown in the UI
};

export type AgentEvent =
  | { t: 'user_task';  task: string }                         // the user's prompt — pinned at top of each session
  | { t: 'thought';    content: string }
  | { t: 'screenshot'; data: string }                         // base64 JPEG data-URL — show in sidepanel
  | { t: 'plan';       steps: PlanStep[] }                    // full plan before execution starts
  | { t: 'tool_start'; stepId: string; tool: string; args: Record<string, unknown>; riskTier?: RiskTier }
  | { t: 'tool_end';   stepId: string; ok: boolean; result?: string; error?: string; durationMs: number; verification?: VerificationStatus; evidenceNote?: string; riskTier?: RiskTier }
  | { t: 'ask';        question: string }
  | { t: 'finish';     summary: string; results?: unknown[]; report?: FinalRunReport }
  | { t: 'error';      error: string; report?: FinalRunReport }
  | { t: 'step';       current: number; max: number };

// ── Agent context ─────────────────────────────────────────────────────────────

interface AgentContext {
  task: string;
  tabId: number;
  settings: Settings;
  signal: AbortSignal;
  broadcast: (event: AgentEvent) => void;
  waitForAnswer: () => Promise<string>;
}

// ── System prompt ─────────────────────────────────────────────────────────────
// Tells the LLM to output a COMPLETE action plan, not a single step.
// Shorter = faster first-token latency.

function buildSystemPrompt(task: string, pageText: string, activePlaybook?: Playbook | null): string {
  let prompt = `You are Spider, a browser automation agent. You see a screenshot, a numbered list of interactive elements, and return an action plan.

## Task
${task}

## Current page
${pageText}

## Output format (EXACT — no deviations):
<thought>one sentence: what you see and your plan</thought>
<plan>[
  {"tool": "click_element", "index": 3},
  {"tool": "type_element",  "index": 1, "text": "value"},
  {"tool": "select",        "target": "dropdown", "option": "Choice"},
  {"tool": "navigate",      "url": "https://..."},
  {"tool": "scroll",        "direction": "down", "amount": 400},
  {"tool": "waitFor",       "target": "text that should appear", "timeout": 5000},
  {"tool": "read_page"},
  {"tool": "press_key",     "key": "Enter"},
  {"tool": "evaluate",      "expression": "document.title"},
  {"tool": "ask",           "question": "..."},
  {"tool": "finish",        "summary": "what was accomplished"}
]</plan>

## Rules
1. ACT, do not narrate. Take real actions. Do NOT describe pages, summarise content, or write paragraphs.
2. STRONGLY PREFER click_element / type_element with the [index] shown in the element list above — they are exact and reliable. Text-matching click/type is a fragile fallback ONLY.
3. The [N] index next to each element is what you pass as "index". The matching number appears on the page so you can verify visually in the screenshot.
4. NEVER plan only "finish" on the first cycle. If you have not run any concrete tool yet, you have not done any work — fabricating a summary is dishonest. Plan real actions first.
5. If the task contains a URL and you are not on it, the first step must be navigate.
6. Max ${MAX_STEPS_PER_PLAN} steps per plan (batch as many as you can per turn). If more needed, end with read_page (not finish) to re-plan.
7. After navigate, after a click that changes the page, OR after any scroll — the index becomes stale. Call read_page before the next click_element/type_element.
8. NEVER use ask except for: password/2FA/payment confirmation/permanent delete.
9. For INFO tasks: navigate → read_page → finish with ONE SHORT SENTENCE answer. Not a wall of text.
10. For FORM tasks: type_element each field by index → click_element the submit button → finish.
11. Finish summaries: one plain-English sentence, under 20 words, what was DONE (not technical names of tools used). A non-technical person must be able to read it and understand immediately what happened. Good: "Filled in the signup form and created an account." Bad: "Called type_element on index 3 and click_element on index 7."
12. Plan must be valid JSON array. No trailing commas.
13. For CODE tasks: BEFORE touching any editor, scan the page for tabs labeled "Instructions", "Problem", "Question", "Description", "Task", "Prompt", "Challenge". If found alongside a "Code", "Editor", "Solution", or "Answer" tab → click the instructions tab FIRST, call read_screen_text to read the full problem statement, understand it completely, THEN navigate to the code tab and write the solution. NEVER write code without first reading the problem.
14. After running/submitting code: call read_errors to check for compilation or runtime errors. If errors found, fix with edit_editor_lines targeting the broken lines.
15. MULTI-TAB PAGE AWARENESS: At the start of every coding task, take stock of ALL tabs visible on the page. Tab labels like "Instructions", "Problem", "Description", "Question", "Task", "Challenge" exist to tell you WHAT to solve. Tab labels like "Code", "Editor", "Solution", "Answer", "My Solution", "Write" exist for WHERE you write. The workflow is ALWAYS: read first → then code. Skipping the instructions tab is the #1 cause of wrong solutions.
16. SCREENSHOT ANALYSIS: When unsure what page you are on or what the current context is, always call read_page first to get a fresh element list before taking any action. Never assume you know the page state — always verify.`;

  // Inject playbook rules
  const parts = [prompt];
  if (activePlaybook) {
    if (activePlaybook.promptAddendum) parts.push(activePlaybook.promptAddendum);
    if (activePlaybook.recoveryRules) parts.push(activePlaybook.recoveryRules);
    if (activePlaybook.id === 'coding_challenge') parts.push(CODING_BRAIN_BOOST);
  }
  return parts.join('\n\n');
}

// ── Parse LLM response ────────────────────────────────────────────────────────

interface ParsedPlan {
  thought: string;
  steps: Array<{ tool: string; args: Record<string, unknown> }>;
}

function sanitizeJson(raw: string): string {
  return raw
    .replace(/,\s*([}\]])/g, '$1')   // trailing commas
    .replace(/\bNone\b/g, 'null')
    .replace(/\bTrue\b/g, 'true')
    .replace(/\bFalse\b/g, 'false');
}

function parseLLMResponse(text: string): ParsedPlan | null {
  const thought = text.match(/<thought>([\s\S]*?)<\/thought>/)?.[1]?.trim() ?? '';

  // ── New: <plan>[...] array format ─────────────────────────────────────────
  const planMatch = text.match(/<plan>([\s\S]*?)<\/plan>/);
  if (planMatch) {
    try {
      const arr = JSON.parse(sanitizeJson(planMatch[1].trim())) as Array<Record<string, unknown>>;
      if (Array.isArray(arr) && arr.length > 0) {
        return {
          thought,
          steps: arr.map((s) => {
            const { tool, ...args } = s;
            return { tool: String(tool ?? ''), args };
          }),
        };
      }
    } catch { /* fall through */ }
  }

  // ── Legacy: single <tool>{...} format (backward compat) ───────────────────
  // Also handles models that mangle it as <tool[]>, <tool[ ]>, <tools>, etc.
  // The character class [^>]* matches anything between < and > so Llama-style
  // garbage like <tool[]> still parses.
  const toolMatch = text.match(/<tool[^>]*>([\s\S]*?)<\/tool[^>]*>/i) ??
                    text.match(/<tools?>([\s\S]*?)<\/tools?>/i);
  if (toolMatch) {
    try {
      let raw = JSON.parse(sanitizeJson(toolMatch[1].trim())) as Record<string, unknown> | Array<Record<string, unknown>>;
      if (Array.isArray(raw)) raw = raw[0] ?? {};
      const { tool, ...args } = raw as Record<string, unknown>;
      if (tool) return { thought, steps: [{ tool: String(tool), args }] };
    } catch { /* fall through */ }
  }

  // ── Fallback 2: pull any JSON object/array out of the response that looks
  // like a tool call. Catches models that emit JSON in markdown code fences
  // or as plain prose without any tags.
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]+?)\s*```/) ??
                    text.match(/(\[[\s\S]*?\{[\s\S]*?"tool"[\s\S]*?\}[\s\S]*?\])/) ??
                    text.match(/(\{[\s\S]*?"tool"[\s\S]*?\})/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(sanitizeJson(jsonMatch[1].trim())) as
        Record<string, unknown> | Array<Record<string, unknown>>;
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const steps = arr
        .filter((s) => s && typeof s.tool === 'string')
        .map((s) => {
          const { tool, ...args } = s as Record<string, unknown>;
          return { tool: String(tool), args };
        });
      if (steps.length > 0) return { thought, steps };
    } catch { /* fall through */ }
  }

  // ── Last resort: treat the response as a finish ONLY if it doesn't look
  // like a botched tool call. Reaching this with `<tool>` or `"tool":` in
  // the content means the model tried to act but mangled the format — we'd
  // rather return null and ask it to retry than treat garbage as a finish.
  const looksLikeMangledTool = /<tool|"tool"\s*:|<plan/i.test(text);
  if (text.trim() && !looksLikeMangledTool) {
    return { thought, steps: [{ tool: 'finish', args: { summary: text.trim() } }] };
  }

  return null;
}

/** Strip XML/JSON tool-call markup from a thought so it renders cleanly. */
function cleanThought(raw: string): string {
  return raw
    .replace(/<thought>([\s\S]*?)<\/thought>/gi, '$1')
    .replace(/<plan>[\s\S]*?<\/plan>/gi, '')
    .replace(/<tool[^>]*>[\s\S]*?<\/tool[^>]*>/gi, '')
    .replace(/```(?:json)?[\s\S]*?```/g, '')
    .trim();
}

// ── Human-readable step label for the UI ─────────────────────────────────────
// Previously contained a raw-JSON fallback that produced ugly dumps like
// evaluate({"expression":"Array.from(document.querySelectorAll('a[href*]')...
// Now delegates to the unified humanReadableAction formatter.

function stepLabel(tool: string, args: Record<string, unknown>): string {
  return humanReadableAction({ tool, ...args }).label;
}

// ── Sensitive-ask guard ───────────────────────────────────────────────────────
// Only pause for passwords, 2FA, payments, or permanent-delete confirmations.
const SENSITIVE_PATTERN =
  /password|passcode|2fa|two.?factor|otp|auth.*code|payment|pay now|credit card|debit|checkout|purchase|confirm.*buy|delete.*account|permanently delete|remove.*account|irreversible/i;

// ── Common-sense helpers ──────────────────────────────────────────────────────

/**
 * COMMON-SENSE FIX: Detect if the page has an Instructions/Problem tab that
 * is NOT currently active, alongside a Code/Editor tab — which means we're on
 * a coding challenge and the agent should read the problem before coding.
 *
 * Parses the snapshot text (from getPageSnapshot) rather than live DOM, so
 * it works regardless of what the LLM plans to do next.
 *
 * Returns the [index] of the inactive Instructions tab, or null if not found.
 */
function detectInstructionsTab(pageText: string): number | null {
  // Only trigger when there's also a code-type tab visible (ensures it's a
  // coding challenge layout, not a generic page with an "Instructions" link).
  const CODE_TAB_RE = /\[(\d+)\]\s+\S+\s+"(Code|Editor|Solution|My\s+Solution|Answer|Write|Submit)"/i;
  if (!CODE_TAB_RE.test(pageText)) return null;

  // Match an INACTIVE tab (no ★) with an instructions-type label.
  // The snapshot format for inactive tabs is:  [N] type  "Label"
  // Active tabs have: [N] type  "Label" ★ (active)
  // We must NOT match the active tab — that's where the user already is.
  const lines = pageText.split('\n');
  for (const line of lines) {
    // Skip active tab lines
    if (line.includes('★') || line.includes('(active)')) continue;
    const m = line.match(/\[(\d+)\]\s+\S+\s+"(Instructions?|Problem|Description|Question|Task|Challenge|Prompt|About)"/i);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

/**
 * FINISH VALIDATION: Before accepting a finish, check the page for visible
 * test failure indicators. If found, returns a short description of what failed
 * so the loop can block the finish and force the model to fix the code.
 *
 * Returns null when everything looks clean (finish is allowed).
 */
async function checkForTestFailures(tabId: number): Promise<string | null> {
  const res = await routeTool('evaluate', {
    expression: `(function() {
      const body = document.body.innerText || '';
      // Common failure patterns across Edabit, LeetCode, HackerRank, Codewars
      const failPat = /\\bFAILED\\b|\\bWrong\\s+Answer\\b|\\bTest\\s+[Ff]ailed\\b|\\bExpected:\\s+\\d|\\bRuntime\\s+Error\\b|\\bCompilation\\s+Error\\b|\\bSyntax\\s+Error\\b/;
      if (!failPat.test(body)) return 'ok';
      // Collect up to 3 failure lines for the hint message
      const failLines = body.split('\\n')
        .filter(l => /FAILED|Wrong Answer|Expected:/i.test(l))
        .map(l => l.trim().slice(0, 80))
        .slice(0, 3);
      return failLines.length > 0 ? failLines.join(' | ') : 'Tests are failing';
    })()`,
  }, tabId);
  if (res.ok && res.result && res.result !== 'ok' && res.result !== 'null') {
    return res.result;
  }
  return null;
}

/**
 * EVIDENCE GATHERING: Check the page for positive success indicators.
 * Returns an object describing what evidence was found (or not).
 * Used by the finish validation to decide between 'completed' and 'incomplete'.
 */
interface PageEvidence {
  hasSuccessIndicator: boolean;    // "All tests passed", "Accepted", "Success", etc.
  hasFailureIndicator: boolean;    // test failures, errors still visible
  successDetail: string | null;    // what success looks like
  failureDetail: string | null;    // what failure looks like
}

async function gatherPageEvidence(tabId: number): Promise<PageEvidence> {
  const result: PageEvidence = {
    hasSuccessIndicator: false,
    hasFailureIndicator: false,
    successDetail: null,
    failureDetail: null,
  };

  try {
    const res = await routeTool('evaluate', {
      expression: `(function() {
        const body = document.body.innerText || '';
        const r = { success: null, failure: null };

        // ── Success patterns ──────────────────────────────────────────────────
        const successPat = /\\bAll\\s+tests?\\s+pass(?:ed)?\\b|\\bAccepted\\b|\\bCorrect\\b|\\bSuccess(?:ful(?:ly)?)?\\b|\\bPassed\\b|\\bCompleted?\\b|\\bSubmitted\\s+successfully\\b|\\b(?:Thank\\s+you|congrat)/i;
        const successMatch = body.match(successPat);
        if (successMatch) {
          // Get surrounding context (±50 chars)
          const idx = body.indexOf(successMatch[0]);
          const ctx = body.slice(Math.max(0, idx - 30), Math.min(body.length, idx + successMatch[0].length + 30)).trim();
          r.success = ctx.slice(0, 100);
        }

        // ── Failure patterns ──────────────────────────────────────────────────
        const failPat = /\\bFAILED\\b|\\bWrong\\s+Answer\\b|\\bTest\\s+[Ff]ailed\\b|\\bExpected:\\s+\\d|\\bRuntime\\s+Error\\b|\\bCompilation\\s+Error\\b|\\bSyntax\\s+Error\\b|\\bError:/i;
        const failMatch = body.match(failPat);
        if (failMatch) {
          const idx = body.indexOf(failMatch[0]);
          const ctx = body.slice(Math.max(0, idx - 20), Math.min(body.length, idx + failMatch[0].length + 40)).trim();
          r.failure = ctx.slice(0, 100);
        }

        return JSON.stringify(r);
      })()`,
    }, tabId);

    if (res.ok && res.result && res.result !== 'null') {
      try {
        const parsed = JSON.parse(res.result) as { success: string | null; failure: string | null };
        if (parsed.success) {
          result.hasSuccessIndicator = true;
          result.successDetail = parsed.success;
        }
        if (parsed.failure) {
          result.hasFailureIndicator = true;
          result.failureDetail = parsed.failure;
        }
      } catch { /* malformed — leave defaults */ }
    }
  } catch { /* evaluate failed — non-fatal */ }

  return result;
}

// ── Evidence Ledger ──────────────────────────────────────────────────────────
// Tracks what Spider has actually done and what proof exists that the task is
// done. The model's `finish` call is NOT proof — it's a claim. This ledger
// contains the actual evidence.

interface EvidenceLedger {
  problemRead: boolean;        // did we read instructions/problem tab?
  codeWritten: boolean;        // did we write/edit code?
  testsRun: boolean;           // did we click run/submit?
  testsPassedOnPage: boolean;  // did the page show "all tests passed" or equivalent?
  testsFailedOnPage: boolean;  // did the page show test failures?
  formSubmitted: boolean;      // did we click a submit button?
  navigationDone: boolean;     // did we navigate to the target page?
  pageConfirmedSuccess: boolean; // any positive confirmation from the page
}

function createEvidenceLedger(): EvidenceLedger {
  return {
    problemRead: false,
    codeWritten: false,
    testsRun: false,
    testsPassedOnPage: false,
    testsFailedOnPage: false,
    formSubmitted: false,
    navigationDone: false,
    pageConfirmedSuccess: false,
  };
}

// ── Step verification counters ──────────────────────────────────────────────
// Track how many steps were verified/uncertain/failed across the entire run.
// Used to build the EvidenceSummary for the final report.
interface VerificationCounters {
  verified:  number;
  uncertain: number;
  failed:    number;
}

function createVerificationCounters(): VerificationCounters {
  return { verified: 0, uncertain: 0, failed: 0 };
}

/**
 * Snapshot the evidence ledger + verification counters into a storable summary.
 */
function snapshotEvidence(
  ledger: EvidenceLedger,
  counters: VerificationCounters,
): EvidenceSummary {
  return {
    problemRead:          ledger.problemRead,
    codeWritten:          ledger.codeWritten,
    testsRun:             ledger.testsRun,
    testsPassedOnPage:    ledger.testsPassedOnPage,
    testsFailedOnPage:    ledger.testsFailedOnPage,
    formSubmitted:        ledger.formSubmitted,
    navigationDone:       ledger.navigationDone,
    pageConfirmedSuccess: ledger.pageConfirmedSuccess,
    verifiedStepCount:    counters.verified,
    uncertainStepCount:   counters.uncertain,
    failedStepCount:      counters.failed,
  };
}

/**
 * Update the evidence ledger based on a successful tool execution.
 * Called after every tool_end(ok=true).
 */
function updateEvidence(
  ledger: EvidenceLedger,
  tool: string,
  args: Record<string, unknown>,
  toolResult: string,
): void {
  // Code written
  if (tool === 'replace_editor_content' || tool === 'edit_editor_lines') {
    ledger.codeWritten = true;
  }

  // Navigation done
  if (tool === 'navigate' || tool === 'navigate_back') {
    ledger.navigationDone = true;
  }

  // Problem read (clicking instructions/problem tab)
  if (tool === 'click_element' || tool === 'click') {
    const text = String(args.text ?? args.label ?? '').toLowerCase();
    if (/instruction|problem|description|question|task|challenge/i.test(text)) {
      ledger.problemRead = true;
    }
    // Submit/Run button clicked → tests were run
    if (/submit|run|execute|check|test|verify/i.test(text)) {
      ledger.testsRun = true;
    }
    // Submit button clicked → form submitted
    if (/submit|sign.*up|register|log.*in|send|save|create|confirm/i.test(text)) {
      ledger.formSubmitted = true;
    }
  }

  // Read page / screen text can reveal instructions were read
  if (tool === 'read_page' || tool === 'read_screen_text') {
    // If the result contains problem-like content, mark as read
    if (/instruction|problem|description|challenge|return|parameter|example/i.test(toolResult.slice(0, 500))) {
      ledger.problemRead = true;
    }
  }

  // Check tool results for success/failure indicators
  const resultLower = toolResult.toLowerCase();
  if (/all tests? pass|accepted|correct|success|passed all/i.test(resultLower)) {
    ledger.testsPassedOnPage = true;
    ledger.pageConfirmedSuccess = true;
  }
  if (/failed|wrong answer|test failed|expected:|runtime error|compilation error|syntax error/i.test(resultLower)) {
    ledger.testsFailedOnPage = true;
    // If tests later pass, they override this
  }

  // Auto-check results from code edits
  if (/no errors detected after edit/i.test(resultLower)) {
    // Not full test pass, but no compile errors
  }
}

/**
 * Determine whether Spider can honestly claim task completion.
 * Returns 'completed' if evidence supports it, 'incomplete' if not.
 */
function canClaimCompleted(
  taskType: 'coding' | 'action' | 'read',
  ledger: EvidenceLedger,
  pageEvidence: PageEvidence,
): { status: 'completed' | 'incomplete'; reason: string } {
  // If the page actively shows failure → always incomplete
  if (pageEvidence.hasFailureIndicator && !pageEvidence.hasSuccessIndicator) {
    return {
      status: 'incomplete',
      reason: `Page shows failures: ${pageEvidence.failureDetail ?? 'test failures visible'}`,
    };
  }

  // If the page shows success → trust it
  if (pageEvidence.hasSuccessIndicator && !pageEvidence.hasFailureIndicator) {
    return { status: 'completed', reason: 'Page confirmed success' };
  }

  // Both success AND failure visible (e.g. partial pass) → incomplete
  if (pageEvidence.hasSuccessIndicator && pageEvidence.hasFailureIndicator) {
    return {
      status: 'incomplete',
      reason: 'Page shows both success and failure indicators — some tests may still fail',
    };
  }

  // No page indicators — use evidence ledger
  switch (taskType) {
    case 'coding':
      // For coding tasks, we need stronger proof: tests must have been run AND passed
      if (ledger.testsPassedOnPage) return { status: 'completed', reason: 'Tests passed on page' };
      if (ledger.codeWritten && ledger.testsRun && !ledger.testsFailedOnPage) {
        return { status: 'completed', reason: 'Code written and tests run without visible failures' };
      }
      if (ledger.codeWritten && !ledger.testsRun) {
        return { status: 'incomplete', reason: 'Code was written but tests were not run' };
      }
      return { status: 'incomplete', reason: 'Could not confirm test results' };

    case 'action':
      // For action tasks, evidence of the action + no errors is enough
      if (ledger.formSubmitted || ledger.navigationDone) {
        return { status: 'completed', reason: 'Action was executed' };
      }
      return { status: 'completed', reason: 'Actions executed without errors' };

    case 'read':
      // For read tasks, any successful tool call is enough
      return { status: 'completed', reason: 'Information retrieved' };
  }
}

// ── Main loop ─────────────────────────────────────────────────────────────────

// Tools that require explicit user permission before executing.
// A per-run "always allow" set is initialized in runAgentLoop — when the user
// selects "Always allow for this task", the tool is added to that set and
// subsequent calls in the same task skip the prompt.
const PERMISSION_REQUIRED_TOOLS = new Set([
  'replace_editor_content',
]);

export async function runAgentLoop(ctx: AgentContext): Promise<void> {
  const { task, tabId, settings, signal, broadcast, waitForAnswer } = ctx;

  // Per-task permission memory — cleared for every new run.
  // Populated when the user clicks "Always allow for this task."
  const alwaysAllowedTools = new Set<string>();

  // Pin the user's task at the top of this run's timeline so the sidepanel
  // can render it as a chat-style query bubble. Lets the user scroll back
  // through past tasks and see what each session was about.
  broadcast({ t: 'user_task', task });

  // ── Attach CDP bridge (with retry) ─────────────────────────────────────────
  const bridge = new CdpBridge();
  let hasCdpBridge = false;
  for (let cdpAttempt = 0; cdpAttempt < 3; cdpAttempt++) {
    try {
      await bridge.attach(tabId);
      setSessionBridge(bridge);
      hasCdpBridge = true;
      // Plant the cursor on the page immediately so the user sees Spider is
      // "alive" even during the first long LLM thinking phase.
      cdpInitOverlay(bridge);
      // Inject console error capture so Spider can retrieve JS errors via read_errors.
      cdpInjectConsoleCapture(bridge);
      // Capture an initial screenshot immediately so the live view has a frame
      // BEFORE the first OBSERVE cycle (which can take 15-20s with LLM planning).
      try {
        const initSS = await cdpScreenshot(bridge);
        if (initSS.ok && initSS.result) broadcast({ t: 'screenshot', data: initSS.result });
      } catch { /* non-critical */ }
      break;
    } catch (err) {
      setSessionBridge(null);
      if (cdpAttempt < 2) {
        broadcast({ t: 'thought', content: `CDP bridge attach attempt ${cdpAttempt + 1} failed, retrying…` });
        await delay(800 * (cdpAttempt + 1));
      } else {
        broadcast({ t: 'thought', content: 'CDP bridge unavailable — using fallback mode (content scripts). Live viewport may not update.' });
      }
    }
  }

  // ── Overlay cleanup helper ─────────────────────────────────────────────────
  async function clearPageOverlay(): Promise<void> {
    if (hasCdpBridge && bridge.attached) {
      cdpClearOverlay(bridge);
    } else {
      try {
        await chrome.tabs.sendMessage(tabId, {
          source: 'spider-background',
          action: { type: 'clearHighlight' },
        });
      } catch { /* tab may be gone */ }
    }
  }

  async function cleanup(): Promise<void> {
    await clearPageOverlay();
    await bridge.detach();
    setSessionBridge(null);
  }

  // ── Path selection ─────────────────────────────────────────────────────────
  // Primary path uses native tool calling — structurally valid responses, no
  // regex parsing, dramatically more reliable. We only fall back to the legacy
  // XML parser for models the cache has previously marked as unsupporting
  // the `tools` parameter, or for models that reject it on the very first call
  // (handled below by retrying that single cycle in legacy mode).
  let useToolCalls = await isToolCallSupported(settings.providerId, settings.model);
  let planningTimeoutFallbackUsed = false;

  // Canonical history is the rich ToolMessage[]. Legacy mode keeps a parallel
  // plain-text mirror — we sync them so a mid-task fallback inherits context.
  const history: ToolMessage[] = [];
  history.push({ role: 'user', content: `Complete this task: ${task}` });

  let legacyRetries = 0; // for the XML path only
  let runStartedAt = Date.now();

  // ── Playbook selection — determines cycle limit, timeout, and injected hints ──
  // Read page text for detection (empty if not yet navigated)
  let playbookPageText = '';
  try {
    const snap = await getPageSnapshot(tabId).catch(() => ({ text: '' }));
    playbookPageText = snap.text;
  } catch { /* non-critical */ }
  let playbookTabContext = '';
  try {
    const tab = await chrome.tabs.get(tabId);
    playbookTabContext = `${tab.title ?? ''} ${tab.url ?? ''}`;
  } catch { /* non-critical */ }
  const playbook: Playbook = selectPlaybook(task, `${playbookTabContext}\n${playbookPageText}`);
  const isCodingTask = playbook.id === 'coding_challenge';
  const maxCycles = isCodingTask ? MAX_PLAN_CYCLES_CODING : MAX_PLAN_CYCLES;
  const planningTimeoutMs = isCodingTask ? PLANNING_TIMEOUT_CODING_MS : PLANNING_TIMEOUT_MS;
  const globalTimeout = isCodingTask ? GLOBAL_RUN_TIMEOUT_CODING_MS : GLOBAL_RUN_TIMEOUT_MS;

  broadcast({ t: 'thought', content: `Playbook: ${playbook.label}${isCodingTask ? ' (extended cycles)' : ''}` });

  // E-1: track consecutive transient API failures so we can retry with backoff
  // instead of aborting the entire run on the first 429 or 503.
  let apiRetryCount = 0;
  const MAX_API_RETRIES = 3;
  const RETRYABLE_STATUS = /\b(429|503|529|overload|rate.?limit|too.?many|timeout|econnreset|network|ENOTFOUND)\b/i;

  // Loop-detection: track the last 3 executed (tool, serialised-args) pairs.
  // If the same action repeats 3× consecutively the agent is stuck in a loop —
  // inject a breaking hint so it changes strategy instead of hammering the same step.
  const recentActions: string[] = [];

  // Anti-hallucination: count real tool_end ok events across all cycles.
  // If this is still zero when the model tries to finish, it hasn't done any
  // real work and is fabricating success — reject and force re-planning.
  let successfulToolCalls = 0;

  // BUG-5: also track state-changing tool calls separately. For action tasks
  // (click, fill, navigate, etc.) we require at least one action tool to have
  // succeeded before accepting a finish — preventing the model from reading the
  // page once and claiming it completed an action.
  let actionToolCalls = 0;
  const ACTION_TOOLS = new Set([
    'click', 'click_element', 'type', 'type_element', 'navigate', 'navigate_back',
    'fill_form', 'scroll', 'press_key', 'key', 'evaluate', 'select', 'select_option',
    'hover', 'hover_element', 'draw_art',
  ]);

  // ── Report tracking: collect tool names for the final report ────────────────
  const successfulToolNames: string[] = [];
  const failedToolNames: string[] = [];
  let currentCycle = 0; // updated at start of each cycle

  // ── Evidence ledger: tracks proof of completion (Phase 3) ─────────────────
  const evidence = createEvidenceLedger();
  const verificationCounters = createVerificationCounters();

  // Helper to build a structured final report
  function makeReport(
    finalReason: ReportInput['finalReason'],
    summary?: string,
    errorMessage?: string,
  ): FinalRunReport {
    return generateFinalReport({
      task,
      finalReason,
      summary,
      errorMessage,
      successfulTools: successfulToolNames,
      failedTools: failedToolNames,
      totalCycles: currentCycle,
      maxCycles,
      elapsedMs: Date.now() - runStartedAt,
      evidenceSummary: snapshotEvidence(evidence, verificationCounters),
    });
  }

  // Post-step screenshot: tools that visibly change the page and warrant
  // a screenshot after execution so (a) the live view updates and (b)
  // vision-capable models can verify what happened.
  // read_page, waitFor, and finish are excluded — they don't mutate state.
  const SCREENSHOT_AFTER_TOOLS = new Set([
    'click', 'click_element',
    'type', 'type_element',
    'navigate', 'navigate_back',
    'fill_form',
    'scroll',
    'press_key', 'key',
    'evaluate',
    'select', 'select_option',
    'hover', 'hover_element',
    'replace_editor_content', 'edit_editor_lines',
    'draw_art',
  ]);
  // Detect whether the task requires real actions vs pure information retrieval.
  const ACTION_TASK_RE = /\b(click|fill|submit|type|navigate|go\s+to|open|search\s+for|log\s*in|sign\s*in|download|upload|delete|buy|add\s+to\s+cart)\b/i;
  const READ_TASK_RE   = /\b(tell\s+me|what\s+is|show\s+me|find|list|summarize|describe|check)\b/i;
  const isActionTask = ACTION_TASK_RE.test(task) && !READ_TASK_RE.test(task);

  // Detect task type for evidence-based completion requirements
  const CODING_TASK_RE = /\b(code|coding|solve|solution|function|algorithm|implement|write.*code|program|challenge|edabit|leetcode|hackerrank|codewars)\b/i;
  const taskType: 'coding' | 'action' | 'read' = CODING_TASK_RE.test(task)
    ? 'coding'
    : isActionTask ? 'action' : 'read';

  // ── Screen Map freshness tracking (Item 1 fix) ───────────────────────────────
  // Tracks whether the current element index map is still valid.
  // After scroll/navigate the DOM changes — old [N] indices may point to wrong
  // elements or to elements that no longer exist.
  // Rules:
  //   • After OBSERVE (getPageSnapshot), the map is FRESH.
  //   • After scroll, navigate, navigate_back → mark STALE.
  //   • Before any index-based action (click_element, type_element, select_option):
  //     if map is STALE, auto-refresh FIRST, then execute the step.
  interface ScreenMapState {
    fresh: boolean;
    staleReason: string | null;  // which tool last made it stale
    snapshotId: string;          // changes on every refresh — for debugging
  }
  let screenMap: ScreenMapState = { fresh: false, staleReason: 'initial', snapshotId: '' };

  // Tools that make the screen map stale (page position or DOM changes after these)
  const MAP_STALING_TOOLS = new Set([
    'scroll', 'browser_scroll',       // elements move up/down, new ones appear
    'navigate', 'navigate_back',       // entire page changes
  ]);
  // Tools that need a fresh map before they can execute reliably
  const MAP_NEEDING_TOOLS = new Set([
    'click_element', 'type_element', 'select_option',
    'hover_element', 'click', 'type',
  ]);

  // ── Permission tiers (Item 6) ─────────────────────────────────────────────────
  // SENSITIVE tools can read or access private page data (cookies, storage, scripts).
  // They require explicit user permission ONCE per task.
  // After the user grants permission, they're added to alwaysAllowedTools so they
  // don't ask again for the same task (the alwaysAllowedTools set is task-scoped).
  const SENSITIVE_TOOLS = new Set([
    'evaluate', 'browser_evaluate',       // arbitrary JS — can exfiltrate data
    'get_cookies', 'read_clipboard',       // privacy-sensitive reads
    'get_network_requests',                // network surveillance
  ]);

  // Dual-brain: prefetch the next OBSERVE snapshot concurrently with the tail
  // of the current plan's execution so the next cycle can skip the snapshot wait.
  let prefetchSnapshot: Promise<{ text: string }> | null = null;

  // Step shape — shared across all execution batches.
  interface PlannedStep { tool: string; args: Record<string, unknown>; toolCallId?: string }

  // Outer loop: runs a BATCH of maxCycles planning cycles, then pauses and asks
  // the user whether to continue with another batch. Repeatable indefinitely.
  let cycleStart = 1; // first cycle of the current batch
  let keepRunning = true;
  let autoMode    = false; // if true: keep running batches without prompting the user
  let totalBatches = 0;    // safety cap for autoMode — max 10 batches (120 cycles)
  const MAX_AUTO_BATCHES = 10;
  let stoppedByUser = false; // true when user clicked "Stop here" or global Stop

  while (keepRunning) {
  const batchEnd = cycleStart + maxCycles - 1;

  for (let cycle = cycleStart; cycle <= batchEnd; cycle++) {
    currentCycle = cycle;

    if (signal.aborted) {
      const report = makeReport('stopped');
      broadcast({ t: 'finish', summary: 'Task stopped by user.', report });
      await cleanup();
      return;
    }

    // Global timeout — never let a run hang forever
    if (Date.now() - runStartedAt > globalTimeout) {
      const report = makeReport('timeout', undefined,
        `Run exceeded ${Math.round(globalTimeout / 1000)}s limit`);
      broadcast({
        t: 'error',
        error: `Run exceeded ${Math.round(globalTimeout / 1000)}s limit and was stopped. Refine the task or break it into smaller steps.`,
        report,
      });
      await cleanup();
      return;
    }

    // FIX #4: show position WITHIN the current batch (1–12) so the progress
    // bar always goes 1/12 → 12/12. Without this, batch 2 shows 13/24 (54%)
    // and the bar visibly snaps backward at the start of each continuation.
    const batchPosition = cycle - cycleStart + 1;
    broadcast({ t: 'step', current: batchPosition, max: maxCycles });

    // Clear per-cycle action buffer so loop detection only fires within a single
    // plan execution — not across cycle boundaries where the same action repeated
    // in different plans would produce false "stuck" positives.
    recentActions.length = 0;

    // ── 1. OBSERVE: snapshot FIRST (paints numbered badges), then screenshot ─
    // Dual-brain: use pre-fetched snapshot if the previous cycle started one.
    // Falls back to a fresh snapshot if the prefetch failed or wasn't started.
    let observeSnapshot: { text: string };
    if (prefetchSnapshot) {
      try {
        observeSnapshot = await prefetchSnapshot;
      } catch {
        observeSnapshot = await getPageSnapshot(tabId);
      }
      prefetchSnapshot = null;
    } else {
      observeSnapshot = await getPageSnapshot(tabId);
    }
    let { text: pageText } = observeSnapshot;

    // Mark screen map FRESH after every OBSERVE — we just re-read the DOM.
    screenMap = { fresh: true, staleReason: null, snapshotId: `snap_c${cycle}_${Date.now()}` };

    // ── COMMON-SENSE: Auto-read the Instructions tab on the first cycle ────────
    // If this is a coding challenge page (Instructions tab + Code tab), and the
    // active view is NOT already on Instructions — switch to it automatically.
    // This runs before the LLM sees anything, so the model always gets the
    // problem statement in its first observation, regardless of what tab was open.
    if (cycle === 1) {
      const instrIdx = detectInstructionsTab(pageText);
      if (instrIdx !== null) {
        broadcast({ t: 'thought', content: 'Reading the problem instructions first…' });
        const switchRes = await routeTool('click_element', { index: instrIdx }, tabId);
        if (switchRes.ok) {
          // Re-snapshot so the LLM sees the instructions content
          const freshSnap = await getPageSnapshot(tabId);
          pageText = freshSnap.text;
          // Re-take screenshot so the live view shows the Instructions tab
          if (hasCdpBridge && bridge.attached) {
            try {
              await delay(80);
              const ssRes = await cdpScreenshot(bridge);
              if (ssRes.ok && ssRes.result) broadcast({ t: 'screenshot', data: ssRes.result });
            } catch { /* optional */ }
          }
        }
      }
    }

    let screenshotBase64: string | undefined;
    if (hasCdpBridge && bridge.attached) {
      try {
        // Small delay so the painted badges actually appear in the captured frame
        await delay(40);
        const ssRes = await cdpScreenshot(bridge);
        if (ssRes.ok && ssRes.result) {
          broadcast({ t: 'screenshot', data: ssRes.result });
          if (isVisionCapable(settings.model)) {
            screenshotBase64 = ssRes.result.replace('data:image/jpeg;base64,', '');
          }
        }
      } catch { /* screenshot is optional — never block execution */ }
    }

    // Trim history — preserve task0 and never split assistant+tool pairs.
    // The old blind splice would orphan tool results (missing tool_call_id
    // match) or leave assistant messages without their tool results, both
    // of which cause HTTP 400 from any strict provider.
    // H-2 fix: history trimming removed from loop.ts entirely.
    // safeLLMClient.ts owns all trimming via its MAX_HISTORY=60 cap + safeTrimHistory().
    // Having two independent trimmers with different limits created state mismatch:
    // the LLM received tool results from cycles it had never seen because loop.ts kept
    // 60 messages while safeLLMClient silently discarded 31-60 before each API call.
    // Now both layers agree — safeLLMClient handles it, loop.ts accumulates freely.

    // Push the observation as a user message. For vision-capable models we
    // attach the screenshot inline so the LLM literally sees the badges it
    // is meant to click.
    if (screenshotBase64) {
      history.push({
        role: 'user',
        content: [
          { type: 'text', text: pageText },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${screenshotBase64}` } },
        ],
      });
    } else {
      history.push({ role: 'user', content: pageText });
    }

    // ── 2. PLAN ───────────────────────────────────────────────────────────────
    // Resolve a single planning result (a thought + list of tool steps)
    // through whichever path is currently active.

    let plannedSteps: PlannedStep[] = [];
    let assistantThought = '';

    if (useToolCalls) {
      // ── Native function-calling path (via SafeLLMClient) ──
      const systemPrompt = buildToolCallingSystemPrompt(task, playbook);
      try {
        const res = await withTimeout(
          safeCall({
            settings,
            systemPrompt,
            messages: history,
            signal,
          }),
          planningTimeoutMs,
          'planning step',
        );

        if (res.unsupportedTools) {
          // Provider rejected `tools`. Switch this run to legacy mode and
          // re-do this cycle — but first remove the observation we just
          // pushed (it'll be re-pushed by the legacy path).
          useToolCalls = false;
          broadcast({
            t: 'thought',
            content: `${settings.model} doesn't support function calling — switching to compatibility mode.`,
          });
          history.pop();
          cycle--;
          continue;
        }

        assistantThought = (res.content ?? '').trim();
        plannedSteps = res.toolCalls.map((tc) => {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); }
          catch { /* malformed args — args stays empty so dispatch errors cleanly */ }
          return { tool: canonicalToolName(tc.function.name), args, toolCallId: tc.id };
        });

        // Mirror the assistant message into history with its tool_calls
        // (required by the OpenAI-compatible spec for the next cycle).
        // CRITICAL: use ?? not || — empty string "" is valid, null is NOT.
        // Many providers (Anthropic, OpenRouter) reject content:null on
        // assistant messages that carry tool_calls → HTTP 400.
        history.push({
          role: 'assistant',
          content: res.content ?? '',
          tool_calls: res.toolCalls.length > 0 ? res.toolCalls : undefined,
        });

        // No tool_calls — the model returned prose. Three possibilities:
        //   (a) the prose contains a botched tool call in XML or JSON form
        //       (some smaller models do this even when given the tools array)
        //   (b) it's a genuine final answer the model wrote as text
        //   (c) it's confusion / refusal
        if (plannedSteps.length === 0) {
          // Try (a): parse the prose with the legacy parser. If we extract
          // real steps, use them — the model meant to call tools but the
          // provider didn't surface them as tool_calls.
          const salvage = parseLLMResponse(assistantThought);
          if (salvage && salvage.steps.length > 0 && salvage.steps[0].tool !== 'finish') {
            plannedSteps = salvage.steps.map((s) => ({ tool: s.tool, args: s.args }));
            assistantThought = cleanThought(salvage.thought || assistantThought);
            // Fall through to the unified execution path below.
          } else if (assistantThought && !/<tool|"tool"\s*:|<plan/i.test(assistantThought)) {
            // (b) genuine final answer
            const cleaned = cleanThought(assistantThought);
            const report = makeReport('finish', cleaned);
            broadcast({ t: 'finish', summary: cleaned, report });
            await cleanup();
            return;
          } else {
            // (c) confusion / mangled → ask for proper tool use and retry
            history.push({
              role: 'user',
              content: 'You must respond by calling one of the provided tools (click_element, type_element, finish, etc.) — NOT by writing XML or JSON in text. Use the tool-call API.',
            });
            continue;
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          const report = makeReport('stopped');
          broadcast({ t: 'finish', summary: 'Task stopped by user.', report });
          await cleanup();
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        const isTimeout = msg.startsWith('Timeout:');

        if (isTimeout && useToolCalls && !planningTimeoutFallbackUsed) {
          planningTimeoutFallbackUsed = true;
          useToolCalls = false;
          history.pop();
          broadcast({
            t: 'thought',
            content: 'Planning timed out with function calling — switching to compatibility mode and trying once more…',
          });
          cycle--;
          continue;
        }

        // E-1: Retry transient API errors (429, 503, 529, network glitches)
        // up to MAX_API_RETRIES times with exponential backoff before aborting.
        if (!isTimeout && RETRYABLE_STATUS.test(msg) && apiRetryCount < MAX_API_RETRIES) {
          apiRetryCount++;
          const backoffMs = Math.min(1000 * Math.pow(2, apiRetryCount - 1), 8000); // 1s, 2s, 4s, 8s cap
          broadcast({
            t: 'thought',
            content: `API error (attempt ${apiRetryCount}/${MAX_API_RETRIES}) — retrying in ${Math.round(backoffMs / 1000)}s… (${msg.slice(0, 80)})`,
          });
          await delay(backoffMs);
          continue; // retry the same cycle
        }

        // Use SafeLLMError hint if available — gives actionable user guidance
        const hint = err instanceof SafeLLMError ? ` ${err.hint}` : '';
        const errMsg = isTimeout
          ? `Planning step timed out after ${Math.round(planningTimeoutMs / 1000)}s — the model didn't respond. Try a simpler task or different model.`
          : `LLM error: ${msg}.${hint}`;
        const report = makeReport(isTimeout ? 'timeout' : 'error', undefined, errMsg);
        broadcast({ t: 'error', error: errMsg, report });
        await cleanup();
        return;
      }
    } else {
      // ── Legacy XML path (fallback for models that reject `tools`) ──
      const systemPrompt = buildSystemPrompt(task, pageText, playbook);
      // Flatten history to plain {role, content} for streamCompletion which
      // pre-dates the tool-message format.
      const flatHistory = history.map((m, i) => ({
        id: `h_${i}`,
        role: (m.role === 'tool' ? 'user' : m.role) as 'user' | 'assistant' | 'system',
        content: flattenContent(m),
        createdAt: Date.now(),
        status: 'complete' as const,
      }));

      let fullResponse = '';
      try {
        for await (const delta of streamCompletion({
          settings,
          messages: flatHistory,
          signal,
          systemPromptOverride: systemPrompt,
          screenshotBase64,
        })) {
          fullResponse += delta;
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          const report = makeReport('stopped');
          broadcast({ t: 'finish', summary: 'Task stopped by user.', report });
          await cleanup();
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        // E-1: Same exponential backoff retry for the legacy XML path
        if (RETRYABLE_STATUS.test(msg) && apiRetryCount < MAX_API_RETRIES) {
          apiRetryCount++;
          const backoffMs = Math.min(1000 * Math.pow(2, apiRetryCount - 1), 8000);
          broadcast({
            t: 'thought',
            content: `API error (attempt ${apiRetryCount}/${MAX_API_RETRIES}) — retrying in ${Math.round(backoffMs / 1000)}s… (${msg.slice(0, 80)})`,
          });
          await delay(backoffMs);
          continue;
        }
        const report = makeReport('error', undefined, msg);
        broadcast({ t: 'error', error: `LLM error: ${msg}`, report });
        await cleanup();
        return;
      }

      const parsed = parseLLMResponse(fullResponse);
      if (!parsed) {
        legacyRetries++;
        if (legacyRetries >= MAX_RETRIES) {
          const report = makeReport('error', undefined, 'Could not parse plan from LLM');
          broadcast({ t: 'error', error: 'Could not parse plan from LLM. Try a different model.', report });
          await cleanup();
          return;
        }
        history.push({ role: 'assistant', content: fullResponse });
        history.push({
          role: 'user',
          content: 'Your response was not valid. Reply with exactly: <thought>…</thought><plan>[{...}]</plan>',
        });
        continue;
      }

      legacyRetries = 0;
      assistantThought = parsed.thought;
      plannedSteps = parsed.steps.map((s) => ({ tool: s.tool, args: s.args }));
      history.push({ role: 'assistant', content: fullResponse });
    }

    // ── Anti-hallucination guard (BUG-5 strengthened) ────────────────────────
    // Prevent the model from finishing without doing any real work.
    // Two tiers:
    //   • No tools at all yet → always block (original fix).
    //   • Action task + only read tools used → block until a state-changing
    //     tool (click, type, navigate…) has actually executed.
    const finishOnly =
      plannedSteps.length === 1 && plannedSteps[0].tool === 'finish';
    if (finishOnly) {
      const blockNoWork = successfulToolCalls === 0;
      const blockActionNeeded = isActionTask && actionToolCalls === 0 && successfulToolCalls > 0;
      if (blockNoWork || blockActionNeeded) {
        // CRITICAL: Push tool results for ALL tool_calls in this plan before
        // continuing. The assistant message with tool_calls was already pushed
        // to history (line ~523). If we `continue` without matching tool results,
        // the next API call sees an assistant with tool_calls but no tool messages
        // → HTTP 400 "No tool output found for function call".
        for (const ps of plannedSteps) {
          if (ps.toolCallId) {
            history.push({
              role: 'tool',
              tool_call_id: ps.toolCallId,
              content: blockNoWork
                ? '[BLOCKED] Cannot finish without doing real work first.'
                : '[BLOCKED] Action task requires at least one state-changing tool before finish.',
            });
          }
        }
        history.push({
          role: 'user',
          content: blockNoWork
            ? 'You cannot finish without actually doing work. No real tool has executed yet. Call concrete tools (navigate, click_element, type_element, read_page, scroll) to perform the task — DO NOT fabricate a summary. Only call finish AFTER real actions have executed and produced results.'
            : 'You read the page but did not take any action. If this is an action task (click, fill, navigate), call the appropriate action tools. If this is purely a read task, call finish now with a one-sentence answer.',
        });
        continue;
      }
    }

    // Broadcast the thought + plan to the UI
    if (assistantThought) broadcast({ t: 'thought', content: assistantThought });
    const planSteps: PlanStep[] = plannedSteps.map((s) => ({
      tool: s.tool,
      args: s.args,
      label: stepLabel(s.tool, s.args),
    }));
    broadcast({ t: 'plan', steps: planSteps });

    // ── 3. EXECUTE: run all steps in order, capture results into history ─────
    for (let si = 0; si < plannedSteps.length; si++) {
      if (signal.aborted) {
        const report = makeReport('stopped');
        broadcast({ t: 'finish', summary: 'Task stopped by user.', report });
        await cleanup();
        return;
      }

      const step = plannedSteps[si];
      const stepId = `c${cycle}_s${si}`;
      const callId = step.toolCallId; // present only on the tool-call path

      // Helper to add a result message in whichever format the active path expects.
      // Compresses large tool results (DOM snapshots) to avoid flooding context.
      const pushResult = (text: string): void => {
        const compressed = compressToolResult(step.tool, text);
        if (callId) {
          history.push({ role: 'tool', tool_call_id: callId, content: compressed });
        } else {
          history.push({ role: 'user', content: `Step ${si + 1} "${step.tool}": ${compressed}` });
        }
      };

      // ── finish ──
      if (step.tool === 'finish') {
        // FINISH VALIDATION: Check for visible test failures before declaring success.
        // If tests are failing on the page, block the finish and tell the model to fix them.
        const testFailure = await checkForTestFailures(tabId);
        if (testFailure) {
          const blockMsg = `Tests are still failing — do NOT finish yet. Failure details: ${testFailure}. Read the error output, understand what the correct answer should be, fix your code, and run the tests again.`;
          if (callId) {
            history.push({ role: 'tool', tool_call_id: callId, content: `[BLOCKED] ${blockMsg}` });
          }
          history.push({ role: 'user', content: blockMsg });
          broadcast({ t: 'thought', content: 'Tests are still failing — forcing the agent to fix the code.' });
          continue;
        }

        const finishSummary = (step.args.summary as string) ?? 'Task complete.';

        // ── EVIDENCE-BASED COMPLETION (Phase 3) ──────────────────────────────
        // Before accepting the model's claim of completion, gather evidence
        // from the page and cross-reference with the evidence ledger.
        // Spider is NOT allowed to say "completed" unless evidence supports it.
        const pageEvidence = await gatherPageEvidence(tabId);
        const verdict = canClaimCompleted(taskType, evidence, pageEvidence);

        // If coding task and page shows failures → block finish, force retry
        if (taskType === 'coding' && verdict.status === 'incomplete' && pageEvidence.hasFailureIndicator) {
          const blockMsg = `EVIDENCE CHECK FAILED: ${verdict.reason}. You claimed the task is done, but the page shows failures. Fix the code and verify tests pass before calling finish.`;
          if (callId) {
            history.push({ role: 'tool', tool_call_id: callId, content: `[BLOCKED] ${blockMsg}` });
          }
          history.push({ role: 'user', content: blockMsg });
          broadcast({ t: 'thought', content: `Tests are still failing — Spider must fix before finishing.` });
          continue;
        }

        // Build report with evidence-aware status
        const report = generateFinalReport({
          task,
          finalReason: 'finish',
          summary: finishSummary,
          successfulTools: successfulToolNames,
          failedTools: failedToolNames,
          totalCycles: currentCycle,
          maxCycles,
          elapsedMs: Date.now() - runStartedAt,
        });

        // Override report status based on evidence verdict
        if (verdict.status === 'incomplete') {
          report.status = 'incomplete';
          report.title = 'Task not completed';
          report.summary = `Spider attempted the task but could not confirm completion: ${verdict.reason}`;
          report.suggestedNextStep = 'Retry the task — Spider will try a different approach.';
        }

        // Problem 5 fix: before finish, broadcast a plain-English thought
        const donePrefix = report.status === 'completed' ? 'Done' : 'Attempted';
        broadcast({ t: 'thought', content: `${donePrefix} — ${finishSummary}` });
        broadcast({
          t: 'finish',
          summary: finishSummary,
          results: step.args.results as unknown[] | undefined,
          report,
        });
        await cleanup();
        return;
      }

      // ── ask (sensitive guard) ──
      if (step.tool === 'ask') {
        const question = (step.args.question as string) ?? '';
        if (!SENSITIVE_PATTERN.test(question)) {
          pushResult(
            `BLOCKED: Spider does not ask the user "${question}". ` +
              `Make a sensible choice and call a real tool. ` +
              `ask is reserved for passwords, 2FA, payment confirmation, and permanent-delete confirmation only.`,
          );
          continue;
        }
        broadcast({ t: 'ask', question });
        const answer = await waitForAnswer();
        pushResult(`User answered: ${answer}`);
        continue;
      }

      // ── permission gate for destructive tools ─────────────────────────────
      // Tools in PERMISSION_REQUIRED_TOOLS pause the loop and ask the user
      // before executing. The user can Allow, Deny, or choose "Always allow
      // for this task" (which adds the tool to alwaysAllowedTools for the
      // remainder of this run only — never across runs).
      if (PERMISSION_REQUIRED_TOOLS.has(step.tool) && !alwaysAllowedTools.has(step.tool)) {
        const preview = (() => {
          if (step.tool === 'replace_editor_content') {
            const content = String(step.args.content ?? step.args.code ?? '');
            const lines = content.split('\n').slice(0, 6).join('\n');
            return lines.length < content.length ? lines + '\n…' : lines;
          }
          return '';
        })();
        const question =
          `ALLOW_DENY: Spider wants to replace all content in the editor with:\n\n${preview}`;
        broadcast({ t: 'ask', question });
        const answer = await waitForAnswer();
        if (answer === 'deny') {
          pushResult('User denied permission — content was not changed.');
          continue;
        }
        if (answer === 'always_allow') {
          alwaysAllowedTools.add(step.tool);
          // fall through → execute
        }
        // 'allow' or 'always_allow' → execute the tool normally below
      }

      // ── Screen map freshness gate (Item 1 fix) ──────────────────────────────
      // If the map is stale AND this step needs element indices, auto-refresh
      // BEFORE executing. This prevents clicking on old/wrong positions after
      // scroll, navigate, or any other DOM-changing action.
      if (MAP_NEEDING_TOOLS.has(step.tool) && !screenMap.fresh) {
        broadcast({
          t: 'thought',
          content: `The page moved after "${screenMap.staleReason}" — rebuilding the button map before clicking…`,
        });
        try {
          await getPageSnapshot(tabId);
          screenMap = { fresh: true, staleReason: null, snapshotId: `snap_c${cycle}_s${si}_refresh` };
        } catch { /* non-fatal — execute will handle element-not-found gracefully */ }
      }

      // ── Sensitive tool permission gate (Item 6) ──────────────────────────────
      // Ask the user ONCE before running scripts or accessing private data.
      // After first grant, add to alwaysAllowedTools so the task can continue
      // without repeated prompts.
      if (SENSITIVE_TOOLS.has(step.tool) && !alwaysAllowedTools.has(step.tool)) {
        const expr = String(step.args.expression ?? step.args.script ?? '').slice(0, 200);
        const question =
          `ALLOW_DENY: Spider wants to run a script on this page.\n\n` +
          `Tool: ${step.tool}\n` +
          (expr ? `Script preview:\n${expr}\n\n` : '') +
          `Scripts can read page data, storage, and cookies. Allow for this task?`;
        broadcast({ t: 'ask', question });
        const answer = await waitForAnswer();
        if (answer === 'deny') {
          pushResult('User denied permission to run script — this step was skipped.');
          continue;
        }
        // Grant: auto-add so we don't ask again in this task
        alwaysAllowedTools.add(step.tool);
      }

      // ── Risk classification (Trust Spine) ─────────────────────────────────
      // Classify every tool call before execution. High-risk actions require
      // explicit user permission. The tier is attached to step broadcasts so
      // the UI can show risk-appropriate styling.
      const riskTier = classifyRisk(step.tool, step.args, task);

      if (riskTier === 'high') {
        const reason = riskExplanation(step.tool, step.args, riskTier);
        broadcast({
          t: 'ask',
          question: `HIGH_RISK: Spider wants to perform a potentially sensitive action.\n\n` +
            `Action: ${stepThought(step.tool, step.args)}\n` +
            `Risk: ${reason}\n\n` +
            `Allow this action?`,
        });
        const answer = await waitForAnswer();
        if (answer === 'deny' || answer === 'denied' || signal.aborted) {
          pushResult('User denied high-risk action — step skipped.');
          continue;
        }
      }

      // ── regular tool ──
      // Problem 1 fix: broadcast a plain-English thought BEFORE every tool so
      // the user sees what Spider is about to do in human language, not tool names.
      broadcast({ t: 'thought', content: stepThought(step.tool, step.args) });
      broadcast({ t: 'tool_start', stepId, tool: step.tool, args: step.args, riskTier });
      const started = Date.now();

      // Per-step timeout — protects against waitFor loops or stuck selectors
      let result: Awaited<ReturnType<typeof routeTool>>;
      try {
        result = await withTimeout(
          routeTool(step.tool, step.args, tabId),
          PER_STEP_TIMEOUT_MS,
          `tool ${step.tool}`,
        );
      } catch (e) {
        result = {
          ok: false,
          error: e instanceof Error
            ? `${e.message} — the step took too long. Refine the task or check the page.`
            : 'Step timeout',
        };
      }
      const durationMs = Date.now() - started;

      // tool_end broadcast moved below verification for trust spine enrichment

      // ── Auto-read errors after code edits ─────────────────────────────────
      // After editing code, Spider needs to know immediately if errors appeared.
      // Instead of relying on the LLM to call read_errors, we auto-read and
      // append diagnostics to the tool result so the LLM always sees them.
      if (result.ok && CODE_EDIT_TOOLS.has(step.tool) && hasCdpBridge && bridge.attached) {
        try {
          // Brief delay for editor to process the change and update diagnostics
          await delay(300);
          const errResult = await cdpReadErrors(bridge);
          if (errResult.ok && errResult.result && errResult.result !== 'No errors detected on the page.'
              && errResult.result !== 'No errors found on page.') {
            // Append errors to the tool result so the LLM sees them in the same turn
            result = {
              ok: true,
              result: `${result.result}\n\n--- AUTO-CHECK: Errors detected after edit ---\n${errResult.result}\n--- Fix these errors before finishing. ---`,
            };
          } else {
            result = {
              ok: true,
              result: `${result.result}\n\n✓ No errors detected after edit.`,
            };
          }
        } catch { /* non-blocking — don't fail the edit because error-read failed */ }
      }

      // ── Post-step visual feedback ──────────────────────────────────────────
      // After every state-changing action, take a screenshot and:
      //   1. Broadcast it so the Live Browser View updates in real time.
      //   2. For vision-capable models: push it into history so the LLM can
      //      verify the outcome and detect errors when re-planning next cycle.
      //
      // We skip this for read_page / waitFor / finish since they don't mutate
      // visible page state — the existing OBSERVE screenshot already covers them.
      // navigate/navigate_back have their own post-load handling below.
      const isScreenshotTool = SCREENSHOT_AFTER_TOOLS.has(step.tool);
      const isNavigateTool   = step.tool === 'navigate' || step.tool === 'navigate_back';
      if (isScreenshotTool && !isNavigateTool && hasCdpBridge && bridge.attached) {
        try {
          // Short settle delay — let CSS transitions / React re-renders finish
          await delay(150);
          const postSS = await cdpScreenshot(bridge);
          if (postSS.ok && postSS.result) {
            // Always broadcast so live view shows current state
            broadcast({ t: 'screenshot', data: postSS.result });
            // For vision-capable models, add to history so the LLM sees what
            // the page looks like AFTER this step. This is used on the NEXT
            // planning cycle and helps Spider detect mid-plan failures.
            if (isVisionCapable(settings.model)) {
              const b64 = postSS.result.replace('data:image/jpeg;base64,', '');
              history.push({
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `[After ${step.tool}] Screenshot of current page state:`,
                  },
                  {
                    type: 'image_url',
                    image_url: { url: `data:image/jpeg;base64,${b64}` },
                  },
                ],
              });
            }
          }
        } catch { /* screenshots are non-blocking — never fail a step for this */ }
      }

      if (!result.ok) {
        // Problem 1 & 5 fix: broadcast a plain-English explanation of what went wrong
        // so the user sees a human-readable failure reason, not raw error text.
        const failedAction = stepThought(step.tool, step.args).replace(/…$/, '');
        const failReason = (result.error ?? 'Unknown error').slice(0, 100);
        broadcast({
          t: 'thought',
          content: `"${failedAction}" didn't work — ${failReason}. The page may have moved. Refreshing the element map and trying a different approach…`,
        });

        // On failure: take a screenshot so the LLM sees what the page looks
        // like at the point of failure (helps re-planning choose a better path)
        if (hasCdpBridge && bridge.attached && isVisionCapable(settings.model)) {
          try {
            await delay(100);
            const failSS = await cdpScreenshot(bridge);
            if (failSS.ok && failSS.result) {
              broadcast({ t: 'screenshot', data: failSS.result });
              const b64 = failSS.result.replace('data:image/jpeg;base64,', '');
              history.push({
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `[Step failed: ${step.tool}] Screenshot at point of failure:`,
                  },
                  {
                    type: 'image_url',
                    image_url: { url: `data:image/jpeg;base64,${b64}` },
                  },
                ],
              });
            }
          } catch { /* non-blocking */ }
        }
        failedToolNames.push(step.tool);
        // Emit tool_end with failure verification for the UI trust spine
        broadcast({
          t: 'tool_end', stepId,
          ok: false,
          error: result.error,
          durationMs,
          verification: 'failed' as VerificationStatus,
          evidenceNote: (result.error ?? 'Tool execution failed.').slice(0, 120),
          riskTier,
        });
        pushResult(`ERROR: ${result.error}. Page may have changed — try read_page before retrying.`);
        // For the tool-call path, push ANY remaining tool_call results as
        // skipped so the conversation stays balanced for the next cycle.
        for (let j = si + 1; j < plannedSteps.length; j++) {
          const skipCallId = plannedSteps[j].toolCallId;
          if (skipCallId) {
            history.push({
              role: 'tool',
              tool_call_id: skipCallId,
              content: 'Skipped: previous step failed.',
            });
          }
        }
        break; // re-plan in next cycle
      }

      pushResult(result.result ?? 'ok');
      successfulToolCalls++;
      successfulToolNames.push(step.tool);
      // BUG-5: track state-changing tools separately for action task guard
      if (ACTION_TOOLS.has(step.tool)) actionToolCalls++;
      // Evidence ledger: record what proof this tool provides
      updateEvidence(evidence, step.tool, step.args, result.result ?? '');

      // Step verification: did this step achieve its intended outcome?
      const vResult = verifyStep({
        toolName: step.tool,
        args: step.args,
        toolOk: true,
        toolResult: result.result ?? '',
      });
      verificationCounters[vResult.status === 'verified' ? 'verified' : vResult.status === 'failed' ? 'failed' : 'uncertain']++;

      // Broadcast verification result so the UI can show step-level trust info
      broadcast({
        t: 'tool_end', stepId,
        ok: result.ok,
        result: result.result,
        error: result.error,
        durationMs,
        verification: vResult.status,
        evidenceNote: vResult.evidenceNote,
        riskTier,
      } as AgentEvent);

      // ── Screen map staleness update ───────────────────────────────────────────
      // After DOM-changing tools, mark the map STALE so the next index-based step
      // automatically refreshes before executing (see the freshness gate above).
      // We no longer eagerly re-read after scroll — instead we wait until the next
      // index-based step needs it, which avoids redundant reads for plan segments
      // like [scroll, scroll, click] where only one refresh is needed.
      if (result.ok && MAP_STALING_TOOLS.has(step.tool)) {
        screenMap = { fresh: false, staleReason: step.tool, snapshotId: screenMap.snapshotId };
        // For non-navigate staling (scroll), broadcast a heads-up thought
        if (step.tool === 'scroll' || step.tool === 'browser_scroll') {
          broadcast({ t: 'thought', content: 'Page scrolled — will refresh element map before next click.' });
        }
      }

      // Loop detection: track the last 3 executed (tool + serialised-args) pairs.
      // If the same action appears 3× in a row the agent is stuck — inject a hint.
      const actionKey = `${step.tool}:${JSON.stringify(step.args)}`;
      recentActions.push(actionKey);
      if (recentActions.length > 3) recentActions.shift();
      if (
        recentActions.length === 3 &&
        recentActions[0] === recentActions[1] &&
        recentActions[1] === recentActions[2]
      ) {
        recentActions.length = 0; // reset so the hint fires once per loop
        history.push({
          role: 'user',
          content:
            `You have repeated the same action ("${step.tool}") three times in a row without progress. ` +
            `This means the current approach is not working. Stop repeating it and try a DIFFERENT strategy: ` +
            `scroll to find the element, use read_page to re-examine the page structure, or try a different selector/index.`,
        });
      }

      // After navigate: wait for load + re-enable CDP domains.
      if (step.tool === 'navigate' || step.tool === 'navigate_back') {
        broadcast({ t: 'thought', content: 'Waiting for page to load…' });
        await waitForTabLoad(tabId, 12000);
        await bridge.reEnable();

        // H-4 fix: cross-origin navigation invalidates the CDP session — Chrome may
        // spin up a new renderer process and the old bridge becomes a zombie.
        // Verify the bridge is alive with a trivial evaluate; if it throws, re-attach.
        try {
          await bridge.send('Runtime.evaluate', { expression: '1', returnByValue: true });
        } catch {
          broadcast({ t: 'thought', content: 'CDP session lost after navigation — reconnecting…' });
          try {
            await bridge.detach();
            await bridge.attach(tabId);
            await bridge.reEnable();
            setSessionBridge(bridge);
            hasCdpBridge = bridge.attached;
          } catch {
            hasCdpBridge = false; // fall back to content-script path for this cycle
            broadcast({ t: 'thought', content: 'CDP reconnect failed — using fallback mode for this cycle.' });
          }
        }

        // BUG-6 / Dual-brain: page load just settled — start prefetching the NEW
        // page's snapshot now so the next cycle's OBSERVE phase is instant.
        // We skip this if the last plan step was navigate (handled here) because
        // the old prefetch-at-plan-end logic already skips navigate correctly.
        if (!signal.aborted) {
          prefetchSnapshot = getPageSnapshot(tabId).catch(() => null) as Promise<{ text: string }>;
        }
      }

      // Inter-step pacing: short enough that batched plans feel instant,
      // long enough that the visual ring/cursor can be seen jumping to the
      // next target instead of teleporting silently.
      await delay(50);

      // Dual-brain: start prefetching the NEXT cycle's snapshot as soon as
      // the last step in this plan finishes executing. This runs in the
      // background so the next planning cycle's OBSERVE phase is instant.
      // Only start if: last step in plan, not a navigate (page still settling),
      // and not about to finish (no point prefetching if we're done).
      if (
        si === plannedSteps.length - 1 &&
        step.tool !== 'navigate' &&
        step.tool !== 'navigate_back' &&
        !signal.aborted
      ) {
        prefetchSnapshot = getPageSnapshot(tabId).catch(() => null) as Promise<{ text: string }>;
      }
    }
  }

  // ── End of batch: check if task is done or user wants to continue ─────────────
  // After exhausting this batch of maxCycles cycles without a finish/error/stop,
  // check the page for completion evidence. If the task is still incomplete, pause
  // and let the user decide: Continue (grant another 12 cycles) or Stop.
  // This is repeatable — the user can press Continue as many times as needed for
  // very long tasks.

    // If the user explicitly stopped (signal.aborted), exit immediately —
    // no point showing the continue prompt.
    if (signal.aborted) {
      stoppedByUser = true;
      keepRunning = false;
      break;
    }

    // If we reach here, the model used all cycles WITHOUT calling finish.
    // That means the task is definitionally incomplete.
    //
    // IMPORTANT: we do NOT check globalTimeout here. The timeout guard inside
    // the for-loop (line ~953) prevents new cycles from starting when time is
    // up, but once all cycles in the batch have finished we ALWAYS show the
    // continue prompt. The user should decide whether to keep going — not an
    // arbitrary timer. Without this, the 180s timeout almost always fires
    // before the continue prompt because 12 cycles × ~15s ≈ 180s.

    totalBatches++;

    if (!autoMode) {
      // Reset the global timeout — user interaction pauses the clock.
      // When the user clicks Continue, a fresh timeout starts for the next batch.
      runStartedAt = Date.now();

      broadcast({
        t: 'ask',
        // FIX #5: use currentCycle (total cycles used) consistently in both
        // the prefix fields AND the human-readable reason text.
        question: `MAX_CYCLES_PAUSE:${maxCycles}:${currentCycle}:Used ${currentCycle} planning cycles without completing the task. The agent ran out of steps.`,
      });
      const userChoice = await waitForAnswer();

      // FIX #3: treat 'denied' (global Stop button during pause) the same as
      // 'stop'. The background resolves waitForAnswer with 'denied' when the
      // user presses Stop while the agent is paused at the continue prompt.
      if (userChoice === 'stop' || userChoice === 'denied' || signal.aborted) {
        stoppedByUser = true;
        keepRunning = false;
        break;
      }
      if (userChoice === 'auto') {
        // "Keep going until done" — disable prompts for all future batches
        autoMode = true;
      }
      // 'continue' or 'auto' → fall through to advance cycleStart
    } else {
      // FIX #2: hard cap on auto-mode batches to prevent unbounded API spend.
      // 10 batches × 12 cycles = 120 total cycles maximum.
      if (totalBatches >= MAX_AUTO_BATCHES) {
        broadcast({
          t: 'thought',
          content: `Auto-mode safety limit reached (${totalBatches} batches, ${currentCycle} total cycles). Stopping.`,
        });
        keepRunning = false;
        break;
      }
      // Auto mode: reset the timeout for the next batch and keep going
      runStartedAt = Date.now();
      broadcast({
        t: 'thought',
        content: `Auto-continuing — starting cycle batch ${totalBatches + 1}… (${currentCycle} cycles used, limit ${MAX_AUTO_BATCHES * maxCycles})`,
      });
    }

    // FIX #4: Advance cycleStart but keep step counter relative to the current
    // batch so the progress bar always shows 1/12 → 12/12, not 13/24 → 24/24.
    // The `step` event at line ~965 uses `max: batchEnd` — by resetting
    // cycleStart to 1 each batch, the bar stays 1–12 every time.
    // NOTE: we keep currentCycle as the absolute counter for reporting,
    // but the for-loop uses cycleStart/batchEnd for its range.
    cycleStart = batchEnd + 1;
    if (!autoMode) {
      broadcast({
        t: 'thought',
        content: `User granted ${maxCycles} more planning cycles — continuing (${currentCycle} total cycles used so far)…`,
      });
    }
    // Push a reminder into history so the model knows where we are
    history.push({
      role: 'user',
      content: `CONTINUATION: You used ${currentCycle} planning cycles and did not call finish. ` +
        `You have been granted ${maxCycles} more cycles to complete the task. ` +
        `• Read the current page state to understand where you are.\n` +
        `• Focus on what's still missing — avoid repeating actions that already failed.\n` +
        `• Call finish ONLY when you have visible proof of success on the page.`,
    });

  } // end while (keepRunning)

  // ── Final fallback: loop exited ─────────────────────────────────────────────
  // FIX #1: distinguish "user chose to stop" from "genuinely ran out of cycles".
  // When the user clicked "Stop here" or the global Stop button, emit a clean
  // finish event — NOT a scary red error about max cycles.
  if (stoppedByUser) {
    const report = makeReport('stopped');
    broadcast({ t: 'finish', summary: 'Task stopped by user.', report });
  } else {
    // Genuinely ran out of cycles (autoMode hit MAX_AUTO_BATCHES cap)
    const maxCyclesReport = makeReport('max_cycles');
    broadcast({
      t: 'error',
      error: `Reached maximum planning cycles (${currentCycle}). ${maxCyclesReport.summary}`,
      report: maxCyclesReport,
    });
  }
  await cleanup();
}

// ── Helpers for the tool-call path ─────────────────────────────────────────────

/**
 * System prompt for the tool-calling path. The schema descriptions are doing
 * most of the per-tool work, so this prompt just covers high-level strategy.
 */
function buildToolCallingSystemPrompt(task: string, activePlaybook?: Playbook | null): string {
  const base = `You are Spider, a silent browser automation tool. You drive a real Chrome tab on the user's behalf.

## Task
${task}

## Hard rules — read these every turn
1. **NO PROSE.** Do not write thoughts, explanations, or descriptions in the response content. Only call tools. The user does NOT want to read your reasoning.
2. **ACT, do not analyze.** Call concrete tools immediately: navigate, click_element, type_element, read_page, scroll. Do NOT describe what you see.
3. **URL in task → navigate FIRST.** If the task mentions a URL and you are not on it, your first tool call must be navigate to that URL.
4. **NEVER finish on turn 1.** A finish on turn 1 means you fabricated success without doing the work. Do real work first.
5. **NEVER answer from training knowledge.** If asked "what is X" about a page, call read_page first, then finish using ONLY what the page actually contained.
6. **finish summary = clear, complete, plain-English answer** for the user. Write 1–3 sentences that tell a non-technical person exactly what happened. Rules:
   - State WHAT was done and WHAT the outcome was.
   - If the task was a question ("what is X", "find Y", "tell me Z"), answer the question directly with the actual information found on the page — do NOT just say "I read the page".
   - If the task was an action ("click", "fill", "navigate"), confirm what was done and what the page showed as a result.
   - Include specific details: names, values, URLs, results, counts — whatever is relevant to the user's task.
   - Bad: "Executed replace_editor_content with function body." / "Navigated and clicked." / "Task complete."
   - Good (action): "Clicked the Submit button on the login form. The page confirmed login was successful and redirected to the dashboard."
   - Good (question): "The page shows that the product costs $29.99 and is currently in stock with 3 units available."
   - Good (coding): "Wrote the vowel sum function and submitted it. All 7 tests passed with a score of 100%."
7. **ask is forbidden** except for passwords, 2FA codes, payments, permanent deletes. Do not ask the user "what do you want to do" — figure it out from the task and act.

## How elements work
Each turn you receive a list of interactive elements with bracketed [index] numbers and (vision models) a screenshot with matching badges. Use click_element / type_element with the index. After any page change OR scroll, call read_page so indices refresh — scrolling shifts element positions and the old indices are stale.

## Parallel tool calls
For a form, emit all type_element calls plus the submit click_element in ONE response. Don't waste turns.

## Multi-tab page awareness (CRITICAL for coding tasks)
Coding challenge sites (Edabit, LeetCode, HackerRank, Codewars, etc.) separate the problem from the editor using tabs or panels. You MUST follow this order — no exceptions:

**Step 1 — Discover the page structure FIRST.**
Call read_page to get all visible tabs, panels, and navigation elements before doing anything else.

**Step 2 — If you see an "Instructions", "Problem", "Description", "Question", "Task", "Challenge", or "Prompt" tab:**
Click it immediately. Then call read_screen_text (no selector needed, reads the visible text) to extract the full problem statement, including: what the function should do, its inputs, its outputs, examples, edge cases, and any constraints. Read EVERYTHING on this tab.

**Step 3 — Only after fully understanding the problem:**
Navigate to the "Code", "Editor", "Solution", "Answer", "My Solution", or "Write" tab. Then call read_screen_text to read what code already exists in the editor. Now write or fix the solution based on the problem you just read.

**Step 4 — Never skip step 2.** Writing code without reading the problem is the #1 cause of wrong answers. Even if you think you know what the task is from the task text, the page's instructions tab always has the precise requirements, examples, and test cases.

## Code editing workflow (CRITICAL)
When asked to write, fix, or edit code:
1. First complete the "Multi-tab page awareness" steps above if tabs are present.
2. Call **read_screen_text** to read the current code in the editor.
3. Decide the scope of changes:
   - **Small fix (1-10 lines):** Use **edit_editor_lines** — it replaces/inserts/deletes specific lines without touching the rest. Example: fix an error on line 5 → edit_editor_lines(start_line=5, end_line=5, new_text="corrected line").
   - **Full rewrite (most lines change):** Use **replace_editor_content** — replaces the entire file.
   - **NEVER** use type_element for code editing — it types ON TOP of existing content.
4. After editing, errors are auto-checked and appended to the tool result. Read them.
5. If errors remain, call edit_editor_lines again targeting the specific broken lines.
6. Repeat until the auto-check says "No errors detected".
7. Do NOT call finish until the code compiles/runs clean.

## Error reading workflow
- After clicking "Run", "Submit", "Execute", or pressing Enter in a REPL: call **read_errors**.
- If output panels appear (LeetCode result, terminal output, test results): call **read_screen_text** to read them.
- Use read_screen_text with a selector if you need only a specific panel (e.g. selector: ".console-output").
- After every code edit (edit_editor_lines / replace_editor_content), errors are auto-appended — read them.

## Completion check (CRITICAL — do this before EVERY finish call)
**Action is NOT completion. Proof IS completion.**

Before calling finish, verify ALL of the following:
1. What was the user trying to accomplish?
2. What EVIDENCE on the page proves the task is done?
   - For coding: "All tests passed", "Accepted", "Correct", green checkmarks
   - For forms: "Thank you", "Submitted", confirmation page, success message
   - For navigation: the target page loaded with expected content
3. Did the page CONFIRM success with visible text? If not, do NOT claim completed.
4. Did any tool fail after the last successful action?
5. For coding tasks: did I (a) read the instructions, (b) write code, (c) run tests, AND (d) see tests pass?
6. If success is NOT proven, say so honestly: "attempted but could not confirm success"

Your finish summary must be TRUTHFUL:
- Say "completed" ONLY when you have visual evidence of success ON THE PAGE.
- Say "attempted but could not confirm" when no success indicator is visible.
- Say what you actually did, not what you wish happened.
- NEVER claim "all tests passed" unless you literally see those words on the page.
- NEVER hide failures — the user needs to know what happened.

Spider's principle: "I did the work" is not the same as "the work succeeded." Only report success when the page proves it.`;

  // ── Playbook injection ──────────────────────────────────────────────────────
  // Append the playbook's strategy, recovery rules, and (for coding tasks) an
  // algorithmic reference so the model has stronger problem-solving ability.
  const parts = [base];
  if (activePlaybook) {
    if (activePlaybook.promptAddendum) parts.push(activePlaybook.promptAddendum);
    if (activePlaybook.recoveryRules) parts.push(activePlaybook.recoveryRules);
    if (activePlaybook.id === 'coding_challenge') parts.push(CODING_BRAIN_BOOST);
  }

  return parts.join('\n\n');
}

/** Convert a ToolMessage content into plain text for the legacy stream path. */
function flattenContent(m: ToolMessage): string {
  if (m.role === 'tool') return String(m.content ?? '');
  if (m.role === 'assistant') {
    const parts: string[] = [];
    if (m.content) parts.push(m.content);
    if (m.tool_calls) {
      for (const tc of m.tool_calls) {
        parts.push(`<tool>${JSON.stringify({ tool: tc.function.name, ...safeParse(tc.function.arguments) })}</tool>`);
      }
    }
    return parts.join('\n');
  }
  // user/system
  const c = (m as { content: unknown }).content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.filter((p) => p && (p as { type: string }).type === 'text')
            .map((p) => (p as { text: string }).text)
            .join('\n');
  }
  return '';
}

function safeParse(s: string): Record<string, unknown> {
  try { return JSON.parse(s) as Record<string, unknown>; }
  catch { return {}; }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// compressToolResult is now imported from safeLLMClient.ts

async function waitForTabLoad(tabId: number, timeout = 8000): Promise<void> {
  // BUG-2 fix: the old implementation checked tab.status BEFORE adding the listener.
  // After chrome.tabs.update(), the tab briefly shows the OLD page with status:'complete'.
  // The old code saw that, returned immediately, and the next snapshot ran on the old page.
  //
  // Correct pattern: add the onUpdated listener FIRST (zero-gap), then check current
  // status as a backstop. If the page is already complete AND its loading flag is false,
  // we can resolve — but we can't safely detect "complete on NEW page vs complete on OLD
  // page" without the URL, so we always let the listener handle real navigation events
  // and only use the backstop check after a minimum settling delay.
  return new Promise((resolve) => {
    let settled = false;
    function done() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      // 80ms micro-yield so the renderer has flushed the initial paint
      setTimeout(resolve, 80);
    }

    const timer = setTimeout(() => done(), timeout);

    function listener(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id === tabId && info.status === 'complete') done();
    }
    // Attach listener BEFORE any async work — closes the race window
    chrome.tabs.onUpdated.addListener(listener);

    // Backstop: if the tab is already in a 'complete' loading state (checked after
    // the listener is attached so we can't miss the event), resolve after a brief
    // delay to let any in-flight JS settle. We only do this if the tab reports
    // 'complete' AND it's been at least one tick since tabs.update() was called.
    // Backstop: check after 150ms — by then Chrome has flipped old-page 'complete'
    // to 'loading' for the new navigation, so a second check is meaningful.
    setTimeout(() => {
      if (!settled) {
        chrome.tabs.get(tabId).then((t) => {
          if (!settled && t?.status === 'complete') done();
        }).catch(() => {});
      }
    }, 150);
  });
}
