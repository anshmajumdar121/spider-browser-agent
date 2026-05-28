// src/sidepanel/components/RunBundle.tsx
// Premium run breakdown: mode tag + task card + step feed + result card.
// Replaces the old ProcessCard phase-breakdown with a flat, technical feed.

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Copy, RefreshCw } from 'lucide-react';
import type { AutomateRun, FinalRunReport } from '../../types/automate';
import { SpiderModeTag, detectSpiderMode } from './SpiderModeTag';
import { StepFeed } from './StepFeed';
import { ResultCard } from './ResultCard';

/**
 * Build a compact "what Spider did" digest from execute-phase steps.
 * Groups similar consecutive actions (e.g. 3× "Click element") and caps at 4 chips.
 */
const MAX_BRIEF_CHIPS = 4;

/**
 * Build a compact "what Spider did" digest from execute-phase steps.
 * Groups similar consecutive actions (e.g. 3× "Click element") and caps at 4 chips.
 * Returns chips (display strings), total step count, and whether groups were truncated.
 */
function buildActionsBrief(run: AutomateRun): { chips: string[]; total: number; hasMore: boolean } {
  const executePhase = run.phases.find((p) => p.id === 'execute');
  const steps = (executePhase?.steps ?? []).filter((s) => s.status === 'done');

  if (steps.length === 0) return { chips: [], total: 0, hasMore: false };

  // Normalise an action label for grouping — strip trailing numbers / element refs
  function normalise(label: string): string {
    return label
      .replace(/\s+element\s+\d+/gi, '')    // "Click element 8" → "Click"
      .replace(/\s+\[?\d+\]?\s*$/g, '')     // trailing "[8]" or "8"
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  // Consecutive-run-length encoding
  const groups: { label: string; count: number }[] = [];
  for (const step of steps) {
    const norm = normalise(step.action) || step.action;
    const last = groups[groups.length - 1];
    if (last && last.label === norm) {
      last.count++;
    } else {
      groups.push({ label: norm, count: 1 });
    }
  }

  const hasMore = groups.length > MAX_BRIEF_CHIPS;
  const chips = groups.slice(0, MAX_BRIEF_CHIPS).map((g) =>
    g.count > 1 ? `${g.label} ×${g.count}` : g.label,
  );

  return { chips, total: steps.length, hasMore };
}

/** Shorten error messages to a single readable line for the completion footer. */
function truncateError(summary: string): string {
  // Strip the "Task failed: " prefix if present — it's redundant with the red styling
  const cleaned = summary.replace(/^Task failed:\s*/i, '');
  // Strip "LLM error: " prefix too
  const shorter = cleaned.replace(/^LLM error:\s*/i, '');
  // Cap at 80 chars
  return shorter.length > 80 ? shorter.slice(0, 77) + '…' : shorter;
}

/** Actionable hint based on the error type. */
function getErrorHint(summary: string): string {
  const s = summary.toLowerCase();
  if (s.includes('401') || s.includes('api key') || s.includes('unauthorized'))
    return 'Check your API key in Settings.';
  if (s.includes('400') && (s.includes('messages') || s.includes('tool_call')))
    return 'Message format issue — retry the task.';
  if (s.includes('429') || s.includes('rate'))
    return 'Rate limit hit — wait a moment and retry.';
  if (s.includes('did not respond') || s.includes('planning window') || s.includes('planning step'))
    return 'The model did not respond during planning. No meaningful automation was completed.';
  if (s.includes('timeout') || s.includes('timed out'))
    return 'Step timed out — try a simpler task or a faster model.';
  if (s.includes('context') || s.includes('token') || s.includes('length'))
    return 'Task too long — break it into smaller steps.';
  return 'Retry the task, or try a different model in Settings.';
}

function isRunContinuable(run: AutomateRun): boolean {
  const summary = [
    run.report?.title,
    run.report?.summary,
    run.report?.currentState,
    run.report?.suggestedNextStep,
    run.report?.technicalReason,
    run.result?.summary,
    run.result?.raw,
  ].filter(Boolean).join(' ');
  return (
    run.status === 'incomplete' ||
    run.report?.status === 'incomplete' ||
    /maximum planning cycles|planning cycles|task may be incomplete|could not confirm|not completed|task not completed/i.test(summary) ||
    /MAX_PLAN_CYCLES/i.test(run.report?.technicalReason ?? '')
  );
}

function continuationTask(task: string): string {
  return `Continue the unfinished task from the current page state. Do not restart completed steps unless needed. Original task: ${task}`;
}

function richContinuationPrompt(run: AutomateRun, report: FinalRunReport): string {
  const done = report.whatWorked.length ? report.whatWorked.join(', ') : 'none';
  return [
    `Task: ${run.task}`,
    `Already completed: ${done}`,
    `What happened: ${report.currentState}`,
    `Continue from current page state. Do not restart completed steps unless necessary.`,
  ].join('\n');
}

function getRepeatLabel(run: AutomateRun, isContinuable: boolean): string {
  if (isContinuable) return 'Continue';
  const pa = run.report?.postRunAction;
  if (pa === 'continue') return 'Continue';
  if (pa === 'repeat')   return 'Repeat';
  if (pa === 'retry')    return 'Retry';
  // Fallback by run.status when no report
  if (run.status === 'error')      return 'Retry';
  if (run.status === 'incomplete') return 'Continue';
  if (run.status === 'done')       return 'Repeat';
  return isContinuable ? 'Continue' : 'Repeat';
}

function getRepeatTask(run: AutomateRun, isContinuable: boolean): string {
  if (isContinuable) {
    return run.report ? richContinuationPrompt(run, run.report) : continuationTask(run.task);
  }
  const pa = run.report?.postRunAction;
  if (pa === 'continue' && run.report) return richContinuationPrompt(run, run.report);
  if (pa === 'repeat' || pa === 'retry') return run.task;
  // Fallback by run.status when no report
  if (run.status === 'error')      return run.task;
  if (run.status === 'incomplete') return continuationTask(run.task);
  if (run.status === 'done')       return run.task;
  return isContinuable ? continuationTask(run.task) : run.task;
}

function joinBrief(items: string[], limit = 3): string {
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  const visible = clean.slice(0, limit);
  const suffix = clean.length > limit ? `, plus ${clean.length - limit} more` : '';
  return `${visible.join(', ')}${suffix}.`;
}

function BriefLine({ label, children }: { label: string; children: string }) {
  if (!children) return null;
  return (
    <p className="text-[10px] leading-snug text-ink-500 dark:text-ink-400">
      <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-ink-400 dark:text-ink-500">
        {label}
      </span>
      {' '}
      {children}
    </p>
  );
}

export function RunBundle({ run, onRepeat }: { run: AutomateRun; onRepeat: (t: string) => void }) {
  const [copied,        setCopied]        = useState(false);
  const [errorExpanded, setErrorExpanded] = useState(false);

  // N-8 fix: live elapsed timer for in-progress runs.
  // For completed runs use the stamped endedAt; for active runs tick every second.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (run.endedAt) return; // already done — no ticker needed
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [run.endedAt]);
  const elapsed = run.endedAt
    ? Math.round((run.endedAt - run.startedAt) / 1000)
    : Math.round((now - run.startedAt) / 1000);

  const mode  = detectSpiderMode(run.task);
  // Build the actions digest — chips grow as execute steps complete
  const brief = buildActionsBrief(run);
  const isContinuable = isRunContinuable(run);

  const stateColor =
    run.status === 'done'       ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20' :
    run.status === 'incomplete' ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20'         :
    run.status === 'error'      ? 'text-red-500 dark:text-red-400 bg-red-500/10 border-red-500/20'                  :
    run.status === 'running'    ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20'          :
    'text-ink-400 bg-ink-100 dark:bg-ink-800 border-transparent';

  const stateLabel =
    run.status === 'done'       ? 'Done'       :
    run.status === 'incomplete' ? 'Incomplete' :
    run.status === 'error'      ? 'Error'      :
    run.status === 'running'    ? 'Running'    :
    'Stopped';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(run.task);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  }

  const isDone = run.status === 'done' || run.status === 'incomplete' || run.status === 'error' || run.status === 'stopped';

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-2">

      {/* ── Task Card ──────────────────────────────────────────────────────── */}
      <div className="glass rounded-2xl p-3 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          {/* Task number */}
          <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-ink-100 dark:bg-ink-800 text-ink-500 shrink-0">
            #{run.taskNumber}
          </span>

          {/* Spider mode tag — auto-detected, never user-controlled */}
          <SpiderModeTag mode={mode} />

          {/* Status badge */}
          <span className={`text-[9px] font-mono uppercase tracking-wide px-1.5 py-0.5 rounded-md border ${stateColor} shrink-0`}>
            {stateLabel}
          </span>

          {/* Elapsed */}
          <span className="text-[9px] text-ink-400 ml-auto font-mono">{elapsed}s</span>

          {/* Copy */}
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium text-ink-400 hover:text-ink-700 dark:hover:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 transition-colors cursor-pointer"
          >
            <Copy size={10} />
            {copied ? 'Copied!' : 'Copy'}
          </button>

          {/* Repeat */}
          {isDone && (
            <button
              onClick={() => onRepeat(getRepeatTask(run, isContinuable))}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium text-amber-700 dark:text-amber-400 border border-amber-500/20 hover:border-amber-500/40 hover:bg-amber-500/10 transition-colors cursor-pointer"
            >
              <RefreshCw size={10} />
              {getRepeatLabel(run, isContinuable)}
            </button>
          )}
        </div>

        <p className="text-[12px] leading-relaxed text-ink-800 dark:text-ink-100 line-clamp-3">
          {run.task}
        </p>
      </div>

      {/* ── Step Feed — flat technical breakdown ───────────────────────────── */}
      <StepFeed phases={run.phases} isActive={run.status === 'running'} />

      {/* ── Result Card — only for successful results (table/list/json), not errors ── */}
      {run.result && run.status !== 'error' && run.status !== 'incomplete' && <ResultCard result={run.result} run={run} />}

      {/* ── Completion footer ──────────────────────────────────────────────── */}
      {isDone && (
        <ReportFooter
          run={run}
          report={run.report}
          brief={brief}
          elapsed={elapsed}
          onRepeat={onRepeat}
          errorExpanded={errorExpanded}
          setErrorExpanded={setErrorExpanded}
        />
      )}
    </motion.div>
  );
}

