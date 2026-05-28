// sidepanel/components/AgentTab.tsx
// Automate tab: Browser Context Groups → RunBundle (TaskCard + PhaseBreakdown + RepeatCard)

import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { AgentStatus } from '../hooks/useAgentEvents';
import type { AgentEvent } from '../../agent/loop';
import { useAutomateState } from '../hooks/useAutomateState';
import { BrowserGroupCard } from './BrowserGroupCard';
import { GlassButton } from './glass/GlassButton';
import { LiveBrowserView } from './LiveBrowserView';
import { PlanSummaryCard } from './PlanSummaryCard';
import { AskCard } from './ToolCallCard';
import { taskBus, type PendingTask } from '../../utils/taskBus';
import type { PlanStep } from '../../agent/loop';
import { humanReadableAction } from '../../utils/humanReadableAction';

// ─── Constants ────────────────────────────────────────────────────────────────

const TASK_SUGGESTIONS = [
  'Fill in the form on this page with test data',
  'Click the Sign In button and log in',
  'Scroll down and click the first link',
  'Find and click the search bar, then search for "AI tools"',
];

const MAX_URL_SLOTS     = 5;
const ENRICHMENT_PREFIX = 'Visit these URLs in order';
const STUCK_TIMEOUT     = 60_000;  // 60s — models like KIMI-K2.6 need 15-25s for complex plans

// ─── Enrichment helpers ───────────────────────────────────────────────────────

function buildEnrichedTask(task: string, urls: string[]): string {
  const valid = urls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u));
  if (valid.length === 0) return task;
  const list = valid.map((u, i) => `${i + 1}. ${u}`).join('\n');
  return `${ENRICHMENT_PREFIX} and use them to complete the task. For each URL: navigate, read the page, extract what's relevant.\n\nURLs:\n${list}\n\nTask: ${task}`;
}

export function stripEnrichment(text: string): { task: string; urls: string[] } {
  if (!text.startsWith(ENRICHMENT_PREFIX)) return { task: text, urls: [] };
  const m = text.match(/URLs:\n([\s\S]*?)\n\nTask: ([\s\S]*)$/);
  if (!m) return { task: text, urls: [] };
  const urls = m[1].split('\n').map((l) => l.replace(/^\d+\.\s*/, '').trim()).filter(Boolean);
  return { task: m[2].trim(), urls };
}

// ─── EmptyState ────────────────────────────────────────────────────────────────

function EmptyState({ onSuggestion }: { onSuggestion: (s: string) => void }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-3 py-4">
      <div>
        <p className="text-[12px] font-medium text-ink-700 dark:text-ink-200">Tell Spider what to do</p>
        <p className="mt-0.5 text-[10px] text-ink-400">Spider will plan and execute each step, showing its work.</p>
      </div>
      <div className="flex flex-col">
        {TASK_SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => onSuggestion(s)}
            className="cmd-item group cursor-pointer"
          >
            <span className="cmd-item__icon">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </span>
            <span className="cmd-item__text">{s}</span>
          </button>
        ))}
      </div>
    </motion.div>
  );
}

// ─── DualBrainBar ─────────────────────────────────────────────────────────────
// Appears only while a task is running. Shows two "brains" simultaneously:
//   LEFT  — EXEC brain: what Spider is doing RIGHT NOW (executing a tool)
//   RIGHT — PLAN brain: shimmer when the model is between tool calls (thinking)
// Disappears instantly on task finish/error.

type ToolStartEv = { t: 'tool_start'; stepId: string; tool: string; args: Record<string, unknown> };

