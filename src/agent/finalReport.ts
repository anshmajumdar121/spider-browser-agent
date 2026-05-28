// agent/finalReport.ts
// Generates structured, plain-English final reports for automation runs.
//
// The report explains what happened in terms a non-technical user can understand.
// It never shows raw tool names, error codes, or internal IDs.
//
// Every run ends with a FinalRunReport — success, failure, incomplete, or stopped.

import type { FinalRunReport, FinalStatus, PostRunAction, EvidenceSummary } from '../types/automate';

// ── Public API ───────────────────────────────────────────────────────────────

export interface ReportInput {
  task: string;
  finalReason: 'finish' | 'max_cycles' | 'timeout' | 'error' | 'stopped';
  summary?: string;            // the model's finish summary (if any)
  errorMessage?: string;       // the raw error (if failed)
  successfulTools: string[];   // tool names that succeeded
  failedTools: string[];       // tool names that failed
  totalCycles: number;
  maxCycles: number;
  elapsedMs: number;
  lastPageUrl?: string;
  lastPageTitle?: string;
  /** Evidence summary from the run — used to enrich the report. */
  evidenceSummary?: EvidenceSummary;
}

/**
 * Generate a structured final report from run data.
 */
export function generateFinalReport(input: ReportInput): FinalRunReport {
  const status = determineStatus(input);
  const title = statusTitle(status);
  const problem = describeProblem(input.task);
  const whatSpiderTried = describeActions(input.successfulTools, input.failedTools);
  const whatWorked = describeSuccesses(input.successfulTools);
  const whatFailed = describeFailures(input.failedTools, input.finalReason, input.errorMessage);
  const currentState = describeCurrentState(status, input);
  const suggestedNextStep = suggestNextStep(status, input);
  const summary = buildSummary(status, input);

  return {
    status,
    title,
    summary,
    problem,
    whatSpiderTried,
    whatWorked,
    whatFailed,
    currentState,
    suggestedNextStep: suggestedNextStep || undefined,
    technicalReason: technicalReason(input),
    postRunAction: determinePostRunAction(status, input),
    evidenceSummary: input.evidenceSummary,
  };
}

// ── Status determination ─────────────────────────────────────────────────────

function determineStatus(input: ReportInput): FinalStatus {
  if (input.finalReason === 'stopped') return 'stopped';

  if (input.finalReason === 'finish') {
    // The model called finish — but did it actually do real work?
    if (input.successfulTools.length === 0) return 'incomplete';
    return 'completed';
  }

  if (input.finalReason === 'max_cycles') return 'incomplete';
  if (input.finalReason === 'timeout') return 'failed';
  if (input.finalReason === 'error') {
    // Distinguish recoverable format errors from fatal ones
    const msg = (input.errorMessage ?? '').toLowerCase();
    if (msg.includes('api key') || msg.includes('401') || msg.includes('authentication')) {
      return 'failed';
    }
    if (msg.includes('timeout') || msg.includes('timed out')) {
      return 'failed';
    }
    return 'failed';
  }

  return 'incomplete';
}

function statusTitle(status: FinalStatus): string {
  switch (status) {
    case 'completed':  return 'Task completed';
    case 'incomplete': return 'Task needs your review';
    case 'failed':     return 'Task failed';
    case 'stopped':    return 'Task stopped';
  }
}

/**
 * Determine the primary post-run action button.
 *   completed → repeat
 *   incomplete / max_cycles → continue
 *   failed / error → retry
 *   stopped → continue (partial work was done)
 */
function determinePostRunAction(status: FinalStatus, input: ReportInput): PostRunAction {
  switch (status) {
    case 'completed':  return 'repeat';
    case 'incomplete': return 'continue';
    case 'failed':     return 'retry';
    case 'stopped':
      // If the user stopped after some progress, offer continue
      return input.successfulTools.length > 0 ? 'continue' : 'retry';
  }
}

// ── Plain-English description builders ───────────────────────────────────────

function describeProblem(task: string): string {
  const t = task.trim();
  if (t.length <= 80) return t;
  return t.slice(0, 77) + '...';
}

/**
 * Translate raw tool names into plain English action descriptions.
 */
