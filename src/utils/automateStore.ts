// src/utils/automateStore.ts
import type { AutomateRun, AutomateResult, AutomatePhase, AutomateStep, PhaseId, FinalRunReport } from '../types/automate';

let runs: AutomateRun[] = [];
let taskCounter = 0;

const PHASE_META: Record<PhaseId, AutomatePhase['label']> = {
  observe: 'OBSERVE',
  plan:    'PLAN',
  execute: 'EXECUTE',
};

export const automateStore = {
  startRun(task: string, tabId: number, meta?: { continuationOfRunId?: string; continuationSummary?: string }): AutomateRun {
    const run: AutomateRun = {
      id:          crypto.randomUUID(),
      taskNumber:  ++taskCounter,
      task,
      tabId,
      status:      'running',
      startedAt:   Date.now(),
      phases: (['observe', 'plan', 'execute'] as PhaseId[]).map((id) => ({
        id,
        label:  PHASE_META[id],
        status: 'pending' as const,
        steps:  [],
      })),
    };
    if (meta) {
      run.continuationOfRunId = meta.continuationOfRunId;
      run.continuationSummary = meta.continuationSummary;
    }
    runs.unshift(run);
    persist();
    return run;
  },

  setPhaseStatus(runId: string, phaseId: PhaseId, status: AutomatePhase['status']): void {
    const phase = getPhase(runId, phaseId);
    if (!phase) return;
    phase.status = status;
    if (status === 'active')                          phase.startedAt = Date.now();
    if (status === 'done' || status === 'error')      phase.endedAt   = Date.now();
    persist();
  },

  appendStep(runId: string, phaseId: PhaseId, step: Omit<AutomateStep, 'index'>): void {
    const phase = getPhase(runId, phaseId);
    if (!phase) return;
    phase.steps.push({ ...step, index: phase.steps.length + 1 });
    persist();
  },

  finishRun(runId: string, result: AutomateResult): void {
    const run = getRun(runId);
    if (!run) return;
    run.status   = 'done';
    run.endedAt  = Date.now();
    run.result   = result;
    persist();
  },

  incompleteRun(runId: string, result: AutomateResult): void {
    const run = getRun(runId);
    if (!run) return;
    run.status   = 'incomplete';
    run.endedAt  = Date.now();
    run.result   = result;
    persist();
  },

  failRun(runId: string, errorMsg: string): void {
    const run = getRun(runId);
    if (!run) return;
    run.status  = 'error';
    run.endedAt = Date.now();
    run.result  = {
      format:  'text',
      raw:     errorMsg,
      summary: `Task failed: ${errorMsg}`,
      exportPayload: { json: JSON.stringify({ error: errorMsg }) },
    };
    persist();
  },

  setReport(runId: string, report: FinalRunReport): void {
    const run = getRun(runId);
    if (!run) return;
    run.report = report;
    persist();
  },

  stopRun(runId: string): void {
    const run = getRun(runId);
    if (!run) return;
    run.status  = 'stopped';
    run.endedAt = Date.now();
    persist();
  },

  markStepFailed(runId: string, phaseId: PhaseId, stepIndex: number): void {
    const phase = getPhase(runId, phaseId);
    if (!phase) return;
    const step = phase.steps.find((s) => s.index === stepIndex);
    if (step) { step.status = 'error'; persist(); }
  },

  /** Update a step that was added with a stepId — used to flip active → done/error on tool_end. */
  updateStepByStepId(
    runId: string,
    phaseId: PhaseId,
    stepId: string,
    update: Partial<Pick<AutomateStep, 'status' | 'endedAt' | 'resultNote' | 'verification' | 'evidenceNote' | 'riskTier' | 'toolName' | 'intent'>>,
  ): void {
    const phase = getPhase(runId, phaseId);
    if (!phase) return;
    const step = phase.steps.slice().reverse().find((s) => s.stepId === stepId);
    if (!step) return;
    Object.assign(step, update);
    persist();
  },

  getRunsByTab(tabId: number): AutomateRun[] {
    return runs.filter((r) => r.tabId === tabId);
  },

  clearAll(): void {
    runs = [];
    taskCounter = 0;
    persist();
  },

  getAllRuns(): AutomateRun[] {
    return runs;
  },

  getLatestRunId(): string | null {
    return runs[0]?.id ?? null;
  },

  async hydrate(): Promise<void> {
    const result = await chrome.storage.local.get('automate_runs');
    if (result['automate_runs']) {
      runs        = result['automate_runs'] as AutomateRun[];
      taskCounter = runs.reduce((max, r) => Math.max(max, r.taskNumber), 0);
    }
  },
};

// ── internals ──────────────────────────────────────────────────────────────────

function getRun(runId: string): AutomateRun | undefined {
  return runs.find((r) => r.id === runId);
}

function getPhase(runId: string, phaseId: PhaseId): AutomatePhase | undefined {
  return getRun(runId)?.phases.find((p) => p.id === phaseId);
}

function persist(): void {
  const trimmed = runs.slice(0, 50);
  chrome.storage.local.set({ automate_runs: trimmed });
  // Notify sidepanel of state change
  chrome.runtime.sendMessage({ type: 'AUTOMATE_STATE_UPDATED' }).catch(() => {/* no listeners yet */});
}
