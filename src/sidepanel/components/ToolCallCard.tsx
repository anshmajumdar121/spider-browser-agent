// sidepanel/components/ToolCallCard.tsx
// Displays a single agent step (thought + tool call + result) in the timeline.

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import type { AgentEvent } from '../../agent/loop';
import {
  parseStructuredResult,
  buildJsonBlob,
  buildResultSvg,
  downloadBlob,
  shortUrl,
} from '../../utils/structuredResult';
import { humanReadableAction } from '../../utils/humanReadableAction';

// ── Tool SVG icons (no emojis) ────────────────────────────────────────────────

function IconNavigate() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4v4l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 8h.5M12.5 8H13M8 3v.5M8 12.5V13" strokeLinecap="round" />
    </svg>
  );
}

function IconClick() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <path d="M5.5 2L5.5 10L7.5 8.5L9 12L10.5 11.5L9 8H11.5L5.5 2Z" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function IconType() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <rect x="1.75" y="4.75" width="12.5" height="8.5" rx="1.25" />
      <path d="M5 9h6M8 7v4" strokeLinecap="round" />
    </svg>
  );
}

function IconFillForm() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.25" />
      <path d="M4 6h3M4 9h8M4 12h5" strokeLinecap="round" />
    </svg>
  );
}

function IconScroll() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <rect x="5.75" y="1.75" width="4.5" height="12.5" rx="2.25" />
      <path d="M8 5v2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconWait() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 5v3l2 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconReadPage() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <rect x="2.75" y="1.75" width="10.5" height="12.5" rx="1.25" />
      <path d="M5 5.5h6M5 8h6M5 10.5h4" strokeLinecap="round" />
    </svg>
  );
}

function IconExtract() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <path d="M5 2.5h6l1 3H4L5 2.5Z" strokeLinejoin="round" />
      <path d="M4 5.5L5.5 13.5h5L12 5.5" strokeLinejoin="round" />
      <path d="M6.5 8.5L8 10l1.5-1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconAsk() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <path d="M2.75 2.75h10.5a.5.5 0 0 1 .5.5v7a.5.5 0 0 1-.5.5H5.5L2.75 13V3.25a.5.5 0 0 1 0 0Z" strokeLinejoin="round" />
      <path d="M8 5.5v.5M8 8v.5" strokeLinecap="round" />
    </svg>
  );
}

function IconFinish() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M5.5 8.5l2 2L11 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconGeneric() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 7v4M8 5v.5" strokeLinecap="round" />
    </svg>
  );
}

function IconThought() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="7" r="4.5" />
      <circle cx="6" cy="12.5" r="1" />
      <circle cx="4.5" cy="14.5" r="0.75" />
    </svg>
  );
}

function IconWarning() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <path d="M8 2L14.5 13H1.5L8 2Z" strokeLinejoin="round" />
      <path d="M8 6.5v3M8 11v.5" strokeLinecap="round" />
    </svg>
  );
}

function IconQuestion() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M6.5 6.5C6.5 5.5 7 5 8 5s1.5.5 1.5 1.5c0 .8-.5 1.2-1.5 1.5V9" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="8" cy="11" r="0.5" fill="currentColor" />
    </svg>
  );
}

function ToolIcon({ tool }: { tool: string }) {
  const cls = 'text-amber-500 dark:text-amber-400';
  switch (tool) {
    case 'navigate':  return <span className={cls}><IconNavigate /></span>;
    case 'click':     return <span className={cls}><IconClick /></span>;
    case 'type':      return <span className={cls}><IconType /></span>;
    case 'fill_form': return <span className={cls}><IconFillForm /></span>;
    case 'scroll':    return <span className={cls}><IconScroll /></span>;
    case 'waitFor':   return <span className={cls}><IconWait /></span>;
    case 'read_page': return <span className={cls}><IconReadPage /></span>;
    case 'extract':   return <span className={cls}><IconExtract /></span>;
    case 'ask':       return <span className={cls}><IconAsk /></span>;
    case 'finish':    return <span className="text-emerald-500 dark:text-emerald-400"><IconFinish /></span>;
    default:          return <span className={cls}><IconGeneric /></span>;
  }
}

// ── Thought bubble ────────────────────────────────────────────────────────────

/**
 * Strip XML/JSON tool-call markup out of a thought so we never show the user
 * raw `<tool>{...}</tool>` or markdown-fenced JSON. Models occasionally leak
 * their internal format into the prose; this is the last line of defence.
 */
