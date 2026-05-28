// learning/offlineLearner.ts
// Offline learner — analyzes stored traces and produces local rules.
//
// This runs entirely inside the extension, no server needed.
// It looks at recent failure patterns and upserts rules into the
// policyStore that modify Spider's behavior on future runs.
//
// Example lessons:
//   "After scrolling, force read_page before clicking"
//   "Never click using stale coordinates"
//   "If click_element fails with 'moved', refresh map and retry"

import type { RunTrace, FailureCategory, ToolRule } from './types';
import { traceStore } from './traceStore';
import { policyStore } from './policyStore';
import { scoreRun, rewardSummary } from './reward';

// ── Rule templates ──────────────────────────────────────────────────────────
// Each template maps a failure pattern to a rule that prevents it.

interface RuleTemplate {
  /** Rule id (must be unique across all templates). */
  ruleId: string;
  /** Human-readable description for settings UI. */
  description: string;
  /** Which failure categories trigger this rule. */
  triggerCategories: FailureCategory[];
  /** Minimum occurrences across recent traces before the rule fires. */
  minOccurrences: number;
  /** Optional: only trigger if a specific tool was involved. */
  triggerTool?: string;
}

const RULE_TEMPLATES: RuleTemplate[] = [
  {
    ruleId: 'after_scroll_refresh_screen_map',
    description: 'After scrolling, refresh the element map before clicking.',
    triggerCategories: ['stale_screen_map', 'element_moved'],
    minOccurrences: 2,
  },
  {
    ruleId: 'never_click_stale_rect',
    description: 'Never click using stored coordinates — always use live DOM lookup.',
    triggerCategories: ['element_moved'],
    minOccurrences: 1,
  },
  {
    ruleId: 'retry_with_fresh_map_on_not_found',
    description: 'If an element is not found, refresh the screen map and retry.',
    triggerCategories: ['element_not_found'],
    minOccurrences: 2,
  },
  {
    ruleId: 'avoid_repeated_actions',
    description: 'Detect and break out of repeated action loops.',
    triggerCategories: ['repeated_action'],
    minOccurrences: 1,
  },
  {
    ruleId: 'require_permission_for_scripts',
    description: 'Ask permission before running page scripts (evaluate).',
    triggerCategories: ['permission_denied'],
    minOccurrences: 1,
    triggerTool: 'evaluate',
  },
  {
    ruleId: 'reduce_cycles_for_simple_tasks',
    description: 'Simple tasks should complete in fewer cycles — plan more carefully.',
    triggerCategories: ['timeout'],
    minOccurrences: 3,
  },
  {
    ruleId: 'prefer_dropdown_click_over_select',
    description: 'For dropdowns, try clicking the option directly if select_option fails.',
    triggerCategories: ['element_not_found'],
    minOccurrences: 2,
    triggerTool: 'select_option',
  },
];

// ── Public API ───────────────────────────────────────────────────────────────

