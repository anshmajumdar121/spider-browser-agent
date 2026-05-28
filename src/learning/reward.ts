// learning/reward.ts
// Reward scoring for completed Spider runs.
//
// Each run gets a numeric reward score from -2.0 to +2.0 that quantifies
// how well Spider performed. This score feeds into:
//   - Offline learning (track whether changes are improving things)
//   - Online training (Agent Lightning uses rewards as optimization signal)
//
// Scoring philosophy:
//   +1.0 base for completing the task
//   Bonuses for efficiency (few cycles, no retries, fast)
//   Penalties for failures, retries, user intervention, dangerous actions

import type {
  RunTrace,
  RewardBreakdown,
  FailureCategory,
  PolicyBundle,
} from './types';

// ── Default reward weights ───────────────────────────────────────────────────
// Can be overridden by a PolicyBundle's rewardWeights.

const DEFAULT_WEIGHTS: Record<string, number> = {
  // Base scores
  completed:           1.0,
  error:               0.0,
  stopped:            -0.7,
  timeout:            -0.5,

  // Bonuses
  no_retry:            0.3,    // completed without any cycle retries
  fast_completion:     0.2,    // completed in under 30 seconds
  single_cycle:        0.2,    // completed in just one planning cycle
  few_tools:           0.1,    // completed with <= 5 tool calls

  // Penalties (per occurrence)
  stale_screen_map:   -0.5,
  element_not_found:  -0.3,
  element_moved:      -0.5,
  repeated_action:    -0.5,
  permission_denied:  -1.0,
  test_failure:       -0.3,
  api_error:          -0.2,
};

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Score a completed run trace.
 * Returns the breakdown and total reward.
 */
export function scoreRun(
  trace: RunTrace,
  policyWeights?: PolicyBundle['rewardWeights'],
): RewardBreakdown {
  const w = { ...DEFAULT_WEIGHTS, ...policyWeights };

  const bonuses: Array<{ reason: string; value: number }> = [];
  const penalties: Array<{ reason: string; value: number }> = [];

  // ── Base score ─────────────────────────────────────────────────────────────
  const base = w[trace.finalStatus] ?? 0;

  // ── Bonuses (only if completed) ────────────────────────────────────────────
  if (trace.finalStatus === 'completed') {
    // No failures at all
    if (trace.failures.length === 0) {
      bonuses.push({ reason: 'No failures', value: w.no_retry });
    }

    // Fast completion (under 30 seconds)
    if (trace.durationMs && trace.durationMs < 30_000) {
      bonuses.push({ reason: 'Fast completion (<30s)', value: w.fast_completion });
    }

    // Single cycle — planned and executed perfectly first try
    if (trace.cycles <= 1) {
      bonuses.push({ reason: 'Single planning cycle', value: w.single_cycle });
    }

    // Few tool calls — efficient execution
    if (trace.toolCalls.length <= 5) {
      bonuses.push({ reason: 'Efficient (<=5 tool calls)', value: w.few_tools });
    }
  }

  // ── Penalties (count occurrences of each failure category) ─────────────────
  const failureCounts = new Map<FailureCategory, number>();
  for (const f of trace.failures) {
    failureCounts.set(f.category, (failureCounts.get(f.category) ?? 0) + 1);
  }

  for (const [category, count] of failureCounts) {
    const weight = w[category] ?? -0.1;
    // Cap penalty at 3 occurrences to avoid extreme negative scores
    const cappedCount = Math.min(count, 3);
    penalties.push({
      reason: `${category} (x${count})`,
      value: weight * cappedCount,
    });
  }

  // ── Extra penalties ────────────────────────────────────────────────────────
  // Tools called with stale screen map (clicked without fresh data)
  const staleClicks = trace.toolCalls.filter(
    (tc) => !tc.screenMapFresh && ['click_element', 'type_element', 'select_option'].includes(tc.tool),
  );
  if (staleClicks.length > 0) {
    penalties.push({
      reason: `Stale-map interactions (x${staleClicks.length})`,
      value: -0.2 * Math.min(staleClicks.length, 3),
    });
  }

  // Excessive cycles (more than 6 for a task = probably struggling)
  if (trace.cycles > 6) {
    penalties.push({
      reason: `Excessive cycles (${trace.cycles})`,
      value: -0.3,
    });
  }

  // ── Calculate total ────────────────────────────────────────────────────────
  const bonusTotal = bonuses.reduce((sum, b) => sum + b.value, 0);
  const penaltyTotal = penalties.reduce((sum, p) => sum + p.value, 0);
  const total = Math.max(-2.0, Math.min(2.0, base + bonusTotal + penaltyTotal));

  return {
    base,
    bonuses,
    penalties,
    total: Math.round(total * 100) / 100,  // 2 decimal places
  };
}

/**
 * Get a human-readable summary of the reward.
 */
export function rewardSummary(breakdown: RewardBreakdown): string {
  const parts: string[] = [];
  parts.push(`Score: ${breakdown.total}`);

  if (breakdown.bonuses.length > 0) {
    parts.push(`Bonuses: ${breakdown.bonuses.map((b) => b.reason).join(', ')}`);
  }
  if (breakdown.penalties.length > 0) {
    parts.push(`Issues: ${breakdown.penalties.map((p) => p.reason).join(', ')}`);
  }

  return parts.join(' | ');
}
