// background/index.ts
// Spider service worker — Phase 3.
//
// Additions:
//   - dom.execute / dom.snapshot — inject content script + execute DOM actions
//   - agent.run / agent.stop / agent.answer — ReAct agent loop lifecycle
//   - 'agent.events' port — push agent events to the side panel

import {
  isEnvelope,
  LLM_STREAM_PORT,
  AGENT_EVENTS_PORT,
  type Envelope,
  type Kind,
  type Responses,
  type Result,
  type PortMessage,
} from '../shared/messages';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types';
import {
  getAllMessages,
  clearMessages,
  putMessage,
  evictOlderThan,
} from '../shared/db';
import { streamCompletion } from '../llm/client';
import { connectOpenRouter } from '../llm/openRouterAuth';
import { routeTool } from '../agent/toolRouter';
import { runAgentLoop, type AgentEvent } from '../agent/loop';
import { LIMITS } from '../shared/types';
import { handleMcpPortConnection, SPIDER_MCP_PORT } from '../mcp/spiderMcpServer';
import { automateStore } from '../utils/automateStore';
import { browserGroupManager } from '../utils/browserGroupManager';
import { parseResult } from '../utils/resultFormatter';
import { humanReadableAction } from '../utils/humanReadableAction';
import { scheduleStore } from '../utils/scheduleStore';
import { traceStore } from '../learning/traceStore';
import { offlineLearner } from '../learning/offlineLearner';
import { policyStore } from '../learning/policyStore';

// ─────────────────────────────────────────────────────────────────────────────
//  Settings helpers
// ─────────────────────────────────────────────────────────────────────────────

const SETTINGS_KEY = 'spider.settings';

// Chrome tab-group title cap. Anything longer is silently truncated by the API,
// but we cap explicitly so the label looks intentional.
const TAB_GROUP_TITLE_MAX = 40;

/**
 * Build a Spider tab-group label from the user's task.
 * If the task contains a URL, prefer its hostname. Otherwise show a short
 * prefix of the task, prefixed with "🕷 " so the group reads as Spider's work.
 */
function buildTabGroupTitle(task: string): string {
  const urlMatch = task.match(/https?:\/\/([^\s/]+)/i);
  if (urlMatch) {
    const host = urlMatch[1].replace(/^www\./, '');
    return `🕷 ${host}`.slice(0, TAB_GROUP_TITLE_MAX);
  }
  const trimmed = task.trim().replace(/\s+/g, ' ');
  if (!trimmed) return 'Spider';
  return `🕷 ${trimmed}`.slice(0, TAB_GROUP_TITLE_MAX);
}

async function getSettings(): Promise<Settings> {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const saved = result[SETTINGS_KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...saved };
}

async function setSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings();
  const updated: Settings = { ...current, ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: updated });
  return updated;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Agent state
// ─────────────────────────────────────────────────────────────────────────────

// Active agent abort controllers, keyed by jobId
const activeAgents = new Map<string, AbortController>();

// Pending answers for 'ask' pauses: jobId → resolver
const pendingAnswers = new Map<string, (answer: string) => void>();

// Side panel ports subscribed to agent events
const agentPorts = new Set<chrome.runtime.Port>();

// Current run being tracked in the store (set on agent.run, cleared on finish/error)
let currentStoreRunId: string | null = null;

// ── Keep-alive port ────────────────────────────────────────────────────────────
// The sidepanel opens a persistent port named 'sidepanel.keepalive'.
// This prevents the MV3 service worker from terminating after 30 s of inactivity
// during long LLM planning calls, which would otherwise kill the agent loop.
let activePanelPort: chrome.runtime.Port | null = null;

/**
 * Push a notification to the sidepanel via the persistent port.
 * Falls back to sendMessage in case the port isn't connected (panel closed).
 */