function DualBrainBar({ events, isActive }: { events: AgentEvent[]; isActive: boolean }) {
  if (!isActive) return null;

  // Scope to current run (after last user_task event)
  const lastUserTaskIdx = events.reduce((max, e, i) => e.t === 'user_task' ? i : max, -1);
  const currentRun = lastUserTaskIdx >= 0 ? events.slice(lastUserTaskIdx + 1) : events;

  // Walk backward: find whether a tool is actively running or the model is thinking
  let activeToolLabel: string | null = null;
  for (let i = currentRun.length - 1; i >= 0; i--) {
    const ev = currentRun[i];
    if (ev.t === 'tool_end' || ev.t === 'finish' || ev.t === 'error') break; // tool finished → model thinking
    if (ev.t === 'tool_start') {
      const ts = ev as ToolStartEv;
      const readable = humanReadableAction({ tool: ts.tool, ...ts.args });
      activeToolLabel = readable.label;
      break;
    }
  }

  const isThinking = activeToolLabel === null; // no active tool → model is between steps

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -2 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="dual-brain-bar"
    >
      {/* LEFT — EXEC brain */}
      <div className="dual-brain-bar__exec">
        <span className={`dual-brain-bar__exec-dot ${isThinking ? 'dual-brain-bar__exec-dot--thinking' : ''}`} />
        <span className={`dual-brain-bar__exec-label ${isThinking ? 'dual-brain-bar__exec-label--thinking' : ''}`}>
          {activeToolLabel ?? 'Thinking…'}
        </span>
      </div>

      {/* RIGHT — PLAN brain: only visible when model is between tool calls */}
      {isThinking && (
        <div className="dual-brain-bar__plan">
          <span className="dual-brain-bar__plan-shimmer">Planning next step</span>
        </div>
      )}
    </motion.div>
  );
}

// ─── AgentTabProps ─────────────────────────────────────────────────────────────

interface AgentTabProps {
  events:       AgentEvent[];
  status:       AgentStatus;
  run:          (task: string) => Promise<void>;
  stop:         () => Promise<void>;
  answer:       (text: string) => Promise<void>;
  reset:        () => void;
  prefillTask?: string;
}

// ─── AgentTab ──────────────────────────────────────────────────────────────────

