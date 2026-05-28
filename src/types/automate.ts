// src/types/automate.ts

export type RunStatus   = 'running' | 'done' | 'incomplete' | 'error' | 'stopped';
export type PhaseId     = 'observe' | 'plan' | 'execute';
export type ResultFormat = 'table' | 'list' | 'url_list' | 'json' | 'text';

// ── Risk Tier ─────────────────────────────────────────────────────────────────
// Deterministic classification of action risk. Controls whether Spider acts
// automatically or pauses for user confirmation.
export type RiskTier = 'low' | 'medium' | 'high';

// ── Step Verification Status ──────────────────────────────────────────────────
// Action success ≠ task success. A click can succeed mechanically but fail to
// produce the expected outcome. This field tracks the outcome, not the action.
export type VerificationStatus = 'pending' | 'verified' | 'failed' | 'uncertain' | 'skipped';

export interface AutomateStep {
  index:         number;          // 1-based
  action:        string;          // e.g. "Clicked 'Submit' button"
  status:        'pending' | 'active' | 'done' | 'error'; // active = in progress
  ts:            number;
  endedAt?:      number;          // set when step finishes (done/error)
  stepId?:       string;          // agent stepId (e.g. "c1_s0") for live update
  resultNote?:   string;          // short result or error note for the feed
  recoveryNote?: string;          // set when auto-fix fires on this step

  // ── Trust spine fields (Phase 1) ──────────────────────────────────────────
  /** Human-readable intent for this step — WHY, not just WHAT. */
  intent?:       string;
  /** Tool name used (internal, not shown to user). */
  toolName?:     string;
  /** Whether the step achieved its intended outcome, not just executed ok. */
  verification?: VerificationStatus;
  /** Short evidence note — what proved this step worked (or didn't). */
  evidenceNote?: string;
  /** Risk classification for this action. */
  riskTier?:     RiskTier;
}

export interface AutomatePhase {
  id:         PhaseId;
  label:      'OBSERVE' | 'PLAN' | 'EXECUTE';
  status:     'pending' | 'active' | 'done' | 'error';
  steps:      AutomateStep[];
  startedAt?: number;
  endedAt?:   number;
}

export interface ExportPayload {
  csv?:        string;
  json:        string;
  svgSummary?: string;
}

export interface AutomateResult {
  format:        ResultFormat;
  raw:           string;
  rows?:         string[][];   // header + data rows for table format
  items?:        string[];     // for list / url_list
  summary:       string;
  exportPayload: ExportPayload;
}

export interface AutomateRun {
  id:          string;          // crypto.randomUUID()
  taskNumber:  number;          // 1-based monotonic counter per session
  task:        string;          // original user task string
  tabId:       number;
  status:      RunStatus;
  startedAt:   number;
  endedAt?:    number;
  phases:      AutomatePhase[];
  result?:     AutomateResult;
  report?:     FinalRunReport;

  // ── Trajectory fields (Phase 1 trust spine) ─────────────────────────────
  /** If this run is a continuation, the ID of the parent run. */
  continuationOfRunId?: string;
  /** Compact summary of what was already done before this continuation. */
  continuationSummary?: string;
  /** Evidence summary — snapshot of the evidence ledger at run end. */
  evidenceSummary?:     EvidenceSummary;
}

// ── Evidence Summary ──────────────────────────────────────────────────────────
// Snapshot of the evidence ledger at run end. Stored on the run so the UI
// and continuation prompts can reference what was actually proven.

export interface EvidenceSummary {
  problemRead:          boolean;
  codeWritten:          boolean;
  testsRun:             boolean;
  testsPassedOnPage:    boolean;
  testsFailedOnPage:    boolean;
  formSubmitted:        boolean;
  navigationDone:       boolean;
  pageConfirmedSuccess: boolean;
  /** Number of steps that were mechanically verified (tool ok + outcome ok). */
  verifiedStepCount:    number;
  /** Number of steps whose outcome is uncertain. */
  uncertainStepCount:   number;
  /** Number of steps that failed. */
  failedStepCount:      number;
}

// ── Final Run Report ──────────────────────────────────────────────────────────
// Structured explanation of what happened, shown in the completion footer.
// Every run ends with one of these — never a raw error string.

export type FinalStatus = 'completed' | 'incomplete' | 'failed' | 'stopped';

/** What button to show the user after a run ends. */
export type PostRunAction = 'continue' | 'repeat' | 'retry';

export interface FinalRunReport {
  status:            FinalStatus;
  title:             string;       // e.g. "Task completed", "Task partly completed"
  summary:           string;       // one-sentence plain-English outcome
  problem?:          string;       // what Spider understood the task to be
  whatSpiderTried:   string[];     // ordered list of major actions
  whatWorked:        string[];     // things that succeeded
  whatFailed:        string[];     // things that failed or were unconfirmed
  currentState:      string;       // what the page/task looks like now
  suggestedNextStep?: string;      // actionable retry advice
  technicalReason?:  string;       // internal reason (for debugging, not shown prominently)

  // ── Trust spine additions ─────────────────────────────────────────────────
  /** Primary action button to show: continue, repeat, or retry. */
  postRunAction?:    PostRunAction;
  /** Evidence snapshot for the UI. */
  evidenceSummary?:  EvidenceSummary;
}

export interface BrowserContextGroup {
  tabId:           number;
  url:             string;
  title:           string;
  favicon:         string;
  isActive:        boolean;
  autoFixEnabled:  boolean;    // default true, persisted per domain
  runs:            AutomateRun[];
}