// ── Report-aware completion footer ──────────────────────────────────────────

interface ReportFooterProps {
  run: AutomateRun;
  report?: FinalRunReport;
  brief: { chips: string[]; total: number; hasMore: boolean };
  elapsed: number;
  onRepeat: (t: string) => void;
  errorExpanded: boolean;
  setErrorExpanded: (fn: (x: boolean) => boolean) => void;
}

function ReportFooter({ run, report, brief, elapsed, onRepeat, errorExpanded, setErrorExpanded }: ReportFooterProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  const rawSummary = report?.summary ?? run.result?.summary ?? '';
  const looksIncomplete =
    /maximum planning cycles|task may be incomplete|could not confirm|not completed/i.test(rawSummary) ||
    /MAX_PLAN_CYCLES/i.test(report?.technicalReason ?? '');

  // Determine visual style based on report status (or fallback to run.status)
  const reportStatus = looksIncomplete ? 'incomplete' : (report?.status ?? (
    run.status === 'done'       ? 'completed' :
    run.status === 'incomplete' ? 'incomplete' :
    run.status === 'error'      ? 'failed' :
    run.status === 'stopped'    ? 'stopped' : 'incomplete'
  ));

  const styles = {
    completed:  { border: 'border-emerald-500/15 bg-emerald-500/[0.03]', accent: 'bg-emerald-500/50', titleColor: 'text-emerald-700 dark:text-emerald-400', iconBg: 'bg-emerald-500/10', iconColor: 'text-emerald-600 dark:text-emerald-400' },
    incomplete: { border: 'border-amber-500/15 bg-amber-500/[0.03]',     accent: 'bg-amber-500/50',   titleColor: 'text-amber-700 dark:text-amber-400',     iconBg: 'bg-amber-500/10',   iconColor: 'text-amber-600 dark:text-amber-400' },
    failed:     { border: 'border-red-500/15 bg-red-500/[0.03]',         accent: 'bg-red-500/50',     titleColor: 'text-red-600 dark:text-red-400',           iconBg: 'bg-red-500/10',     iconColor: 'text-red-500' },
    stopped:    { border: 'border-ink-300/15 bg-ink-100/[0.03] dark:bg-ink-800/[0.03]', accent: 'bg-ink-400/50', titleColor: 'text-ink-500 dark:text-ink-400', iconBg: 'bg-ink-200/50 dark:bg-ink-700/50', iconColor: 'text-ink-400' },
  };
  const s = styles[reportStatus];

  const title = looksIncomplete ? 'Task not completed' : (report?.title ?? (
    reportStatus === 'completed'  ? 'Task completed' :
    reportStatus === 'incomplete' ? 'Task not completed' :
    reportStatus === 'failed'     ? 'Task failed' : 'Task stopped'
  ));

  const summary = rawSummary;
  const didItems = report?.whatWorked.length
    ? report.whatWorked
    : report?.whatSpiderTried.length
    ? report.whatSpiderTried
    : brief.chips;
  const didLabel =
    reportStatus === 'completed' ? 'Done' :
    reportStatus === 'stopped'   ? 'Before stop' :
    'Tried';
  const stateText = report?.currentState || summary;
  const fallbackNextText =
    reportStatus === 'failed'  ? 'Retry the task, try a faster model, or simplify the request.' :
    reportStatus === 'stopped' ? 'Continue if you want to resume from the current page state.' :
    'Continue to give Spider another planning cycle batch from this page.';
  const nextText = reportStatus === 'completed'
    ? ''
    : report?.suggestedNextStep ?? fallbackNextText;
  const taskText = report?.problem ?? run.task;
  const didText = joinBrief(didItems);
  const isContinuableLocal = isRunContinuable(run);
  const continueLabel = getRepeatLabel(run, isContinuableLocal);
  const continueTaskText = getRepeatTask(run, isContinuableLocal);

  // Icon SVGs
  const StatusIcon = () => {
    if (reportStatus === 'completed') return (
      <div className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${s.iconBg}`}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={s.iconColor}>
          <polyline points="20 6 9 17 4 12"/>
        </svg>
      </div>
    );
    if (reportStatus === 'failed') return (
      <div className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${s.iconBg}`}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={s.iconColor}>
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </div>
    );
    if (reportStatus === 'incomplete') return (
      <div className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${s.iconBg}`}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={s.iconColor}>
          <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
        </svg>
      </div>
    );
    // stopped
    return (
      <div className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${s.iconBg}`}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={s.iconColor}>
          <rect x="6" y="6" width="12" height="12" rx="1"/>
        </svg>
      </div>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className={`relative glass rounded-2xl p-3 pl-5 flex flex-col gap-2 overflow-hidden border ${s.border}`}
    >
      {/* Left accent bar */}
      <div className={`absolute left-0 top-0 bottom-0 w-[3px] ${s.accent}`} />

      {/* Header row: icon + title + repeat */}
      <div className="flex items-center gap-3">
        <StatusIcon />
        <div className="flex-1 min-w-0">
          <p className={`text-[11px] font-medium leading-snug ${s.titleColor}`}>{title}</p>
          {summary && (
            <p className="text-[10px] text-ink-500 dark:text-ink-400 mt-0.5 leading-snug">
              {summary.length > 120 ? summary.slice(0, 117) + '...' : summary}
            </p>
          )}
        </div>
        <button
          onClick={() => onRepeat(continueTaskText)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] font-medium text-ink-500 dark:text-ink-300 border border-[var(--spider-border)] hover:border-amber-500/30 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-500/[0.06] transition-colors shrink-0 cursor-pointer"
        >
          <RefreshCw size={9} />
          {continueLabel}
        </button>
      </div>

      {(taskText || didText || stateText || nextText) && (
        <div className="pl-10 flex flex-col gap-1">
          <BriefLine label="Task">{taskText}</BriefLine>
          <BriefLine label={didLabel}>{didText}</BriefLine>
          <BriefLine label="Now">{stateText}</BriefLine>
          <BriefLine label="Next">{nextText}</BriefLine>
        </div>
      )}

      {/* Actions briefing — for completed tasks */}
      {reportStatus === 'completed' && brief.chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pl-10">
          {brief.chips.map((chip, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md
                         text-[9.5px] font-medium leading-tight
                         bg-ink-100/80 dark:bg-ink-800/70
                         text-ink-500 dark:text-ink-400
                         border border-ink-200/60 dark:border-ink-700/50"
            >
              <span className="w-1 h-1 rounded-full bg-emerald-500/60 shrink-0" />
              {chip}
            </span>
          ))}
          {brief.hasMore && (
            <span className="text-[9px] text-ink-400/60 dark:text-ink-500 px-0.5">
              +{brief.total - MAX_BRIEF_CHIPS} more
            </span>
          )}
          <span className="ml-auto text-[9px] text-ink-400/50 dark:text-ink-600 font-mono shrink-0">
            {brief.total} action{brief.total !== 1 ? 's' : ''} · {elapsed}s
          </span>
        </div>
      )}

      {/* Detailed report — expandable for incomplete/failed */}
      {report && (reportStatus === 'incomplete' || reportStatus === 'failed') && (
        <>
          <button
            onClick={() => setDetailsOpen((x) => !x)}
            className="text-[9px] text-ink-400 hover:text-ink-600 dark:hover:text-ink-300 cursor-pointer transition-colors pl-10 text-left"
          >
            {detailsOpen ? 'Hide details' : 'Show details'}
          </button>

          {detailsOpen && (
            <div className="pl-10 flex flex-col gap-1.5 text-[10px] leading-snug">
              {/* What Spider tried */}
              {report.whatSpiderTried.length > 0 && (
                <div>
                  <p className="font-medium text-ink-500 dark:text-ink-400 mb-0.5">What Spider tried:</p>
                  <ul className="flex flex-col gap-0.5">
                    {report.whatSpiderTried.map((item, i) => (
                      <li key={i} className="text-ink-400 dark:text-ink-500 pl-2 before:content-['·'] before:mr-1 before:text-ink-300">{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* What worked */}
              {report.whatWorked.length > 0 && (
                <div>
                  <p className="font-medium text-emerald-600 dark:text-emerald-400/80 mb-0.5">What worked:</p>
                  <ul className="flex flex-col gap-0.5">
                    {report.whatWorked.map((item, i) => (
                      <li key={i} className="text-ink-400 dark:text-ink-500 pl-2 before:content-['·'] before:mr-1 before:text-emerald-500/50">{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* What failed */}
              {report.whatFailed.length > 0 && (
                <div>
                  <p className="font-medium text-red-500/80 dark:text-red-400/70 mb-0.5">Where it got stuck:</p>
                  <ul className="flex flex-col gap-0.5">
                    {report.whatFailed.map((item, i) => (
                      <li key={i} className="text-ink-400 dark:text-ink-500 pl-2 before:content-['·'] before:mr-1 before:text-red-400/50">{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Current state */}
              {report.currentState && (
                <p className="text-ink-400 dark:text-ink-500 italic">{report.currentState}</p>
              )}

              {/* Suggested next step */}
              {report.suggestedNextStep && (
                <p className="text-amber-600/80 dark:text-amber-400/70">
                  <span className="font-medium">Try: </span>{report.suggestedNextStep}
                </p>
              )}
            </div>
          )}
        </>
      )}

      {/* Fallback error display when no report is available */}
      {!report && run.status === 'error' && run.result?.summary && (
        <div className="pl-10">
          <p className="text-[10px] text-red-500/80 dark:text-red-400/70 leading-snug">
            {errorExpanded
              ? truncateError(run.result.summary)
              : truncateError(run.result.summary).slice(0, 72) + (truncateError(run.result.summary).length > 72 ? '...' : '')}
          </p>
          {truncateError(run.result.summary).length > 72 && (
            <button
              onClick={() => setErrorExpanded((x) => !x)}
              className="text-[9px] text-red-500/60 hover:text-red-500/90 mt-0.5 cursor-pointer transition-colors"
            >
              {errorExpanded ? 'Show less' : 'Show more'}
            </button>
          )}
          <p className="text-[9px] text-ink-400 mt-0.5">{getErrorHint(run.result.summary)}</p>
        </div>
      )}
    </motion.div>
  );
}