export function AgentTab({ events, status, run, stop, answer, reset: _reset, prefillTask }: AgentTabProps) {
  const [task,         setTask]         = useState('');
  const [urls,         setUrls]         = useState<string[]>([]);
  const [stuck,        setStuck]        = useState(false);
  const [autoFixing,   setAutoFixing]   = useState(false);
  const [incomingTask, setIncomingTask] = useState<PendingTask | null>(null);
  const [copied,       setCopied]       = useState(false);
  // Persisted across tab switches via sessionStorage so the pinned task header
  // survives the AgentTab unmount/remount that happens on tab navigation.
  const [activeTask, setActiveTask] = useState<{ text: string; taskNumber: number } | null>(() => {
    try {
      const s = sessionStorage.getItem('spider.activeTask');
      return s ? (JSON.parse(s) as { text: string; taskNumber: number }) : null;
    } catch { return null; }
  });
  const bottomRef        = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const userScrolledUpRef  = useRef(false);
  const textareaRef      = useRef<HTMLTextAreaElement>(null);
  const statusRef        = useRef(status);
  // Persist task counter so task numbers don't restart when tab is revisited.
  const localTaskCounter = useRef<number>(
    (() => { try { return parseInt(sessionStorage.getItem('spider.taskCounter') ?? '0', 10) || 0; } catch { return 0; } })()
  );

  // N-2 bonus: when events are cleared (history reset from the trash icon),
  // wipe the pinned task header and counter so no ghost persists.
  useEffect(() => {
    if (events.length === 0 && status === 'idle') {
      setActiveTask(null);
      try {
        sessionStorage.removeItem('spider.activeTask');
        sessionStorage.removeItem('spider.taskCounter');
        localTaskCounter.current = 0;
      } catch { /* ignore */ }
    }
  }, [events.length, status]);

  // Persistent-port hook — keeps the SW alive + receives push notifications
  const { groups, fetchGroups } = useAutomateState();

  // Keep statusRef in sync so async timer callbacks can read latest value
  useEffect(() => { statusRef.current = status; }, [status]);

  // Persist activeTask to sessionStorage so it survives tab-switch remounts.
  useEffect(() => {
    try {
      if (activeTask) sessionStorage.setItem('spider.activeTask', JSON.stringify(activeTask));
      else             sessionStorage.removeItem('spider.activeTask');
    } catch { /* ignore */ }
  }, [activeTask]);

  // N-2 fix: clear a ghost activeTask when the agent is idle on mount.
  // Only clear on 'idle' — 'done' and 'error' mean a real task ran and the
  // task text should remain visible in the pinned header after completion.
  useEffect(() => {
    if (!activeTask) return;
    const timer = setTimeout(() => {
      const s = statusRef.current;
      if (s === 'idle') {
        setActiveTask(null);
      }
    }, 800);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally runs once on mount

  // Textarea auto-resize: grow with content, cap at 160 px, scroll inside.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const next = Math.min(ta.scrollHeight, 160);
    ta.style.height = `${next}px`;
  }, [task]);

  // ── taskBus: pop any pending task pushed from Chat → Automate ─────────────
  // Runs on mount to catch the storage-persisted case, AND listens for the
  // runtime message for the already-mounted case.
  useEffect(() => {
    function dispatchPending(pending: PendingTask) {
      setTask(pending.task);
      setIncomingTask(pending);
      const timer = setTimeout(async () => {
        if (statusRef.current === 'running' || statusRef.current === 'waiting') return;
        const enriched = buildEnrichedTask(pending.task, []);
        setTask('');
        setUrls([]);
        // BUG-4: reset scroll intent so the new task auto-scrolls to bottom.
        // handleRun() does this for manual runs — replicate here for taskBus path.
        userScrolledUpRef.current = false;
        await run(enriched);
        setIncomingTask(null);
        setTimeout(fetchGroups, 300);
      }, 800);
      return timer;
    }

    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;

    // Storage pop (handles the case where Chat fired before Automate mounted)
    taskBus.popTask().then((pending) => {
      if (pending) cleanupTimer = dispatchPending(pending);
    });

    // Runtime message (handles the case where Automate is already open)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = (msg: any) => {
      if (msg?.type === 'TASK_PUSHED_TO_AUTOMATE') {
        const pending = msg.task as PendingTask;
        cleanupTimer = dispatchPending(pending);
      }
    };
    chrome.runtime.onMessage.addListener(handler);

    return () => {
      chrome.runtime.onMessage.removeListener(handler);
      if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-fill from chat handoff (legacy prop path — kept for compatibility)
  useEffect(() => {
    if (prefillTask) { setTask(prefillTask); textareaRef.current?.focus(); }
  }, [prefillTask]);

  // Scroll-intent detection: if the user scrolls up, pause auto-scroll.
  // Resume once they scroll back to within 80px of the bottom.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    function onScroll() {
      const { scrollTop, scrollHeight, clientHeight } = container!;
      userScrolledUpRef.current = scrollHeight - scrollTop - clientHeight > 80;
    }
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, []);

  const groupsSignature = groups
    .map((g) => `${g.tabId}:${g.runs.map((r) => `${r.id}:${r.status}:${r.endedAt ?? 0}`).join('|')}`)
    .join(';');

  // Auto-scroll to bottom on new content — skipped while user has scrolled up.
  useEffect(() => {
    if (!userScrolledUpRef.current) {
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    }
  }, [groupsSignature]);

  // Poll groups every second while the agent is running.
  // Belt-and-suspenders against any sendMessage/port timing race that causes
  // the initial run to not appear in the group list.
  useEffect(() => {
    if (status !== 'running' && status !== 'waiting') return;
    const id = setInterval(fetchGroups, 1_000);
    return () => clearInterval(id);
  }, [status, fetchGroups]);

  // Stuck detection — timer resets on every new event while running.
  useEffect(() => {
    if (status !== 'running') { setStuck(false); return; }
    setStuck(false);
    const t = setTimeout(() => setStuck(true), STUCK_TIMEOUT);
    return () => clearTimeout(t);
  }, [events, status]);

  // BUG-2: clear stuck banner immediately when any 'finish' or 'error' event
  // arrives. The 60s timer above may still be counting down when the loop
  // completes, causing the stuck banner to flash after task completion.
  useEffect(() => {
    if (events.length === 0) return;
    const last = events[events.length - 1];
    if (last.t === 'finish' || last.t === 'error') {
      setStuck(false);
    }
  }, [events]);

  // Retry — restart the last task from scratch.
  // N-1 fix: fall back to activeTask if the SW restarted and events were lost.
  // N-5 fix: removed the dead inner ternary (condition was already guaranteed true).
  const handleRetry = useCallback(async () => {
    let taskText: string | null = null;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].t === 'user_task') {
        taskText = (events[i] as { t: 'user_task'; task: string }).task;
        break;
      }
    }
    // SW may have restarted, clearing events — fall back to the pinned task header.
    if (!taskText) taskText = activeTask?.text ?? null;
    if (!taskText) return;
    setAutoFixing(true);
    try {
      await stop();
      await new Promise((r) => setTimeout(r, 200));
      await run(taskText);
    } finally {
      setAutoFixing(false);
    }
  }, [events, activeTask, stop, run]);

  async function handleRun(taskOverride?: string) {
    const t = (taskOverride ?? task).trim();
    if (!t || status === 'running' || status === 'waiting') return;
    const enriched = buildEnrichedTask(t, urls);
    // Pin the task immediately — shows the header before groups update.
    // Persist the counter so task numbers are stable across tab switches.
    const taskNum = ++localTaskCounter.current;
    try { sessionStorage.setItem('spider.taskCounter', String(taskNum)); } catch { /* ignore */ }
    setActiveTask({ text: t, taskNumber: taskNum });
    userScrolledUpRef.current = false; // resume auto-scroll for the new run
    setTask('');
    setUrls([]);
    await run(enriched);
    setTimeout(fetchGroups, 300);
  }

  // URL slots
  const addUrlSlot    = ()                  => { if (urls.length < MAX_URL_SLOTS) setUrls((u) => [...u, '']); };
  const updateUrl     = (i: number, v: string) => setUrls((u) => u.map((x, idx) => idx === i ? v : x));
  const removeUrl     = (i: number)         => setUrls((u) => u.filter((_, idx) => idx !== i));
  async function pasteIntoSlot(i: number) {
    try { updateUrl(i, (await navigator.clipboard.readText()).trim()); } catch { /* unavailable */ }
  }

  const isIdle    = status === 'idle' || status === 'done' || status === 'error' || status === 'incomplete';
  const isActive  = status === 'running' || status === 'waiting';
  // True only when at least one tab has had a run — empty-tab cards never count
  const hasGroups = groups.some((g) => g.runs.length > 0 || g.isActive);

  const isRecovering = (() => {
    if (!isActive) return false;
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.t === 'tool_end' && !ev.ok) {
        for (let j = i + 1; j < events.length; j++) {
          const post = events[j];
          if (post.t === 'tool_end' && post.ok)           return false;
          if (post.t === 'finish' || post.t === 'error')  return false;
        }
        return true;
      }
      if (ev.t === 'tool_end' && ev.ok)                   return false;
      if (ev.t === 'user_task' || ev.t === 'finish')       return false;
    }
    return false;
  })();

  // Edge glow: amber while running → emerald on done → amber on incomplete → red on error.
  // transition-all at 600ms so the box-shadow sweeps smoothly on status change.
  const edgeGlow =
    isRecovering            ? 'ring-1 ring-amber-500/55 shadow-[inset_0_0_45px_-10px_rgba(245,158,11,0.55)] animate-pulse transition-all duration-[600ms]' :
    isActive                ? 'ring-1 ring-amber-400/30 shadow-[inset_0_0_30px_-10px_rgba(217,135,15,0.35)] transition-all duration-[600ms]'               :
    status === 'done'       ? 'ring-1 ring-emerald-400/30 shadow-[inset_0_0_24px_-10px_rgba(16,185,129,0.35)] transition-all duration-[600ms]'             :
    status === 'incomplete' ? 'ring-1 ring-amber-400/30 shadow-[inset_0_0_24px_-10px_rgba(245,158,11,0.30)] transition-all duration-[600ms]'               :
    status === 'error'      ? 'ring-1 ring-red-400/30 shadow-[inset_0_0_24px_-10px_rgba(248,113,113,0.35)] transition-all duration-[600ms]'               :
    '';

  const stepEv = (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].t === 'step') return events[i] as { t: 'step'; current: number; max: number };
    }
    return null;
  })();

  // N-10 fix: scope stuckAttribution to the current run only (after the last user_task).
  // Reading from previous run's events shows the wrong stuck tool name after Retry.
  const stuckAttribution = (() => {
    const lastUserTaskIdx = events.reduce((max, e, i) => e.t === 'user_task' ? i : max, -1);
    const currentRunEvents = lastUserTaskIdx >= 0 ? events.slice(lastUserTaskIdx) : events;
    const lastStart = [...currentRunEvents].reverse().find((e) => e.t === 'tool_start');
    const lastEnd   = [...currentRunEvents].reverse().find((e) => e.t === 'tool_end');
    const si = lastStart ? currentRunEvents.lastIndexOf(lastStart) : -1;
    const ei = lastEnd   ? currentRunEvents.lastIndexOf(lastEnd)   : -1;
    const inTool  = si > ei && lastStart?.t === 'tool_start';
    const toolName = inTool && lastStart?.t === 'tool_start' ? lastStart.tool : null;
    return { toolName };
  })();

  // Active group — try to find the group for the currently active tab
  const activeGroup = groups.find((g) => g.isActive);

  // Extract the latest CDP screenshot from the event stream.
  // The agent broadcasts t:'screenshot' after each OBSERVE step — these come
  // from Page.captureScreenshot (CDP), not captureVisibleTab, so they work
  // even when the automated tab is not the foreground tab.
  const latestAgentScreenshot = (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.t === 'screenshot') return (e as { t: 'screenshot'; data: string }).data;
    }
    return null;
  })();

  // ── Pending ask detection ─────────────────────────────────────────────────
  // If the last *meaningful* event in the current run is an 'ask', the loop is
  // paused waiting for the user to respond.
  //
  // Strategy: scan backward from the end of the current run.
  //   • If we hit 'finish' or 'error'  → loop already ended, no pending ask.
  //   • If we hit 'ask'                → this is the pending question (return it).
  //   • If we hit tool_start/tool_end  → keep scanning; an ask AFTER all the tool
  //     events is still pending (e.g. MAX_CYCLES_PAUSE fires after 12 cycles).
  //   • Stop only when we've scanned the whole current run.
  const pendingAsk = (() => {
    const lastUserTaskIdx = events.reduce((max, e, i) => e.t === 'user_task' ? i : max, -1);
    const currentRun = lastUserTaskIdx >= 0 ? events.slice(lastUserTaskIdx + 1) : events;
    // Walk backward: return the first 'ask' found, stop only on finish/error.
    for (let i = currentRun.length - 1; i >= 0; i--) {
      const e = currentRun[i];
      if (e.t === 'finish' || e.t === 'error') return null; // loop ended cleanly
      if (e.t === 'ask') return (e as { t: 'ask'; question: string }).question;
      // tool_start / tool_end / thought / screenshot / plan / step → keep scanning
    }
    return null;
  })();

  // ── Plan steps extraction from AgentEvent stream ───────────────────────────
  // N-6 fix: only show the plan from the current run. Stop scanning backwards if
  // we hit a user_task before finding a plan — that means the current run hasn't
  // planned yet, and we shouldn't display the previous run's stale plan.
  //
  // N-4 fix: clamp completedCount to planSteps.length so the progress bar never
  // overflows when non-plan tool calls are included in the count.
  const planData = (() => {
    let planSteps: PlanStep[] | null = null;
    let lastPlanIdx = -1;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].t === 'plan') {
        planSteps = (events[i] as { t: 'plan'; steps: PlanStep[] }).steps;
        lastPlanIdx = i;
        break;
      }
      // Hit the start of the current run before finding a plan → no plan yet
      if (events[i].t === 'user_task') break;
    }
    if (!planSteps) return null;
    let done = 0;
    for (let i = lastPlanIdx + 1; i < events.length; i++) {
      if (events[i].t === 'tool_end' && (events[i] as { t: string; ok: boolean }).ok) done++;
    }
    return { steps: planSteps, completedCount: Math.min(done, planSteps.length) };
  })();

  return (
    <div className={`relative flex flex-col h-full ${edgeGlow}`}>

      {/* ── Live browser viewport — "Spider sees" (pinned at top) ─────────── */}
      <LiveBrowserView
        active={isActive}
        tabId={activeGroup?.tabId}
        agentScreenshot={latestAgentScreenshot}
      />

      {/* ── Pinned task header — appears instantly on run start ──────────── */}
      <AnimatePresence>
        {activeTask && !hasGroups && (
          <motion.div
            key="pinned-task"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="pinned-task-header"
          >
            <div className="pinned-task-header__left">
              <span className="pinned-task-header__number">#{activeTask.taskNumber}</span>
              <div className="pinned-task-header__content">
                <span className="pinned-task-header__label">TASK</span>
                <p className="pinned-task-header__text">{activeTask.text}</p>
              </div>
            </div>
            <div className="pinned-task-header__right">
              <button
                className="pinned-task-header__copy"
                onClick={() => {
                  navigator.clipboard.writeText(activeTask.text).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }).catch(() => {});
                }}
                title="Copy task"
              >{copied ? '✓' : '⎘'}</button>
              {isActive && <span className="pinned-task-header__running-dot" />}
              {status === 'done'       && <span className="pinned-task-header__badge pinned-task-header__badge--done">Completed</span>}
              {status === 'incomplete' && <span className="pinned-task-header__badge pinned-task-header__badge--incomplete">Not completed</span>}
              {status === 'error'      && <span className="pinned-task-header__badge pinned-task-header__badge--error">Failed</span>}
              {status === 'idle' && !isActive && <span className="pinned-task-header__done">✓</span>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Dual-brain status bar — EXEC + PLAN shown simultaneously ───────── */}
      <AnimatePresence>
        {isActive && (
          <DualBrainBar key="dual-brain" events={events} isActive={isActive} />
        )}
      </AnimatePresence>

      {/* ── Plan summary card — shows current plan steps ─────────────────── */}
      {planData && planData.steps.length > 0 && (
        <div className="px-4 mt-1">
          <PlanSummaryCard
            steps={planData.steps}
            completedCount={planData.completedCount}
            isActive={isActive}
          />
        </div>
      )}

      {/* ── Incoming task banner — shown briefly before auto-run ─────────── */}
      <AnimatePresence>
        {incomingTask && (
          <motion.div
            key="incoming-task"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="incoming-task-banner"
          >
            <span className="incoming-task-banner__dot" />
            <span className="incoming-task-banner__label">Task from Chat</span>
            <span className="incoming-task-banner__text">
              {incomingTask.task.length > 60 ? incomingTask.task.slice(0, 60) + '…' : incomingTask.task}
            </span>
            <span className="incoming-task-banner__hint">Starting…</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Step progress bar */}
      {status === 'running' && stepEv && (
        <div className="px-4 py-1">
          <div className="flex items-center gap-2">
            <div className="h-0.5 flex-1 rounded-full bg-ink-200 dark:bg-ink-700">
              <motion.div
                className="h-0.5 rounded-full bg-amber-400"
                animate={{ width: `${(stepEv.current / stepEv.max) * 100}%` }}
                transition={{ type: 'spring', stiffness: 200, damping: 25 }}
              />
            </div>
            <span className="text-[9px] font-mono text-ink-400 shrink-0">{stepEv.current}/{stepEv.max}</span>
          </div>
        </div>
      )}

      {/* Main scroll area */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-4 py-3">
        {!hasGroups && isIdle ? (
          <EmptyState onSuggestion={(s) => { setTask(s); textareaRef.current?.focus(); }} />
        ) : (
          <div className="flex flex-col gap-3 pb-4">
            <AnimatePresence initial={false}>
              {/* Active group first, then tabs that actually have runs.
                  Never show empty tab cards — they clutter the view. */}
              {(activeGroup
                ? [activeGroup, ...groups.filter((g) => !g.isActive && g.runs.length > 0)]
                : groups.filter((g) => g.isActive || g.runs.length > 0)
              ).map((group) => (
                <BrowserGroupCard
                  key={group.tabId}
                  group={group}
                  onRepeat={(t) => handleRun(t)}
                />
              ))}
            </AnimatePresence>
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Stuck banner — calm, non-alarming notice */}
      <AnimatePresence>
        {stuck && isActive && (
          <motion.div
            key="stuck-banner"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className="mx-4 mb-1 px-3 py-2 rounded-xl flex items-center gap-2 bg-amber-500/[0.06]"
          >
            {/* Soft clock icon — info, not alarm */}
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-amber-500/60 dark:text-amber-400/50 shrink-0">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            <div className="flex flex-col flex-1 min-w-0">
              {(() => {
                const { toolName } = stuckAttribution;
                const hint =
                  toolName === 'read_page'     ? 'Page may be taking a while to load.' :
                  toolName === 'click_element' ? 'Selector may have changed on the page.' :
                  toolName === 'navigate'      ? 'Page load is taking longer than usual.' :
                  !toolName                    ? 'Model is still working on the plan.' :
                  'Taking longer than usual on this step.';
                return (
                  <>
                    <span className="text-[10px] font-medium text-amber-700/65 dark:text-amber-300/55 leading-tight">Taking longer than expected…</span>
                    <span className="text-[10px] text-amber-600/50 dark:text-amber-400/40 leading-tight">{hint}</span>
                  </>
                );
              })()}
            </div>
            <button
              onClick={handleRetry} disabled={autoFixing}
              className="text-[10px] font-medium px-2.5 py-1 rounded-lg bg-amber-500 text-white hover:bg-amber-400 transition-colors disabled:opacity-60 disabled:cursor-wait shrink-0 cursor-pointer"
            >
              {autoFixing ? 'Retrying…' : 'Retry'}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Permission / Ask card — shown when loop is paused for user input ── */}
      <AnimatePresence>
        {pendingAsk && status === 'waiting' && (
          <motion.div
            key="ask-card"
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="mx-4 mb-1"
          >
            <AskCard question={pendingAsk} onAnswer={(a) => answer(a)} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Input area */}
      <div className="px-4 pb-5 pt-2 flex flex-col gap-2">
        <div className="glass rounded-2xl p-3 flex flex-col gap-2">
          <textarea
            ref={textareaRef}
            value={task}
            onChange={(e) => setTask(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleRun(); } }}
            placeholder="Describe what Spider should do on this page…"
            rows={1}
            disabled={status === 'running' || status === 'waiting'}
            style={{ minHeight: '36px', maxHeight: '160px', overflowY: 'auto' }}
            className="resize-none bg-transparent text-[13px] text-ink-900 dark:text-ink-50 placeholder:text-ink-400 focus:outline-none disabled:opacity-50"
          />
          {urls.length > 0 && (
            <div className="flex flex-col gap-1 border-t border-[var(--spider-border)] pt-2">
              {urls.map((url, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <span className="text-[9px] font-mono text-amber-700/70 dark:text-amber-300/55 w-4 shrink-0">{i + 1}</span>
                  <input
                    type="url" value={url} onChange={(e) => updateUrl(i, e.target.value)}
                    placeholder="https://…"
                    disabled={status === 'running' || status === 'waiting'}
                    className="flex-1 bg-transparent px-1.5 py-1 text-[11px] font-mono text-ink-900 dark:text-ink-50 placeholder:text-ink-400 border border-[var(--spider-border)] rounded-md focus:outline-none focus:border-amber-500/40 disabled:opacity-50"
                  />
                  <button onClick={() => pasteIntoSlot(i)} disabled={status === 'running' || status === 'waiting'}
                    className="text-[9px] font-medium px-1.5 py-1 rounded-md text-ink-400 hover:text-amber-700 dark:hover:text-amber-400 transition-colors disabled:opacity-50 cursor-pointer">
                    Paste
                  </button>
                  <button onClick={() => removeUrl(i)} className="text-[10px] text-ink-400 hover:text-red-500 transition-colors px-1 cursor-pointer">×</button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-[10px] text-ink-400">↩ run · Shift+↩ new line</span>
              {urls.length < MAX_URL_SLOTS && isIdle && (
                <button onClick={addUrlSlot}
                  className="flex items-center gap-1 text-[10px] font-medium text-ink-400 hover:text-amber-700 dark:hover:text-amber-400 transition-colors cursor-pointer">
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                    <line x1="12" y1="5" x2="12" y2="19" strokeLinecap="round"/>
                    <line x1="5" y1="12" x2="19" y2="12" strokeLinecap="round"/>
                  </svg>
                  Embed link{urls.length > 0 ? ` (${urls.length}/${MAX_URL_SLOTS})` : ''}
                </button>
              )}
            </div>
            <div className="flex gap-2 items-center">
              {isActive ? (
                <GlassButton variant="primary" size="sm" onClick={stop} className="bg-red-500 hover:bg-red-400 border-red-600/30">■ Stop</GlassButton>
              ) : (
                <GlassButton variant="primary" size="sm" onClick={() => handleRun()} disabled={!task.trim()}>▶ Run</GlassButton>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