function notifyPanel(type: string): void {
  if (activePanelPort) {
    try { activePanelPort.postMessage({ type }); }
    catch { activePanelPort = null; }  // port gone, clear reference
  }
  // Belt-and-suspenders: sendMessage covers any page that has a listener
  chrome.runtime.sendMessage({ type }).catch(() => {/* no listener — ignore */});
}

function broadcastAgentEvent(event: AgentEvent) {
  // Bridge to automateStore — phases/steps update here
  if (currentStoreRunId) {
    bridgeEventToStore(currentStoreRunId, event);
  }

  // Forward raw event to AGENT_EVENTS_PORT subscribers (useAgentEvents hook)
  const dead: chrome.runtime.Port[] = [];
  agentPorts.forEach((port) => {
    try { port.postMessage(event); }
    catch { dead.push(port); }
  });
  dead.forEach((p) => agentPorts.delete(p));

  // Push state-change notification via the persistent panel port so the UI
  // refreshes immediately without waiting for automateStore's own sendMessage.
  notifyPanel('AUTOMATE_STATE_UPDATED');
}

function bridgeEventToStore(runId: string, event: AgentEvent): void {
  switch (event.t) {
    case 'screenshot':
      automateStore.setPhaseStatus(runId, 'observe', 'active');
      automateStore.appendStep(runId, 'observe', { action: 'Screenshot captured', status: 'done', ts: Date.now() });
      break;
    case 'thought':
      automateStore.setPhaseStatus(runId, 'observe', 'done');
      automateStore.setPhaseStatus(runId, 'plan', 'active');
      automateStore.appendStep(runId, 'plan', {
        action: event.content.length > 70 ? event.content.slice(0, 70) + '…' : event.content,
        status: 'done', ts: Date.now(),
      });
      break;
    case 'plan':
      automateStore.setPhaseStatus(runId, 'plan', 'active');
      automateStore.appendStep(runId, 'plan', {
        action: `${event.steps.length} step${event.steps.length !== 1 ? 's' : ''} planned`,
        status: 'done', ts: Date.now(),
      });
      // Learning: record plan
      traceStore.addPlan(runId, {
        cycle: 0,
        thought: '',
        stepCount: event.steps.length,
        tools: event.steps.map((s) => s.tool),
      });
      break;
    case 'tool_start':
      // Item 4 fix: create the step as ACTIVE so the feed shows "in progress",
      // not "done". tool_end will flip it to done or error with the result.
      automateStore.setPhaseStatus(runId, 'plan', 'done');
      automateStore.setPhaseStatus(runId, 'execute', 'active');
      automateStore.appendStep(runId, 'execute', {
        action: storeToolLabel(event.tool, event.args),
        status: 'active',
        ts: Date.now(),
        stepId: event.stepId,
        toolName: event.tool,
        riskTier: event.riskTier,
      });
      // Learning: record trace event
      traceStore.addEvent(runId, 'tool_started', { tool: event.tool, stepId: event.stepId });
      break;
    case 'tool_end':
      // Flip the active step to done or error, and record how long it took.
      automateStore.updateStepByStepId(runId, 'execute', event.stepId, {
        status: event.ok ? 'done' : 'error',
        endedAt: Date.now(),
        resultNote: event.ok
          ? (event.result ? event.result.slice(0, 80) : undefined)
          : (event.error ? event.error.slice(0, 80) : 'Failed'),
        verification: event.verification,
        evidenceNote: event.evidenceNote,
        riskTier: event.riskTier,
      });
      // Learning: record tool call
      traceStore.addToolCall(runId, {
        tool: '', // tool name isn't in tool_end event — we use stepId to correlate
        args: {},
        ok: event.ok,
        result: event.result,
        error: event.error,
        durationMs: event.durationMs,
        screenMapFresh: true, // tracked in loop.ts; default true here
        cycle: 0,
        stepIndex: 0,
      });
      // Learning: record failure if tool failed
      if (!event.ok && event.error) {
        const category = event.error.includes('moved') || event.error.includes('disappeared')
          ? 'element_moved' as const
          : event.error.includes('not found') || event.error.includes('No element')
          ? 'element_not_found' as const
          : event.error.includes('timeout') || event.error.includes('Timeout')
          ? 'timeout' as const
          : 'unknown' as const;
        traceStore.addFailure(runId, {
          category,
          message: event.error.slice(0, 200),
          cycle: 0,
          stepIndex: 0,
        });
      }
      break;
    case 'finish': {
      automateStore.setPhaseStatus(runId, 'observe', 'done');
      automateStore.setPhaseStatus(runId, 'plan', 'done');
      automateStore.setPhaseStatus(runId, 'execute', 'done');
      const parsedResult = parseResult(event.summary, '');
      // EVIDENCE-BASED COMPLETION: respect the report's status instead of
      // unconditionally marking every finish as 'done'. When the report says
      // 'incomplete' (e.g. tests still failing, no proof of success), the run
      // status must reflect that — not lie to the user with "Task completed".
      const reportStatus = event.report?.status;
      if (reportStatus === 'incomplete') {
        automateStore.incompleteRun(runId, parsedResult);
      } else {
        automateStore.finishRun(runId, parsedResult);
      }
      // Store structured report if present
      if (event.report) automateStore.setReport(runId, event.report);
      browserGroupManager.syncGroups();
      // Learning: finalize trace + run offline learning cycle
      const traceStatus = reportStatus === 'incomplete' ? 'incomplete' : 'completed';
      traceStore.finishTrace(runId, traceStatus, event.summary)
        .then((trace) => {
          if (trace) return offlineLearner.runLearningCycle(trace);
        })
        .catch((err) => console.warn('[Learning] post-run learning failed:', err));
      currentStoreRunId = null;
      break;
    }
    case 'error': {
      automateStore.setPhaseStatus(runId, 'execute', 'error');
      // EVIDENCE-BASED COMPLETION: max-cycles and timeout errors should mark
      // the run as 'incomplete' (not 'error') when the report says so —
      // Spider tried but couldn't confirm success, which is different from a crash.
      const errReportStatus = event.report?.status;
      if (errReportStatus === 'incomplete') {
        automateStore.incompleteRun(runId, {
          format: 'text',
          raw: event.error,
          summary: event.report?.summary ?? `Task not completed: ${event.error}`,
          exportPayload: { json: JSON.stringify({ error: event.error }) },
        });
      } else {
        automateStore.failRun(runId, event.error);
      }
      // Store structured report if present
      if (event.report) automateStore.setReport(runId, event.report);
      browserGroupManager.syncGroups();
      // Learning: finalize trace as error/incomplete + run offline learning cycle
      const errTraceStatus = errReportStatus === 'incomplete' ? 'incomplete' : 'error';
      traceStore.finishTrace(runId, errTraceStatus, event.error)
        .then((trace) => {
          if (trace) return offlineLearner.runLearningCycle(trace);
        })
        .catch((err) => console.warn('[Learning] post-run learning failed:', err));
      currentStoreRunId = null;
      break;
    }
  }
}