function sanitizeThought(raw: string): string {
  return raw
    // Unwrap <thought>…</thought>
    .replace(/<thought>([\s\S]*?)<\/thought>/gi, '$1')
    // Remove any <plan>…</plan> or <tool…>…</tool…> blocks
    .replace(/<plan>[\s\S]*?<\/plan>/gi, '')
    .replace(/<tool[^>]*>[\s\S]*?<\/tool[^>]*>/gi, '')
    // Remove fenced code blocks (json, etc.)
    .replace(/```[\s\S]*?```/g, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

export function ThoughtBubble({ content }: { content: string }) {
  const [open, setOpen] = useState(false);
  const clean = sanitizeThought(content);
  if (!clean) return null;
  const preview = clean.slice(0, 90) + (clean.length > 90 ? '…' : '');

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-start gap-2 px-1"
    >
      <span className="mt-0.5 text-ink-400 shrink-0"><IconThought /></span>
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-left text-[11px] italic text-ink-500 dark:text-ink-400 hover:text-ink-700 dark:hover:text-ink-200"
      >
        {open ? clean : preview}
      </button>
    </motion.div>
  );
}

// ── Tool call card ────────────────────────────────────────────────────────────

interface ToolCardProps {
  tool: string;
  args: Record<string, unknown>;
  stepId: string;
  status: 'running' | 'ok' | 'error';
  result?: string;
  error?: string;
  durationMs?: number;
}

export function ToolCallCard({ tool, args, status, result, error, durationMs }: ToolCardProps) {
  const [expanded, setExpanded] = useState(false);

  // Use the unified human-readable formatter — eliminates the raw JSON fallback
  // that produced labels like `evaluate({"expression":"Array.from(document...`.
  const label = humanReadableAction({ tool, ...args }).label;

  return (
    <motion.div
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      className="flex items-start gap-2.5"
    >
      {/* Icon + status dot */}
      <div className="relative mt-0.5 shrink-0">
        <ToolIcon tool={tool} />
        {status === 'running' && (
          <span className="absolute -bottom-0.5 -right-1 h-2 w-2 animate-pulse rounded-full bg-amber-400" />
        )}
        {status === 'ok' && (
          <span className="absolute -bottom-0.5 -right-1 h-2 w-2 rounded-full bg-emerald-400" />
        )}
        {status === 'error' && (
          <span className="absolute -bottom-0.5 -right-1 h-2 w-2 rounded-full bg-red-400" />
        )}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <button
          onClick={() => (result || error) && setExpanded((e) => !e)}
          className="flex w-full items-center gap-2 text-left"
        >
          {/* min-w-0 flex-1 are required: without min-w-0 the flex item never
              shrinks below content size, so overflow:hidden / text-overflow:ellipsis
              (from Tailwind's `truncate`) never fires on long labels. */}
          <span className={`text-[13px] font-medium truncate flex-1 min-w-0 ${
            status === 'error' ? 'text-red-700 dark:text-red-300' : 'text-ink-800 dark:text-ink-100'
          }`}>
            {label}
          </span>
          {durationMs !== undefined && status !== 'running' && (
            <span className="ml-auto shrink-0 text-[10px] text-ink-400">{durationMs}ms</span>
          )}
        </button>

        <AnimatePresence>
          {expanded && (result || error) && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <pre className={`mt-1 rounded-lg p-2 text-[10px] font-mono whitespace-pre-wrap break-all ${
                error
                  ? 'bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300'
                  : 'bg-ink-100/50 text-ink-700 dark:bg-ink-800/30 dark:text-ink-300'
              }`}>
                {error ?? result}
              </pre>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

// ── Ask card ──────────────────────────────────────────────────────────────────
//
// Three rendering modes:
//   1. ALLOW_DENY:  — permission request for destructive tools (replace_editor_content, etc.)
//                    Shows Allow / Deny / "Always allow for this task"
//   2. Sensitive     — for passwords, payments, account deletion etc.
//                    Shows Allow / Deny
//   3. Regular       — text input for arbitrary questions

const SENSITIVE_KEYWORDS = ['purchase', 'pay', 'delete', 'remove', 'submit payment', 'confirm purchase'];

function isSensitiveQuestion(question: string): boolean {
  const lower = question.toLowerCase();
  return SENSITIVE_KEYWORDS.some((kw) => lower.includes(kw));
}

// ── Continue-pause card — MAX_CYCLES_PAUSE: prefix ───────────────────────────
// Shown when Spider has exhausted its planning-cycle budget but the task is not
// yet complete. The user can grant another batch of cycles or stop here.

function ContinuePauseCard({
  rawQuestion, onAnswer,
}: {
  rawQuestion: string;
  onAnswer: (answer: string) => void;
}) {
  // Format: MAX_CYCLES_PAUSE:<batchSize>:<cyclesUsed>:<reason>
  const body = rawQuestion.replace(/^MAX_CYCLES_PAUSE:/, '');
  const firstColon  = body.indexOf(':');
  const secondColon = body.indexOf(':', firstColon + 1);
  const batchSize   = firstColon  >= 0 ? body.slice(0, firstColon)                 : '12';
  const cyclesUsed  = secondColon >= 0 ? body.slice(firstColon + 1, secondColon)   : body.slice(firstColon + 1);
  const reason      = secondColon >= 0 ? body.slice(secondColon + 1)               : 'Task not yet complete.';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass rounded-2xl p-4 flex flex-col gap-3 border border-amber-500/30 bg-amber-500/[0.04]"
    >
      {/* Header */}
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            className="text-amber-500 dark:text-amber-400">
            <circle cx="12" cy="12" r="10"/>
            <polyline points="12 6 12 12 16 14"/>
          </svg>
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[12px] font-semibold text-amber-700 dark:text-amber-300 leading-snug">
            Used {cyclesUsed} planning cycles — task not finished yet
          </p>
          {reason && (
            <p className="mt-1 text-[11px] leading-snug text-ink-600 dark:text-ink-300">
              {reason}
            </p>
          )}
        </div>
      </div>

      {/* Buttons */}
      <div className="flex flex-col gap-1.5">
        {/* Primary: auto-run until complete */}
        <button
          onClick={() => onAnswer('auto')}
          className="w-full h-9 rounded-xl bg-amber-500 text-[12px] font-semibold text-white
                     hover:bg-amber-400 active:scale-95 transition-all cursor-pointer"
        >
          Keep going until done
        </button>
        {/* Secondary: one more batch */}
        <button
          onClick={() => onAnswer('continue')}
          className="w-full h-8 rounded-xl glass border border-ink-300/20 text-[11px] font-medium
                     text-ink-600 dark:text-ink-300 hover:brightness-105 active:scale-95
                     transition-all cursor-pointer"
        >
          Continue — {batchSize} more cycles
        </button>
        {/* Tertiary: stop */}
        <button
          onClick={() => onAnswer('stop')}
          className="w-full h-6 rounded-lg text-[10px] font-medium
                     text-ink-400 dark:text-ink-500 hover:text-red-500 dark:hover:text-red-400
                     transition-colors cursor-pointer"
        >
          Stop here
        </button>
      </div>
    </motion.div>
  );
}

// ── Permission card — ALLOW_DENY: prefix ─────────────────────────────────────

function PermissionCard({
  rawQuestion, onAnswer,
}: {
  rawQuestion: string;
  onAnswer: (answer: string) => void;
}) {
  // Strip the "ALLOW_DENY: " prefix, format for display
  const body = rawQuestion.replace(/^ALLOW_DENY:\s*/i, '');
  const [header, ...rest] = body.split('\n\n');
  const preview = rest.join('\n\n').trim();

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass rounded-2xl p-4 flex flex-col gap-3 border border-amber-500/30 bg-amber-500/[0.04]"
    >
      {/* Header */}
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            className="text-amber-500 dark:text-amber-400">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[12px] font-semibold text-amber-700 dark:text-amber-300 leading-snug">
            {header || 'Spider wants to modify page content'}
          </p>
          {preview && (
            <pre className="mt-2 text-[10px] leading-relaxed text-ink-600 dark:text-ink-300
                            bg-ink-100/60 dark:bg-ink-800/60 rounded-lg p-2
                            max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono">
              {preview}
            </pre>
          )}
        </div>
      </div>

      {/* Buttons */}
      <div className="flex flex-col gap-1.5">
        <div className="flex gap-2">
          <button
            onClick={() => onAnswer('allow')}
            className="flex-1 h-9 rounded-xl bg-amber-500 text-[12px] font-semibold text-white
                       hover:bg-amber-400 active:scale-95 transition-all cursor-pointer"
          >
            Allow
          </button>
          <button
            onClick={() => onAnswer('deny')}
            className="flex-1 h-9 rounded-xl glass border border-ink-300/25 text-[12px] font-medium
                       text-ink-600 dark:text-ink-300 hover:brightness-105 active:scale-95 transition-all cursor-pointer"
          >
            Deny
          </button>
        </div>
        {/* Always-allow — subtle secondary row */}
        <button
          onClick={() => onAnswer('always_allow')}
          className="w-full h-7 rounded-lg text-[10px] font-medium
                     text-ink-400 dark:text-ink-500 hover:text-amber-600 dark:hover:text-amber-400
                     hover:bg-amber-500/[0.06] transition-colors cursor-pointer"
        >
          Always allow for this task
        </button>
      </div>
    </motion.div>
  );
}

export function AskCard({
  question, onAnswer,
}: {
  question: string;
  onAnswer: (answer: string) => void;
}) {
  const [text, setText] = useState('');

  function submit() {
    if (!text.trim()) return;
    onAnswer(text.trim());
    setText('');
  }

  // ── Mode 4: Max-cycles pause — Continue / Stop ────────────────────────────
  if (question.startsWith('MAX_CYCLES_PAUSE:')) {
    return <ContinuePauseCard rawQuestion={question} onAnswer={onAnswer} />;
  }

  // ── Mode 1: Permission request ─────────────────────────────────────────────
  if (question.startsWith('ALLOW_DENY:')) {
    return <PermissionCard rawQuestion={question} onAnswer={onAnswer} />;
  }

  // ── Mode 2: Sensitive confirmation (payments, delete, etc.) ────────────────
  const sensitive = isSensitiveQuestion(question);
  if (sensitive) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass rounded-2xl p-4 flex flex-col gap-3 border border-amber-400/40 bg-amber-50/20 dark:bg-amber-950/20"
      >
        <div className="flex items-start gap-2">
          <span className="text-amber-500 dark:text-amber-400 mt-0.5 shrink-0"><IconWarning /></span>
          <p className="text-[13px] font-medium text-amber-800 dark:text-amber-200">{question}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onAnswer('allow')}
            className="flex-1 h-9 rounded-xl bg-amber-400 text-[13px] font-medium text-ink-900
                       hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Allow
          </button>
          <button
            onClick={() => onAnswer('deny')}
            className="flex-1 h-9 rounded-xl glass border border-ink-300/30 text-[13px] font-medium
                       text-ink-700 dark:text-ink-200 hover:brightness-105 transition-colors cursor-pointer"
          >
            Deny
          </button>
        </div>
      </motion.div>
    );
  }

  // ── Mode 3: Regular text question ──────────────────────────────────────────
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass rounded-2xl p-4 flex flex-col gap-3"
    >
      <div className="flex items-start gap-2">
        <span className="text-ink-500 dark:text-ink-300 mt-0.5 shrink-0"><IconQuestion /></span>
        <p className="text-[13px] text-ink-800 dark:text-ink-100">{question}</p>
      </div>
      <div className="flex gap-2">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="Your answer…"
          className="flex-1 glass h-9 rounded-xl px-3 text-[13px] text-ink-900 dark:text-ink-50
                     placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-amber-400/50"
        />
        <button
          onClick={submit}
          disabled={!text.trim()}
          className="h-9 px-4 rounded-xl bg-amber-400 text-[13px] font-medium text-ink-900
                     hover:bg-amber-300 disabled:opacity-50 transition-colors cursor-pointer"
        >
          Send
        </button>
      </div>
    </motion.div>
  );
}

