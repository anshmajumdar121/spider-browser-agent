// sidepanel/components/LearningSettings.tsx
// Learning mode settings — lets users control trace storage, offline learning,
// and online sync. Also shows learned rules and allows export/import/reset.

import { useState, useEffect, useCallback } from 'react';
import { GlassButton } from './glass/GlassButton';
import { GlassCard } from './glass/GlassCard';
import type { LearningMode, LearningSettings as LearningSettingsType, ToolRule } from '../../learning/types';
import { DEFAULT_LEARNING_SETTINGS } from '../../learning/types';
import { envelope, sendToBackground } from '../../shared/messages';

// ── Storage keys (mirrored from learning modules) ──────────────────────────
const LEARNING_SETTINGS_KEY = 'spider.learning.settings';

// ── Component ───────────────────────────────────────────────────────────────

export function LearningSettings() {
  const [settings, setSettings] = useState<LearningSettingsType>(DEFAULT_LEARNING_SETTINGS);
  const [rules, setRules] = useState<ToolRule[]>([]);
  const [traceCount, setTraceCount] = useState(0);
  const [policyVersion, setPolicyVersion] = useState('default');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // ── Load settings and state from background ─────────────────────────────
  const loadState = useCallback(async () => {
    try {
      const result = await chrome.storage.local.get(LEARNING_SETTINGS_KEY);
      const loaded = result[LEARNING_SETTINGS_KEY] as LearningSettingsType | undefined;
      if (loaded) setSettings(loaded);

      // Get trace count
      const traceResult = await sendToBackground(envelope('learning.getTraceCount', {}));
      if (traceResult.ok) setTraceCount(traceResult.data?.count ?? 0);

      // Get active policy rules
      const policyResult = await sendToBackground(envelope('learning.getPolicy', {}));
      if (policyResult.ok && policyResult.data) {
        setRules((policyResult.data.toolRules ?? []) as ToolRule[]);
        setPolicyVersion(policyResult.data.version ?? 'default');
      }
    } catch {
      // Extension context may not be available yet
    }
  }, []);

  useEffect(() => { loadState(); }, [loadState]);

  // ── Save settings ───────────────────────────────────────────────────────
  async function saveSettings(partial: Partial<LearningSettingsType>) {
    const updated = { ...settings, ...partial };
    setSettings(updated);
    await chrome.storage.local.set({ [LEARNING_SETTINGS_KEY]: updated });
    showFeedback('Settings saved');
  }

  // ── Mode change handler ─────────────────────────────────────────────────
  function handleModeChange(mode: LearningMode) {
    saveSettings({ mode });
  }

  // ── Toggle rule ─────────────────────────────────────────────────────────
  async function handleToggleRule(ruleId: string, enabled: boolean) {
    try {
      await sendToBackground(envelope('learning.toggleRule', { ruleId, enabled }));
      setRules((prev) =>
        prev.map((r) => (r.id === ruleId ? { ...r, enabled } : r)),
      );
    } catch {
      showFeedback('Failed to toggle rule');
    }
  }

  // ── Export traces ───────────────────────────────────────────────────────
  async function handleExportTraces() {
    setExporting(true);
    try {
      const result = await sendToBackground(envelope('learning.exportTraces', {}));
      if (result.ok && result.data?.json) {
        const blob = new Blob([result.data.json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `spider-traces-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showFeedback('Traces exported');
      }
    } catch {
      showFeedback('Export failed');
    } finally {
      setExporting(false);
    }
  }

  // ── Reset learned policies ──────────────────────────────────────────────
  async function handleResetPolicies() {
    try {
      await sendToBackground(envelope('learning.resetPolicy', {}));
      await loadState();
      showFeedback('Policies reset to defaults');
    } catch {
      showFeedback('Reset failed');
    }
  }

  // ── Import policy bundle ────────────────────────────────────────────────
  async function handleImportPolicy() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        await sendToBackground(envelope('learning.importPolicy', { json: text }));
        await loadState();
        showFeedback('Policy imported');
      } catch {
        showFeedback('Invalid policy file');
      }
    };
    input.click();
  }

  // ── Feedback toast ──────────────────────────────────────────────────────
  function showFeedback(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2500);
  }

  // ── Render ──────────────────────────────────────────────────────────────
  const modeOptions: Array<{ mode: LearningMode; label: string; desc: string }> = [
    { mode: 'off', label: 'Off', desc: 'No trace recording' },
    { mode: 'offline', label: 'Offline', desc: 'Learn locally from runs' },
    { mode: 'online', label: 'Online', desc: 'Sync with training server' },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* ── Learning Mode ──────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
            Learning Mode
          </label>
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-amber-700 dark:text-amber-300">
            Testing phase
          </span>
        </div>
        <div className="flex gap-1.5">
          {modeOptions.map((opt) => (
            <button
              key={opt.mode}
              onClick={() => handleModeChange(opt.mode)}
              className={[
                'flex-1 rounded-xl px-3 py-3 text-center transition-all cursor-pointer',
                settings.mode === opt.mode
                  ? 'bg-amber-400/20 ring-2 ring-amber-400/60 text-amber-800 dark:text-amber-200'
                  : 'glass text-ink-600 dark:text-ink-400 hover:brightness-105',
              ].join(' ')}
            >
              <p className="text-[13px] font-semibold leading-tight">{opt.label}</p>
              <p className="text-[10px] mt-1 opacity-70 leading-snug">{opt.desc}</p>
            </button>
          ))}
        </div>
      </div>

      {/* ── Stats row ──────────────────────────────────────────────────── */}
      {settings.mode !== 'off' && (
        <div className="flex items-center gap-3 rounded-xl bg-ink-50/80 px-3 py-2.5 dark:bg-ink-800/40">
          <div className="flex-1">
            <p className="text-[10px] font-mono text-ink-500 dark:text-ink-400">TRACES</p>
            <p className="text-[14px] font-semibold text-ink-900 dark:text-ink-50">{traceCount}</p>
          </div>
          <div className="w-px h-6 bg-ink-200 dark:bg-ink-700" />
          <div className="flex-1">
            <p className="text-[10px] font-mono text-ink-500 dark:text-ink-400">POLICY</p>
            <p className="text-[12px] font-medium text-ink-900 dark:text-ink-50 truncate">
              {policyVersion}
            </p>
          </div>
          <div className="w-px h-6 bg-ink-200 dark:bg-ink-700" />
          <div className="flex-1">
            <p className="text-[10px] font-mono text-ink-500 dark:text-ink-400">RULES</p>
            <p className="text-[14px] font-semibold text-ink-900 dark:text-ink-50">
              {rules.filter((r) => r.enabled).length}/{rules.length}
            </p>
          </div>
        </div>
      )}

      {/* ── Active Rules ───────────────────────────────────────────────── */}
      {settings.mode !== 'off' && rules.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
            Learned Rules
          </label>
          <div className="flex flex-col gap-1">
            {rules.map((rule) => (
              <button
                key={rule.id}
                onClick={() => handleToggleRule(rule.id, !rule.enabled)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left
                           glass hover:brightness-105 transition-all cursor-pointer"
              >
                <span className={`h-3.5 w-3.5 shrink-0 rounded border-2 flex items-center justify-center
                  ${rule.enabled
                    ? 'border-emerald-500 bg-emerald-500 text-white'
                    : 'border-ink-300 dark:border-ink-600'
                  }`}>
                  {rule.enabled && (
                    <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
                      <path d="M2.5 6l3 3 5-5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium text-ink-900 dark:text-ink-50 truncate">
                    {rule.description}
                  </p>
                  <p className="text-[9px] font-mono text-ink-400 truncate">
                    {rule.id} · {rule.source}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Actions ────────────────────────────────────────────────────── */}
      {settings.mode !== 'off' && (
        <div className="flex flex-wrap gap-2">
          <GlassButton
            variant="ghost"
            size="sm"
            onClick={handleExportTraces}
            disabled={exporting || traceCount === 0}
          >
            {exporting ? 'Exporting…' : 'Export traces'}
          </GlassButton>
          <GlassButton variant="ghost" size="sm" onClick={handleImportPolicy}>
            Import policy
          </GlassButton>
          <GlassButton
            variant="ghost"
            size="sm"
            onClick={() => setShowAdvanced(!showAdvanced)}
          >
            {showAdvanced ? 'Less ▴' : 'More ▾'}
          </GlassButton>
        </div>
      )}

      {/* ── Advanced settings ──────────────────────────────────────────── */}
      {showAdvanced && settings.mode !== 'off' && (
        <GlassCard intensity="regular" className="p-3 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-ink-900 dark:text-ink-50">
                Max local traces
              </p>
              <p className="text-[9px] text-ink-500">
                Oldest traces evicted when limit reached
              </p>
            </div>
            <select
              value={settings.maxLocalTraces}
              onChange={(e) => saveSettings({ maxLocalTraces: Number(e.target.value) })}
              className="glass h-7 rounded-lg px-2 text-[11px] text-ink-900 dark:text-ink-50
                         focus:outline-none focus:ring-2 focus:ring-amber-400/50"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
              <option value={500}>500</option>
            </select>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium text-ink-900 dark:text-ink-50">
                Include screenshots
              </p>
              <p className="text-[9px] text-ink-500">
                Increases storage usage significantly
              </p>
            </div>
            <button
              onClick={() => saveSettings({ includeScreenshots: !settings.includeScreenshots })}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                settings.includeScreenshots
                  ? 'bg-amber-500'
                  : 'bg-ink-300 dark:bg-ink-600'
              }`}
            >
              <span className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                settings.includeScreenshots ? 'translate-x-5' : 'translate-x-0'
              }`} />
            </button>
          </div>

          <div className="border-t border-ink-200/50 dark:border-ink-700/50 pt-2 mt-1">
            <GlassButton
              variant="ghost"
              size="sm"
              onClick={handleResetPolicies}
              className="text-red-500 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300"
            >
              Reset learned policies
            </GlassButton>
          </div>
        </GlassCard>
      )}

      {/* ── Feedback toast ─────────────────────────────────────────────── */}
      {feedback && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50
                        rounded-xl bg-ink-900 px-4 py-2 text-[12px] text-white shadow-lg
                        dark:bg-ink-100 dark:text-ink-900
                        animate-[fadeInUp_0.2s_ease-out]">
          {feedback}
        </div>
      )}
    </div>
  );
}
