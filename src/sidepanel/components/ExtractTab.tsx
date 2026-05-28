// sidepanel/components/ExtractTab.tsx
// Extract workspace — editorial layout (FE-7), advanced accordion (FE-8),
// ICP scoring (EE-6), links queue runner (EE-7).

import { useState, useRef, useEffect, KeyboardEvent } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { GlassButton } from './glass/GlassButton';
import { GlassInput } from './glass/GlassInput';
import { envelope, sendToBackground } from '../../shared/messages';
import type {
  Row, DetectedPattern, RowMeta, SmartDetectResult,
  ICP, QueueItem, AdvancedSettings, SpiderMode, Phase, JobSnapshot,
} from './extract/types';
import { DEFAULT_ADVANCED } from './extract/types';
import { scoreICP, IcpScoreSingle, IcpScoringProgress } from './extract/IcpScorePanel';
import { LinksQueuePanel } from './extract/LinksQueuePanel';
import { downloadExport }  from './extract/downloadExport';

// ─────────────────────────────────────────────────────────────────────────────
// FE-7  Top rail: mode switcher (underline tabs — editorial style)
// ─────────────────────────────────────────────────────────────────────────────

const MODES: { id: SpiderMode; label: string }[] = [
  { id: 'current-page', label: 'Current Page' },
  { id: 'links',        label: 'Links'        },
  { id: 'icps',         label: 'ICPs'         },
];