function toolToAction(tool: string): string {
  const map: Record<string, string> = {
    navigate:               'Navigated to a page',
    navigate_back:          'Went back to the previous page',
    click_element:          'Clicked a button or link',
    click:                  'Clicked on the page',
    type_element:           'Typed text into a field',
    type:                   'Typed text',
    scroll:                 'Scrolled the page',
    browser_scroll:         'Scrolled the page',
    read_page:              'Read and analyzed the page',
    browser_snapshot:       'Read and analyzed the page',
    evaluate:               'Ran a script on the page',
    browser_evaluate:       'Ran a script on the page',
    select_option:          'Selected a dropdown option',
    select:                 'Selected an option',
    press_key:              'Pressed a keyboard key',
    key:                    'Pressed a keyboard key',
    hover:                  'Hovered over an element',
    hover_element:          'Hovered over an element',
    fill_form:              'Filled in form fields',
    replace_editor_content: 'Replaced code in the editor',
    edit_editor_lines:      'Edited specific lines of code',
    read_screen_text:       'Read visible text on the page',
    read_errors:            'Checked for errors',
    wait_for_element:       'Waited for an element to appear',
  };
  return map[tool] ?? `Used ${tool}`;
}

function describeActions(successful: string[], failed: string[]): string[] {
  // Deduplicate and order chronologically (they come in order)
  const all = [...successful, ...failed];
  const seen = new Set<string>();
  const actions: string[] = [];
  for (const tool of all) {
    const action = toolToAction(tool);
    if (!seen.has(action)) {
      seen.add(action);
      actions.push(action);
    }
  }
  return actions;
}

function describeSuccesses(successful: string[]): string[] {
  if (successful.length === 0) return [];

  const results: string[] = [];
  const seen = new Set<string>();

  for (const tool of successful) {
    const action = toolToAction(tool);
    if (!seen.has(action)) {
      seen.add(action);
      results.push(action);
    }
  }

  // Cap at 5 most relevant
  return results.slice(0, 5);
}

function describeFailures(
  failed: string[],
  reason: ReportInput['finalReason'],
  errorMessage?: string,
): string[] {
  const results: string[] = [];

  // Add specific tool failures
  const seen = new Set<string>();
  for (const tool of failed) {
    const action = toolToAction(tool);
    if (!seen.has(action)) {
      seen.add(action);
      results.push(`${action} did not succeed`);
    }
  }

  // Add reason-based failures
  switch (reason) {
    case 'max_cycles':
      results.push('Spider ran out of planning rounds before confirming success');
      break;
    case 'timeout':
      if (isPlanningTimeout(errorMessage)) {
        results.push('The AI model did not respond during planning');
      } else {
        results.push('The task took too long and was stopped automatically');
      }
      break;
    case 'error':
      if (errorMessage) {
        results.push(translateError(errorMessage));
      } else {
        results.push('An unexpected error stopped the task');
      }
      break;
  }

  return results;
}

/**
 * Translate raw technical errors into plain English.
 */
function translateError(msg: string): string {
  const m = msg.toLowerCase();

  if (m.includes('401') || m.includes('api key') || m.includes('unauthorized'))
    return 'The API key is invalid or expired — check Settings';

  if (m.includes('429') || m.includes('rate limit') || m.includes('too many'))
    return 'The AI service was overloaded — try again in a moment';

  if (m.includes('529') || m.includes('overload'))
    return 'The AI model is temporarily overloaded';

  if (m.includes('400') && (m.includes('tool_call') || m.includes('assistant message')))
    return 'A message format error occurred — retrying should fix this';

  if (m.includes('context') || m.includes('token') || m.includes('length'))
    return 'The task produced too much data for the AI to process at once';

  if ((m.includes('timeout') || m.includes('timed out')) && m.includes('planning')) {
    return `The AI model did not respond during planning${planningWindowLabel(msg)}.`;
  }

  if (m.includes('timeout') || m.includes('timed out'))
    return 'A step took too long to respond';

  if (m.includes('element') && (m.includes('not found') || m.includes('moved')))
    return 'A button or element Spider planned to use was no longer on the page';

  if (m.includes('network') || m.includes('econnreset') || m.includes('enotfound'))
    return 'A network connection problem interrupted the task';

  // Fallback: truncate and clean
  return msg.slice(0, 100).replace(/\n/g, ' ');
}

function describeCurrentState(status: FinalStatus, input: ReportInput): string {
  switch (status) {
    case 'completed':
      return input.summary
        ? cleanSummary(input.summary)
        : 'The task finished successfully.';
    case 'incomplete':
      if (input.successfulTools.length > 0) {
        return 'Spider made partial progress but could not confirm the task is done.';
      }
      return 'Spider could not make meaningful progress on this task.';
    case 'failed':
      if (input.finalReason === 'timeout' && isPlanningTimeout(input.errorMessage)) {
        if (input.successfulTools.length > 0) {
          return 'Spider made some progress, but the AI model stopped responding during the next planning step.';
        }
        return 'The AI model did not respond during planning, so Spider could not begin meaningful automation.';
      }
      return 'The task was interrupted by an error before it could finish.';
    case 'stopped':
      if (input.successfulTools.length > 0) {
        return 'You stopped the task. Some actions were completed before stopping.';
      }
      return 'You stopped the task before any actions were completed.';
  }
}