function storeToolLabel(tool: string, args: Record<string, unknown>): string {
  // Delegate to the unified human-readable formatter so ProcessCard always
  // shows clean icon-labelled text instead of raw JSON or bare tool names.
  return humanReadableAction({ tool, ...args }).label;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Handler registry
// ─────────────────────────────────────────────────────────────────────────────

type Handler<K extends Kind> = (
  env: Envelope<K>,
  sender: chrome.runtime.MessageSender,
) => Promise<Result<Responses[K]>>;

type Registry = { [K in Kind]?: Handler<K> };

const handlers: Registry = {
  // ── Phase 1 ────────────────────────────────────────────────────────────────
  ping: async (env) => ({
    ok: true,
    data: { pong: true, from: 'background', at: Date.now(), rtt: Date.now() - env.meta.sentAt },
  }),

  // ── Phase 2 — settings ────────────────────────────────────────────────────
  'settings.get': async () => ({
    ok: true,
    data: await getSettings(),
  }),

  'settings.set': async (env) => ({
    ok: true,
    data: await setSettings(env.payload),
  }),

  // ── Phase 2 — chat history ────────────────────────────────────────────────
  'chat.history.get': async (env) => {
    const messages = await getAllMessages(env.payload.limit);
    return { ok: true, data: { messages } };
  },

  'chat.history.clear': async () => {
    const cleared = await clearMessages();
    return { ok: true, data: { cleared } };
  },

  'chat.message.append': async (env) => {
    const msg = env.payload;
    await putMessage(msg);
    await evictOlderThan(LIMITS.HISTORY_MAX_MESSAGES);
    return { ok: true, data: { id: msg.id } };
  },

  // ── Phase 2b — OAuth ──────────────────────────────────────────────────────
  'oauth.openrouter': async () => {
    const result = await connectOpenRouter();
    return { ok: true, data: result };
  },

  // ── Phase 3 — DOM execution ───────────────────────────────────────────────
  'dom.execute': async (env) => {
    const { tabId, action } = env.payload;
    const res = await routeTool(action.type as string, action as Record<string, unknown>, tabId);
    return { ok: true, data: { ok: res.ok, result: res.result, error: res.error } };
  },

  'dom.snapshot': async (env) => {
    const { tabId } = env.payload;
    const res = await routeTool('read_page', {}, tabId);
    return { ok: true, data: { ok: res.ok, result: res.result, error: res.error } };
  },

  // ── Phase 6 — Agent lifecycle ─────────────────────────────────────────────
  'agent.run': async (env) => {
    const { task, tabId } = env.payload;
    const jobId = crypto.randomUUID();
    const abort = new AbortController();
    activeAgents.set(jobId, abort);

    const settings = await getSettings();

    // Create a store run so the UI can show structured phases
    const storeRun    = automateStore.startRun(task, tabId);
    currentStoreRunId = storeRun.id;
    await browserGroupManager.syncGroups();

    // Group the tab under a Spider-coloured tab group so the user can see
    // which tab is being controlled. If the task mentions a URL we show its
    // host in the group title — otherwise we use a short prefix of the task.
    try {
      const groupId = await chrome.tabs.group({ tabIds: [tabId] });
      const title = buildTabGroupTitle(task);
      await chrome.tabGroups.update(groupId, { title, color: 'yellow' });
    } catch {
      // tabGroups API may not be available in all contexts, ignore errors
    }

    // ── Learning: start a trace for this run ──
    const runUrl = await (async () => {
      try { const t = await chrome.tabs.get(tabId); return t.url ?? ''; }
      catch { return ''; }
    })();
    traceStore.startTrace(storeRun.id, task, runUrl, settings.model, settings.providerId)
      .catch(() => { /* trace start failure is non-fatal */ });

    // Run the loop fire-and-forget; events arrive on the agent.events port.
    runAgentLoop({
      task,
      tabId,
      settings,
      signal: abort.signal,
      broadcast: broadcastAgentEvent,
      waitForAnswer: () => new Promise<string>((resolve) => {
        pendingAnswers.set(jobId, resolve);
      }),
    })
      .catch((err) => broadcastAgentEvent({ t: 'error', error: String(err) }))
      .finally(async () => {
        activeAgents.delete(jobId);
        pendingAnswers.delete(jobId);
        try {
          const tab = await chrome.tabs.get(tabId);
          if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
            await chrome.tabs.ungroup([tabId]);
          }
        } catch { /* ignore */ }
      });

    return { ok: true, data: { jobId } };
  },

  'agent.stop': async (env) => {
    const { jobId } = env.payload;

    // CRITICAL FIX: resolve any pending waitForAnswer promise BEFORE aborting.
    // Without this, the loop hangs forever at `const answer = await waitForAnswer()`
    // because abort() sets signal.aborted but never unblocks the promise.
    // Resolving with 'denied' lets the loop continue past the await, then the
    // `if (signal.aborted)` check at the top of the next for(si) iteration fires
    // and cleanly exits the run.
    const resolver = pendingAnswers.get(jobId);
    if (resolver) {
      pendingAnswers.delete(jobId);
      resolver('denied');
    }

    const ctrl = activeAgents.get(jobId);
    if (ctrl) {
      ctrl.abort();
      activeAgents.delete(jobId);
    }
    // Also stop any store run
    const latestRunId = automateStore.getLatestRunId();
    if (latestRunId) {
      automateStore.stopRun(latestRunId);
      // Learning: finalize trace as stopped
      traceStore.finishTrace(latestRunId, 'stopped', 'User stopped the task')
        .then((trace) => {
          if (trace) return offlineLearner.runLearningCycle(trace);
        })
        .catch(() => { /* non-fatal */ });
    }
    currentStoreRunId = null;
    return { ok: true, data: { stopped: !!ctrl } };
  },

  'agent.answer': async (env) => {
    const { jobId, answer } = env.payload;
    const resolver = pendingAnswers.get(jobId);
    if (resolver) {
      pendingAnswers.delete(jobId);
      resolver(answer);
    }
    return { ok: true, data: { ok: !!resolver } };
  },

  // ── Learning ─────────────────────────────────────────────────────────────
  'learning.getTraceCount': async () => {
    const traces = await traceStore.getAllTraces();
    return { ok: true, data: { count: traces.length } };
  },

  'learning.getPolicy': async () => {
    const policy = await policyStore.getActivePolicy();
    return { ok: true, data: { version: policy.version, toolRules: policy.toolRules } };
  },

  'learning.toggleRule': async (env) => {
    const { ruleId, enabled } = env.payload;
    await policyStore.toggleRule(ruleId, enabled);
    return { ok: true, data: {} };
  },

  'learning.exportTraces': async () => {
    const traces = await traceStore.getAllTraces();
    return { ok: true, data: { json: JSON.stringify(traces, null, 2) } };
  },

  'learning.resetPolicy': async () => {
    await policyStore.resetToDefault();
    return { ok: true, data: {} };
  },

  'learning.importPolicy': async (env) => {
    const { json } = env.payload;
    await policyStore.importPolicy(json);
    return { ok: true, data: {} };
  },
};