// ── Spider logo mark (shared between header and thinking card) ────────────────

export function SpiderMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="16" cy="13" rx="4.5" ry="4" fill="currentColor" />
      <ellipse cx="16" cy="21" rx="5.5" ry="5" fill="currentColor" />
      <path d="M12 11.5C9.5 9 5 6.5 3.5 7.5"    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20 11.5C22.5 9 27 6.5 28.5 7.5"  stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M11.5 13C8.5 12 4 12 2.5 13.5"    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20.5 13C23.5 12 28 12 29.5 13.5"  stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M11 15.5C8 17 4 19.5 3 21.5"       stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M21 15.5C24 17 28 19.5 29 21.5"    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 19C9.5 21.5 6 25.5 5 27.5"     stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20 19C22.5 21.5 26 25.5 27 27.5"  stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="14" cy="11.5" r="1" fill="white" opacity="0.9" />
      <circle cx="18" cy="11.5" r="1" fill="white" opacity="0.9" />
    </svg>
  );
}

// ── Thinking skeleton card ────────────────────────────────────────────────────
// Premium loading UI shown while the agent is processing between cycles.
// Cycles through real status messages so the user knows what is actually
// happening, shows the active model, and has a subtle "web being spun"
// progress shimmer at the bottom.

const THINKING_MESSAGES = [
  'Reading page elements',
  'Indexing interactive controls',
  'Capturing visual context',
  'Consulting the model',
  'Building the action plan',
  'Choosing next steps',
];

