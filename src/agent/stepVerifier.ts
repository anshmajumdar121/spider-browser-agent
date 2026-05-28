// agent/stepVerifier.ts
// Simple heuristic verification for tool execution outcomes.
//
// Action success ≠ task success. This module determines whether a step
// actually achieved its intended purpose, not just whether the tool returned ok.
//
// Verification statuses:
//   verified  — strong evidence the step achieved its purpose
//   uncertain — step ran ok but we can't confirm the outcome
//   failed    — step clearly did not achieve its purpose
//   skipped   — step was not executed

import type { VerificationStatus } from '../types/automate';

export interface VerificationInput {
  toolName:     string;
  args:         Record<string, unknown>;
  toolOk:       boolean;
  toolResult:   string;
  urlBefore?:   string;
  urlAfter?:    string;
}

export interface VerificationResult {
  status:       VerificationStatus;
  evidenceNote: string;
}

/**
 * Determine whether a tool step achieved its intended outcome.
 */
export function verifyStep(input: VerificationInput): VerificationResult {
  const { toolName, args, toolOk, toolResult } = input;

  // If the tool itself failed, the step failed
  if (!toolOk) {
    return {
      status: 'failed',
      evidenceNote: truncate(toolResult, 120) || 'Tool execution failed.',
    };
  }

  const resultLower = toolResult.toLowerCase();

  switch (toolName) {
    // ── Navigation ──────────────────────────────────────────────────────
    case 'navigate':
    case 'navigate_back': {
      if (input.urlBefore && input.urlAfter && input.urlBefore !== input.urlAfter) {
        return { status: 'verified', evidenceNote: `Navigated to ${safeHostname(input.urlAfter)}` };
      }
      if (input.urlBefore && input.urlAfter && input.urlBefore === input.urlAfter) {
        return { status: 'uncertain', evidenceNote: 'Navigation returned ok but URL did not change.' };
      }
      return { status: 'verified', evidenceNote: 'Navigation completed.' };
    }

    // ── Reading ─────────────────────────────────────────────────────────
    case 'read_page':
    case 'browser_snapshot':
    case 'read_screen_text':
    case 'read_errors': {
      if (toolResult.length > 50) {
        return { status: 'verified', evidenceNote: `Read ${toolResult.length} chars of page content.` };
      }
      if (toolResult.length > 0) {
        return { status: 'verified', evidenceNote: 'Page read returned content.' };
      }
      return { status: 'uncertain', evidenceNote: 'Page read returned empty content.' };
    }

    // ── Click ───────────────────────────────────────────────────────────
    case 'click_element':
    case 'click': {
      if (/success|passed|accepted|submitted/i.test(resultLower)) {
        return { status: 'verified', evidenceNote: 'Click produced a success indicator.' };
      }
      if (/error|failed|not found|moved|stale/i.test(resultLower)) {
        return { status: 'failed', evidenceNote: truncate(toolResult, 100) };
      }
      return { status: 'uncertain', evidenceNote: 'Click executed. Outcome not yet verified.' };
    }

    // ── Type ────────────────────────────────────────────────────────────
    case 'type_element':
    case 'type': {
      const text = String(args.text ?? '');
      if (text.length > 0) {
        return { status: 'verified', evidenceNote: `Typed ${text.length} characters.` };
      }
      return { status: 'uncertain', evidenceNote: 'Type action completed but no text was specified.' };
    }

    // ── Code editing ────────────────────────────────────────────────────
    case 'replace_editor_content':
    case 'edit_editor_lines': {
      if (/no errors/i.test(resultLower)) {
        return { status: 'verified', evidenceNote: 'Code edited — no errors detected.' };
      }
      if (/error|syntax|compilation/i.test(resultLower)) {
        return { status: 'failed', evidenceNote: 'Code edit introduced errors.' };
      }
      return { status: 'verified', evidenceNote: 'Code edit applied.' };
    }

    // ── Script execution ────────────────────────────────────────────────
    case 'evaluate':
    case 'browser_evaluate': {
      if (/error|exception|undefined is not/i.test(resultLower)) {
        return { status: 'failed', evidenceNote: 'Script execution produced an error.' };
      }
      return { status: 'verified', evidenceNote: 'Script executed successfully.' };
    }

    // ── Scroll / hover / key ────────────────────────────────────────────
    case 'scroll':
    case 'browser_scroll':
    case 'hover':
    case 'hover_element':
    case 'press_key':
      return { status: 'verified', evidenceNote: `${toolName} completed.` };

    // ── Select ──────────────────────────────────────────────────────────
    case 'select_option':
    case 'select':
      return { status: 'verified', evidenceNote: `Selected option: ${String(args.value ?? args.text ?? '').slice(0, 40)}` };

    // ── Wait ────────────────────────────────────────────────────────────
    case 'wait_for_element': {
      if (/found|visible|appeared/i.test(resultLower)) {
        return { status: 'verified', evidenceNote: 'Target element appeared.' };
      }
      if (/timeout|not found/i.test(resultLower)) {
        return { status: 'failed', evidenceNote: 'Target element did not appear within timeout.' };
      }
      return { status: 'uncertain', evidenceNote: 'Wait completed.' };
    }

    // ── Default ─────────────────────────────────────────────────────────
    default:
      return { status: 'uncertain', evidenceNote: `${toolName} completed — outcome not automatically verified.` };
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 3) + '...';
}

function safeHostname(url: string): string {
  try { return new URL(url).hostname; } catch { return url.slice(0, 50); }
}
