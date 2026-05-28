// learning/policyStore.ts
// Persistent storage for Spider's learned policies.
//
// A policy is a set of rules that modify Spider's behavior at runtime.
// Rules can come from:
//   - Offline learning: local heuristics derived from trace analysis
//   - Online training: Agent Lightning policy bundles
//
// The policyStore exposes the active policy and supports rollback to previous
// versions. Only one policy is active at a time.

import type { PolicyBundle, ToolRule } from './types';

const POLICY_KEY = 'spider.learning.policy';
const POLICY_HISTORY_KEY = 'spider.learning.policyHistory';
const MAX_HISTORY = 10;

// ── Default policy ───────────────────────────────────────────────────────────
// Ships with Spider — the baseline rules that are always present.

const DEFAULT_POLICY: PolicyBundle = {
  version: 'default',
  createdAt: 0,
  source: 'offline',
  toolRules: [
    {
      id: 'after_scroll_refresh_screen_map',
      description: 'After scrolling, refresh the element map before clicking.',
      learnedAt: 0,
      source: 'offline',
      enabled: true,
    },
    {
      id: 'never_click_stale_rect',
      description: 'Never click using stored coordinates — always use live DOM lookup.',
      learnedAt: 0,
      source: 'offline',
      enabled: true,
    },
    {
      id: 'require_permission_for_scripts',
      description: 'Ask permission before running page scripts (evaluate).',
      learnedAt: 0,
      source: 'offline',
      enabled: true,
    },
  ],
  promptPatches: [],
  toolDescriptions: {},
  rewardWeights: {},
};

// ── In-memory cache ──────────────────────────────────────────────────────────
let policyCache: PolicyBundle | null = null;

// ── Public API ───────────────────────────────────────────────────────────────

export const policyStore = {
  /**
   * Get the currently active policy.
   */
  async getActivePolicy(): Promise<PolicyBundle> {
    if (policyCache) return policyCache;
    try {
      const result = await chrome.storage.local.get(POLICY_KEY);
      policyCache = (result[POLICY_KEY] as PolicyBundle) ?? DEFAULT_POLICY;
    } catch {
      policyCache = DEFAULT_POLICY;
    }
    return policyCache;
  },

  /**
   * Check if a specific rule is enabled in the active policy.
   */
  async isRuleEnabled(ruleId: string): Promise<boolean> {
    const policy = await this.getActivePolicy();
    const rule = policy.toolRules.find((r) => r.id === ruleId);
    return rule?.enabled ?? false;
  },

  /**
   * Get all enabled tool rules.
   */
  async getEnabledRules(): Promise<ToolRule[]> {
    const policy = await this.getActivePolicy();
    return policy.toolRules.filter((r) => r.enabled);
  },

  /**
   * Get prompt patches to append to the system prompt.
   */
  async getPromptPatches(): Promise<string[]> {
    const policy = await this.getActivePolicy();
    return policy.promptPatches;
  },

  /**
   * Apply a new policy bundle. The current policy is saved to history
   * for rollback support.
   */
  async applyPolicy(newPolicy: PolicyBundle): Promise<void> {
    // Save current policy to history
    const current = await this.getActivePolicy();
    if (current.version !== 'default') {
      await pushToHistory(current);
    }

    // Activate new policy
    policyCache = newPolicy;
    await chrome.storage.local.set({ [POLICY_KEY]: newPolicy });
  },

  /**
   * Add or update a single rule in the active policy.
   * Used by the offline learner to add rules incrementally.
   */
  async upsertRule(rule: ToolRule): Promise<void> {
    const policy = await this.getActivePolicy();
    const existing = policy.toolRules.findIndex((r) => r.id === rule.id);

    if (existing >= 0) {
      policy.toolRules[existing] = rule;
    } else {
      policy.toolRules.push(rule);
    }

    // Bump version
    policy.version = `offline-${Date.now()}`;
    policy.createdAt = Date.now();

    policyCache = policy;
    await chrome.storage.local.set({ [POLICY_KEY]: policy });
  },

  /**
   * Toggle a rule on/off.
   */
  async toggleRule(ruleId: string, enabled: boolean): Promise<void> {
    const policy = await this.getActivePolicy();
    const rule = policy.toolRules.find((r) => r.id === ruleId);
    if (rule) {
      rule.enabled = enabled;
      policyCache = policy;
      await chrome.storage.local.set({ [POLICY_KEY]: policy });
    }
  },

  /**
   * Add a prompt patch to the active policy.
   */
  async addPromptPatch(patch: string): Promise<void> {
    const policy = await this.getActivePolicy();
    if (!policy.promptPatches.includes(patch)) {
      policy.promptPatches.push(patch);
      policyCache = policy;
      await chrome.storage.local.set({ [POLICY_KEY]: policy });
    }
  },

  /**
   * Rollback to the previous policy version.
   */
  async rollback(): Promise<PolicyBundle | null> {
    try {
      const result = await chrome.storage.local.get(POLICY_HISTORY_KEY);
      const history = (result[POLICY_HISTORY_KEY] as PolicyBundle[]) ?? [];

      if (history.length === 0) return null;

      const previous = history.shift()!;
      await chrome.storage.local.set({ [POLICY_HISTORY_KEY]: history });

      policyCache = previous;
      await chrome.storage.local.set({ [POLICY_KEY]: previous });

      return previous;
    } catch {
      return null;
    }
  },

  /**
   * Get policy version history.
   */
  async getHistory(): Promise<Array<{ version: string; createdAt: number; source: string }>> {
    try {
      const result = await chrome.storage.local.get(POLICY_HISTORY_KEY);
      const history = (result[POLICY_HISTORY_KEY] as PolicyBundle[]) ?? [];
      return history.map((p) => ({
        version: p.version,
        createdAt: p.createdAt,
        source: p.source,
      }));
    } catch {
      return [];
    }
  },

  /**
   * Reset to the default policy. Clears all learned rules.
   */
  async resetToDefault(): Promise<void> {
    policyCache = { ...DEFAULT_POLICY, createdAt: Date.now() };
    await chrome.storage.local.set({ [POLICY_KEY]: policyCache });
    await chrome.storage.local.remove(POLICY_HISTORY_KEY);
  },

  /**
   * Export the active policy as JSON.
   */
  async exportPolicy(): Promise<string> {
    const policy = await this.getActivePolicy();
    return JSON.stringify(policy, null, 2);
  },

  /**
   * Import a policy bundle from JSON.
   */
  async importPolicy(json: string): Promise<PolicyBundle> {
    const bundle = JSON.parse(json) as PolicyBundle;
    // Basic validation
    if (!bundle.version || !Array.isArray(bundle.toolRules)) {
      throw new Error('Invalid policy bundle: missing version or toolRules');
    }
    await this.applyPolicy(bundle);
    return bundle;
  },
};

// ── Internal helpers ─────────────────────────────────────────────────────────

async function pushToHistory(policy: PolicyBundle): Promise<void> {
  try {
    const result = await chrome.storage.local.get(POLICY_HISTORY_KEY);
    const history = (result[POLICY_HISTORY_KEY] as PolicyBundle[]) ?? [];
    history.unshift(policy);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    await chrome.storage.local.set({ [POLICY_HISTORY_KEY]: history });
  } catch {
    // Non-fatal — just lose history
  }
}
