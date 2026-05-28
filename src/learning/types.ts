// learning/types.ts
// Core types for Spider's learning & trace system.
//
// A Trace records everything that happened during one automation run.
// A Reward scores how well the run went.
// A Policy is a set of rules Spider applies before/during runs.

// ── Trace Events ─────────────────────────────────────────────────────────────
// Each significant moment during a run emits a TraceEvent. Together they form
// the full timeline of an automation run, usable for offline learning and
// online training via Agent Lightning.

export type TraceEventType =
  | 'task_started'
  | 'snapshot_created'
  | 'plan_generated'
  | 'tool_started'
  | 'tool_ended'
  | 'screen_map_stale'
  | 'screen_map_refreshed'
  | 'permission_asked'
  | 'permission_answered'
  | 'failure'
  | 'user_stopped'
  | 'task_finished';

export interface TraceEvent {
  type: TraceEventType;
  ts: number;                                 // Date.now()
  data: Record<string, unknown>;              // type-specific payload
}

// ── Tool Call Record ─────────────────────────────────────────────────────────

export interface ToolCallRecord {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  result?: string;                            // truncated to 500 chars
  error?: string;
  durationMs: number;
  screenMapFresh: boolean;                    // was the map fresh when this tool ran?
  cycle: number;
  stepIndex: number;
}

// ── Plan Record ──────────────────────────────────────────────────────────────

export interface PlanRecord {
  cycle: number;
  thought: string;
  stepCount: number;
  tools: string[];                            // tool names in order
}

// ── Failure Record ───────────────────────────────────────────────────────────

export type FailureCategory =
  | 'stale_screen_map'       // clicked/typed on outdated element position
  | 'element_not_found'      // element [N] doesn't exist in DOM
  | 'element_moved'          // live rect lookup returned null
  | 'timeout'                // tool or planning timed out
  | 'api_error'              // LLM API returned 4xx/5xx
  | 'repeated_action'        // same action 3x in a row (loop detection)
  | 'permission_denied'      // user denied a sensitive/dangerous tool
  | 'test_failure'           // code tests still failing on finish attempt
  | 'user_stopped'           // user manually stopped the run
  | 'unknown';

export interface FailureRecord {
  category: FailureCategory;
  tool?: string;
  message: string;
  cycle: number;
  stepIndex: number;
}

// ── Run Trace ────────────────────────────────────────────────────────────────
// The complete record of a single automation run. Stored locally; optionally
// sanitized and uploaded for online training.

export interface RunTrace {
  /** Unique trace id — matches the automateStore runId. */
  traceId: string;
  runId: string;
  /** The user's task text. */
  task: string;
  /** Page URL at task start (hostname only in sanitized mode). */
  url: string;
  /** LLM model used for this run. */
  model: string;
  /** Provider id (openrouter, anthropic, etc). */
  provider: string;
  /** Total cycles used. */
  cycles: number;

  /** Timeline of all events. */
  events: TraceEvent[];
  /** All plans the LLM generated. */
  plans: PlanRecord[];
  /** All tool calls executed. */
  toolCalls: ToolCallRecord[];
  /** All failures encountered. */
  failures: FailureRecord[];

  /** Final status of the run. */
  finalStatus: 'completed' | 'incomplete' | 'error' | 'stopped' | 'timeout';
  /** The finish summary (if completed). */
  finishSummary?: string;

  /** Reward score computed after the run. */
  reward?: number;
  /** Breakdown of how the reward was calculated. */
  rewardBreakdown?: RewardBreakdown;

  /** Timestamps. */
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
}

// ── Reward ───────────────────────────────────────────────────────────────────

export interface RewardBreakdown {
  base: number;                               // +1 completed, 0 error, -0.7 stopped
  bonuses: Array<{ reason: string; value: number }>;
  penalties: Array<{ reason: string; value: number }>;
  total: number;
}

// ── Policy ───────────────────────────────────────────────────────────────────
// A policy is a set of rules that modify Spider's behavior. Policies can come
// from offline learning (local heuristics) or online training (Agent Lightning).

export interface ToolRule {
  /** Unique rule id, e.g. "after_scroll_refresh_screen_map". */
  id: string;
  /** Human-readable description shown in settings. */
  description: string;
  /** When this rule was learned or received. */
  learnedAt: number;
  /** Source: offline heuristic or online Agent Lightning. */
  source: 'offline' | 'online';
  /** Whether the user has enabled this rule (default true). */
  enabled: boolean;
}

export interface PolicyBundle {
  /** Monotonic version string, e.g. "2026-05-22.1". */
  version: string;
  /** When this bundle was created. */
  createdAt: number;
  /** Source of this bundle. */
  source: 'offline' | 'online';
  /** Active tool rules. */
  toolRules: ToolRule[];
  /** Prompt patches — appended to the system prompt. */
  promptPatches: string[];
  /** Override tool descriptions (keyed by tool name). */
  toolDescriptions: Record<string, string>;
  /** Custom reward weights (keyed by category or bonus name). */
  rewardWeights: Record<string, number>;
}

// ── Learning Settings ────────────────────────────────────────────────────────

export type LearningMode = 'off' | 'offline' | 'online';

export interface LearningSettings {
  mode: LearningMode;
  /** Max traces stored locally before oldest are evicted. */
  maxLocalTraces: number;
  /** Whether to include screenshots in traces (increases storage). */
  includeScreenshots: boolean;
  /** Domains to never trace (privacy). */
  excludedDomains: string[];
}

export const DEFAULT_LEARNING_SETTINGS: LearningSettings = {
  mode: 'offline',
  maxLocalTraces: 200,
  includeScreenshots: false,
  excludedDomains: [],
};