export const offlineLearner = {
  /**
   * Analyze recent traces and learn new rules.
   * Call this after a run finishes (in background, non-blocking).
   *
   * Returns the list of newly learned or reinforced rules.
   */
  async learn(recentCount: number = 20): Promise<ToolRule[]> {
    const settings = await traceStore.getSettings();
    if (settings.mode === 'off') return [];

    const traces = await traceStore.getRecentTraces(recentCount);
    if (traces.length === 0) return [];

    const learned: ToolRule[] = [];

    // Count failure categories across all recent traces
    const categoryCounts = new Map<FailureCategory, number>();
    const categoryToolCounts = new Map<string, number>(); // "category:tool" → count

    for (const trace of traces) {
      for (const failure of trace.failures) {
        categoryCounts.set(
          failure.category,
          (categoryCounts.get(failure.category) ?? 0) + 1,
        );
        if (failure.tool) {
          const key = `${failure.category}:${failure.tool}`;
          categoryToolCounts.set(key, (categoryToolCounts.get(key) ?? 0) + 1);
        }
      }
    }

    // Check each rule template against failure counts
    for (const template of RULE_TEMPLATES) {
      const totalCount = template.triggerCategories.reduce(
        (sum, cat) => sum + (categoryCounts.get(cat) ?? 0),
        0,
      );

      // If a specific tool is required, check tool-specific count
      if (template.triggerTool) {
        const toolCount = template.triggerCategories.reduce((sum, cat) => {
          const key = `${cat}:${template.triggerTool}`;
          return sum + (categoryToolCounts.get(key) ?? 0);
        }, 0);
        if (toolCount < template.minOccurrences) continue;
      } else if (totalCount < template.minOccurrences) {
        continue;
      }

      // This rule should be active — upsert it
      const rule: ToolRule = {
        id: template.ruleId,
        description: template.description,
        learnedAt: Date.now(),
        source: 'offline',
        enabled: true,
      };

      await policyStore.upsertRule(rule);
      learned.push(rule);
    }

    // ── Prompt patches from patterns ──────────────────────────────────────────
    // If we see consistent stale-map failures, add a prompt patch reminding
    // the agent to refresh after scroll.
    const staleCount = categoryCounts.get('stale_screen_map') ?? 0;
    if (staleCount >= 3) {
      await policyStore.addPromptPatch(
        'IMPORTANT: After any scroll action, you MUST call read_page before clicking or typing. '
        + 'The element positions change after scrolling.',
      );
    }

    // If we see repeated-action failures, add a prompt patch about loop detection.
    const repeatCount = categoryCounts.get('repeated_action') ?? 0;
    if (repeatCount >= 2) {
      await policyStore.addPromptPatch(
        'If you notice you are repeating the same action that already failed, STOP and try a '
        + 'different approach. Do not retry the same action more than twice.',
      );
    }

    return learned;
  },

  /**
   * Score a just-finished trace and store the reward.
   * Call this right after finishTrace().
   */
  async scoreAndStore(trace: RunTrace): Promise<number> {
    const policy = await policyStore.getActivePolicy();
    const breakdown = scoreRun(trace, policy.rewardWeights);

    // Store reward on the trace (update in storage)
    trace.reward = breakdown.total;
    trace.rewardBreakdown = breakdown;

    // Log the reward summary for debugging
    console.log(`[OfflineLearner] ${rewardSummary(breakdown)}`);

    return breakdown.total;
  },

  /**
   * Get a plain-English summary of what Spider has learned.
   * Useful for the settings UI.
   */
  async getLearningStatus(): Promise<string> {
    const policy = await policyStore.getActivePolicy();
    const enabledRules = policy.toolRules.filter((r) => r.enabled);
    const offlineRules = enabledRules.filter((r) => r.source === 'offline');
    const traces = await traceStore.getRecentTraces(20);

    const avgReward = traces.length > 0
      ? traces.reduce((sum, t) => sum + (t.reward ?? 0), 0) / traces.length
      : 0;

    const parts: string[] = [];
    parts.push(`${enabledRules.length} active rules (${offlineRules.length} learned offline)`);
    parts.push(`${traces.length} recent traces`);
    if (traces.length > 0) {
      parts.push(`avg reward: ${avgReward.toFixed(2)}`);
    }

    return parts.join(' | ');
  },

  /**
   * Run a full learning cycle: analyze traces → update rules → report.
   * This is the main entry point called from background.ts after a run.
   */
  async runLearningCycle(finishedTrace: RunTrace): Promise<{
    reward: number;
    newRules: ToolRule[];
    summary: string;
  }> {
    // 1. Score the trace
    const reward = await this.scoreAndStore(finishedTrace);

    // 2. Learn from recent history (including this trace)
    const newRules = await this.learn();

    // 3. Generate summary
    const summary = await this.getLearningStatus();

    return { reward, newRules, summary };
  },
};