export function ThinkingSkeletonCard({
  modelName,
  cycle,
  maxCycles,
}: {
  modelName?: string;
  cycle?: number;
  maxCycles?: number;
}) {
  const [msgIdx, setMsgIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(
      () => setMsgIdx((i) => (i + 1) % THINKING_MESSAGES.length),
      1500,
    );
    return () => clearInterval(t);
  }, []);

  const showCycle = typeof cycle === 'number' && typeof maxCycles === 'number';

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      className="relative overflow-hidden rounded-2xl border border-amber-400/25
                 bg-gradient-to-br from-amber-50/40 via-amber-50/10 to-transparent
                 dark:from-amber-950/30 dark:via-amber-950/10
                 px-3.5 py-3 shadow-[0_2px_18px_-8px_rgba(217,135,15,0.4)]"
    >
      <div className="flex items-center gap-3">
        {/* Spider badge with breathing amber halo */}
        <div className="relative h-9 w-9 shrink-0">
          {/* Outer halo: breathes wider */}
          <motion.div
            className="absolute inset-0 rounded-2xl bg-amber-400/30 blur-md"
            animate={{ scale: [1, 1.45, 1], opacity: [0.35, 0.75, 0.35] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
          />
          {/* Inner halo: tighter pulse */}
          <motion.div
            className="absolute inset-0 rounded-2xl bg-amber-400/40 blur-sm"
            animate={{ scale: [1, 1.15, 1], opacity: [0.4, 0.7, 0.4] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          />
          {/* Solid badge */}
          <div
            className="relative h-9 w-9 rounded-2xl grid place-items-center
                       bg-gradient-to-br from-amber-300 via-amber-400 to-amber-500
                       shadow-[inset_0_1px_0_0_rgba(255,255,255,0.4),0_2px_10px_-2px_rgba(217,135,15,0.7)]
                       text-ink-900"
          >
            <SpiderMark size={18} />
          </div>
        </div>

        {/* Status text — rotates through real activity */}
        <div className="flex-1 min-w-0">
          <div className="relative h-[15px]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={msgIdx}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.25, ease: 'easeOut' }}
                className="absolute inset-x-0 text-[12.5px] font-medium tracking-tight
                           text-ink-800 dark:text-ink-100 truncate"
              >
                {THINKING_MESSAGES[msgIdx]}
                <motion.span
                  className="inline-block ml-0.5 text-amber-600 dark:text-amber-400"
                  animate={{ opacity: [0.2, 1, 0.2] }}
                  transition={{ duration: 1.2, repeat: Infinity }}
                >
                  …
                </motion.span>
              </motion.p>
            </AnimatePresence>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[9.5px] font-mono uppercase
                          tracking-[0.14em] text-amber-700/80 dark:text-amber-300/70">
            {modelName && (
              <>
                <span className="truncate">via {modelName}</span>
                {showCycle && <span className="text-amber-700/40 dark:text-amber-300/30">·</span>}
              </>
            )}
            {showCycle && (
              <span>
                step {cycle}/{maxCycles}
              </span>
            )}
          </div>
        </div>

        {/* Three opacity-pulsing micro dots */}
        <div className="flex gap-1 shrink-0">
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="h-1.5 w-1.5 rounded-full bg-amber-500"
              animate={{ opacity: [0.25, 1, 0.25], scale: [0.85, 1.05, 0.85] }}
              transition={{ duration: 1.2, delay: i * 0.18, repeat: Infinity, ease: 'easeInOut' }}
            />
          ))}
        </div>
      </div>

      {/* Bottom shimmer — a thin amber glint sweeps left-to-right like a web being spun */}
      <div className="absolute bottom-0 left-0 right-0 h-px bg-amber-400/15 overflow-hidden">
        <motion.div
          className="h-full w-1/3
                     bg-gradient-to-r from-transparent via-amber-400 to-transparent"
          animate={{ x: ['-100%', '400%'] }}
          transition={{ duration: 2, repeat: Infinity, ease: 'linear' }}
        />
      </div>
    </motion.div>
  );
}