// ── Plain-message handler for the Automate module ──────────────────────────────
// (The envelope-based handler rejects non-envelopes; this one handles
//  simple { type: string } messages from the Automate tab UI.)
chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  if (!raw || typeof raw !== 'object' || typeof (raw as Record<string, unknown>).type !== 'string') {
    return false; // not our message type, let next listener handle
  }
  const msg = raw as Record<string, unknown>;

  switch (msg.type as string) {
    case 'GET_BROWSER_GROUPS':
      sendResponse({ groups: browserGroupManager.getGroups() });
      return true;

    case 'CLEAR_AUTOMATE_HISTORY':
      automateStore.clearAll();
      browserGroupManager.clearAll();  // wipe groups map — syncGroups would repopulate from open tabs
      sendResponse({ ok: true });
      return true;

    case 'SET_AUTOFIX':
      if (typeof msg.tabId === 'number' && typeof msg.enabled === 'boolean') {
        browserGroupManager.setAutoFix(msg.tabId, msg.enabled);
      }
      sendResponse({ ok: true });
      return true;

    case 'CAPTURE_TAB_SCREENSHOT':
      // Capture a JPEG snapshot of the currently-visible tab so the sidepanel
      // can show a live mini-viewport. Uses the window of the tab if provided.
      (async () => {
        try {
          let windowId: number | undefined;
          if (typeof msg.tabId === 'number') {
            try {
              const tab = await chrome.tabs.get(msg.tabId as number);
              windowId = tab.windowId;
            } catch { /* tab gone — use current window */ }
          }
          const dataUrl = await chrome.tabs.captureVisibleTab(
            windowId as number,
            { format: 'jpeg', quality: 55 },
          );
          sendResponse({ ok: true, dataUrl });
        } catch (err) {
          sendResponse({ ok: false, error: String(err) });
        }
      })();
      return true; // async response

    default:
      return false; // unknown type, let envelope handler deal with it
  }
});

