// extract/types.ts — shared types for the Extract workspace

export interface Row { [key: string]: string; }

export interface DetectedPattern {
  containerSelector: string;
  itemSelector:      string;
  itemCount:         number;
  sampleFields:      string[];
}

export interface RowMeta {
  sourceUrl:  string;
  method:     'llm' | 'rule' | 'pattern';
  confidence: number;        // 0..1
  attempt:    1 | 2 | null;
  snippet:    string;
}

export interface DetectedField {
  key:        string;
  label:      string;
  confidence: number;
  reason:     string;
}

export interface SmartDetectResult {
  fields:     DetectedField[];
  sampleSize: number;
}

export interface ICP {
  name:            string;
  industries:      string;
  geo:             string;
  companySizes:    string;
  titles:          string;
  keywordsInclude: string;
  keywordsExclude: string;
}

// EE-6 — ICP scoring output
export interface ICPScore {
  score:           number;          // 0..1
  matchedSignals:  string[];        // signals that matched
  rejectedSignals: string[];        // signals that rejected
  decision:        'accept' | 'review' | 'reject';
  profileName?:    string;          // injected after LLM call
}

// EE-7 — queue runner item
export type QueueState =
  | 'queued'
  | 'loading'
  | 'scoring'
  | 'extracting'
  | 'done'
  | 'failed'
  | 'canceled';

export interface QueueItem {
  id:        string;
  url:       string;
  state:     QueueState;
  rowsFound: number;
  error?:    string;
  score?:    ICPScore;
  override?: boolean | null;   // null = use decision, true = force include, false = exclude
}

// FE-8 — advanced extraction settings
export interface AdvancedSettings {
  retryLimit:    number;    // 1-3, default 2
  timeoutMs:     number;    // 10000-60000, default 30000
  confThreshold: number;    // 0-1, hide rows below this, default 0
  icpThreshold:  number;    // 0-1, auto-reject below this in ICP mode, default 0.4
  keepPartial:   boolean;   // show rows with some empty fields, default true
}

export const DEFAULT_ADVANCED: AdvancedSettings = {
  retryLimit:    2,
  timeoutMs:     30_000,
  confThreshold: 0,
  icpThreshold:  0.4,
  keepPartial:   true,
};

export type SpiderMode = 'current-page' | 'links' | 'icps';

export type Phase =
  | 'idle'
  | 'collecting'
  | 'extracting'
  | 'retrying'
  | 'validating'
  | 'done'
  | 'error';

export interface JobSnapshot {
  jobId:     string;
  phase:     Phase;
  rows:      Row[];
  rowMetas:  RowMeta[];
  columns:   string[];
  fields:    string[];
  errorMsg:  string | null;
  rawOutput: string | null;
  startedAt: number;
}
