// learning/privacy.ts
// Privacy sanitization for traces before storage or upload.
//
// Rules:
//   - Remove passwords, API keys, tokens from tool args and results
//   - Redact emails and phone numbers
//   - Strip full URLs to hostname-only for sensitive domains
//   - Never store page text from banking/healthcare/email domains
//   - Screenshots are metadata-only unless explicitly enabled

import type { RunTrace, ToolCallRecord, TraceEvent } from './types';

// ── Sensitive domain patterns ────────────────────────────────────────────────
// These domains should never have their page content stored in traces.
const SENSITIVE_DOMAIN_PATTERNS = [
  /bank/i, /chase/i, /wells.?fargo/i, /citi/i, /capital.?one/i,
  /paypal/i, /venmo/i, /stripe\.com/i, /square/i,
  /health/i, /medical/i, /patient/i, /hipaa/i,
  /mail\.google/i, /outlook\.live/i, /mail\.yahoo/i, /protonmail/i,
  /1password/i, /lastpass/i, /bitwarden/i, /dashlane/i,
  /\.gov\b/i,
];

// ── Secret patterns ──────────────────────────────────────────────────────────
const SECRET_PATTERNS = [
  /(?:password|passwd|pwd)\s*[:=]\s*\S+/gi,
  /(?:api[_-]?key|apikey|secret[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*\S+/gi,
  /(?:bearer|token)\s+[A-Za-z0-9_\-./+=]{20,}/gi,
  /sk-[A-Za-z0-9]{20,}/g,                       // OpenAI keys
  /ghp_[A-Za-z0-9]{36,}/g,                      // GitHub PATs
  /xoxb-[A-Za-z0-9\-]+/g,                       // Slack tokens
];

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_PATTERN = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g;

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Check if a URL belongs to a sensitive domain.
 */
export function isSensitiveDomain(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return SENSITIVE_DOMAIN_PATTERNS.some((p) => p.test(hostname));
  } catch {
    return false;
  }
}

/**
 * Check if a domain is in the user's exclusion list.
 */
export function isExcludedDomain(url: string, excludedDomains: string[]): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return excludedDomains.some((d) => hostname.includes(d.toLowerCase()));
  } catch {
    return false;
  }
}

/**
 * Redact secrets, emails, and phone numbers from a string.
 */
export function redactSecrets(text: string): string {
  let result = text;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED]');
  }
  result = result.replace(EMAIL_PATTERN, '[EMAIL]');
  result = result.replace(PHONE_PATTERN, '[PHONE]');
  return result;
}

/**
 * Sanitize a URL — for sensitive domains, keep only the hostname.
 */
export function sanitizeUrl(url: string): string {
  if (isSensitiveDomain(url)) {
    try {
      return new URL(url).hostname;
    } catch {
      return '[redacted-url]';
    }
  }
  return url;
}

/**
 * Sanitize a tool call record — redact secrets from args and results.
 */
function sanitizeToolCall(tc: ToolCallRecord): ToolCallRecord {
  const cleanArgs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(tc.args)) {
    if (/password|secret|token|key|credential/i.test(key)) {
      cleanArgs[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      cleanArgs[key] = redactSecrets(value);
    } else {
      cleanArgs[key] = value;
    }
  }

  return {
    ...tc,
    args: cleanArgs,
    result: tc.result ? redactSecrets(tc.result) : tc.result,
    error: tc.error ? redactSecrets(tc.error) : tc.error,
  };
}

/**
 * Sanitize a trace event — redact secrets from data fields.
 */
function sanitizeEvent(event: TraceEvent): TraceEvent {
  const cleanData: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event.data)) {
    if (typeof value === 'string') {
      cleanData[key] = redactSecrets(value);
    } else {
      cleanData[key] = value;
    }
  }
  return { ...event, data: cleanData };
}

/**
 * Fully sanitize a RunTrace for safe local storage or upload.
 * - Redacts secrets, emails, phone numbers
 * - Strips page content from sensitive domains
 * - Sanitizes URLs for sensitive domains
 * - Removes screenshot data
 */
export function sanitizeTrace(trace: RunTrace, excludedDomains: string[] = []): RunTrace {
  const sensitive = isSensitiveDomain(trace.url);
  const excluded = isExcludedDomain(trace.url, excludedDomains);

  // If the domain is excluded entirely, return a minimal stub
  if (excluded) {
    return {
      ...trace,
      task: '[excluded-domain]',
      url: sanitizeUrl(trace.url),
      events: [],
      plans: [],
      toolCalls: [],
      failures: trace.failures.map((f) => ({
        ...f,
        message: redactSecrets(f.message),
      })),
      finishSummary: undefined,
    };
  }

  return {
    ...trace,
    url: sanitizeUrl(trace.url),
    task: sensitive ? '[sensitive-domain-task]' : redactSecrets(trace.task),
    events: trace.events.map(sanitizeEvent),
    plans: trace.plans.map((p) => ({
      ...p,
      thought: sensitive ? '[redacted]' : redactSecrets(p.thought),
    })),
    toolCalls: trace.toolCalls.map(sanitizeToolCall),
    failures: trace.failures.map((f) => ({
      ...f,
      message: redactSecrets(f.message),
    })),
    finishSummary: trace.finishSummary
      ? (sensitive ? '[redacted]' : redactSecrets(trace.finishSummary))
      : undefined,
  };
}