// ── Screenshot card ───────────────────────────────────────────────────────────
// Shows the page screenshot the agent captured before planning. Clicking expands
// it to full width so users can see exactly what the agent saw.

export function ScreenshotCard({ data }: { data: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl overflow-hidden border border-amber-400/20 cursor-pointer"
      onClick={() => setExpanded((e) => !e)}
      title={expanded ? 'Click to collapse' : 'Click to expand'}
    >
      <div className="flex items-center justify-between px-2.5 py-1.5
                      bg-amber-50/40 dark:bg-amber-950/20 border-b border-amber-400/15">
        <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
          {/* Camera icon */}
          <svg viewBox="0 0 16 16" fill="none" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5">
            <rect x="1.5" y="4.5" width="13" height="9" rx="1.5" />
            <circle cx="8" cy="9" r="2.5" />
            <path d="M5.5 4.5L6.5 2.5h3l1 2" strokeLinejoin="round" />
          </svg>
          <span className="text-[10px] font-medium">Spider sees</span>
        </div>
        <span className="text-[10px] text-ink-400">{expanded ? '▲ collapse' : '▼ expand'}</span>
      </div>
      <img
        src={data}
        alt="Current browser state"
        className={`w-full object-cover transition-all duration-200 ${expanded ? 'max-h-[400px]' : 'max-h-[90px]'} object-top`}
      />
    </motion.div>
  );
}

// ── Plan card ─────────────────────────────────────────────────────────────────
// Shows the full action plan before it starts executing. Each step gets a
// status indicator that updates as execution progresses.