// ─────────────────────────────────────────────────────────────────────────────
//  One-shot message router
// ─────────────────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  if (!isEnvelope(raw)) {
    sendResponse({ ok: false, error: 'Invalid envelope', code: 'BAD_ENVELOPE' });
    return false;
  }

  const handler = handlers[raw.kind] as Handler<typeof raw.kind> | undefined;
  if (!handler) {
    sendResponse({ ok: false, error: `No handler: ${raw.kind}`, code: 'NOT_IMPLEMENTED' });
    return false;
  }

  (async () => {
    try {
      sendResponse(await handler(raw, sender));
    } catch (err) {
      error(`Handler "${raw.kind}" threw`, err);
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        code: 'HANDLER_THREW',
      });
    }
  })();

  return true;
});

// ─────────────────────────────────────────────────────────────────────────────
//  Port listeners — LLM streaming + agent events
// ─────────────────────────────────────────────────────────────────────────────

chrome.runtime.onConnect.addListener((port) => {
  // ── MCP server — external AI clients (Claude Desktop, Cursor, etc.) ────
  if (port.name === SPIDER_MCP_PORT) {
    handleMcpPortConnection(port);
    return;
  }

  // ── Sidepanel keep-alive ────────────────────────────────────────────────
  // The sidepanel holds this port open for the lifetime of the panel.
  // As long as it's connected, Chrome will not terminate the service worker
  // mid-run (critical for LLM calls that can take 20-30 s each).
  if (port.name === 'sidepanel.keepalive') {
    activePanelPort = port;
    port.onDisconnect.addListener(() => {
      if (activePanelPort === port) activePanelPort = null;
    });
    return;
  }

  // ── Agent events subscription ───────────────────────────────────────────
  if (port.name === AGENT_EVENTS_PORT) {
    agentPorts.add(port);
    port.onMessage.addListener((msg: { t: string; jobId?: string }) => {
      if (msg.t === 'stop' && msg.jobId) {
        // Mirror the agent.stop handler: resolve any pending waitForAnswer
        // BEFORE aborting so the loop can unblock and check signal.aborted.
        const resolver = pendingAnswers.get(msg.jobId);
        if (resolver) {
          pendingAnswers.delete(msg.jobId);
          resolver('denied');
        }
        activeAgents.get(msg.jobId)?.abort();
        activeAgents.delete(msg.jobId);
      }
    });
    port.onDisconnect.addListener(() => agentPorts.delete(port));
    return;
  }

  // ── LLM streaming ───────────────────────────────────────────────────────
  if (port.name !== LLM_STREAM_PORT) return;

  let abortController: AbortController | null = null;

  port.onMessage.addListener(async (msg: PortMessage) => {
    if (msg.t === 'cancel') {
      abortController?.abort();
      return;
    }

    if (msg.t !== 'start') return;

    abortController?.abort();
    abortController = new AbortController();

    const settings = await getSettings();
    if (msg.modelOverride) settings.model = msg.modelOverride;

    let finalContent = '';

    try {
      for await (const delta of streamCompletion({
        settings,
        messages: msg.messages,
        signal: abortController.signal,
        pageContext: msg.pageContext,
      })) {
        finalContent += delta;
        const chunk: PortMessage = { t: 'chunk', delta };
        try {
          port.postMessage(chunk);
        } catch {
          abortController.abort();
          break;
        }
      }

      const messageId = crypto.randomUUID?.() ?? `m_${Date.now()}`;
      const end: PortMessage = { t: 'end', finalContent, messageId };
      try { port.postMessage(end); } catch { /* port closed */ }

    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      const errorMsg: PortMessage = {
        t: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
      try { port.postMessage(errorMsg); } catch { /* port closed */ }
    }
  });

  port.onDisconnect.addListener(() => {
    abortController?.abort();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Install / activate
// ─────────────────────────────────────────────────────────────────────────────

// ── Scheduled task execution ───────────────────────────────────────────────────
// chrome.alarms fires the alarm even when the sidepanel is closed.
// On each alarm: look up the schedule, find or create a tab, run the agent loop.

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!scheduleStore.isSpiderAlarm(alarm.name)) return;

  const scheduleName = scheduleStore.scheduleNameFromAlarm(alarm.name);
  const schedule = await scheduleStore.get(scheduleName);
  if (!schedule) return;

  log(`[Schedule] Running scheduled task "${scheduleName}": ${schedule.task.slice(0, 60)}`);

  // Find the target tab — use the stored tabId if still open, else the active tab
  let targetTabId: number | undefined;
  if (schedule.tabId) {
    const tab = await chrome.tabs.get(schedule.tabId).catch(() => null);
    if (tab?.id) targetTabId = tab.id;
  }
  if (!targetTabId) {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    targetTabId = active?.id;
  }
  if (!targetTabId) {
    log(`[Schedule] No target tab for "${scheduleName}" — skipping`);
    return;
  }

  const settings = await getSettings();
  const jobId = crypto.randomUUID();
  const abort = new AbortController();
  activeAgents.set(jobId, abort);

  const storeRun = automateStore.startRun(`[Schedule] ${schedule.task}`, targetTabId);
  currentStoreRunId = storeRun.id;

  let finalSummary = '';

  runAgentLoop({
    task: schedule.task,
    tabId: targetTabId,
    settings,
    signal: abort.signal,
    broadcast: (event: AgentEvent) => {
      broadcastAgentEvent(event);
      if (event.t === 'finish') finalSummary = event.summary;
    },
    waitForAnswer: () => new Promise<string>((resolve) => {
      pendingAnswers.set(jobId, resolve);
    }),
  })
    .catch((err) => broadcastAgentEvent({ t: 'error', error: String(err) }))
    .finally(async () => {
      activeAgents.delete(jobId);
      pendingAnswers.delete(jobId);
      // Record the run result so the user can see what happened
      if (finalSummary) {
        await scheduleStore.recordRun(scheduleName, finalSummary);
      }
      // Notify the panel that a scheduled run just completed
      try {
        chrome.notifications.create(`spider.schedule.done.${Date.now()}`, {
          type: 'basic',
          iconUrl: 'icons/icon48.png',
          title: 'Spider — Scheduled task done',
          message: finalSummary || `Task "${scheduleName}" completed.`,
        });
      } catch { /* notifications may not be available in all contexts */ }
    });
});

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    error('Failed to set side panel behavior', err);
  }
  log('Spider installed (phase 3)');
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  try { await chrome.sidePanel.open({ tabId: tab.id }); } catch { /* ignore */ }
});

// Hydrate persisted runs and sync tab groups on startup
(async () => {
  await automateStore.hydrate();
  await browserGroupManager.syncGroups();
})();

// Keep groups in sync with browser tab lifecycle
chrome.tabs.onActivated.addListener(() => browserGroupManager.syncGroups());
chrome.tabs.onUpdated.addListener((_, info) => {
  if (info.status === 'complete') browserGroupManager.syncGroups();
});
chrome.tabs.onRemoved.addListener(() => browserGroupManager.syncGroups());

self.addEventListener('activate', () => log('Service worker activated'));
self.addEventListener('install',  () => log('Service worker installed'));
log('Spider background bootstrapped (phase 3)');

function log(...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.log('%c[Spider]', 'color:#d9870f;font-weight:600', ...args);
}
function error(...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.error('%c[Spider]', 'color:#d9870f;font-weight:600', ...args);
}