function suggestNextStep(status: FinalStatus, input: ReportInput): string {
  switch (status) {
    case 'completed':
      return '';
    case 'incomplete':
      if (input.finalReason === 'max_cycles') {
        return 'Click Continue to give Spider more time, or break this into smaller steps.';
      }
      return 'Click Continue to resume, or retry from scratch.';
    case 'failed': {
      const msg = (input.errorMessage ?? '').toLowerCase();
      if (msg.includes('planning') && (msg.includes('timeout') || msg.includes('timed out')))
        return 'Retry with a faster model (e.g. GPT-4o mini or Claude Haiku), or simplify the task.';
      if (msg.includes('401') || msg.includes('api key'))
        return 'Check your API key in Settings, then retry.';
      if (msg.includes('429') || msg.includes('rate'))
        return 'Wait 30 seconds, then retry.';
      if (msg.includes('context') || msg.includes('token'))
        return 'Break this task into smaller steps to reduce the data Spider needs to process.';
      return 'Retry the task, or try a different model in Settings.';
    }
    case 'stopped':
      return 'You can repeat this task to continue where you left off.';
  }
}

function buildSummary(status: FinalStatus, input: ReportInput): string {
  const ev = input.evidenceSummary;

  switch (status) {
    case 'completed': {
      if (input.summary) return cleanSummary(input.summary);
      // Build from evidence if available
      if (ev) {
        const parts: string[] = ['Spider completed the task.'];
        if (ev.codeWritten) parts.push('Code was edited.');
        if (ev.testsPassedOnPage) parts.push('Tests passed.');
        if (ev.formSubmitted) parts.push('A form was submitted.');
        if (ev.navigationDone) parts.push('Navigated to the target page.');
        return parts.join(' ');
      }
      return 'Spider completed the task successfully.';
    }
    case 'incomplete': {
      if (ev && ev.verifiedStepCount > 0) {
        const uncertain = ev.uncertainStepCount > 0 ? ` ${ev.uncertainStepCount} steps could not be verified.` : '';
        return `Spider completed ${ev.verifiedStepCount} steps but could not confirm the final outcome.${uncertain}`;
      }
      if (input.finalReason === 'max_cycles') {
        return `Spider used ${input.totalCycles} planning rounds but could not confirm the task was done.`;
      }
      return 'Spider could not complete the task.';
    }
    case 'failed':
      return translateError(input.errorMessage ?? 'An unexpected error occurred.');
    case 'stopped': {
      if (ev && ev.verifiedStepCount > 0) {
        return `Task stopped after ${ev.verifiedStepCount} completed steps.`;
      }
      return 'Task was stopped by you.';
    }
  }
}

function technicalReason(input: ReportInput): string {
  switch (input.finalReason) {
    case 'finish':     return 'model_called_finish';
    case 'max_cycles': return `MAX_PLAN_CYCLES(${input.maxCycles})_reached_after_${input.totalCycles}_cycles`;
    case 'timeout':    return `GLOBAL_TIMEOUT_${Math.round(input.elapsedMs / 1000)}s`;
    case 'error':      return input.errorMessage?.slice(0, 200) ?? 'unknown_error';
    case 'stopped':    return 'user_stopped';
  }
}

/**
 * Clean a model-generated summary: strip tool jargon, cap length.
 */
function cleanSummary(raw: string): string {
  let s = raw
    .replace(/\bcalled?\s+\w+_element\b/gi, '')
    .replace(/\bclick_element\b/gi, 'clicked')
    .replace(/\btype_element\b/gi, 'typed')
    .replace(/\bread_page\b/gi, 'read the page')
    .replace(/\bevaluate\b/gi, 'ran a script')
    .replace(/\breplace_editor_content\b/gi, 'replaced code')
    .replace(/\bedit_editor_lines\b/gi, 'edited code')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (s.length > 120) s = s.slice(0, 117) + '...';
  return s;
}

function isPlanningTimeout(errorMessage?: string): boolean {
  return /planning\s+step/i.test(errorMessage ?? '') && /timed out|timeout/i.test(errorMessage ?? '');
}

function planningWindowLabel(errorMessage: string): string {
  const match = errorMessage.match(/after\s+(\d+)s/i);
  return match ? ` after ${match[1]}s` : '';
}
