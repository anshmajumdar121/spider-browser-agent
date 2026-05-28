// extract/IcpScorePanel.tsx — EE-6: ICP scoring UI

import { motion, AnimatePresence } from 'framer-motion';
import type { ICPScore, QueueItem } from './types';

// ─────────────────────────────────────────────────────────────────────────────
// Single score card
// ─────────────────────────────────────────────────────────────────────────────

const DECISION_STYLE: Record<ICPScore['decision'], { dot: string; label: string; text: string }> = {
  accept: { dot: 'bg-green-500',  label: 'ACCEPT', text: 'text-green-700 dark:text-green-400' },
  review: { dot: 'bg-amber-500',  label: 'REVIEW', text: 'text-amber-700 dark:text-amber-400' },
  reject: { dot: 'bg-red-400',    label: 'REJECT', text: 'text-red-700   dark:text-red-400'   },
};

export function IcpScoreCard({
  url, score, override, onOverride,
}: {
  url:        string;
  score:      ICPScore;
  override:   boolean | null;
  onOverride: (val: boolean | null) => void;
}) {
  const d        = DECISION_STYLE[score.decision];
  const effectiveDec = override === null ? score.decision : override ? 'accept' : 'reject';
  const pct      = Math.round(score.score * 100);

  return (
    <div className="flex flex-col gap-1.5 border-b border-[var(--spider-border)] py-2.5 last:border-0">
      {/* URL + decision */}
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full shrink-0 ${d.dot}`} />
        <span className="flex-1 text-[11px] text-ink-700 dark:text-[#f2e7d2] truncate font-mono" title={url}>
          {url.replace(/^https?:\/\//, '').slice(0, 48)}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`text-[10px] font-semibold ${d.text}`}>{d.label}</span>
          <span className="text-[10px] font-mono text-ink-400">{pct}%</span>
        </div>
      </div>

      {/* Confidence bar */}
      <div className="h-1 rounded-full bg-ink-100 dark:bg-[#2a1d0e] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${
            pct >= 70 ? 'bg-green-500' : pct >= 40 ? 'bg-amber-500' : 'bg-red-400'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Signals */}
      <div className="flex flex-wrap gap-1">
        {score.matchedSignals.slice(0, 4).map((s) => (
          <span key={s}
            className="rounded px-1.5 py-0.5 text-[9px] font-medium
                       bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-400">
            ✓ {s}
          </span>
        ))}
        {score.rejectedSignals.slice(0, 2).map((s) => (
          <span key={s}
            className="rounded px-1.5 py-0.5 text-[9px] font-medium
                       bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400">
            ✗ {s}
          </span>
        ))}
      </div>

      {/* Override controls */}
      <div className="flex items-center gap-2 text-[10px]">
        <span className="text-ink-400 dark:text-[rgba(242,231,210,0.4)]">Override:</span>
        {(['accept', null, 'reject'] as const).map((val) => {
          const active = override === val || (override === undefined && val === null);
          const labels: Record<string, string> = { accept: 'Include', reject: 'Exclude', null: 'Auto' };
          return (
            <button
              key={String(val)}
              onClick={() => onOverride(val === 'accept' ? true : val === 'reject' ? false : null)}
              className={`px-2 py-0.5 rounded cursor-pointer transition-colors font-medium
                ${active
                  ? 'bg-amber-500 text-white'
                  : 'text-ink-500 dark:text-[rgba(242,231,210,0.5)] hover:text-ink-700 dark:hover:text-[#f2e7d2]'}`}
            >
              {labels[String(val)]}
            </button>
          );
        })}
        {effectiveDec !== score.decision && (
          <span className="text-ink-400 italic ml-1">
            → will {effectiveDec === 'accept' ? 'extract' : 'skip'}
          </span>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Panel for current-page ICP score (single page)
// ─────────────────────────────────────────────────────────────────────────────

export function IcpScoreSingle({
  url, score, onExtract, onSkip,
}: {
  url:       string;
  score:     ICPScore;
  onExtract: () => void;
  onSkip:    () => void;
}) {
  const pct = Math.round(score.score * 100);
  const d   = DECISION_STYLE[score.decision];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
      className="border border-[var(--spider-border)] rounded-lg px-4 py-3 flex flex-col gap-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${d.dot}`} />
          <span className={`text-[11px] font-semibold ${d.text} uppercase tracking-wider`}>
            ICP {d.label} · {pct}%
          </span>
        </div>
        <span className="text-[10px] text-ink-400 dark:text-[rgba(242,231,210,0.4)] font-mono truncate max-w-[140px]" title={url}>
          {url.replace(/^https?:\/\//, '').slice(0, 30)}
        </span>
      </div>

      <div className="h-1.5 rounded-full bg-ink-100 dark:bg-[#2a1d0e] overflow-hidden">
        <div className={`h-full rounded-full ${pct >= 70 ? 'bg-green-500' : pct >= 40 ? 'bg-amber-500' : 'bg-red-400'}`}
          style={{ width: `${pct}%` }} />
      </div>

      <div className="flex flex-wrap gap-1">
        {score.matchedSignals.map((s) => (
          <span key={s} className="rounded px-1.5 py-0.5 text-[9px] font-medium bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-400">✓ {s}</span>
        ))}
        {score.rejectedSignals.map((s) => (
          <span key={s} className="rounded px-1.5 py-0.5 text-[9px] font-medium bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400">✗ {s}</span>
        ))}
      </div>

      <div className="flex gap-2">
        <button onClick={onExtract}
          className="flex-1 py-1.5 rounded-lg bg-amber-500 text-[11px] font-semibold text-white
                     hover:bg-amber-400 transition-colors cursor-pointer">
          Extract anyway
        </button>
        {score.decision !== 'reject' && (
          <button onClick={onSkip}
            className="px-4 py-1.5 rounded-lg border border-[var(--spider-border)] text-[11px]
                       font-medium text-ink-500 hover:text-ink-700 cursor-pointer">
            Skip
          </button>
        )}
      </div>
    </motion.div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// EE-6 scoring helpers
// ─────────────────────────────────────────────────────────────────────────────

export async function scoreICP(
  icp: { name: string; industries: string; geo: string; companySizes: string; titles: string; keywordsInclude: string; keywordsExclude: string },
  mainText:  string,
  pageUrl:   string,
  settings:  { apiKey: string; endpoint: string; model: string },
  signal?:   AbortSignal,
): Promise<ICPScore> {
  const { apiKey, endpoint, model } = settings;

  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (apiKey) {
    if (endpoint.includes('generativelanguage.googleapis.com')) headers['x-goog-api-key'] = apiKey;
    else headers['Authorization'] = `Bearer ${apiKey}`;
    if (endpoint.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://spider-extension.local'; headers['X-Title'] = 'Spider';
    }
  }

  const sys = `You are an ICP (Ideal Customer Profile) scorer. Return ONLY JSON:
{"score":0.85,"matchedSignals":["B2B SaaS"],"rejectedSignals":["consumer app"],"decision":"accept"}
score: 0-1. decision: accept(>=0.7), review(0.4-0.69), reject(<0.4). Max 4 signals each.`;

  const usr = `ICP Profile:
Name: ${icp.name || 'Any'}
Industries: ${icp.industries || 'Any'}
Geography: ${icp.geo || 'Any'}
Company size: ${icp.companySizes || 'Any'}
Titles/Personas: ${icp.titles || 'Any'}
Must include keywords: ${icp.keywordsInclude || 'None'}
Exclude keywords: ${icp.keywordsExclude || 'None'}

Page URL: ${pageUrl}
Page content:
${mainText.slice(0, 900)}

Score this page against the ICP.`;

  const body: Record<string, unknown> = {
    model, stream: false, temperature: 0,
    messages: [{ role: 'system', content: sys }, { role: 'user', content: usr }],
  };
  if (endpoint.includes('openai.com') || endpoint.includes('azure.com') || endpoint.includes('openrouter.ai')) {
    body['response_format'] = { type: 'json_object' };
  }

  const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(`Scoring failed: ${res.status}`);

  const data    = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content ?? '{}';
  const parsed  = JSON.parse(content) as ICPScore;

  // Normalise decision based on score if missing
  if (!parsed.decision) {
    parsed.decision = parsed.score >= 0.7 ? 'accept' : parsed.score >= 0.4 ? 'review' : 'reject';
  }
  // Inject profile name for provenance
  if (icp.name && !parsed.profileName) parsed.profileName = icp.name;
  return parsed;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scoring progress panel (used during links-mode scoring phase)
// ─────────────────────────────────────────────────────────────────────────────

export function IcpScoringProgress({ items, onOverride, onExtractAll, icpThreshold }: {
  items:        { item: QueueItem; scoreOverride: boolean | null }[];
  onOverride:   (id: string, val: boolean | null) => void;
  onExtractAll: () => void;
  icpThreshold: number;
}) {
  const scored = items.filter((i) => i.item.score);
  const accepted = scored.filter(({ item, scoreOverride }) =>
    scoreOverride === true || (scoreOverride === null && (item.score?.score ?? 0) >= icpThreshold)
  ).length;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
        className="border border-[var(--spider-border)] rounded-lg overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--spider-border)]">
          <span className="text-[11px] font-semibold text-ink-700 dark:text-[#f2e7d2] uppercase tracking-widest">
            ICP Scores — {scored.length}/{items.length} scored
          </span>
          <button
            onClick={onExtractAll}
            disabled={accepted === 0}
            className="px-3 py-1 rounded bg-amber-500 text-[10px] font-semibold text-white
                       hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            Extract {accepted} accepted
          </button>
        </div>

        {/* Score list */}
        <div className="divide-y divide-[var(--spider-border)] max-h-[240px] overflow-y-auto">
          {items.map(({ item, scoreOverride }) => (
            <div key={item.id} className="px-4 py-2.5">
              {item.score ? (
                <IcpScoreCard
                  url={item.url}
                  score={item.score}
                  override={scoreOverride ?? null}
                  onOverride={(val) => onOverride(item.id, val)}
                />
              ) : (
                <div className="flex items-center gap-2">
                  {item.state === 'scoring' && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                  )}
                  <span className="text-[11px] text-ink-500 dark:text-[rgba(242,231,210,0.45)] font-mono truncate">
                    {item.state === 'scoring' ? 'Scoring…' : 'Queued'}
                    {' · '}{item.url.replace(/^https?:\/\//, '').slice(0, 40)}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
