// sidepanel/components/Settings.tsx
// Multi-provider settings panel.
//
// Quick Connect shows 4 free providers:
//   - OpenRouter (OAuth one-click)
//   - Groq (API key)
//   - NVIDIA NIM (API key)
//   - Google AI Studio (API key)
//
// Manual Setup remains for custom endpoints.

import { AnimatePresence, motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import { PROVIDERS, QUICK_PROVIDERS, getProvider, type QuickProvider } from '../../llm/providers';
import { useSettings } from '../../hooks/useSettings';
import { GlassButton } from './glass/GlassButton';
import { GlassInput } from './glass/GlassInput';
import { GlassCard } from './glass/GlassCard';
import { CURATED_FREE_MODELS, type ModelOption } from '../../llm/openRouterAuth';
import { envelope, sendToBackground } from '../../shared/messages';
import { LearningSettings as LearningSettingsPanel } from './LearningSettings';

interface Props {
  open: boolean;
  onClose: () => void;
}

type View =
  | 'choose'
  | 'connecting'
  | 'pick-model'
  | 'api-key-entry'
  | 'manual'
  | 'connected';

export function Settings({ open, onClose }: Props) {
  const { settings, save } = useSettings();
  const [view, setView] = useState<View>('choose');
  const [error, setError] = useState<string | null>(null);

  const [pendingApiKey, setPendingApiKey] = useState('');
  const [pendingEndpoint, setPendingEndpoint] = useState('');
  const [modelOptions, setModelOptions] = useState<ModelOption[]>(CURATED_FREE_MODELS);
  const [selectedModel, setSelectedModel] = useState(CURATED_FREE_MODELS[0].id);
  const [activeQuickProvider, setActiveQuickProvider] = useState<QuickProvider | null>(null);

  useEffect(() => {
    if (open) {
      setView(settings.apiKey ? 'connected' : 'choose');
      setError(null);
    }
  }, [open, settings.apiKey]);

  // ── OpenRouter OAuth (routed through background) ────────────────────────
  async function handleOAuthConnect() {
    setActiveQuickProvider(QUICK_PROVIDERS[0]);
    setView('connecting');
    setError(null);
    try {
      const result = await sendToBackground(envelope('oauth.openrouter', {}));
      if (!result.ok) throw new Error(result.error ?? 'OAuth failed');
      setPendingApiKey(result.data?.apiKey ?? '');
      // Guard: modelOptions may be undefined if background returns partial data
      setModelOptions((result.data?.modelOptions as ModelOption[]) ?? []);
      setSelectedModel(result.data?.model ?? '');
      setView('pick-model');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setView('choose');
    }
  }

  async function handleConfirmModel() {
    const provider = activeQuickProvider ?? QUICK_PROVIDERS[0];
    await save({
      providerId: provider.id,
      endpoint: provider.endpoint,
      apiKey: pendingApiKey,
      model: selectedModel,
    });
    setView('connected');
  }

  // ── API key providers (Groq, NVIDIA, Google, Azure…) ───────────────────
  function handleQuickProviderSelect(qp: QuickProvider) {
    setActiveQuickProvider(qp);
    if (qp.authType === 'oauth') {
      handleOAuthConnect();
    } else {
      setPendingApiKey('');
      setPendingEndpoint('');
      setSelectedModel(qp.defaultModel);
      setView('api-key-entry');
    }
  }

  async function handleApiKeySave() {
    if (!activeQuickProvider || !pendingApiKey.trim()) return;
    // For 'endpoint+key' providers (e.g. Azure), user supplies their own endpoint.
    const endpoint =
      activeQuickProvider.authType === 'endpoint+key'
        ? pendingEndpoint.trim()
        : activeQuickProvider.endpoint;
    if (!endpoint) return; // endpoint required for these providers
    await save({
      providerId: activeQuickProvider.id,
      endpoint,
      apiKey: pendingApiKey.trim(),
      model: selectedModel,
    });
    setView('connected');
  }

  // ── Disconnect ──────────────────────────────────────────────────────────
  async function handleDisconnect() {
    await save({ apiKey: '', model: '', providerId: 'openrouter' });
    setActiveQuickProvider(null);
    setView('choose');
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-20 bg-ink-900/20 backdrop-blur-sm dark:bg-black/40"
            onClick={onClose}
          />

          <motion.div
            key="panel"
            initial={{ y: '100%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }}
            transition={{ type: 'spring', stiffness: 340, damping: 36 }}
            className="fixed inset-x-0 bottom-0 z-30 px-4 pb-6"
          >
            <GlassCard intensity="strong" className="p-5">

              {/* Header */}
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">
                    {view === 'pick-model'    ? 'Choose model' :
                     view === 'api-key-entry' ? activeQuickProvider?.label ?? 'Connect' :
                     view === 'connected'     ? 'Connected' :
                     view === 'manual'        ? 'Manual setup' :
                     'Connect Spider'}
                  </p>
                  <h2 className="font-display text-lg font-semibold text-ink-900 dark:text-ink-50">
                    {view === 'connected'
                      ? `✓ ${getProvider(settings.providerId).label}`
                      : 'AI provider'}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  {view !== 'choose' && view !== 'connecting' && (
                    <GlassButton
                      variant="ghost"
                      size="sm"
                      onClick={() => setView('choose')}
                      aria-label="Back"
                    >
                      ← back
                    </GlassButton>
                  )}
                  <GlassButton variant="ghost" size="sm" onClick={onClose} aria-label="Close">
                    ✕
                  </GlassButton>
                </div>
              </div>

              <AnimatePresence mode="wait">
                {view === 'choose' && (
                  <motion.div
                    key="choose"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                  >
                    <ChooseView
                      onProviderSelect={handleQuickProviderSelect}
                      onManual={() => setView('manual')}
                      error={error}
                      alreadyConnected={!!settings.apiKey}
                      providerId={settings.providerId}
                      onDisconnect={handleDisconnect}
                    />
                  </motion.div>
                )}

                {view === 'connecting' && (
                  <motion.div
                    key="connecting"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                  >
                    <ConnectingView provider={activeQuickProvider} />
                  </motion.div>
                )}

                {view === 'pick-model' && (
                  <motion.div
                    key="pick-model"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                  >
                    <PickModelView
                      options={modelOptions}
                      selected={selectedModel}
                      onSelect={setSelectedModel}
                      onConfirm={handleConfirmModel}
                    />
                  </motion.div>
                )}

                {view === 'api-key-entry' && activeQuickProvider && (
                  <motion.div
                    key="api-key-entry"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                  >
                    <ApiKeyEntryView
                      provider={activeQuickProvider}
                      apiKey={pendingApiKey}
                      onApiKeyChange={setPendingApiKey}
                      endpoint={pendingEndpoint}
                      onEndpointChange={setPendingEndpoint}
                      selectedModel={selectedModel}
                      onModelChange={setSelectedModel}
                      onSave={handleApiKeySave}
                      error={error}
                    />
                  </motion.div>
                )}

                {view === 'manual' && (
                  <motion.div
                    key="manual"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                  >
                    <ManualView onSaved={onClose} />
                  </motion.div>
                )}

                {view === 'connected' && (
                  <motion.div
                    key="connected"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                  >
                    <ConnectedView
                      model={settings.model}
                      providerId={settings.providerId}
                      onDisconnect={handleDisconnect}
                      onClose={onClose}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

            </GlassCard>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Provider logo SVGs
// ─────────────────────────────────────────────────────────────────────────────

function ProviderIcon({ provider, size = 20 }: { provider: QuickProvider; size?: number }) {
  const s = size;
  if (provider.id === 'openrouter') {
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <path d="M12 2L3 7v10l9 5 9-5V7l-9-5z" stroke="currentColor" strokeWidth="1.5" fill="none" />
        <circle cx="12" cy="12" r="3" fill="currentColor" />
        <path d="M12 2v7M12 15v7M3 7l6.5 3.5M14.5 13.5L21 17M21 7l-6.5 3.5M9.5 13.5L3 17" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (provider.id === 'groq') {
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <rect x="3" y="3" width="18" height="18" rx="4" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 12h8M12 8v8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <circle cx="8" cy="8" r="1.5" fill="currentColor" />
        <circle cx="16" cy="16" r="1.5" fill="currentColor" />
      </svg>
    );
  }
  if (provider.id === 'nvidia') {
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <path d="M9.8 8.2C10.5 7.5 11.3 7 12.3 6.8V4c-2.5.3-4.5 1.5-6 3.5l3.5.7z" fill="currentColor" />
        <path d="M12.3 6.8c2.2.4 3.8 2 4.2 4.2h2.5c-.5-3.5-3.3-6.2-6.7-6.8v2.6z" fill="currentColor" opacity="0.8" />
        <path d="M16.5 11c0 2.5-2 4.5-4.5 4.5S7.5 13.5 7.5 11c0-1 .3-1.9.8-2.7L5 7.5C4 9 3.5 10.5 3.5 12c0 4.7 3.8 8.5 8.5 8.5s8.5-3.8 8.5-8.5c0-.4 0-.7-.1-1h-4.1c.1.3.2.6.2 1z" fill="currentColor" opacity="0.6" />
      </svg>
    );
  }
  if (provider.id === 'openai') {
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 12c0-2.2 1.8-4 4-4s4 1.8 4 4-1.8 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      </svg>
    );
  }
  if (provider.id === 'azure') {
    // Microsoft / Azure logo — four squares
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <rect x="3"  y="3"  width="8" height="8" rx="1.5" fill="currentColor" />
        <rect x="13" y="3"  width="8" height="8" rx="1.5" fill="currentColor" opacity="0.75" />
        <rect x="3"  y="13" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.75" />
        <rect x="13" y="13" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.5" />
      </svg>
    );
  }
  if (provider.id === 'freemodel') {
    // Lightning bolt inside a diamond — "free power"
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <path d="M12 2L3 9l9 13 9-13L12 2z" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinejoin="round" />
        <path d="M13 8l-3 5h4l-2 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (provider.id === 'bedrock') {
    // AWS-style layered hexagon — suggests cloud compute stacks
    return (
      <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
        <path d="M12 3L20 7.5V12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M4 7.5L12 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M4 7.5V16.5L12 21L20 16.5V7.5L12 12L4 7.5Z"
              stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinejoin="round" />
        <path d="M12 12V21" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M8 9.5L16 5.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity="0.6" />
      </svg>
    );
  }
  // Google
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
      <path d="M12 3l1.5 4.5H18l-3.7 2.7 1.4 4.3L12 11.8l-3.7 2.7 1.4-4.3L6 7.5h4.5L12 3z" fill="currentColor" />
      <circle cx="12" cy="15" r="5" stroke="currentColor" strokeWidth="1.2" fill="none" />
      <path d="M12 13v4M10 15h4" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  View: choose — provider cards grid
// ─────────────────────────────────────────────────────────────────────────────

function ChooseView({
  onProviderSelect, onManual, error, alreadyConnected, providerId, onDisconnect,
}: {
  onProviderSelect: (qp: QuickProvider) => void;
  onManual: () => void;
  error: string | null;
  alreadyConnected: boolean;
  providerId: string;
  onDisconnect: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {alreadyConnected && (
        <div className="flex items-center justify-between rounded-xl bg-emerald-50/80 px-4 py-3 dark:bg-emerald-950/40">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-sm text-emerald-800 dark:text-emerald-200">
              {getProvider(providerId).label} connected
            </span>
          </div>
          <button
            onClick={onDisconnect}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium
                       text-ink-400 dark:text-[rgba(242,231,210,0.4)]
                       border border-transparent hover:border-red-400/40 hover:text-red-500
                       hover:bg-red-500/8 transition-colors cursor-pointer"
          >
            Disconnect
          </button>
        </div>
      )}

      {/* Free provider cards */}
      <div className="grid grid-cols-2 gap-2.5">
        {QUICK_PROVIDERS.map((qp) => (
          <button
            key={qp.id}
            onClick={() => onProviderSelect(qp)}
            className="glass flex flex-col gap-2.5 rounded-2xl p-3.5 text-left
                       transition-all hover:brightness-105 active:scale-[0.97]"
          >
            <div
              className="grid h-9 w-9 place-items-center rounded-xl text-white
                         shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)]"
              style={{ background: `linear-gradient(135deg, ${qp.color.from}, ${qp.color.to})` }}
            >
              <ProviderIcon provider={qp} size={18} />
            </div>
            <div>
              <p className="text-[13px] font-semibold text-ink-900 dark:text-ink-50">
                {qp.label}
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-ink-500">
                {qp.tagline}
              </p>
            </div>
            {qp.authType === 'oauth' && (
              <span className="inline-flex w-fit items-center gap-1 rounded-full bg-amber-100/80 px-2 py-0.5 text-[9px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                ⚡ one-click
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Manual setup button */}
      <button
        onClick={onManual}
        className="mt-1 flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-xl
                   text-[11px] font-medium text-ink-500 dark:text-[rgba(242,231,210,0.45)]
                   border border-[var(--spider-border)]
                   hover:border-amber-500/40 hover:text-amber-700 dark:hover:text-amber-400
                   transition-colors cursor-pointer"
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <rect x="3" y="11" width="18" height="11" rx="2" />
          <path d="M7 11V7a5 5 0 0110 0v4" />
        </svg>
        Manual setup — paste your own key
      </button>

      {error && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-[12px] text-red-700 dark:bg-red-950/50 dark:text-red-300">
          ⚠ {error}
        </p>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  View: connecting — spinner while OAuth is in flight
// ─────────────────────────────────────────────────────────────────────────────

function ConnectingView({ provider }: { provider: QuickProvider | null }) {
  return (
    <div className="flex flex-col items-center gap-4 py-6">
      <div className="flex gap-1.5">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-2 w-2 animate-bounce rounded-full bg-amber-500"
            style={{ animationDelay: `${i * 120}ms` }}
          />
        ))}
      </div>
      <div className="text-center">
        <p className="font-semibold text-sm text-ink-900 dark:text-ink-50">
          Opening {provider?.label ?? 'provider'}…
        </p>
        <p className="mt-1 text-[12px] text-ink-500">
          Log in and authorise Spider in the browser window that opened.
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  View: api-key-entry — for Groq, NVIDIA, Google (get key from website)
// ─────────────────────────────────────────────────────────────────────────────

function ApiKeyEntryView({
  provider, apiKey, onApiKeyChange, endpoint, onEndpointChange,
  selectedModel, onModelChange, onSave, error,
}: {
  provider: QuickProvider;
  apiKey: string;
  onApiKeyChange: (v: string) => void;
  endpoint: string;
  onEndpointChange: (v: string) => void;
  selectedModel: string;
  onModelChange: (v: string) => void;
  onSave: () => void;
  error: string | null;
}) {
  const needsEndpoint = provider.authType === 'endpoint+key';
  const canSave = apiKey.trim() && (!needsEndpoint || endpoint.trim());

  return (
    <div className="flex flex-col gap-4 overflow-y-auto max-h-[70vh]">
      {/* Step 1: Get key */}
      <div className="rounded-xl bg-amber-50/80 px-4 py-3 dark:bg-amber-950/30">
        <p className="text-[13px] font-medium text-amber-900 dark:text-amber-200">
          Step 1: Open {provider.label}
        </p>
        <p className="mt-1 text-[11px] text-amber-800/70 dark:text-amber-300/70">
          {needsEndpoint
            ? 'Go to your deployment → copy the endpoint URL and the API key shown on that page.'
            : provider.tagline}
        </p>
        <a
          href={provider.signupUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5
                     text-[12px] font-medium text-white
                     shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]
                     transition-all hover:brightness-110 active:scale-[0.97]"
          style={{ background: `linear-gradient(135deg, ${provider.color.from}, ${provider.color.to})` }}
        >
          Open {provider.label} ↗
        </a>
      </div>

      {/* Endpoint field — only for providers like Azure where URL is user-specific */}
      {needsEndpoint && (
        <GlassInput
          label="Step 2: Paste your endpoint URL"
          value={endpoint}
          onChange={(e) => onEndpointChange(e.target.value)}
          placeholder={provider.endpointPlaceholder ?? 'https://…/models/chat/completions?api-version=…'}
          type="url"
          autoFocus
        />
      )}

      {/* API key */}
      <GlassInput
        label={needsEndpoint ? 'Step 3: Paste your API key' : 'Step 2: Paste your API key'}
        value={apiKey}
        onChange={(e) => onApiKeyChange(e.target.value)}
        placeholder="Paste your API key here…"
        type="password"
        autoFocus={!needsEndpoint}
      />

      {/* Model picker */}
      <div className="flex flex-col gap-1.5">
        <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
          Model
        </label>
        <div className="flex flex-col gap-1.5">
          {provider.freeModels.map((m) => (
            <button
              key={m.id}
              onClick={() => onModelChange(m.id)}
              className={[
                'flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-all',
                selectedModel === m.id
                  ? 'bg-amber-400/20 ring-2 ring-amber-400/60'
                  : 'glass hover:brightness-105',
              ].join(' ')}
            >
              <span className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                selectedModel === m.id
                  ? 'border-amber-500 bg-amber-500'
                  : 'border-ink-300 dark:border-ink-600'
              }`} />
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink-900 dark:text-ink-50">{m.label}</p>
                <p className="text-[10px] font-mono text-ink-400 truncate">{m.id}</p>
              </div>
            </button>
          ))}
        </div>
      </div>

      <GlassButton
        variant="primary"
        onClick={onSave}
        disabled={!canSave}
        className="w-full justify-center"
      >
        Connect {provider.label}
      </GlassButton>

      {error && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-[12px] text-red-700 dark:bg-red-950/50 dark:text-red-300">
          ⚠ {error}
        </p>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  View: pick-model — shown right after OAuth completes (OpenRouter)
// ─────────────────────────────────────────────────────────────────────────────

function PickModelView({
  options, selected, onSelect, onConfirm,
}: {
  options: ModelOption[];
  selected: string;
  onSelect: (id: string) => void;
  onConfirm: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-ink-600 dark:text-ink-300">
        OpenRouter connected ✓ — pick the AI model you want to use. All options below are <strong>free</strong>.
      </p>

      <div className="flex flex-col gap-2">
        {(options ?? []).map((m) => (
          <button
            key={m.id}
            onClick={() => onSelect(m.id)}
            className={[
              'flex items-start gap-3 rounded-xl px-4 py-3 text-left transition-all',
              selected === m.id
                ? 'bg-amber-400/20 ring-2 ring-amber-400/60'
                : 'glass hover:brightness-105',
            ].join(' ')}
          >
            <span className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${
              selected === m.id
                ? 'border-amber-500 bg-amber-500'
                : 'border-ink-300 dark:border-ink-600'
            }`} />
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink-900 dark:text-ink-50">{m.label}</p>
              <p className="text-[10px] font-mono text-ink-400 truncate">{m.id}</p>
            </div>
          </button>
        ))}
      </div>

      <GlassButton
        variant="primary"
        onClick={onConfirm}
        className="w-full justify-center"
      >
        Use {options.find((m) => m.id === selected)?.label.split('—')[0].trim() ?? 'selected model'}
      </GlassButton>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  View: connected — success state
// ─────────────────────────────────────────────────────────────────────────────

function ConnectedView({
  model, providerId, onDisconnect, onClose,
}: {
  model: string;
  providerId: string;
  onDisconnect: () => void;
  onClose: () => void;
}) {
  const provider = getProvider(providerId);
  const [showLearning, setShowLearning] = useState(false);

  return (
    <div className="flex flex-col gap-4 overflow-y-auto max-h-[70vh]">
      <div className="rounded-xl bg-emerald-50/80 px-4 py-3 dark:bg-emerald-950/40">
        <p className="text-sm font-medium text-emerald-800 dark:text-emerald-200">
          ✓ Connected to {provider.label}
        </p>
        <p className="mt-0.5 text-[11px] text-emerald-700/70 dark:text-emerald-300/70">
          Model: {model}
        </p>
      </div>

      <div className="flex gap-2">
        <GlassButton variant="primary" onClick={onClose} className="flex-1 justify-center">
          Start chatting
        </GlassButton>
        <GlassButton variant="ghost" size="sm" onClick={onDisconnect}>
          Disconnect
        </GlassButton>
      </div>

      {/* Learning settings section */}
      <div className="border-t border-ink-200/50 dark:border-ink-700/50 pt-3 mt-1">
        <button
          onClick={() => setShowLearning(!showLearning)}
          className="flex items-center justify-between w-full text-left cursor-pointer
                     group hover:opacity-80 transition-opacity"
        >
          <div className="flex items-center gap-2">
            <span className="text-[14px]">🧠</span>
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
              Learning
            </span>
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-amber-700 dark:text-amber-300">
              Beta
            </span>
          </div>
          <span className="text-[10px] text-ink-400 group-hover:text-amber-500 transition-colors">
            {showLearning ? '▴' : '▾'}
          </span>
        </button>
        {showLearning && (
          <div className="mt-3">
            <LearningSettingsPanel />
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  View: manual — the existing form
// ─────────────────────────────────────────────────────────────────────────────

function ManualView({ onSaved }: { onSaved: () => void }) {
  const { settings, save } = useSettings();

  const [providerId, setProviderId] = useState(settings.providerId);
  const [endpoint, setEndpoint]     = useState(settings.endpoint);
  const [apiKey, setApiKey]         = useState(settings.apiKey);
  const [model, setModel]           = useState(settings.model);
  const [isCustomModel, setIsCustomModel] = useState(false);
  const [temperature, setTemperature] = useState(String(settings.temperature ?? 0.7));
  const [saving, setSaving]         = useState(false);
  const [saved, setSaved]           = useState(false);

  const provider = getProvider(providerId);
  const modelIsPreset = provider.modelPresets.includes(model);

  useEffect(() => {
    setIsCustomModel(false);
  }, [providerId]);

  function handleProviderChange(id: string) {
    const p = getProvider(id);
    setProviderId(id);
    setEndpoint(p.endpoint);
    setModel(p.defaultModel);
    setIsCustomModel(false);
  }

  function handleModelPresetChange(value: string) {
    if (value === '__custom__') {
      setIsCustomModel(true);
      setModel('');
    } else {
      setIsCustomModel(false);
      setModel(value);
    }
  }

  async function handleSave() {
    setSaving(true);
    await save({
      providerId,
      endpoint,
      apiKey,
      model,
      temperature: parseFloat(temperature) || 0.7,
    });
    setSaving(false);
    setSaved(true);
    setTimeout(() => {
      setSaved(false);
      onSaved();
    }, 1200);
  }

  return (
    <div className="flex flex-col gap-4 overflow-y-auto max-h-[60vh]">
      <div className="flex flex-col gap-1">
        <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
          Provider
        </label>
        <select
          value={providerId}
          onChange={(e) => handleProviderChange(e.target.value)}
          className="glass h-10 rounded-xl px-3 text-sm text-ink-900 dark:text-ink-50
                     focus:outline-none focus:ring-2 focus:ring-amber-400/50"
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        <p className="text-[11px] text-ink-500">{provider.hint}</p>
      </div>

      <GlassInput
        label="Endpoint"
        value={endpoint}
        onChange={(e) => setEndpoint(e.target.value)}
        placeholder="https://…/v1/chat/completions"
        type="url"
      />

      <GlassInput
        label="API key"
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
        placeholder="sk-…  (leave blank for local models)"
        type="password"
      />

      <div className="flex flex-col gap-1.5">
        <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
          Model
        </label>

        {provider.modelPresets.length > 0 && (
          <select
            value={isCustomModel ? '__custom__' : (modelIsPreset ? model : '__custom__')}
            onChange={(e) => handleModelPresetChange(e.target.value)}
            className="glass h-10 rounded-xl px-3 text-sm text-ink-900 dark:text-ink-50
                       focus:outline-none focus:ring-2 focus:ring-amber-400/50"
          >
            {provider.modelPresets.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
            <option value="__custom__">Custom model…</option>
          </select>
        )}

        {(isCustomModel || provider.modelPresets.length === 0) && (
          <GlassInput
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. gpt-4o, llama3, mistral"
            autoFocus={isCustomModel}
          />
        )}
      </div>

      <div className="flex flex-col gap-1">
        <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
          Temperature · {temperature}
        </label>
        <input
          type="range" min="0" max="2" step="0.1"
          value={temperature}
          onChange={(e) => setTemperature(e.target.value)}
          className="w-full accent-amber-500"
        />
        <div className="flex justify-between text-[10px] text-ink-400">
          <span>precise</span><span>balanced</span><span>creative</span>
        </div>
      </div>

      <GlassButton
        variant="primary"
        onClick={handleSave}
        disabled={saving || !model.trim()}
        className="w-full justify-center"
      >
        {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save settings'}
      </GlassButton>

      <p className="mt-4 text-center font-mono text-[9px] tracking-[0.2em] text-ink-300 dark:text-ink-600 select-all">
        SPIDER · BETA V1
      </p>
    </div>
  );
}