export function PlanCard({
  steps,
  executedCount,
}: {
  steps: Array<{ tool: string; args: Record<string, unknown>; label: string }>;
  executedCount: number; // how many steps have tool_end events so far
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass rounded-xl p-3 border border-amber-400/20"
    >
      <div className="flex items-center gap-1.5 mb-2">
        <div className="h-4 w-4 rounded-md grid place-items-center
                        bg-gradient-to-br from-amber-300 to-amber-500 text-ink-900 shrink-0">
          <SpiderMark size={10} />
        </div>
        <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
          Plan — {steps.length} step{steps.length !== 1 ? 's' : ''}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        {steps.map((s, i) => {
          const isFinish = s.tool === 'finish';
          const isDone   = i < executedCount;
          const isActive = i === executedCount && !isFinish;
          return (
            <div key={i} className={`flex items-start gap-2 text-[11px] transition-opacity ${
              isDone ? 'opacity-50' : 'opacity-100'
            }`}>
              {/* Status dot */}
              <span className={`mt-0.5 shrink-0 h-3.5 w-3.5 rounded-full flex items-center justify-center text-[8px] font-bold ${
                isFinish  ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400' :
                isDone    ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400' :
                isActive  ? 'bg-amber-400 text-ink-900 animate-pulse' :
                            'bg-ink-200/60 dark:bg-ink-700/60 text-ink-400'
              }`}>
                {isDone || isFinish ? '✓' : i + 1}
              </span>
              <span className={`leading-tight ${
                isActive ? 'text-amber-800 dark:text-amber-200 font-medium' :
                isDone   ? 'text-ink-400 dark:text-ink-500 line-through' :
                           'text-ink-600 dark:text-ink-300'
              }`}>
                {s.label}
              </span>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}

// ── Finish card ───────────────────────────────────────────────────────────────

// ── User query card ────────────────────────────────────────────────────────────
// Pinned at the top of each task session — shows what the user asked. Right-aligned
// like a sent chat message. When multiple tasks are in the timeline (history mode),
// each task starts with its own UserQueryCard preceded by a thin divider.

/** Inline-parsed enrichment: extract user-facing task + URLs from agent prefix. */
function parseEnrichedTask(text: string): { task: string; urls: string[] } {
  if (!text.startsWith('Visit these URLs in order')) return { task: text, urls: [] };
  const m = text.match(/URLs:\n([\s\S]*?)\n\nTask: ([\s\S]*)$/);
  if (!m) return { task: text, urls: [] };
  const urls = m[1].split('\n').map((l) => l.replace(/^\d+\.\s*/, '').trim()).filter(Boolean);
  return { task: m[2].trim(), urls };
}

export function UserQueryCard({
  task, isFirst, onRepeat, taskIndex,
}: {
  task: string;
  isFirst: boolean;
  onRepeat?: (task: string) => void;
  taskIndex?: number;
}) {
  const [copied, setCopied] = useState(false);
  const { task: displayTask, urls: parsedUrls } = parseEnrichedTask(task);

  async function handleCopy() {
    try {
      // Copy only the user-readable task (no enrichment prefix)
      await navigator.clipboard.writeText(displayTask);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* clipboard unavailable */ }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className="flex flex-col gap-3"
    >
      {!isFirst && (
        <div className="my-2 flex items-center gap-3">
          <span className="h-px flex-1 bg-ink-200/40 dark:bg-ink-700/40" />
          <span className="text-[9px] font-mono uppercase tracking-[0.22em] text-ink-400 dark:text-ink-500">
            new task
          </span>
          <span className="h-px flex-1 bg-ink-200/40 dark:bg-ink-700/40" />
        </div>
      )}
      <div className="flex justify-end">
        <div
          className="max-w-[88%] rounded-2xl rounded-tr-md
                     border border-amber-500/25
                     bg-gradient-to-br from-amber-500/[0.10] via-amber-500/[0.06] to-transparent
                     px-4 py-2.5
                     shadow-[0_1px_12px_-6px_rgba(245,158,11,0.4)]"
        >
          <p className="text-[8.5px] font-mono uppercase tracking-[0.22em] text-amber-700/70 dark:text-amber-300/65 mb-1">
            {taskIndex ? `Task ${taskIndex} · You asked` : 'You asked'}
          </p>
          <p className="whitespace-pre-wrap text-[13px] leading-snug text-ink-900 dark:text-ink-50">
            {displayTask}
          </p>
          {parsedUrls.length > 0 && (
            <div className="mt-1.5 flex flex-col gap-0.5">
              {parsedUrls.map((u, i) => (
                <a
                  key={i}
                  href={u}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] font-mono text-amber-700/80 dark:text-amber-300/70
                             hover:text-amber-600 dark:hover:text-amber-200 truncate"
                  title={u}
                >
                  {i + 1}. {u}
                </a>
              ))}
            </div>
          )}

          {/* Copy + Repeat action bar */}
          <div className="mt-2 pt-1.5 border-t border-amber-500/15 flex items-center gap-1.5">
            <button
              onClick={handleCopy}
              aria-label="Copy task"
              title="Copy task"
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                          transition-colors cursor-pointer
                          ${copied
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-700/60 dark:text-amber-300/55 hover:text-amber-700 dark:hover:text-amber-300'}`}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                {copied ? (
                  <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <>
                    <rect x="9" y="9" width="13" height="13" rx="2" />
                    <path d="M5 15V5a2 2 0 012-2h10" />
                  </>
                )}
              </svg>
              {copied ? 'Copied' : 'Copy'}
            </button>

            {onRepeat && (
              <button
                onClick={() => onRepeat(task)}
                aria-label="Repeat this task"
                title="Repeat — re-run this task"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                           text-amber-700/60 dark:text-amber-300/55
                           hover:text-amber-700 dark:hover:text-amber-300
                           transition-colors cursor-pointer"
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="17 1 21 5 17 9" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M3 11V9a4 4 0 014-4h14" strokeLinecap="round" />
                  <polyline points="7 23 3 19 7 15" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M21 13v2a4 4 0 01-4 4H3" strokeLinecap="round" />
                </svg>
                Repeat
              </button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export function FinishCard({ summary, task, taskLabel }: { summary: string; task?: string; taskLabel?: string }) {
  // Strip any leaked XML/JSON markup. Models occasionally produce something
  // like `<thought>...</thought> <tool>{...}</tool>` and earlier versions of
  // the parser used that whole blob as a finish summary. Clean it before showing.
  const clean = sanitizeThought(summary) || 'Task complete.';
  const structured = parseStructuredResult(clean);
  const [showRaw, setShowRaw] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  async function handleCopySummary() {
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 1200);
    } catch { /* clipboard unavailable */ }
  }

  function handleExportJson() {
    if (!structured) return;
    const blob = buildJsonBlob(task ?? '', structured);
    downloadBlob(blob, `spider-${(taskLabel ?? 'result').toLowerCase().replace(/\s+/g, '-')}.json`);
  }

  function handleExportSvg() {
    if (!structured) return;
    const svg = buildResultSvg(task ?? '', structured, taskLabel ?? 'Result');
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    downloadBlob(blob, `spider-${(taskLabel ?? 'result').toLowerCase().replace(/\s+/g, '-')}.svg`);
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      className="relative"
    >
      <div
        className="relative overflow-hidden rounded-2xl
                   border border-amber-400/20
                   bg-gradient-to-br from-amber-500/[0.06] via-amber-500/[0.02] to-transparent
                   dark:from-amber-500/[0.08] dark:via-amber-500/[0.03]
                   px-5 py-4"
      >
        <div className="absolute left-0 top-4 bottom-4 w-[2px] rounded-full bg-amber-500/70" />

        <div className="pl-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div
                className="h-5 w-5 grid place-items-center rounded-full
                           bg-gradient-to-br from-amber-300 to-amber-500
                           shadow-[inset_0_1px_0_0_rgba(255,255,255,0.35),0_0_10px_-2px_rgba(245,158,11,0.55)]"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
                     stroke="#1a0e00" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <span className="text-[9.5px] font-mono uppercase tracking-[0.2em] text-amber-700/80 dark:text-amber-300/75">
                Result {structured && `· ${structured.rows.length} rows`}
              </span>
            </div>
          </div>

          {/* Structured table view */}
          {structured ? (
            <>
              <div className="rounded-lg overflow-hidden border border-amber-500/15 mb-2.5">
                <table className="w-full text-[11px] leading-tight">
                  <thead>
                    <tr className="bg-amber-500/[0.08]">
                      {structured.columns.map((c) => (
                        <th key={c} className="px-2 py-1.5 text-left font-mono uppercase tracking-[0.1em]
                                              text-[9px] text-amber-700/80 dark:text-amber-300/70">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {structured.rows.map((row, ri) => (
                      <tr key={ri} className={ri % 2 ? 'bg-black/[0.02] dark:bg-white/[0.02]' : ''}>
                        {structured.columns.map((c) => {
                          const v = row[c];
                          if (c === 'URL' && v && v !== '—') {
                            return (
                              <td key={c} className="px-2 py-1.5 align-top">
                                <a href={v} target="_blank" rel="noopener noreferrer"
                                   className="font-mono text-amber-700/85 dark:text-amber-300/80
                                              hover:text-amber-600 dark:hover:text-amber-200
                                              hover:underline underline-offset-2 break-all"
                                   title={v}>
                                  {shortUrl(v)}
                                </a>
                              </td>
                            );
                          }
                          return (
                            <td key={c} className="px-2 py-1.5 align-top text-ink-800 dark:text-ink-100 break-words">
                              {v || '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Action bar */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  onClick={handleCopySummary}
                  aria-label="Copy summary"
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                              transition-colors cursor-pointer
                              ${copiedSummary
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-ink-400 dark:text-[rgba(242,231,210,0.4)] hover:text-amber-700 dark:hover:text-amber-400'}`}
                >
                  {copiedSummary ? '✓ Copied' : 'Copy'}
                </button>
                <button
                  onClick={handleExportJson}
                  aria-label="Export as JSON"
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                             text-ink-400 dark:text-[rgba(242,231,210,0.4)]
                             hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer"
                >
                  Export JSON
                </button>
                <button
                  onClick={handleExportSvg}
                  aria-label="Export as SVG"
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                             text-ink-400 dark:text-[rgba(242,231,210,0.4)]
                             hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer"
                >
                  Export SVG
                </button>
                <button
                  onClick={() => setShowRaw((v) => !v)}
                  aria-label={showRaw ? 'Hide raw output' : 'Show raw output'}
                  className="ml-auto flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                             text-ink-400 dark:text-[rgba(242,231,210,0.4)]
                             hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer"
                >
                  {showRaw ? '▴ Hide raw' : '▾ Raw'}
                </button>
              </div>

              {showRaw && (
                <pre className="mt-2 text-[10.5px] leading-relaxed text-ink-700 dark:text-ink-200
                                whitespace-pre-wrap font-mono bg-black/[0.03] dark:bg-white/[0.03]
                                rounded-md px-2 py-1.5 max-h-60 overflow-y-auto">
                  {clean}
                </pre>
              )}
            </>
          ) : (
            <>
              {/* Fallback: plain text + Copy button only */}
              <p className="text-[13.5px] leading-[1.55] text-ink-900 dark:text-ink-50 font-medium">
                {clean}
              </p>
              <button
                onClick={handleCopySummary}
                aria-label="Copy result"
                className={`mt-2 flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                            transition-colors cursor-pointer
                            ${copiedSummary
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-ink-400 dark:text-[rgba(242,231,210,0.4)] hover:text-amber-700 dark:hover:text-amber-400'}`}
              >
                {copiedSummary ? '✓ Copied' : 'Copy'}
              </button>
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// ── Aggregate: renders the full event stream ──────────────────────────────────

interface StepState {
  stepId: string;
  tool: string;
  args: Record<string, unknown>;
  status: 'running' | 'ok' | 'error';
  result?: string;
  error?: string;
  durationMs?: number;
}

// Timeline items — each represents one visual block in the timeline.
// Screenshots and plans appear inline at the cycle where they occurred.
type TimelineItem =
  | { kind: 'user_task';  task: string; taskIndex: number }
  | { kind: 'screenshot'; data: string }
  | { kind: 'plan';       thought?: string; steps: Array<{ tool: string; args: Record<string, unknown>; label: string }>; executedIds: Set<string> }
  | { kind: 'step';       thought?: string; step: StepState }
  | { kind: 'recovery';   reason: string; tool: string }
  | { kind: 'ask';        thought?: string; question: string }
  | { kind: 'finish';     thought?: string; summary: string; taskText: string; taskIndex: number }
  | { kind: 'error';      thought?: string; error: string };

export function AgentTimeline({
  events,
  onAnswer,
  onRepeat,
}: {
  events: AgentEvent[];
  onAnswer: (answer: string) => void;
  onRepeat?: (task: string) => void;
}) {
  const stepMap = new Map<string, StepState>();
  const items: TimelineItem[] = [];
  let pendingThought: string | undefined;
  let activePlan: Extract<TimelineItem, { kind: 'plan' }> | undefined;
  let taskCounter = 0;
  let currentTaskText = '';

  events.forEach((ev) => {
    switch (ev.t) {
      case 'user_task':
        taskCounter += 1;
        currentTaskText = ev.task;
        items.push({ kind: 'user_task', task: ev.task, taskIndex: taskCounter });
        activePlan = undefined;
        pendingThought = undefined;
        break;

      case 'thought':
        pendingThought = ev.content;
        break;

      case 'screenshot':
        // Collapse consecutive screenshots — only keep the latest per cycle
        if (items.length > 0 && items[items.length - 1].kind === 'screenshot') {
          (items[items.length - 1] as Extract<TimelineItem, { kind: 'screenshot' }>).data = ev.data;
        } else {
          items.push({ kind: 'screenshot', data: ev.data });
        }
        break;

      case 'plan': {
        const planItem: Extract<TimelineItem, { kind: 'plan' }> = {
          kind: 'plan',
          thought: pendingThought,
          steps: ev.steps,
          executedIds: new Set<string>(),
        };
        items.push(planItem);
        activePlan = planItem;
        pendingThought = undefined;
        break;
      }

      case 'tool_start': {
        const step: StepState = {
          stepId: ev.stepId,
          tool: ev.tool,
          args: ev.args,
          status: 'running',
        };
        stepMap.set(ev.stepId, step);
        // Only add individual step card if there is no active plan card
        // (plan card already shows all steps; individual cards give expanded detail)
        items.push({ kind: 'step', thought: pendingThought, step });
        pendingThought = undefined;
        break;
      }

      case 'tool_end': {
        const step = stepMap.get(ev.stepId);
        if (step) {
          step.status     = ev.ok ? 'ok' : 'error';
          step.result     = ev.result;
          step.error      = ev.error;
          step.durationMs = ev.durationMs;

          // Recovery breadcrumb: if a tool failed AND the run continues
          // (not the last event, and no error/finish follows), insert a marker.
          if (!ev.ok) {
            items.push({
              kind: 'recovery',
              reason: ev.error?.slice(0, 80) ?? 'Step failed',
              tool: step.tool,
            });
          }
        }
        // Mark this step as executed in the active plan
        activePlan?.executedIds.add(ev.stepId);
        break;
      }

      case 'ask':
        items.push({ kind: 'ask', thought: pendingThought, question: ev.question });
        pendingThought = undefined;
        break;

      case 'finish':
        items.push({
          kind: 'finish',
          thought: pendingThought,
          summary: ev.summary,
          taskText: currentTaskText,
          taskIndex: taskCounter || 1,
        });
        pendingThought = undefined;
        activePlan = undefined;
        break;

      case 'error':
        items.push({ kind: 'error', thought: pendingThought, error: ev.error });
        pendingThought = undefined;
        break;
    }
  });

  return (
    <div className="flex flex-col gap-2.5">
      {items.map((item, idx) => (
        <div key={idx} className="flex flex-col gap-1.5">
          {/* Thought bubbles intentionally suppressed — the plan card, tool
              cards, and finish card already tell the user what's happening.
              Six rambling thought bubbles add noise without information. */}

          {item.kind === 'user_task' && (
            <UserQueryCard task={item.task} isFirst={idx === 0} onRepeat={onRepeat} taskIndex={item.taskIndex} />
          )}

          {item.kind === 'screenshot' && (
            <ScreenshotCard data={item.data} />
          )}

          {item.kind === 'plan' && (
            <PlanCard steps={item.steps} executedCount={item.executedIds.size} />
          )}

          {item.kind === 'step' && (
            <ToolCallCard {...item.step} />
          )}

          {item.kind === 'recovery' && (
            <motion.div
              initial={{ opacity: 0, x: -4 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.2 }}
              className="ml-3 mt-0.5 flex items-center gap-2 px-2.5 py-1.5 rounded-lg
                         border border-amber-500/30 bg-amber-500/[0.06] max-w-fit"
            >
              <motion.svg
                width="11" height="11" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2"
                className="text-amber-600 dark:text-amber-400 shrink-0"
                animate={{ rotate: 360 }}
                transition={{ duration: 2, repeat: Infinity, ease: 'linear' }}
              >
                <polyline points="23 4 23 10 17 10" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M20.49 15a9 9 0 11-2.12-9.36L23 10" strokeLinecap="round" />
              </motion.svg>
              <div className="flex flex-col">
                <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300 leading-tight">
                  Trying recovery — re-planning after {item.tool} failed
                </span>
                <span className="text-[9px] font-mono text-amber-600/70 dark:text-amber-400/55 leading-tight truncate max-w-[260px]"
                      title={item.reason}>
                  {item.reason}
                </span>
              </div>
            </motion.div>
          )}

          {item.kind === 'ask' && (
            <AskCard question={item.question} onAnswer={onAnswer} />
          )}

          {item.kind === 'finish' && (
            <FinishCard summary={item.summary} task={item.taskText} taskLabel={`Task ${item.taskIndex}`} />
          )}

          {item.kind === 'error' && (
            <div className="flex items-start gap-2 rounded-xl bg-red-50/60 dark:bg-red-950/30
                            border border-red-200/40 px-3 py-2.5">
              <span className="mt-0.5 shrink-0 text-red-500"><IconWarning /></span>
              <p className="text-[12px] text-red-700 dark:text-red-300">{item.error}</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
