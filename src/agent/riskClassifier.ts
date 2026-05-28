// agent/riskClassifier.ts
// Deterministic risk classification for agent actions.
//
// Every tool call is classified into a risk tier before execution:
//   low    → auto-execute, no confirmation needed
//   medium → ask once per task (or auto-execute if user granted blanket permission)
//   high   → always ask before executing
//
// The classifier uses tool name + args + task context to decide.
// It never guesses — when in doubt, it returns 'medium'.

import type { RiskTier } from '../types/automate';

// ── Tool-level risk defaults ────────────────────────────────────────────────

const LOW_RISK_TOOLS = new Set([
  'read_page',
  'browser_snapshot',
  'read_screen_text',
  'read_errors',
  'scroll',
  'browser_scroll',
  'browser_tab_info',
  'wait_for_element',
  'navigate',
  'navigate_back',
  'hover',
  'hover_element',
  'press_key',        // arrow keys, tab, escape — mostly navigation
]);

const MEDIUM_RISK_TOOLS = new Set([
  'click_element',
  'click',
  'type_element',
  'type',
  'select_option',
  'select',
  'fill_form',
  'evaluate',
  'browser_evaluate',
  'replace_editor_content',
  'edit_editor_lines',
]);

// High risk is detected by context, not just tool name.
// Any tool can become high-risk if the context is sensitive.

// ── Sensitive context patterns ──────────────────────────────────────────────

const HIGH_RISK_PATTERNS = [
  /passw(or)?d/i,
  /\botp\b/i,
  /\b2fa\b/i,
  /\bmfa\b/i,
  /\bpayment/i,
  /\bcheckout/i,
  /\bpurchase/i,
  /credit.?card/i,
  /\bdelete\b/i,
  /\bremov(e|ing)\b.*account/i,
  /\bpublish/i,
  /\bdeploy/i,
  /\bcommit/i,
  /\bpush\b.*\b(code|branch|repo)/i,
  /\birreversible/i,
  /\bbank/i,
  /\bcrypto/i,
  /\bwallet/i,
  /\btransfer\b.*\b(fund|money)/i,
];

const MEDIUM_RISK_PATTERNS = [
  /\bsubmit/i,
  /\bsign.?(up|in)/i,
  /\blog.?in/i,
  /\bregister/i,
  /\bsend\b/i,
  /\bconfirm/i,
  /\bsave/i,
  /\bupdate\b.*\b(profile|setting|account)/i,
  /\bclipboard/i,
  /\bdownload/i,
  /\bupload/i,
];

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Classify the risk of a tool call based on tool name, args, and task context.
 */
export function classifyRisk(
  toolName: string,
  args: Record<string, unknown>,
  taskText: string,
): RiskTier {
  // 1. Check args for high-risk signals (sensitive field values, URLs)
  const argsStr = JSON.stringify(args).toLowerCase();
  const contextStr = `${taskText} ${argsStr}`;

  for (const pattern of HIGH_RISK_PATTERNS) {
    if (pattern.test(contextStr)) return 'high';
  }

  // 2. Check URL for sensitive domains
  const url = String(args.url ?? args.href ?? '').toLowerCase();
  if (isSensitiveDomain(url)) return 'high';

  // 3. Tool-level defaults
  if (LOW_RISK_TOOLS.has(toolName)) return 'low';

  // 4. Medium-risk context escalation
  for (const pattern of MEDIUM_RISK_PATTERNS) {
    if (pattern.test(contextStr)) return 'medium';
  }

  if (MEDIUM_RISK_TOOLS.has(toolName)) return 'medium';

  // 5. Unknown tools default to medium
  return 'medium';
}

/**
 * Get a human-readable explanation of why this action needs confirmation.
 */
export function riskExplanation(
  toolName: string,
  args: Record<string, unknown>,
  tier: RiskTier,
): string {
  if (tier === 'low') return '';

  const text = String(args.text ?? args.value ?? args.label ?? '');

  if (tier === 'high') {
    if (/passw/i.test(JSON.stringify(args))) return 'This action involves a password field.';
    if (/payment|checkout|purchase/i.test(String(args.url ?? ''))) return 'This page involves a financial transaction.';
    if (/delete/i.test(text)) return 'This action could permanently delete data.';
    if (/publish|deploy|commit/i.test(text)) return 'This action would make changes public.';
    return 'This action could have significant consequences.';
  }

  // medium
  if (/submit/i.test(text)) return 'This will submit a form.';
  if (/sign.*up|register/i.test(text)) return 'This will create an account.';
  if (toolName === 'evaluate') return 'This will run a script on the page.';
  return 'This action modifies page state.';
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function isSensitiveDomain(url: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    const sensitiveHosts = [
      'bank', 'pay', 'checkout', 'billing',
      'wallet', 'crypto', 'trade',
    ];
    return sensitiveHosts.some((s) => host.includes(s));
  } catch {
    return false;
  }
}