function ModeSwitcher({ mode, onChange }: { mode: SpiderMode; onChange: (m: SpiderMode) => void }) {
  return (
    <div className="flex border-b border-[var(--spider-border)]">
      {MODES.map(({ id, label }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          className={`flex-1 py-2 text-[11px] font-semibold tracking-wide transition-colors cursor-pointer
            border-b-2 -mb-px
            ${mode === id
              ? 'border-amber-500 text-ink-900 dark:text-[#f2e7d2]'
              : 'border-transparent text-ink-400 dark:text-[rgba(242,231,210,0.45)] hover:text-ink-700 dark:hover:text-[#f2e7d2]'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-8  Advanced accordion
// ─────────────────────────────────────────────────────────────────────────────

function AdvancedAccordion({ settings, onChange, showIcpThreshold }: {
  settings:        AdvancedSettings;
  onChange:        (next: AdvancedSettings) => void;
  showIcpThreshold: boolean;
}) {
  const [open, setOpen] = useState(false);

  function set<K extends keyof AdvancedSettings>(key: K, val: AdvancedSettings[K]) {
    onChange({ ...settings, [key]: val });
  }

  return (
    <div className="border-t border-[var(--spider-border)]">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-4 py-2 text-[10px] font-semibold
                   text-ink-400 dark:text-[rgba(242,231,210,0.45)] uppercase tracking-widest
                   hover:text-ink-600 dark:hover:text-[rgba(242,231,210,0.8)] cursor-pointer"
      >
        <span>Advanced</span>
        <span className="text-[12px]">{open ? '▲' : '▼'}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-3 flex flex-col gap-3 border-t border-[var(--spider-border)] pt-3">
              {/* Toggle rows */}
              {([
                ['keepPartial', 'Keep partial rows'] as const,
              ]).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between cursor-pointer">
                  <span className="text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)]">{label}</span>
                  <div
                    onClick={() => set(key, !settings[key])}
                    className={`h-5 w-9 rounded-full transition-colors cursor-pointer relative
                      ${settings[key] ? 'bg-amber-500' : 'bg-ink-200 dark:bg-ink-700'}`}
                  >
                    <div className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow
                      transition-transform ${settings[key] ? 'translate-x-4' : 'translate-x-0.5'}`} />
                  </div>
                </label>
              ))}

              {/* Retry limit */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)] shrink-0">
                  Retry limit
                </span>
                <div className="flex rounded overflow-hidden border border-[var(--spider-border)]">
                  {[1, 2, 3].map((n) => (
                    <button
                      key={n}
                      onClick={() => set('retryLimit', n)}
                      className={`px-3 py-1 text-[11px] font-medium cursor-pointer transition-colors
                        ${settings.retryLimit === n
                          ? 'bg-amber-500 text-white'
                          : 'text-ink-500 dark:text-[rgba(242,231,210,0.55)] hover:text-ink-700 dark:hover:text-[#f2e7d2]'}`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {/* Timeout */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)] shrink-0">
                  Timeout
                </span>
                <div className="flex rounded overflow-hidden border border-[var(--spider-border)]">
                  {[10, 30, 60].map((s) => (
                    <button
                      key={s}
                      onClick={() => set('timeoutMs', s * 1000)}
                      className={`px-3 py-1 text-[11px] font-medium cursor-pointer transition-colors
                        ${settings.timeoutMs === s * 1000
                          ? 'bg-amber-500 text-white'
                          : 'text-ink-500 dark:text-[rgba(242,231,210,0.55)] hover:text-ink-700 dark:hover:text-[#f2e7d2]'}`}
                    >
                      {s}s
                    </button>
                  ))}
                </div>
              </div>

              {/* Confidence threshold */}
              <div className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span className="text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)]">
                    Min confidence
                  </span>
                  <span className="text-[11px] font-mono text-amber-600">
                    {Math.round(settings.confThreshold * 100)}%
                  </span>
                </div>
                <input type="range" min={0} max={100} step={5}
                  value={Math.round(settings.confThreshold * 100)}
                  onChange={(e) => set('confThreshold', Number(e.target.value) / 100)}
                  className="accent-amber-500 w-full cursor-pointer"
                />
              </div>

              {/* ICP threshold (ICPs mode only) */}
              {showIcpThreshold && (
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between">
                    <span className="text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)]">
                      ICP accept threshold
                    </span>
                    <span className="text-[11px] font-mono text-amber-600">
                      {Math.round(settings.icpThreshold * 100)}%
                    </span>
                  </div>
                  <input type="range" min={0} max={100} step={5}
                    value={Math.round(settings.icpThreshold * 100)}
                    onChange={(e) => set('icpThreshold', Number(e.target.value) / 100)}
                    className="accent-amber-500 w-full cursor-pointer"
                  />
                  <p className="text-[10px] text-ink-400">
                    Pages scoring below this are auto-rejected.
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-1  FieldsChipInput
// ─────────────────────────────────────────────────────────────────────────────

function FieldsChipInput({ chips, onChange }: { chips: string[]; onChange: (n: string[]) => void }) {
  const [input, setInput] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  function commit(raw: string) {
    const next = [...chips];
    raw.split(',').map((s) => s.trim().toLowerCase().slice(0, 32)).filter(Boolean)
      .forEach((c) => { if (!next.includes(c)) next.push(c); });
    onChange(next); setInput('');
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === ',') { e.preventDefault(); commit(input); }
    else if (e.key === 'Backspace' && !input && chips.length) onChange(chips.slice(0, -1));
  }

  return (
    <div
      onClick={() => ref.current?.focus()}
      className="flex flex-wrap gap-1.5 border border-[var(--spider-border)] rounded-lg
                 px-3 py-2 min-h-[38px] cursor-text bg-[var(--spider-input)]"
    >
      {chips.map((chip, i) => (
        <span key={chip}
          className="flex items-center gap-1 rounded bg-amber-50 dark:bg-amber-900/30
                     border border-amber-200 dark:border-amber-700/50
                     px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200"
        >
          {chip}
          <button tabIndex={-1} className="opacity-40 hover:opacity-100 cursor-pointer leading-none"
            onClick={(e) => { e.stopPropagation(); onChange(chips.filter((_, j) => j !== i)); }}>
            ×
          </button>
        </span>
      ))}
      <input ref={ref} value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => { if (input.trim()) commit(input); }}
        placeholder={chips.length === 0 ? 'title, price, phone… (Enter to add)' : ''}
        className="flex-1 min-w-[120px] bg-transparent text-[12px] text-ink-900 dark:text-[#f2e7d2]
                   placeholder:text-ink-400 dark:placeholder:text-[rgba(242,231,210,0.35)] focus:outline-none"
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ICP form (minimal)
// ─────────────────────────────────────────────────────────────────────────────

const EMPTY_ICP: ICP = {
  name: '', industries: '', geo: '', companySizes: '', titles: '',
  keywordsInclude: '', keywordsExclude: '',
};

function ICPForm({ icp, onChange }: { icp: ICP; onChange: (n: ICP) => void }) {
  function f(k: keyof ICP, label: string, ph: string) {
    return <GlassInput key={k} label={label} value={icp[k]}
      onChange={(e) => onChange({ ...icp, [k]: e.target.value })} placeholder={ph} />;
  }
  return (
    <div className="flex flex-col gap-2">
      {f('name',            'Profile name',   'e.g. B2B SaaS CTO'      )}
      {f('industries',      'Industries',     'SaaS, FinTech…'         )}
      {f('geo',             'Geography',      'US, EU…'                )}
      {f('companySizes',    'Company size',   '50-500, Enterprise…'    )}
      {f('titles',          'Titles',         'CTO, VP Eng…'           )}
      {f('keywordsInclude', 'Must include',   'AI, automation…'        )}
      {f('keywordsExclude', 'Exclude',        'agency, student…'       )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-2  Extraction timeline
// ─────────────────────────────────────────────────────────────────────────────

const PHASE_STEPS: { id: Phase; label: string }[] = [
  { id: 'collecting', label: 'Collect'  },
  { id: 'extracting', label: 'Extract'  },
  { id: 'retrying',   label: 'Retry'    },
  { id: 'validating', label: 'Validate' },
];
const PHASE_ORDER: Phase[] = ['collecting', 'extracting', 'retrying', 'validating', 'done'];
const PHASE_MSG: Partial<Record<Phase, string>> = {
  collecting: 'Reading page content…',
  extracting: 'Asking model to extract fields…',
  retrying:   'Retrying with stricter prompt…',
  validating: 'Validating rows…',
};

function ExtractionTimeline({ phase, elapsed, rowCount, totalExpected, onCancel }: {
  phase: Phase; elapsed: number; rowCount: number; totalExpected: number | null; onCancel: () => void;
}) {
  const cur = PHASE_ORDER.indexOf(phase);
  return (
    <div className="border border-[var(--spider-border)] rounded-lg px-4 py-3 flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold text-ink-500 dark:text-[rgba(242,231,210,0.5)] uppercase tracking-widest">Extracting</span>
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono text-ink-400">
            {elapsed}s
            {rowCount > 0 && <span className="text-amber-600"> · {rowCount}{totalExpected ? `/${totalExpected}` : ''} rows</span>}
          </span>
          <button onClick={onCancel} className="text-[10px] text-red-500 hover:text-red-400 cursor-pointer">Cancel</button>
        </div>
      </div>
      {/* Step track */}
      <div className="flex items-center">
        {PHASE_STEPS.map((step, i) => {
          const si = PHASE_ORDER.indexOf(step.id);
          const done = si < cur; const active = si === cur;
          return (
            <div key={step.id} className="flex items-center flex-1">
              <div className={`h-4 w-4 rounded-full flex items-center justify-center text-[8px] font-bold shrink-0
                ${done ? 'bg-amber-500 text-white' : active ? 'bg-amber-200 dark:bg-amber-800 text-amber-700 dark:text-amber-200' : 'bg-ink-100 dark:bg-[#2a1d0e] text-ink-400 dark:text-[rgba(242,231,210,0.4)]'}`}>
                {done ? '✓' : i + 1}
              </div>
              {(done || active) && (
                <span className={`ml-1 text-[9px] font-medium whitespace-nowrap ${done ? 'text-amber-600' : 'text-ink-600 dark:text-ink-300'}`}>
                  {step.label}
                </span>
              )}
              {i < PHASE_STEPS.length - 1 && (
                <div className={`flex-1 h-px mx-1 ${done ? 'bg-amber-400' : 'bg-ink-200 dark:bg-[#2a1d0e]'}`} />
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-ink-400 min-h-[12px]">{PHASE_MSG[phase] ?? ''}</p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-4  SkeletonRow
// ─────────────────────────────────────────────────────────────────────────────

function SkeletonRow({ cols }: { cols: string[] }) {
  return (
    <tr className="border-b border-ink-100/20 dark:border-amber-900/20">
      {cols.map((c, i) => (
        <td key={c} className="px-3 py-1.5">
          <div className="h-2 rounded bg-ink-200/70 dark:bg-ink-700/70 animate-pulse"
            style={{ width: `${35 + ((i * 17) % 45)}%` }} />
        </td>
      ))}
    </tr>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-5  ResultsSummaryBar
// ─────────────────────────────────────────────────────────────────────────────

function ResultsSummaryBar({ rows, rowMetas, columns, elapsed, isFallback, mode }: {
  rows: Row[]; rowMetas: RowMeta[]; columns: string[]; elapsed: number; isFallback: boolean; mode: SpiderMode;
}) {
  const complete  = rows.filter((r) => columns.every((c) => r[c]?.trim())).length;
  const partial   = rows.length - complete;
  const avgConf   = rowMetas.length
    ? Math.round(rowMetas.reduce((s, m) => s + m.confidence, 0) / rowMetas.length * 100) : 0;
  const methods   = [...new Set(rowMetas.map((m) => m.method))];
  const method    = isFallback ? 'rule' : methods.length > 1 ? 'mixed' : methods[0] ?? 'llm';
  const badgeMap: Record<string, string> = {
    llm:     'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    rule:    'bg-blue-50  dark:bg-blue-950/40  text-blue-700  dark:text-blue-300  border-blue-200  dark:border-blue-800',
    pattern: 'bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800',
    mixed:   'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
  };
  const scope = mode === 'current-page' ? 'page' : mode === 'links' ? 'links' : 'ICP';

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] py-1">
      <span className="font-semibold text-ink-800 dark:text-[#f2e7d2]">{rows.length} rows</span>
      <span className="text-green-600 dark:text-green-400">{complete} complete</span>
      {partial > 0 && <span className="text-amber-600 dark:text-amber-400">{partial} partial</span>}
      <span className="text-ink-400">avg {avgConf}% conf</span>
      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badgeMap[method]}`}>
        {method.toUpperCase()}
      </span>
      <span className="text-ink-300 dark:text-ink-600 font-mono">{scope} · {elapsed}s</span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-6  RowSourceDrawer
// ─────────────────────────────────────────────────────────────────────────────

function RowSourceDrawer({ row, meta, columns, onClose }: {
  row: Row; meta: RowMeta; columns: string[]; onClose: () => void;
}) {
  const pct = Math.round(meta.confidence * 100);
  const methodBadge: Record<RowMeta['method'], string> = {
    llm: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300',
    rule: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300',
    pattern: 'bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-300',
  };
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
      className="border border-[var(--spider-border)] rounded-lg px-4 py-3 bg-[var(--spider-surface)]
                 shadow-sm flex flex-col gap-2.5"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-[10px] font-semibold border ${methodBadge[meta.method]}`}>
            {meta.method.toUpperCase()}{meta.attempt && ` ·${meta.attempt}`}
          </span>
          <div className="flex items-center gap-1.5">
            <div className="h-1 w-16 rounded-full bg-ink-200 dark:bg-[#2a1d0e] overflow-hidden">
              <div className={`h-full ${pct >= 80 ? 'bg-green-500' : pct >= 50 ? 'bg-amber-500' : 'bg-red-400'}`}
                style={{ width: `${pct}%` }} />
            </div>
            <span className="text-[10px] font-mono text-ink-500">{pct}%</span>
          </div>
        </div>
        <button onClick={onClose} className="text-ink-400 hover:text-ink-700 cursor-pointer">×</button>
      </div>
      {meta.sourceUrl && (
        <p className="text-[10px] font-mono text-ink-400 truncate">{meta.sourceUrl}</p>
      )}
      <div className="flex flex-col gap-1">
        {columns.map((col) => (
          <div key={col} className="flex gap-2 text-[11px]">
            <span className="font-mono text-ink-400 shrink-0 w-24 truncate">{col}</span>
            <span className={row[col] ? 'text-ink-800 dark:text-[#f2e7d2]' : 'text-ink-300 dark:text-[rgba(242,231,210,0.25)] italic'}>
              {row[col] || 'not found'}
            </span>
          </div>
        ))}
      </div>
      {meta.snippet && (
        <p className="rounded bg-[var(--spider-surface-2)] px-3 py-2 text-[10px] text-ink-500 dark:text-[rgba(242,231,210,0.5)] leading-relaxed">
          <span className="font-semibold uppercase tracking-wider text-ink-400">Snippet · </span>
          {meta.snippet.slice(0, 200)}
        </p>
      )}
    </motion.div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// EE-5  Smart Detect suggestions panel
// ─────────────────────────────────────────────────────────────────────────────

function SmartDetectSuggestions({ result, existing, onAdd, onAddAll, onDismiss }: {
  result: SmartDetectResult; existing: string[];
  onAdd: (k: string) => void; onAddAll: (keys: string[]) => void; onDismiss: () => void;
}) {
  const fresh = result.fields.filter((f) => !existing.includes(f.key));
  if (!fresh.length) return null;
  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      className="border border-amber-200 dark:border-amber-800/50 rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 bg-amber-50 dark:bg-amber-950/30">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-amber-700 dark:text-amber-400">
          Smart Detect · {fresh.length} field{fresh.length !== 1 ? 's' : ''} found
        </span>
        <div className="flex gap-3">
          <button onClick={() => { onAddAll(fresh.map((f) => f.key)); onDismiss(); }}
            className="text-[11px] font-semibold text-amber-600 hover:text-amber-500 cursor-pointer">
            Add all
          </button>
          <button onClick={onDismiss} className="text-ink-400 hover:text-ink-600 cursor-pointer">×</button>
        </div>
      </div>
      <div className="divide-y divide-[var(--spider-border)] max-h-[180px] overflow-y-auto">
        {fresh.map((f) => {
          const pct = Math.round(f.confidence * 100);
          return (
            <button key={f.key} onClick={() => onAdd(f.key)}
              className="w-full flex items-center justify-between px-4 py-2 text-left hover:bg-amber-500/10 dark:hover:bg-amber-500/10 cursor-pointer">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-medium text-ink-800 dark:text-[#f2e7d2]">{f.label}</span>
                  <code className="text-[10px] text-ink-400">{f.key}</code>
                </div>
                <p className="text-[10px] text-ink-400 mt-0.5">{f.reason}</p>
              </div>
              <span className={`text-[10px] font-semibold shrink-0 ${pct >= 80 ? 'text-green-600 dark:text-green-400' : pct >= 50 ? 'text-amber-600 dark:text-amber-400' : 'text-ink-400'}`}>
                {pct}%
              </span>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-3  ErrorPanel
// ─────────────────────────────────────────────────────────────────────────────

function ErrorPanel({ message, rawOutput, onRetry, onSafeMode }: {
  message: string; rawOutput: string | null; onRetry: () => void; onSafeMode: () => void;
}) {
  return (
    <div className="border border-red-200 dark:border-red-800/60 rounded-lg px-4 py-3 flex flex-col gap-3">
      <p className="text-[12px] text-red-700 dark:text-red-300">{message}</p>
      <div className="flex flex-wrap gap-2">
        <button onClick={onRetry}
          className="rounded bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-400 cursor-pointer">
          ↺ Retry
        </button>
        {rawOutput && (
          <button onClick={() => navigator.clipboard.writeText(rawOutput).catch(() => {})}
            className="rounded border border-[var(--spider-border)] px-3 py-1.5 text-[11px] font-medium
                       text-ink-600 dark:text-[rgba(242,231,210,0.7)] hover:bg-amber-500/10 cursor-pointer">
            ⎘ Copy raw
          </button>
        )}
        <button onClick={onSafeMode}
          className="rounded border border-[var(--spider-border)] px-3 py-1.5 text-[11px] font-medium
                     text-ink-600 dark:text-[rgba(242,231,210,0.7)] hover:bg-amber-500/10 cursor-pointer">
          ⚙ Safe mode
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// EE-2  Rule-based extractors + helpers
// ─────────────────────────────────────────────────────────────────────────────

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g;
const URL_RE   = /https?:\/\/[^\s<>"{}|\\^`[\]]+/g;
const PRICE_RE = /(?:\$|€|£|USD)\s?\d[\d,]*(?:\.\d{1,2})?/g;
const ADDR_RE  = /\d+\s+[A-Za-z0-9\s,.]+(?:Street|St|Avenue|Ave|Road|Rd|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl)\b/gi;

function ruleExtract(text: string, fields: string[]): Row {
  const row: Row = {};
  for (const field of fields) {
    const f = field.toLowerCase();
    let v = '';
    if (f === 'email')                                   v = text.match(EMAIL_RE)?.[0] ?? '';
    else if (f === 'phone' || f === 'tel')               v = text.match(PHONE_RE)?.[0] ?? '';
    else if (f === 'url' || f === 'link' || f === 'website') v = text.match(URL_RE)?.[0] ?? '';
    else if (f === 'price' || f === 'cost')              v = text.match(PRICE_RE)?.[0] ?? '';
    else if (f === 'address' || f === 'location')        v = text.match(ADDR_RE)?.[0] ?? '';
    row[field] = v;
  }
  return row;
}

function waitForTabReady(tabId: number, timeout = 12000): Promise<number> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { chrome.tabs.onUpdated.removeListener(l); resolve(tabId); }, timeout);
    function l(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(t); chrome.tabs.onUpdated.removeListener(l);
        setTimeout(() => resolve(tabId), 800);
      }
    }
    chrome.tabs.onUpdated.addListener(l);
  });
}

function parseJsonRows(content: string): Row[] | null {
  const m = content.match(/\[[\s\S]*\]/);
  if (m) { try { return JSON.parse(m[0]) as Row[]; } catch { /* fall through */ } }
  try {
    const obj = JSON.parse(content) as Record<string, unknown>;
    for (const k of ['rows', 'data', 'items', 'results']) {
      if (Array.isArray(obj[k])) return obj[k] as Row[];
    }
    if (typeof obj === 'object' && !Array.isArray(obj)) return [obj as Row];
  } catch { /* fall through */ }
  return null;
}

function calcConf(row: Row, fields: string[]) {
  return fields.length ? fields.filter((f) => row[f]?.trim()).length / fields.length : 0;
}
function findSnippet(text: string, row: Row, len = 180) {
  const v = Object.values(row).find((x) => x && x.length > 3);
  if (!v) return text.slice(0, len);
  const idx = text.indexOf(v.slice(0, 20));
  return idx === -1 ? text.slice(0, len) : text.slice(Math.max(0, idx - 50), Math.max(0, idx - 50) + len);
}
function newId() { return `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`; }

// EE-3 session storage
function saveJob(snap: Partial<JobSnapshot>) {
  try { chrome.storage.session.get('ej', (ex) => chrome.storage.session.set({ ej: { ...(ex.ej ?? {}), ...snap } })); } catch { /* ignore */ }
}
function clearJob() { try { chrome.storage.session.remove('ej'); } catch { /* ignore */ } }
function loadJob(): Promise<JobSnapshot | null> {
  return new Promise((r) => { try { chrome.storage.session.get('ej', (x) => r((x.ej as JobSnapshot) ?? null)); } catch { r(null); } });
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-18  Toast notification
// ─────────────────────────────────────────────────────────────────────────────

function Toast({ msg, ok }: { msg: string; ok: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
      className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-lg px-4 py-2
                  text-[12px] font-medium shadow-md flex items-center gap-2
                  ${ok
                    ? 'bg-green-600 text-white'
                    : 'bg-red-600 text-white'}`}
    >
      <span>{ok ? '✓' : '✕'}</span>
      {msg}
    </motion.div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-11/12  Run history types + CollapsibleRun
// ─────────────────────────────────────────────────────────────────────────────

interface ExtractionRun {
  id:         string;
  mode:       SpiderMode;
  fields:     string[];
  rows:       Row[];
  rowMetas:   RowMeta[];
  columns:    string[];
  elapsed:    number;
  isFallback: boolean;
  errorMsg:   string | null;
  rawOutput:  string | null;
  timestamp:  number;
  collapsed:  boolean;
  sourceUrl?: string;
}

function CollapsibleRun({ run, onDelete, onToggle, onExport }: {
  run:      ExtractionRun;
  onDelete: (id: string) => void;
  onToggle: (id: string) => void;
  onExport: (run: ExtractionRun, format: 'csv' | 'json') => void;
}) {
  const ts = new Date(run.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="border border-[var(--spider-border)] rounded-lg overflow-hidden">
      {/* Collapsed header */}
      <div className="flex items-center justify-between px-4 py-2 bg-[var(--spider-surface)]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-mono text-ink-400 dark:text-[rgba(242,231,210,0.4)] shrink-0">{ts}</span>
          <span className="text-[11px] font-semibold text-ink-700 dark:text-[#f2e7d2] shrink-0">
            {run.rows.length} rows
          </span>
          <span className="text-[10px] text-ink-400 dark:text-[rgba(242,231,210,0.35)] truncate">
            {run.fields.slice(0, 4).join(', ')}{run.fields.length > 4 ? '…' : ''}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0 ml-2">
          {!run.collapsed && (
            <>
              <button onClick={() => onExport(run, 'csv')}
                className="text-[10px] text-ink-400 hover:text-amber-600 cursor-pointer">CSV</button>
              <button onClick={() => onExport(run, 'json')}
                className="text-[10px] text-ink-400 hover:text-amber-600 cursor-pointer">JSON</button>
            </>
          )}
          <button onClick={() => onDelete(run.id)}
            className="text-[10px] text-ink-300 hover:text-red-500 cursor-pointer leading-none">✕</button>
          <button onClick={() => onToggle(run.id)}
            className="text-[10px] text-ink-400 hover:text-ink-700 dark:hover:text-ink-200 cursor-pointer leading-none">
            {run.collapsed ? '▶' : '▼'}
          </button>
        </div>
      </div>

      {/* Expanded body */}
      {!run.collapsed && (
        <div className="px-4 py-3 flex flex-col gap-2 border-t border-[var(--spider-border)]">
          <ResultsSummaryBar rows={run.rows} rowMetas={run.rowMetas} columns={run.columns}
            elapsed={run.elapsed} isFallback={run.isFallback} mode={run.mode} />
          <div className="overflow-x-auto border border-[var(--spider-border)] rounded-lg">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-[var(--spider-border)]">
                  {run.columns.map((col) => (
                    <th key={col} className="px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-widest text-ink-400 dark:text-[rgba(242,231,210,0.4)]">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {run.rows.map((row, i) => (
                  <tr key={i} className="border-b border-[var(--spider-border)] last:border-0">
                    {run.columns.map((col) => (
                      <td key={col} className="px-3 py-1.5 text-ink-700 dark:text-[#f2e7d2] max-w-[120px] truncate" title={row[col] ?? ''}>
                        {row[col] ?? <span className="text-ink-300 dark:text-[rgba(242,231,210,0.25)] italic">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FE-13/14  ExtractionCenterButton — action button + export popover
// ─────────────────────────────────────────────────────────────────────────────

function ExtractionCenterButton({ rowCount, method, elapsed, onExportCSV, onExportJSON, onCopyTable }: {
  rowCount:     number;
  method:       string;
  elapsed:      number;
  onExportCSV:  () => void;
  onExportJSON: () => void;
  onCopyTable:  () => void;
}) {
  const [open, setOpen] = useState(false);
  const hasResult = rowCount > 0;
  const ref        = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function outside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => hasResult && setOpen((x) => !x)}
        title={hasResult ? 'Extraction results' : 'No results yet'}
        className={`relative h-8 w-8 rounded-lg flex items-center justify-center transition-colors
          ${hasResult
            ? 'text-ink-600 dark:text-[rgba(242,231,210,0.65)] hover:bg-amber-500/10 cursor-pointer'
            : 'text-ink-300 dark:text-[rgba(242,231,210,0.2)] cursor-default'}`}
      >
        {/* Table icon */}
        <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
          <rect x="0.75" y="0.75" width="13.5" height="13.5" rx="1.75" stroke="currentColor" strokeWidth="1.5"/>
          <line x1="0.75" y1="4.75" x2="14.25" y2="4.75" stroke="currentColor" strokeWidth="1.5"/>
          <line x1="5.25" y1="4.75" x2="5.25" y2="14.25" stroke="currentColor" strokeWidth="1"/>
          <line x1="3" y1="8" x2="4.5" y2="8" stroke="currentColor" strokeWidth="1"/>
          <line x1="3" y1="11" x2="4.5" y2="11" stroke="currentColor" strokeWidth="1"/>
          <line x1="7" y1="8" x2="12.5" y2="8" stroke="currentColor" strokeWidth="1"/>
          <line x1="7" y1="11" x2="11" y2="11" stroke="currentColor" strokeWidth="1"/>
        </svg>
        {hasResult && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500 ring-1 ring-[var(--stage-1)]" />
        )}
      </button>

      {open && hasResult && (
        <motion.div
          initial={{ opacity: 0, y: -4, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          className="absolute right-0 top-9 z-40 w-52 rounded-lg border border-[var(--spider-border)]
                     bg-[var(--spider-surface)] shadow-lg overflow-hidden"
        >
          <div className="px-3 py-2.5 border-b border-[var(--spider-border)]">
            <p className="text-[11px] font-semibold text-ink-800 dark:text-[#f2e7d2]">
              {rowCount} row{rowCount !== 1 ? 's' : ''} extracted
            </p>
            <p className="text-[10px] text-ink-400 dark:text-[rgba(242,231,210,0.4)] mt-0.5">
              {method.toUpperCase()} · {elapsed}s
            </p>
          </div>
          <div className="flex flex-col divide-y divide-[var(--spider-border)]">
            <button onClick={() => { onExportCSV(); setOpen(false); }}
              className="px-3 py-2 text-left text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)]
                         hover:bg-amber-500/10 cursor-pointer">
              ↓ Download CSV
            </button>
            <button onClick={() => { onExportJSON(); setOpen(false); }}
              className="px-3 py-2 text-left text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)]
                         hover:bg-amber-500/10 cursor-pointer">
              ↓ Download JSON
            </button>
            <button
              onClick={() => { onCopyTable(); setOpen(false); }}
              className="px-3 py-2 text-left text-[11px] text-ink-600 dark:text-[rgba(242,231,210,0.75)]
                         hover:bg-amber-500/10 cursor-pointer">
              ⎘ Copy table
            </button>
          </div>
        </motion.div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────

// CH-10: structured handoff payload from chat action buttons
export interface ExtractPrefill {
  fields?: string[];
  mode?:   SpiderMode;
}

export function ExtractTab({ prefill }: { prefill?: ExtractPrefill }) {
  // ── Mode ──────────────────────────────────────────────────────────────────
  const [mode,    setMode   ] = useState<SpiderMode>('current-page');
  const [icp,     setIcp    ] = useState<ICP>(EMPTY_ICP);
  const [linkUrls,setLinkUrls] = useState('');
  const [adv,     setAdv    ] = useState<AdvancedSettings>(DEFAULT_ADVANCED);

  // ── Fields & URL ─────────────────────────────────────────────────────────
  const [fields, setFields] = useState<string[]>(['title', 'price', 'description']);
  const [url,    setUrl    ] = useState('');

  // ── Results ───────────────────────────────────────────────────────────────
  const [rows,           setRows          ] = useState<Row[]>([]);
  const [rowMetas,       setRowMetas      ] = useState<RowMeta[]>([]);
  const [selectedRow,    setSelectedRow   ] = useState<number | null>(null);
  const [columns,        setColumns       ] = useState<string[]>([]);

  // ── Phase ─────────────────────────────────────────────────────────────────
  const [phase,        setPhase       ] = useState<Phase>('idle');
  const [errorMsg,     setErrorMsg    ] = useState<string | null>(null);
  const [rawOutput,    setRawOutput   ] = useState<string | null>(null);
  const [elapsed,      setElapsed     ] = useState(0);
  const [totalExp,     setTotalExp    ] = useState<number | null>(null);
  const [isFallback,   setIsFallback  ] = useState(false);

  // ── Patterns & Smart Detect ───────────────────────────────────────────────
  const [patterns,       setPatterns      ] = useState<DetectedPattern[]>([]);
  const [activePattern,  setActivePattern ] = useState<number | null>(null);
  const [smartResult,    setSmartResult   ] = useState<SmartDetectResult | null>(null);
  const [smartLoading,   setSmartLoading  ] = useState(false);

  // ── EE-6  ICP scoring state ───────────────────────────────────────────────
  const [singleScore,  setSingleScore  ] = useState<{ url: string; score: import('./extract/types').ICPScore } | null>(null);
  const [scoringDone,  setScoringDone  ] = useState(false);  // true after single-page score shown

  // ── EE-7  Queue ───────────────────────────────────────────────────────────
  const [queue,        setQueue        ] = useState<QueueItem[]>([]);
  const [queueOverrides, setQueueOverrides] = useState<Record<string, boolean | null>>({});
  const [isPaused,     setIsPaused     ] = useState(false);
  const [showQueue,    setShowQueue    ] = useState(false);
  const isPausedRef = useRef(false);

  // ── FE-11/12  Run history (per-mode past runs) ────────────────────────────
  const [runHistory,   setRunHistory   ] = useState<ExtractionRun[]>([]);

  // ── FE-18  Toast ──────────────────────────────────────────────────────────
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const abortRef     = useRef<AbortController | null>(null);
  const startRef     = useRef<number>(0);
  const lastText     = useRef('');
  const lastUrl      = useRef('');

  // ── Elapsed timer ─────────────────────────────────────────────────────────
  const isRunning = phase === 'collecting' || phase === 'extracting'
                 || phase === 'retrying'   || phase === 'validating';

  useEffect(() => {
    if (!isRunning) return;
    startRef.current = startRef.current || Date.now();
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - startRef.current) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [isRunning]);

  // ── EE-3  Restore persisted job ───────────────────────────────────────────
  useEffect(() => {
    loadJob().then((snap) => {
      if (!snap || snap.phase !== 'done' || !snap.rows.length) return;
      setFields(snap.fields); setColumns(snap.columns);
      setRows(snap.rows); setRowMetas(snap.rowMetas ?? []);
      setPhase('done'); setErrorMsg(snap.errorMsg); setRawOutput(snap.rawOutput);
    });
  }, []);

  useEffect(() => {
    if (phase === 'idle') return;
    saveJob({ jobId: newId(), phase, rows, rowMetas, columns, fields, errorMsg, rawOutput, startedAt: startRef.current });
  }, [phase, rows, errorMsg]); // eslint-disable-line react-hooks/exhaustive-deps

  // CH-10: apply chat action handoff — switch mode + pre-fill fields
  useEffect(() => {
    if (!prefill) return;
    if (prefill.mode) switchMode(prefill.mode);
    if (prefill.fields) setFields(prefill.fields);
  }, [prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── EE-8  Persistent run archive (chrome.storage.local) ──────────────────
  useEffect(() => {
    chrome.storage.local.get('spider.runArchive', (result) => {
      const archived = (result['spider.runArchive'] ?? []) as ExtractionRun[];
      // Collapse all on load — avoid overwhelming the panel with open tables
      setRunHistory(archived.map((r) => ({ ...r, collapsed: true })));
    });
  }, []);

  useEffect(() => {
    if (!runHistory.length) return;
    // Cap at 50 most recent runs to respect local storage quota
    const toSave = runHistory.slice(-50);
    chrome.storage.local.set({ 'spider.runArchive': toSave });
  }, [runHistory]);

  // ── FE-18  Toast auto-dismiss ─────────────────────────────────────────────
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  function showToast(msg: string, ok: boolean) { setToast({ msg, ok }); }

  // ── FE-4  Progressive row reveal ──────────────────────────────────────────
  async function revealRows(allRows: Row[], metas: RowMeta[]) {
    const delay = Math.min(80, 600 / Math.max(allRows.length, 1));
    for (let i = 0; i < allRows.length; i++) {
      if (abortRef.current?.signal.aborted) break;
      // Apply confidence threshold from advanced settings
      if (metas[i].confidence >= adv.confThreshold || adv.keepPartial) {
        setRows((p) => [...p, allRows[i]]);
        setRowMetas((p) => [...p, metas[i]]);
      }
      if (i < allRows.length - 1) await new Promise((r) => setTimeout(r, delay));
    }
  }

  // ── Tab helpers ───────────────────────────────────────────────────────────
  async function getTabId(overUrl?: string): Promise<{ tabId: number; created: boolean } | null> {
    const t = overUrl ?? url.trim();
    if (t) {
      try {
        const tab = await chrome.tabs.create({ url: t, active: false });
        return { tabId: await waitForTabReady(tab.id!, 15000), created: true };
      } catch (err) {
        setErrorMsg(`Could not open URL: ${err instanceof Error ? err.message : String(err)}`);
        setPhase('error'); return null;
      }
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) { setErrorMsg('No active tab found.'); setPhase('error'); return null; }
    return { tabId: tab.id, created: false };
  }

  // ── Cancel ────────────────────────────────────────────────────────────────
  function cancelAll() {
    abortRef.current?.abort(); isPausedRef.current = false; setIsPaused(false);
    clearJob(); setPhase('idle'); setElapsed(0); startRef.current = 0;
    setQueue((q) => q.map((i) =>
      (i.state === 'queued' || i.state === 'loading' || i.state === 'scoring' || i.state === 'extracting')
        ? { ...i, state: 'canceled' } : i,
    ));
  }

  // ── FE-11/12  Run history helpers ─────────────────────────────────────────
  function saveCurrentRunToHistory() {
    if (!rows.length) return;
    const run: ExtractionRun = {
      id: newId(), mode, fields, rows, rowMetas, columns,
      elapsed, isFallback, errorMsg, rawOutput,
      timestamp: Date.now(), collapsed: false,
      sourceUrl: lastUrl.current || undefined,
    };
    setRunHistory((prev) => [...prev, run]);
  }

  function clearActiveRun() {
    setRows([]); setRowMetas([]); setColumns([]);
    setPhase('idle'); setErrorMsg(null); setRawOutput(null);
    setElapsed(0); setTotalExp(null); setIsFallback(false);
    setSelectedRow(null); setSingleScore(null); setScoringDone(false);
    clearJob();
  }

  // FE-15: append new run below old result
  function handleSearchMore() {
    saveCurrentRunToHistory();
    clearActiveRun();
  }

  function toggleRunCollapsed(id: string) {
    setRunHistory((prev) => prev.map((r) => r.id === id ? { ...r, collapsed: !r.collapsed } : r));
  }
  function deleteRun(id: string) {
    setRunHistory((prev) => prev.filter((r) => r.id !== id));
  }

  // ── EE-7  Queue helpers ───────────────────────────────────────────────────
  function updateQueueItem(id: string, patch: Partial<QueueItem>) {
    setQueue((q) => q.map((i) => i.id === id ? { ...i, ...patch } : i));
  }

  // ── EE-1  LLM extraction ──────────────────────────────────────────────────
  async function llmExtract(text: string, pageUrl: string, attempt: 1 | 2): Promise<{ rows: Row[] } | { error: string; raw: string }> {
    const sR = await sendToBackground(envelope('settings.get', {}));
    if (!sR.ok) return { error: 'Could not load settings.', raw: '' } as const;
    const { apiKey, endpoint, model, temperature } = sR.data as {
      apiKey: string; endpoint: string; model: string; temperature: number;
    };

    const hdrs: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (apiKey) {
      if (endpoint.includes('generativelanguage.googleapis.com')) hdrs['x-goog-api-key'] = apiKey;
      else hdrs['Authorization'] = `Bearer ${apiKey}`;
      if (endpoint.includes('openrouter.ai')) { hdrs['HTTP-Referer'] = 'https://spider-extension.local'; hdrs['X-Title'] = 'Spider'; }
    }

    const schema = fields.map((f) => `  "${f}": string | null`).join(',\n');
    const sys = attempt === 1
      ? `Return ONLY {"rows":[...]}. Each element:\n{\n${schema}\n}\nPure JSON, no prose.`
      : `STRICT: {"rows":[{${fields.map((f) => `"${f}":null`).join(',')}}]}. Actual or null. Zero other text.`;
    const usr = `URL: ${pageUrl}\nContent:\n${text.slice(0, 1200)}\n\nExtract ALL instances of: ${fields.join(', ')}.`;

    const ctrl = new AbortController(); abortRef.current = ctrl;
    const tId  = setTimeout(() => ctrl.abort(), adv.timeoutMs);

    const body: Record<string, unknown> = {
      model, stream: false, temperature: temperature ?? 0,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: usr }],
    };
    const supJson = endpoint.includes('openai.com') || endpoint.includes('azure.com') || endpoint.includes('openrouter.ai');
    if (supJson) body['response_format'] = { type: 'json_object' };

    let res: Response;
    try {
      res = await fetch(endpoint, { method: 'POST', headers: hdrs, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (err) {
      clearTimeout(tId);
      return { error: ctrl.signal.aborted ? 'Cancelled.' : `Network error: ${err instanceof Error ? err.message : String(err)}`, raw: '' } as const;
    }
    clearTimeout(tId);

    if (!res.ok && res.status === 400 && supJson) {
      delete body['response_format'];
      try { res = await fetch(endpoint, { method: 'POST', headers: hdrs, body: JSON.stringify(body) }); }
      catch { /* fall through */ }
    }
    if (!res.ok) return { error: `API ${res.status}: ${res.statusText}`, raw: '' } as const;

    const data    = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? '';
    const parsed  = parseJsonRows(content);
    return parsed ? { rows: parsed } : { error: 'Could not parse response.', raw: content } as const;
  }

  // ── EE-5  Smart Detect ────────────────────────────────────────────────────
  async function handleSmartDetect() {
    setSmartLoading(true); setSmartResult(null); setPatterns([]); setActivePattern(null);
    const tabInfo = await getTabId();
    if (!tabInfo) { setSmartLoading(false); return; }

    try {
      // DOM patterns
      const pR = await sendToBackground(envelope('dom.execute', { tabId: tabInfo.tabId, action: { type: 'detectPatterns' } }));
      if (pR.ok && pR.data.ok) setPatterns(JSON.parse(pR.data.result as string) as DetectedPattern[]);

      // LLM field suggestions
      const sR = await sendToBackground(envelope('dom.snapshot', { tabId: tabInfo.tabId }));
      if (sR.ok && sR.data.ok) {
        const snap = JSON.parse(sR.data.result as string) as { mainText?: string; title?: string };
        const setR = await sendToBackground(envelope('settings.get', {}));
        if (setR.ok) {
          const { apiKey, endpoint, model } = setR.data as { apiKey: string; endpoint: string; model: string };
          const hdrs: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
          if (apiKey) {
            if (endpoint.includes('generativelanguage.googleapis.com')) hdrs['x-goog-api-key'] = apiKey;
            else hdrs['Authorization'] = `Bearer ${apiKey}`;
            if (endpoint.includes('openrouter.ai')) { hdrs['HTTP-Referer'] = 'https://spider-extension.local'; hdrs['X-Title'] = 'Spider'; }
          }
          const body: Record<string, unknown> = {
            model, stream: false, temperature: 0,
            messages: [
              { role: 'system', content: `Suggest 3-8 extraction field names. Return ONLY JSON: {"fields":[{"key":"snake_key","label":"Human Label","confidence":0.9,"reason":"why this field appears"}],"sampleSize":1}. Reasons under 12 words.` },
              { role: 'user',   content: `Title: ${snap.title ?? ''}\nContent:\n${(snap.mainText ?? '').slice(0, 1200)}` },
            ],
          };
          if (endpoint.includes('openai.com') || endpoint.includes('azure.com') || endpoint.includes('openrouter.ai')) {
            body['response_format'] = { type: 'json_object' };
          }
          try {
            const r = await fetch(endpoint, { method: 'POST', headers: hdrs, body: JSON.stringify(body) });
            if (r.ok) {
              const d = await r.json() as { choices?: Array<{ message?: { content?: string } }> };
              const parsed = JSON.parse(d.choices?.[0]?.message?.content ?? '{}') as SmartDetectResult;
              if (parsed?.fields?.length) setSmartResult(parsed);
            }
          } catch { /* LLM failed — show patterns only */ }
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err)); setPhase('error');
    } finally {
      setSmartLoading(false);
      if (tabInfo.created) chrome.tabs.remove(tabInfo.tabId).catch(() => {});
    }
  }

  // ── Core: extract one tab ─────────────────────────────────────────────────
  async function extractOneTab(tabId: number, targetUrl: string): Promise<number> {
    const sR = await sendToBackground(envelope('dom.snapshot', { tabId }));
    if (!sR.ok || !sR.data.ok) { setErrorMsg(sR.ok ? (sR.data.error ?? 'Snapshot failed') : sR.error); setPhase('error'); return 0; }

    let snap: { mainText?: string; url?: string; title?: string };
    try { snap = JSON.parse(sR.data.result as string) as typeof snap; }
    catch { setErrorMsg('Could not read page content.'); setPhase('error'); return 0; }

    const text    = snap.mainText ?? '';
    const pageUrl = snap.url ?? targetUrl;
    lastText.current = text; lastUrl.current = pageUrl;

    setPhase('extracting');

    // Attempt 1
    const r1 = await llmExtract(text, pageUrl, 1);
    if ('rows' in r1) {
      const metas = r1.rows.map((row) => ({ sourceUrl: pageUrl, method: 'llm' as const, confidence: calcConf(row, fields), attempt: 1 as const, snippet: findSnippet(text, row) }));
      setTotalExp((p) => (p ?? 0) + r1.rows.length);
      setPhase('validating');
      await revealRows(r1.rows, metas);
      return r1.rows.length;
    }
    if (abortRef.current?.signal.aborted) return 0;

    // Attempt 2+
    for (let attempt = 2; attempt <= adv.retryLimit; attempt++) {
      setPhase('retrying');
      const r2 = await llmExtract(text, pageUrl, 2);
      if ('rows' in r2) {
        const metas = r2.rows.map((row) => ({ sourceUrl: pageUrl, method: 'llm' as const, confidence: calcConf(row, fields), attempt: 2 as const, snippet: findSnippet(text, row) }));
        setTotalExp((p) => (p ?? 0) + r2.rows.length);
        setPhase('validating');
        await revealRows(r2.rows, metas);
        return r2.rows.length;
      }
      if (abortRef.current?.signal.aborted) return 0;
      setRawOutput(r2.raw || r1.raw);
    }

    // EE-2 Rule fallback
    const fb  = ruleExtract(text, fields);
    const any = Object.values(fb).some((v) => v !== '');
    if (any) {
      setIsFallback(true);
      const meta: RowMeta = { sourceUrl: pageUrl, method: 'rule', confidence: 0.5, attempt: null, snippet: text.slice(0, 180) };
      await revealRows([fb], [meta]);
      setErrorMsg('LLM failed — rule-based results shown (may be partial).');
      return 1;
    }
    setErrorMsg('Extraction failed. The model did not return valid data.');
    setPhase('error');
    return 0;
  }

  // ── EE-6  Score current page ──────────────────────────────────────────────
  async function runIcpScoreSingle(tabId: number, pageUrl: string): Promise<boolean> {
    const sR  = await sendToBackground(envelope('dom.snapshot', { tabId }));
    if (!sR.ok || !sR.data.ok) return true; // let extraction proceed on snapshot failure
    const snap  = JSON.parse(sR.data.result as string) as { mainText?: string; url?: string };
    const text  = snap.mainText ?? '';
    const setR  = await sendToBackground(envelope('settings.get', {}));
    if (!setR.ok) return true;
    const settings = setR.data as { apiKey: string; endpoint: string; model: string };

    try {
      const score = await scoreICP(icp, text, snap.url ?? pageUrl, settings, abortRef.current?.signal);
      setSingleScore({ url: snap.url ?? pageUrl, score });
      // Reject immediately if below threshold — user can override via UI
      return score.decision !== 'reject' || score.score >= adv.icpThreshold;
    } catch {
      return true; // scoring failed — allow extraction
    }
  }

  // ── Main Extract handler ──────────────────────────────────────────────────
  async function handleExtract() {
    startRef.current = Date.now();
    setPhase('collecting'); setRows([]); setRowMetas([]); setErrorMsg(null);
    setRawOutput(null); setElapsed(0); setTotalExp(null); setIsFallback(false);
    setSelectedRow(null); setSingleScore(null); setScoringDone(false);
    setColumns(fields);

    const urlList = (mode === 'links' || mode === 'icps')
      ? linkUrls.split('\n').map((u) => u.trim()).filter(Boolean)
      : [];

    try {
      // ── Pattern path ────────────────────────────────────────────────────
      if (mode === 'current-page' && activePattern !== null && patterns[activePattern]) {
        setPhase('extracting');
        const t = await getTabId();
        if (!t) return;
        try {
          const res = await sendToBackground(envelope('dom.execute', {
            tabId: t.tabId, action: { type: 'extractFields', fields, patternIndex: activePattern },
          }));
          if (!res.ok || !res.data.ok) { setErrorMsg(res.ok ? (res.data.error ?? 'Failed') : res.error); setPhase('error'); return; }
          const extracted = JSON.parse(res.data.result as string) as Row[];
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          const src = tab?.url ?? '';
          const metas = extracted.map((row) => ({ sourceUrl: src, method: 'pattern' as const, confidence: 0.8, attempt: null as null, snippet: Object.values(row).filter(Boolean).slice(0, 3).join(' · ') }));
          setTotalExp(extracted.length); setPhase('validating');
          await revealRows(extracted, metas); setPhase('done');
          return;
        } finally { if (t.created) chrome.tabs.remove(t.tabId).catch(() => {}); }
      }

      // ── Links/ICPs multi-URL queue runner (EE-7 + EE-6) ────────────────
      if ((mode === 'links' || mode === 'icps') && urlList.length > 0) {
        const items: QueueItem[] = urlList.map((url) => ({ id: newId(), url, state: 'queued', rowsFound: 0 }));
        setQueue(items); setShowQueue(true);

        for (const item of items) {
          if (abortRef.current?.signal.aborted) break;

          // Pause support
          while (isPausedRef.current && !abortRef.current?.signal.aborted) {
            await new Promise((r) => setTimeout(r, 300));
          }

          updateQueueItem(item.id, { state: 'loading' });
          let tab: chrome.tabs.Tab | undefined;
          let tabId: number | undefined;

          try {
            tab = await chrome.tabs.create({ url: item.url, active: false });
            tabId = await waitForTabReady(tab.id!, 15000);

            // EE-6: ICP scoring — mandatory in ICPs mode, optional in links when profile set
            if (icp.name) {
              updateQueueItem(item.id, { state: 'scoring' });
              const sR2  = await sendToBackground(envelope('dom.snapshot', { tabId }));
              if (sR2.ok && sR2.data.ok) {
                const snap2 = JSON.parse(sR2.data.result as string) as { mainText?: string; url?: string };
                const setR2 = await sendToBackground(envelope('settings.get', {}));
                if (setR2.ok) {
                  try {
                    const icpSc = await scoreICP(icp, snap2.mainText ?? '', snap2.url ?? item.url, setR2.data as { apiKey: string; endpoint: string; model: string }, abortRef.current?.signal);
                    updateQueueItem(item.id, { score: icpSc });
                    const ov = queueOverrides[item.id];
                    if (ov === false || (ov === null && icpSc.decision === 'reject')) {
                      updateQueueItem(item.id, { state: 'done', rowsFound: 0 }); continue;
                    }
                  } catch { /* skip scoring failure */ }
                }
              }
            }

            updateQueueItem(item.id, { state: 'extracting' });
            const n = await extractOneTab(tabId, item.url);
            updateQueueItem(item.id, { state: 'done', rowsFound: n });
          } catch (err) {
            updateQueueItem(item.id, { state: 'failed', error: String(err) });
          } finally {
            if (tabId != null) chrome.tabs.remove(tabId).catch(() => {});
          }
        }

        if (phase !== 'error') setPhase('done');
        return;
      }

      // ── Current page / ICPs single-page ─────────────────────────────────
      const t = await getTabId();
      if (!t) return;

      try {
        // EE-6: ICP scoring for single page
        if (mode === 'icps' && icp.name) {
          const proceed = await runIcpScoreSingle(t.tabId, url.trim());
          if (!proceed && !scoringDone) {
            // Show score panel and wait for user to click "Extract anyway"
            setPhase('idle');
            return;
          }
        }

        await extractOneTab(t.tabId, url.trim());
        if (phase !== 'error') setPhase('done');
      } finally {
        if (t.created) chrome.tabs.remove(t.tabId).catch(() => {});
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setPhase('error');
    }
  }

  // ── Safe mode ─────────────────────────────────────────────────────────────
  function runSafeMode() {
    const text = lastText.current;
    if (!text) { setErrorMsg('No page content. Run an extraction first.'); setPhase('error'); return; }
    const row  = ruleExtract(text, fields);
    const meta: RowMeta = { sourceUrl: lastUrl.current, method: 'rule', confidence: 0.5, attempt: null, snippet: text.slice(0, 180) };
    setColumns(fields); setRows([row]); setRowMetas([meta]);
    setPhase('done'); setErrorMsg(null); setRawOutput(null); setIsFallback(true);
  }

  // ── FE-18  Exports (chrome.downloads) ────────────────────────────────────
  function exportCSV() {
    downloadExport({ rows, columns, mode, format: 'csv',
      onDone: (ok, fn) => showToast(ok ? `Downloaded ${fn}` : 'Download failed', ok) });
  }
  function exportJSON() {
    downloadExport({ rows, columns, mode, format: 'json',
      onDone: (ok, fn) => showToast(ok ? `Downloaded ${fn}` : 'Download failed', ok) });
  }
  function copyTable() {
    const tsv = [columns.join('\t'), ...rows.map((r) => columns.map((c) => r[c] ?? '').join('\t'))].join('\n');
    navigator.clipboard.writeText(tsv)
      .then(() => showToast('Table copied to clipboard', true))
      .catch(() => showToast('Copy failed', false));
  }
  function exportRunWith(run: ExtractionRun, format: 'csv' | 'json') {
    downloadExport({ rows: run.rows, columns: run.columns, mode: run.mode, format,
      onDone: (ok, fn) => showToast(ok ? `Downloaded ${fn}` : 'Download failed', ok) });
  }

  // ── Render helpers ────────────────────────────────────────────────────────
  const modeHistory = runHistory.filter((r) => r.mode === mode);
  const activeMethods = [...new Set(rowMetas.map((m) => m.method))];
  const activeMethod  = isFallback ? 'rule' : activeMethods.length > 1 ? 'mixed' : activeMethods[0] ?? 'llm';

  function switchMode(m: SpiderMode) {
    if (rows.length > 0 && (phase === 'done' || phase === 'error')) saveCurrentRunToHistory();
    clearActiveRun();
    setMode(m);
    setActivePattern(null);
    setQueue([]); setShowQueue(false);
    setSmartResult(null);
  }

  function clearAll() {
    clearActiveRun();
    setRunHistory((prev) => prev.filter((r) => r.mode !== mode));
    setQueue([]); setShowQueue(false);
    setSingleScore(null);
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    // FE-10: shell — sticky header + scrollable body
    <div className="flex flex-col h-full min-h-0 bg-[var(--stage-1)]">

      {/* FE-10 — Sticky top: mode tabs only */}
      <div className="sticky top-0 z-20 flex-shrink-0 bg-[var(--stage-1)]">
        <ModeSwitcher mode={mode} onChange={switchMode} />
      </div>

      {/* FE-10 — Scrollable body: config + action + results */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">

      {/* Config section (flat, border-separated) */}
      <div className="border-b border-[var(--spider-border)] px-4 py-3 flex flex-col gap-2.5">
        {/* Fields label */}
        <label className="text-[10px] font-semibold text-ink-400 dark:text-[rgba(242,231,210,0.45)] uppercase tracking-widest">
          Fields to extract
        </label>
        <FieldsChipInput chips={fields} onChange={setFields} />

        {/* Mode-specific inputs */}
        {mode === 'current-page' && (
          <input
            value={url} onChange={(e) => setUrl(e.target.value)}
            placeholder="URL (leave blank for current page)"
            type="url"
            className="border border-[var(--spider-border)] rounded-lg px-3 py-1.5 text-[12px]
                       bg-[var(--spider-input)] text-ink-800 dark:text-[#f2e7d2]
                       placeholder:text-ink-400 dark:placeholder:text-[rgba(242,231,210,0.35)]
                       focus:outline-none focus:border-amber-500/60 w-full"
          />
        )}

        {mode === 'links' && (
          <textarea
            value={linkUrls} onChange={(e) => setLinkUrls(e.target.value)}
            placeholder={`URLs — one per line\nhttps://example.com/a\nhttps://example.com/b`}
            rows={3}
            className="border border-[var(--spider-border)] rounded-lg px-3 py-1.5 text-[12px]
                       bg-[var(--spider-input)] text-ink-800 dark:text-[#f2e7d2]
                       placeholder:text-ink-400 dark:placeholder:text-[rgba(242,231,210,0.35)]
                       focus:outline-none resize-none font-mono"
          />
        )}

        {mode === 'icps' && (
          <>
            <ICPForm icp={icp} onChange={setIcp} />
            {/* Multi-URL support: shares linkUrls with Links mode */}
            <textarea
              value={linkUrls} onChange={(e) => setLinkUrls(e.target.value)}
              placeholder={`URLs to score + extract — one per line\nhttps://example.com/a\n(leave blank for current page)`}
              rows={3}
              className="border border-[var(--spider-border)] rounded-lg px-3 py-1.5 text-[12px]
                         bg-[var(--spider-input)] text-ink-800 dark:text-[#f2e7d2]
                         placeholder:text-ink-400 dark:placeholder:text-[rgba(242,231,210,0.35)]
                         focus:outline-none resize-none font-mono"
            />
          </>
        )}

        {/* DOM patterns */}
        {patterns.length > 0 && mode === 'current-page' && (
          <div className="flex flex-col gap-1.5">
            <p className="text-[10px] font-semibold text-ink-400 dark:text-[rgba(242,231,210,0.45)] uppercase tracking-widest">
              Detected patterns
            </p>
            {patterns.map((p, i) => (
              <button key={i} onClick={() => { setActivePattern(i); setFields(p.sampleFields.map((f) => f.toLowerCase().trim())); }}
                className={`text-left rounded-lg px-3 py-2 text-[12px] border transition-colors cursor-pointer
                  ${activePattern === i
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'border-[var(--spider-border)] hover:bg-amber-500/8'}`}>
                <span className="font-medium text-ink-800 dark:text-[#f2e7d2]">Found {p.itemCount} items</span>
                <span className="ml-2 text-ink-400 dark:text-[rgba(242,231,210,0.4)] text-[11px]">({p.sampleFields.join(', ')})</span>
              </button>
            ))}
          </div>
        )}

        {/* FE-8 Advanced accordion */}
        <AdvancedAccordion settings={adv} onChange={setAdv} showIcpThreshold={mode === 'icps'} />
      </div>

      {/* Action bar — FE-13: ExtractionCenterButton on the right */}
      <div className="border-b border-[var(--spider-border)] px-4 py-2 flex items-center gap-2">
        <GlassButton variant="primary" onClick={handleExtract}
          disabled={isRunning || fields.length === 0}
          className="flex-1 justify-center">
          {isRunning ? (
            <span className="flex items-center gap-2">
              <span className="flex gap-1">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-900"
                    style={{ animationDelay: `${i * 100}ms` }} />
                ))}
              </span>
              {phase === 'retrying' ? 'Retrying…' : 'Extracting…'}
            </span>
          ) : mode === 'icps' && icp.name ? 'Score + Extract' : activePattern !== null ? 'Extract (Pattern)' : 'Extract'}
        </GlassButton>
        <GlassButton variant="secondary" onClick={handleSmartDetect} disabled={isRunning || smartLoading}
          className="justify-center">
          {smartLoading ? '…' : 'Smart Detect'}
        </GlassButton>
        {/* FE-13: results action button */}
        <ExtractionCenterButton
          rowCount={rows.length}
          method={activeMethod}
          elapsed={elapsed}
          onExportCSV={exportCSV}
          onExportJSON={exportJSON}
          onCopyTable={copyTable}
        />
      </div>

      {/* Results area — no longer needs its own scroll; body scroll handles it */}
      <div className="px-4 py-3 flex flex-col gap-3 flex-1">

        {/* FE-12: historical runs for this mode (oldest first) */}
        {modeHistory.length > 0 && (
          <div className="flex flex-col gap-2">
            {modeHistory.map((run) => (
              <CollapsibleRun key={run.id} run={run} onDelete={deleteRun} onToggle={toggleRunCollapsed}
                onExport={exportRunWith} />
            ))}
          </div>
        )}

        <AnimatePresence mode="popLayout">

          {/* EE-5 Smart detect */}
          {smartResult && (
            <SmartDetectSuggestions key="smart" result={smartResult} existing={fields}
              onAdd={(k) => { if (!fields.includes(k)) setFields([...fields, k]); }}
              onAddAll={(keys) => { setFields([...fields, ...keys.filter((k) => !fields.includes(k))]); setSmartResult(null); }}
              onDismiss={() => setSmartResult(null)}
            />
          )}

          {/* EE-6  ICP score (single page) */}
          {singleScore && !scoringDone && (
            <IcpScoreSingle key="icp-score"
              url={singleScore.url} score={singleScore.score}
              onExtract={() => { setScoringDone(true); handleExtract(); }}
              onSkip={() => { setSingleScore(null); setScoringDone(false); setPhase('idle'); }}
            />
          )}

          {/* EE-7  Links queue */}
          {showQueue && queue.length > 0 && (
            <LinksQueuePanel key="queue"
              items={queue} isPaused={isPaused}
              onPause={() => { setIsPaused(true); isPausedRef.current = true; }}
              onResume={() => { setIsPaused(false); isPausedRef.current = false; }}
              onRetryFailed={() => {
                setQueue((q) => q.map((i) => i.state === 'failed' ? { ...i, state: 'queued' } : i));
              }}
              onRetry={(id) => setQueue((q) => q.map((i) => i.id === id ? { ...i, state: 'queued' } : i))}
              onSkip={(id)  => updateQueueItem(id, { state: 'canceled' })}
              onCancel={(id) => updateQueueItem(id, { state: 'canceled' })}
              onOpen={(url) => chrome.tabs.create({ url, active: true }).catch(() => {})}
            />
          )}

          {/* EE-6  ICP scoring progress (links + ICPs mode) */}
          {(mode === 'links' || mode === 'icps') && isRunning && queue.some((i) => i.score) && (
            <IcpScoringProgress key="icp-progress"
              items={queue.map((item) => ({ item, scoreOverride: queueOverrides[item.id] ?? null }))}
              onOverride={(id, val) => setQueueOverrides((p) => ({ ...p, [id]: val }))}
              onExtractAll={() => { /* runs automatically */ }}
              icpThreshold={adv.icpThreshold}
            />
          )}

          {/* FE-2 Timeline */}
          {isRunning && (
            <ExtractionTimeline key="timeline"
              phase={phase} elapsed={elapsed} rowCount={rows.length}
              totalExpected={totalExp} onCancel={cancelAll}
            />
          )}

          {/* FE-3 Error panel */}
          {phase === 'error' && errorMsg && (
            <ErrorPanel key="error" message={errorMsg} rawOutput={rawOutput}
              onRetry={() => { setPhase('idle'); handleExtract(); }}
              onSafeMode={runSafeMode}
            />
          )}

          {/* Fallback/partial warning */}
          {phase === 'done' && (isFallback || (errorMsg && rows.length > 0)) && (
            <motion.div key="warn" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              className="border border-amber-200 dark:border-amber-800/50 rounded-lg px-3 py-2 text-[11px]
                         text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2">
              <span>{isFallback ? '⚙ Rule-based results — LLM unavailable.' : errorMsg}</span>
              {rawOutput && (
                <button onClick={() => navigator.clipboard.writeText(rawOutput!).catch(() => {})}
                  className="underline cursor-pointer shrink-0">Copy raw</button>
              )}
            </motion.div>
          )}

          {/* FE-5 Summary + FE-4 Table */}
          {(rows.length > 0 || (isRunning && columns.length > 0)) && (
            <motion.div key="table" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              className="flex flex-col gap-2">
              {phase === 'done' && rows.length > 0 && (
                <ResultsSummaryBar rows={rows} rowMetas={rowMetas} columns={columns}
                  elapsed={elapsed} isFallback={isFallback} mode={mode} />
              )}
              {isRunning && (
                <p className="text-[10px] font-mono text-ink-400">
                  {rows.length}{totalExp ? `/${totalExp}` : ''} rows so far…
                </p>
              )}

              {/* FE-6 Row drawer */}
              <AnimatePresence>
                {selectedRow !== null && rows[selectedRow] && rowMetas[selectedRow] && (
                  <RowSourceDrawer key="drawer"
                    row={rows[selectedRow]} meta={rowMetas[selectedRow]}
                    columns={columns} onClose={() => setSelectedRow(null)}
                  />
                )}
              </AnimatePresence>

              {/* Table */}
              <div className="overflow-x-auto border border-[var(--spider-border)] rounded-lg">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="border-b border-[var(--spider-border)]">
                      {columns.map((col) => (
                        <th key={col} className="px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-widest text-ink-400 dark:text-[rgba(242,231,210,0.4)]">
                          {col}
                        </th>
                      ))}
                      <th className="w-6" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => {
                      const conf = rowMetas[i]?.confidence ?? 0;
                      const sel  = selectedRow === i;
                      return (
                        <motion.tr key={i}
                          initial={{ opacity: 0, y: 2 }} animate={{ opacity: 1, y: 0 }}
                          onClick={() => setSelectedRow(sel ? null : i)}
                          className={`border-b border-[var(--spider-border)] last:border-0 cursor-pointer
                            ${sel ? 'bg-amber-500/15' : 'hover:bg-amber-500/8'}`}
                        >
                          {columns.map((col) => (
                            <td key={col} className="px-3 py-1.5 text-ink-700 dark:text-[#f2e7d2] max-w-[120px] truncate" title={row[col] ?? ''}>
                              {row[col] ?? <span className="text-ink-300 dark:text-[rgba(242,231,210,0.25)] italic">—</span>}
                            </td>
                          ))}
                          <td className="pr-2 py-1.5 w-6">
                            <div className="h-3 w-1 rounded-full overflow-hidden bg-ink-100 dark:bg-[#2a1d0e]">
                              <div className={`w-full ${conf >= 0.8 ? 'bg-green-500' : conf >= 0.5 ? 'bg-amber-500' : 'bg-red-400'}`}
                                style={{ height: `${Math.round(conf * 100)}%` }} />
                            </div>
                          </td>
                        </motion.tr>
                      );
                    })}
                    {isRunning && columns.length > 0 && [0, 1, 2].map((i) => <SkeletonRow key={`sk${i}`} cols={columns} />)}
                  </tbody>
                </table>
              </div>
            </motion.div>
          )}

          {/* Empty */}
          {phase === 'done' && !rows.length && !errorMsg && (
            <p key="empty" className="text-center text-[12px] text-ink-500 dark:text-[rgba(242,231,210,0.45)] py-6">
              No data found for those fields.
            </p>
          )}

          {/* Idle — only show placeholder when no history either */}
          {phase === 'idle' && !rows.length && !smartResult && !singleScore && modeHistory.length === 0 && (
            <motion.div key="ph" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.15 } }}
              className="py-6 text-center">
              <p className="text-[12px] text-ink-500 dark:text-[rgba(242,231,210,0.5)]">Add fields, then click Extract.</p>
              <p className="mt-1 text-[11px] text-ink-400 dark:text-[rgba(242,231,210,0.35)]">
                {mode === 'links'  ? 'Paste URLs above — Spider extracts from each page.' :
                 mode === 'icps'   ? 'Fill your ICP profile to score + filter pages.'    :
                                    'Or use Smart Detect to suggest fields.'}
              </p>
            </motion.div>
          )}

        </AnimatePresence>

        {/* FE-15: "Search more" CTA — Current Page only, appears after a completed run */}
        {phase === 'done' && rows.length > 0 && mode === 'current-page' && (
          <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center gap-1 py-3">
            <button onClick={handleSearchMore}
              className="w-full rounded-lg border border-dashed border-[var(--spider-border)]
                         py-2.5 text-[11px] font-medium text-ink-500 dark:text-[rgba(242,231,210,0.45)]
                         hover:border-amber-500/60 hover:text-amber-600 dark:hover:text-amber-400
                         transition-colors cursor-pointer">
              ↓ Search more on this page
            </button>
          </motion.div>
        )}

        {/* Bottom utility strip — inline at end of content, not fixed */}
        {(rows.length > 0 || modeHistory.length > 0) && phase === 'done' && (
          <div className="border-t border-[var(--spider-border)] pt-2 pb-4 flex items-center gap-3">
            {rows.length > 0 && (
              <>
                <button onClick={exportCSV}
                  className="text-[11px] font-medium text-ink-600 dark:text-[rgba(242,231,210,0.6)] hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer">
                  ↓ CSV
                </button>
                <button onClick={exportJSON}
                  className="text-[11px] font-medium text-ink-600 dark:text-[rgba(242,231,210,0.6)] hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer">
                  ↓ JSON
                </button>
                <button onClick={copyTable}
                  className="text-[11px] font-medium text-ink-600 dark:text-[rgba(242,231,210,0.6)] hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer">
                  ⎘ Copy table
                </button>
              </>
            )}
            <span className="flex-1" />
            <button onClick={clearAll}
              className="text-[11px] text-ink-400 dark:text-[rgba(242,231,210,0.35)] hover:text-red-500 cursor-pointer">
              Clear all
            </button>
          </div>
        )}

      </div>{/* end results area */}

      </div>{/* end scrollable body */}

      {/* FE-18 Toast overlay */}
      <AnimatePresence>
        {toast && <Toast key="toast" msg={toast.msg} ok={toast.ok} />}
      </AnimatePresence>
    </div>
  );
}
