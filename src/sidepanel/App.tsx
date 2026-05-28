// sidepanel/App.tsx — Phase 3
// Three-tab layout: Chat | Automate | Extract
//
// Tab bar sits at the top, below the header.
// Each tab fills the remaining space.

import { useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useChatHistory } from '../hooks/useChatHistory';
import { useStreamingChat } from '../hooks/useStreamingChat';
import { useSettings } from '../hooks/useSettings';
import { useAgentEvents } from './hooks/useAgentEvents';
import { useAutomateState } from './hooks/useAutomateState';
import { usePageScan } from '../hooks/usePageScan';
import { useSpiderFx } from '../hooks/useSpiderFx';
import { useSpiderSensor } from '../hooks/useSpiderSensor';
import { MessageBubble, type ActionId, type PageSource } from './components/MessageBubble';
import { resolveCreatorQuery, isPageScanIntent, classifyChatIntent, CREATOR_CARD_SENTINEL } from '../shared/attribution';
import { ChatInput } from './components/ChatInput';
import { Settings } from './components/Settings';
import { GlassButton } from './components/glass/GlassButton';
import { AgentTab } from './components/AgentTab';
import { ExtractTab, type ExtractPrefill } from './components/ExtractTab';
import { taskBus } from '../utils/taskBus';

// playChirp removed — audio is now handled by useSpiderFx (CH-16.4)

type Tab = 'chat' | 'automate' | 'extract';

export default function App() {
  const history = useChatHistory();
  const chat = useStreamingChat(history);
  const { settings, loading: settingsLoading } = useSettings();
  const agent = useAgentEvents();
  // useAutomateState in App gives us live groups data so the header trash button
  // can appear based on actual persisted runs, not just the in-memory event stream
  // (events reset on reload but automateStore persists runs across reloads).
  const automateState = useAutomateState();
  const hasAutomateRuns = automateState.groups.some((g) => g.runs.length > 0);

  const pageScan = usePageScan();

  const [input,            setInput]            = useState('');
  // Sound is always enabled — no toggle needed
  const fx = useSpiderFx(true);

  // Spider Sensor — persistent toggle mode (off/arming/active) with ambient glow
  const sensor = useSpiderSensor({
    onEnableSound: fx.playSensorEnable,
    onPulseSound:  fx.playSensorPulse,
  });
  const [settingsOpen,     setSettingsOpen]     = useState(false);
  const [activeTab,        setActiveTab]        = useState<Tab>('chat');
  const [pendingPageCtx,   setPendingPageCtx]   = useState<string | null>(null);
  const [automateTask,     setAutomateTask]     = useState<string | undefined>(undefined);
  const [extractPrefill,   setExtractPrefill]   = useState<ExtractPrefill | undefined>(undefined);
  const bottomRef       = useRef<HTMLDivElement>(null);
  // CH-7: maps assistant message ID → page source used to generate that response
  const sourceByMsgId   = useRef<Map<string, PageSource>>(new Map());
  // Pending page meta (URL + title) to associate with the next assistant message
  const pendingPageMeta = useRef<PageSource | null>(null);

  // ── Clear automate history (called from header trash icon) ─────────────────
  // Clears the SW store, the groups cache (useAutomateState), and the event
  // stream (useAgentEvents) so both the timeline and header badge reset.
  const clearAutomateHistory = useCallback(() => {
    automateState.clearHistory();   // clears SW store + groups state
    agent.reset();                  // clears event stream + status
  }, [automateState, agent]);

  // ── CH-9: action outcome toast ────────────────────────────────────────────
  const [toast,      setToast]      = useState<string | null>(null);
  const toastTimer                  = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  // Auto-reset scan indicator after 3 s so the button returns to idle.
  useEffect(() => {
    if (pageScan.state === 'done' || pageScan.state === 'error') {
      const t = setTimeout(() => pageScan.reset(), 3000);
      return () => clearTimeout(t);
    }
  }, [pageScan.state]);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history.messages]);

  useEffect(() => {
    // Wait for BOTH settings AND history to finish loading before deciding
    // whether to auto-open. Without this guard, settings.apiKey starts as ''
    // (DEFAULT_SETTINGS) and the modal fires on every open for existing users.
    if (settingsLoading || history.loading) return;
    if (!settings.apiKey && history.messages.length === 0) {
      setSettingsOpen(true);
    }
  }, [settingsLoading, history.loading, settings.apiKey, history.messages.length]);

  // Wire Automate run state → Spider FX (glow + sound)
  const prevAgentStatus = useRef(agent.status);
  useEffect(() => {
    const prev = prevAgentStatus.current;
    if (agent.status === 'running' && prev !== 'running') fx.startScan();
    if (agent.status === 'done'    && prev === 'running') fx.lockSignal();
    if (agent.status === 'error'   && prev === 'running') fx.signalError();
    prevAgentStatus.current = agent.status;
  }, [agent.status, fx]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const meta = e.metaKey || e.ctrlKey;

      // Cmd+K → focus chat input
      if (meta && e.key === 'k') {
        e.preventDefault();
        setActiveTab('chat');
        setTimeout(() => {
          const ta = document.querySelector<HTMLTextAreaElement>('.glass textarea');
          ta?.focus();
        }, 80);
      }
      // Esc → close settings
      if (e.key === 'Escape' && settingsOpen) {
        e.preventDefault();
        setSettingsOpen(false);
      }
      // Cmd+. → stop agent / cancel stream
      if (meta && e.key === '.') {
        e.preventDefault();
        chat.stop();
      }
      // Cmd+1/2/3 → switch tabs
      if (meta && e.key === '1') { e.preventDefault(); setActiveTab('chat'); }
      if (meta && e.key === '2') { e.preventDefault(); setActiveTab('automate'); }
      if (meta && e.key === '3') { e.preventDefault(); setActiveTab('extract'); }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [settingsOpen, chat]);

  // ── CH-7: store page source for an assistant message ID ────────────────────
  // Called after chat.submit resolves (placeholder ID is now known).
  function storePageSource(meta: PageSource | null) {
    if (!meta) return;
    const sid = chat.getStreamingId();
    if (sid) sourceByMsgId.current.set(sid, meta);
  }

  // ── Shared submit helper: attaches page context + tracks source ─────────────
  async function submitWithContext(
    text:    string,
    ctx?:    string,
    meta?:   PageSource,
  ) {
    await chat.submit(text, history.messages, ctx);
    storePageSource(meta ?? null);
  }

  // ── CH-2 + CH-11 + CH-16: page scan with FX system ───────────────────────
  const handleScan = useCallback(async () => {
    fx.startScan();                         // CH-16: scanning state + tick sound
    const result = await pageScan.scan();
    if (result) {
      fx.lockSignal();                      // CH-16: locked state + chirp
      const meta: PageSource = { url: result.url, title: result.title };
      pendingPageMeta.current = meta;
      setPendingPageCtx(
        `URL: ${result.url}\nTitle: ${result.title}\nPage content:\n${result.text}`,
      );
      if (result.text.length < 120) {
        showToast('Limited readable content — answer may be partial.');
      }
    } else {
      fx.signalError();                     // CH-16: error state + tone
      showToast("Couldn't read this page — try refreshing, or use Extract directly.");
    }
  }, [pageScan, fx, showToast]);

  // ── Instant structured response (no LLM round-trip) ───────────────────────
  // Used when typed intent maps directly to a Spider capability we can execute.
  async function instantResponse(
    userText: string,
    spiderSense: string,
    webTrace: string,
    nextMove: string,
    actions: ActionId[],
  ) {
    const actionsJson = actions.length ? `\n\n## Actions\n${JSON.stringify(actions)}` : '';
    const content =
      `## Spider Sense\n${spiderSense}\n\n` +
      `## Web Trace\n${webTrace}\n\n` +
      `## Next Move\n${nextMove}${actionsJson}`;
    await history.addMessage('user', userText, 'complete');
    await history.addMessage('assistant', content, 'complete');
  }

  // ── Unified submit pipeline: creator → typed intent → scan → normal LLM ───
  async function submitText(text: string) {
    if (!text || chat.status === 'streaming') return;

    // 1. Creator bypass — never reaches the model
    if (resolveCreatorQuery(text)) {
      await history.addMessage('user', text, 'complete');
      await history.addMessage('assistant', CREATOR_CARD_SENTINEL, 'complete');
      return;
    }

    // 2. Typed-intent fast paths — execute capability directly, no LLM
    const intent = classifyChatIntent(text);

    if (intent === 'plan_automation') {
      fx.startScan();
      const result = await pageScan.scan();
      if (result) {
        fx.lockSignal();
        const pageDesc = `"${result.title}" (${result.url})`;
        await instantResponse(
          text,
          `You want an automation plan for ${pageDesc}. I scanned the page and prepared a draft task for the **Automate** tab.`,
          `- Page: ${result.title}\n- URL: ${result.url}\n- Readable content: ${result.text.length} chars`,
          `Open **Plan Automation** below — it pre-fills the task and switches you to the Automate tab. Tweak the steps before pressing Run.`,
          ['plan_automation'],
        );
      } else {
        fx.signalError();
        await instantResponse(
          text,
          `I couldn't read the current page to plan an automation.`,
          `- Scan failed — the tab may be a privileged page (chrome://) or have no content script access.`,
          `Refresh the page and try again, or open the **Automate** tab and describe the task manually.`,
          ['plan_automation'],
        );
      }
      return;
    }

    if (intent === 'lead_scan' || intent === 'find_contacts') {
      fx.startScan();
      const result = await pageScan.scan();
      if (result) {
        fx.lockSignal();
        const what = intent === 'lead_scan' ? 'leads' : 'contact info';
        await instantResponse(
          text,
          `You're looking for ${what} on this page. I scanned it and pre-configured Extract with the right fields.`,
          `- Page: ${result.title}\n- URL: ${result.url}\n- Fields ready: name, email, phone, company, title`,
          `Open **Extract Contacts** below — it switches to the Extract tab with the fields set. Press Run to pull the data.`,
          ['extract_contacts', 'build_icp'],
        );
      } else {
        fx.signalError();
        await instantResponse(
          text,
          `I couldn't read the current page to find ${intent === 'lead_scan' ? 'leads' : 'contacts'}.`,
          `- Scan failed — the page may be empty, protected, or a privileged tab.`,
          `Try refreshing, or open the **Extract** tab directly and configure fields manually.`,
          ['extract_contacts'],
        );
      }
      return;
    }

    // 3. Page-scan intent (explain/analyse/etc) — auto-scan + submit to LLM
    if ((intent === 'explain_page' || isPageScanIntent(text)) && !pendingPageCtx) {
      fx.startScan();
      const result = await pageScan.scan();
      if (result) {
        fx.lockSignal();
        const ctx  = `URL: ${result.url}\nTitle: ${result.title}\nPage content:\n${result.text}`;
        const meta: PageSource = { url: result.url, title: result.title };
        if (result.text.length < 120) showToast('Limited readable content — answer may be partial.');
        await submitWithContext(text, ctx, meta);
        return;
      } else {
        fx.signalError();
        showToast("Couldn't read this page — answering without page context.");
        // fall through to normal submit
      }
    }

    // 4. Normal submit (uses any pre-loaded page context from Scan button)
    const ctx  = pendingPageCtx ?? undefined;
    const meta = pendingPageMeta.current;
    setPendingPageCtx(null);
    pendingPageMeta.current = null;
    await submitWithContext(text, ctx, meta ?? undefined);
  }

  async function handleSubmit() {
    const text = input.trim();
    if (!text || chat.status === 'streaming') return;
    setInput('');
    fx.playSendTap();   // soft click on send
    await submitText(text);
  }

  /** Spider Senses toggle — enable/disable persistent sensor mode. */
  function handleSpiderSenses() {
    sensor.toggle();
  }

  // While sensor mode is active, pulse on real events (scan/task transitions)
  const prevScanState = useRef(pageScan.state);
  useEffect(() => {
    if (sensor.mode !== 'active') { prevScanState.current = pageScan.state; return; }
    const prev = prevScanState.current;
    if (pageScan.state !== prev && (pageScan.state === 'scanning' || pageScan.state === 'done' || pageScan.state === 'error')) {
      sensor.triggerPulse();
    }
    prevScanState.current = pageScan.state;
  }, [pageScan.state, sensor]);

  // Pulse on agent run transitions too
  const prevAgentForSensor = useRef(agent.status);
  useEffect(() => {
    if (sensor.mode !== 'active') { prevAgentForSensor.current = agent.status; return; }
    const prev = prevAgentForSensor.current;
    if (agent.status === 'running' && prev !== 'running') sensor.triggerPulse();
    prevAgentForSensor.current = agent.status;
  }, [agent.status, sensor]);

  // ── Repeat: re-run a previous user prompt through the same pipeline ───────
  async function handleRepeat(text: string) {
    await submitText(text.trim());
  }

  // ── Suggestion clicks: same pipeline as typing + sending ────────────────────
  async function handleSuggestion(s: string) {
    await submitText(s);
  }

  // ── CH-8 + CH-9 + CH-10 + CH-16: action card handler with FX handoff ────────
  function handleAction(action: ActionId) {
    fx.signalHandoff();   // CH-16: plays action-success tap
    switch (action) {
      case 'extract_contacts':
        setExtractPrefill({ mode: 'current-page', fields: ['name', 'email', 'phone', 'company', 'title'] });
        setActiveTab('extract');
        showToast('Extract ready — fields pre-filled for contact data.');
        break;
      case 'extract_links':
        setExtractPrefill({ mode: 'links' });
        setActiveTab('extract');
        showToast('Switched to Links mode — enter URLs to crawl.');
        break;
      case 'build_icp':
        setExtractPrefill({ mode: 'icps' });
        setActiveTab('extract');
        showToast('Switched to ICPs mode — configure your profile.');
        break;
      case 'plan_automation': {
        const r = pageScan.result;
        const pageDesc = r ? `"${r.title}" (${r.url})` : 'the current page';
        const taskText = `Automate interactions on ${pageDesc} — extract data, fill forms, and submit where needed.`;
        // Push via bus so AutomateTab can pop it even if it mounts after this fires
        taskBus.pushTask(taskText, 'chat').catch(() => {/* storage errors are non-fatal */});
        setAutomateTask(taskText);   // keep prop for already-mounted tab
        setActiveTab('automate');
        showToast('Task sent to Automate — starting in 1 s…');
        break;
      }
    }
  }

  const hasMessages = history.messages.filter((m) => m.role !== 'system').length > 0;

  return (
    <div className="relative flex h-screen flex-col overflow-hidden">
      <div className="aurora-layer" aria-hidden />

      {/* ── Header ──────────────────────────────────────────── */}
      <header className="relative z-10 flex items-center gap-3 px-4 pt-4 pb-2">
        <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl
                        bg-gradient-to-br from-amber-300 to-amber-500
                        shadow-[inset_0_1px_0_0_rgba(255,255,255,0.55),0_4px_12px_-4px_rgba(217,135,15,0.5)]
                        transition-all duration-300
                        ${(chat.status === 'streaming' || agent.status === 'running' || agent.status === 'waiting')
                          ? 'animate-pulse ring-2 ring-amber-400/60 ring-offset-1 ring-offset-transparent' : ''}`}>
          <SpiderMark size={18} />
        </div>

        <div className="flex flex-1 flex-col leading-tight min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-display text-base font-semibold text-ink-900 dark:text-ink-50">Spider</span>
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[7px] uppercase tracking-[0.12em] text-amber-700 dark:text-amber-300">
              Beta v1
            </span>
          </div>
          {/* Show shimmer while settings load to prevent model name flash */}
          {settingsLoading ? (
            <span className="h-2.5 w-16 rounded bg-ink-200 dark:bg-ink-700 animate-pulse" />
          ) : settings.model ? (
            <span className="truncate font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500">
              {settings.model}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full transition-colors ${
            agent.status === 'running'  ? 'animate-pulse bg-amber-500' :
            agent.status === 'waiting'  ? 'animate-pulse bg-yellow-400' :
            agent.status === 'error'    ? 'bg-red-500' :
            chat.status === 'streaming' ? 'animate-pulse bg-amber-500' :
            chat.status === 'error'     ? 'bg-red-500' : 'bg-emerald-500'
          }`} />

          {hasMessages && activeTab === 'chat' && (
            <GlassButton variant="ghost" size="sm" onClick={history.clearHistory} aria-label="Clear chat">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14H6L5 6" />
                <path d="M10 11v6M14 11v6M9 6V4h6v2" />
              </svg>
            </GlassButton>
          )}

          {hasAutomateRuns && activeTab === 'automate' && agent.status !== 'running' && agent.status !== 'waiting' && (
            <GlassButton variant="ghost" size="sm" onClick={clearAutomateHistory} aria-label="Clear automate history">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14H6L5 6" />
                <path d="M10 11v6M14 11v6M9 6V4h6v2" />
              </svg>
            </GlassButton>
          )}

          <GlassButton variant="ghost" size="sm" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.07 4.93a10 10 0 010 14.14M4.93 4.93a10 10 0 000 14.14" />
            </svg>
          </GlassButton>
        </div>
      </header>

      {/* ── Tab bar ──────────────────────────────────────────── */}
      <div className="relative z-10 flex gap-1 px-4 pb-2">
        {(['chat', 'automate', 'extract'] as Tab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex-1 flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-[11px] font-medium transition-all ${
              activeTab === tab
                ? 'bg-amber-400/25 text-amber-800 dark:text-amber-300 ring-1 ring-amber-400/40'
                : 'text-ink-500 hover:text-ink-800 dark:hover:text-ink-200'
            }`}
          >
            <TabIcon tab={tab} active={activeTab === tab} />
            {tab === 'chat' ? 'Chat' : tab === 'automate' ? 'Automate' : 'Extract'}
          </button>
        ))}
      </div>

      {/* ── Tab content ──────────────────────────────────────── */}
      <div className="relative z-10 flex-1 overflow-hidden">
        <AnimatePresence mode="wait">
          {activeTab === 'chat' && (
            <motion.div
              key="chat"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.15 }}
              className={`relative flex flex-col h-full transition-shadow duration-500
                ${sensor.mode === 'active'
                  ? 'shadow-[inset_0_0_60px_-20px_rgba(217,135,15,0.32)]'
                  : sensor.mode === 'arming'
                    ? 'shadow-[inset_0_0_80px_-15px_rgba(217,135,15,0.5)]'
                    : ''}
                ${sensor.pulse ? 'shadow-[inset_0_0_90px_-15px_rgba(217,135,15,0.55)]' : ''}`}
            >
              {hasMessages && <DanglingSpider reducedMotion={fx.reducedMotion} />}
              {/* Messages */}
              <main className="flex-1 overflow-y-auto px-4 py-2">
                {history.loading ? (
                  <div className="flex h-full items-center justify-center">
                    <LoadingDots />
                  </div>
                ) : !hasMessages ? (
                  <EmptyState onSuggestion={handleSuggestion} />
                ) : (
                  <div className="flex flex-col gap-3 pb-4">
                    <AnimatePresence initial={false}>
                      {history.messages.map((msg, i) => {
                        // Find the user prompt that triggered this assistant msg (walk back from i)
                        let triggerPrompt: string | undefined;
                        if (msg.role === 'assistant') {
                          for (let j = i - 1; j >= 0; j--) {
                            if (history.messages[j].role === 'user') {
                              triggerPrompt = history.messages[j].content;
                              break;
                            }
                          }
                        }
                        return (
                          <MessageBubble
                            key={msg.id}
                            message={msg}
                            pageSource={sourceByMsgId.current.get(msg.id) ?? null}
                            onAction={handleAction}
                            triggerPrompt={triggerPrompt}
                            onRepeat={handleRepeat}
                          />
                        );
                      })}
                    </AnimatePresence>
                    <div ref={bottomRef} />
                  </div>
                )}

                <AnimatePresence>
                  {chat.streamError && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="fixed bottom-24 left-4 right-4 z-20 rounded-xl
                                 bg-red-100/90 px-4 py-2.5 text-sm text-red-800
                                 backdrop-blur-md dark:bg-red-950/80 dark:text-red-200"
                    >
                      <svg className="inline-block mr-1.5 -mt-0.5 shrink-0" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 2L14.5 13H1.5L8 2Z" strokeLinejoin="round"/><path d="M8 6.5v3M8 11v.5" strokeLinecap="round"/></svg>
                      {chat.streamError}
                    </motion.div>
                  )}
                </AnimatePresence>
              </main>

              {/* CH-9: action outcome toast */}
              <AnimatePresence>
                {toast && (
                  <motion.div
                    key="toast"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    className="mx-4 mb-1 flex items-center gap-2 rounded-xl
                               bg-amber-50/90 dark:bg-[rgba(40,28,10,0.9)]
                               border border-amber-200/60 dark:border-amber-800/50
                               px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300
                               backdrop-blur-sm"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
                    {toast}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Input */}
              <div className="px-4 pb-5 pt-2">
                <ChatInput
                  value={input}
                  onChange={setInput}
                  onSubmit={handleSubmit}
                  onStop={chat.stop}
                  status={chat.status}
                  disabled={settingsLoading || !settings.apiKey}
                  onScan={handleScan}
                  scanState={pageScan.state}
                  pageScanned={pendingPageCtx !== null}
                  fxState={fx.fxState}
                  reducedMotion={fx.reducedMotion}
                  onSpiderSenses={handleSpiderSenses}
                  sensorMode={sensor.mode}
                  sensorPulse={sensor.pulse}
                />
                {!settingsLoading && !settings.apiKey && (
                  <p className="mt-2 text-center text-[11px] text-ink-500">
                    <button
                      className="text-amber-700 underline underline-offset-2 dark:text-amber-400"
                      onClick={() => setSettingsOpen(true)}
                    >
                      Add your API key
                    </button>
                    {' '}to start chatting
                  </p>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'automate' && (
            <motion.div
              key="automate"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.15 }}
              className="h-full"
            >
              {!settingsLoading && !settings.apiKey ? (
                <NoApiKey onOpen={() => setSettingsOpen(true)} />
              ) : (
                <AgentTab
                  events={agent.events}
                  status={agent.status}
                  run={agent.run}
                  stop={agent.stop}
                  answer={agent.answer}
                  reset={agent.reset}
                  prefillTask={automateTask}
                />
              )}
            </motion.div>
          )}

          {activeTab === 'extract' && (
            <motion.div
              key="extract"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.15 }}
              className="h-full"
            >
              {!settingsLoading && !settings.apiKey ? (
                <NoApiKey onOpen={() => setSettingsOpen(true)} />
              ) : (
                <ExtractTab prefill={extractPrefill} />
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <Settings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Shared small components
// ─────────────────────────────────────────────────────────────────────────────

function TabIcon({ tab, active }: { tab: Tab; active: boolean }) {
  const cls = `w-3 h-3 shrink-0 ${active ? 'text-amber-700 dark:text-amber-300' : 'text-ink-400'}`;
  if (tab === 'chat') {
    return (
      <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M2.75 2.75h10.5a.5.5 0 0 1 .5.5v7a.5.5 0 0 1-.5.5H5.5L2.75 13V3.25a.5.5 0 0 1 0 0Z" strokeLinejoin="round" />
      </svg>
    );
  }
  if (tab === 'automate') {
    return (
      <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M5.5 2L5.5 10L7.5 8.5L9 12L10.5 11.5L9 8H11.5L5.5 2Z" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    );
  }
  // extract
  return (
    <svg className={cls} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2.75" y="1.75" width="10.5" height="12.5" rx="1.25" />
      <path d="M5 5.5h6M5 8h6M5 10.5h4" strokeLinecap="round" />
    </svg>
  );
}

function SpiderMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="16" cy="13" rx="4.5" ry="4" fill="currentColor" className="text-ink-900" />
      <ellipse cx="16" cy="21" rx="5.5" ry="5" fill="currentColor" className="text-ink-900" />
      <path d="M12 11.5C9.5 9 5 6.5 3.5 7.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20 11.5C22.5 9 27 6.5 28.5 7.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M11.5 13C8.5 12 4 12 2.5 13.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20.5 13C23.5 12 28 12 29.5 13.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M11 15.5C8 17 4 19.5 3 21.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M21 15.5C24 17 28 19.5 29 21.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 19C9.5 21.5 6 25.5 5 27.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20 19C22.5 21.5 26 25.5 27 27.5" stroke="currentColor" className="text-ink-900" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="14" cy="11.5" r="1" fill="white" opacity="0.9" />
      <circle cx="18" cy="11.5" r="1" fill="white" opacity="0.9" />
    </svg>
  );
}

function LoadingDots() {
  return (
    <span className="flex gap-1.5">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500"
          style={{ animationDelay: `${i * 120}ms` }} />
      ))}
    </span>
  );
}

function NoApiKey({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="flex h-full items-center justify-center px-6">
      <div className="text-center">
        <p className="text-[13px] text-ink-700 dark:text-ink-200">Connect an AI provider first</p>
        <p className="mt-1 text-[11px] text-ink-500">Spider needs an API key to automate tasks.</p>
        <button
          onClick={onOpen}
          className="mt-3 text-[12px] font-medium text-amber-700 underline underline-offset-2 dark:text-amber-400"
        >
          Open settings →
        </button>
      </div>
    </div>
  );
}

function EmptyState({ onSuggestion }: { onSuggestion: (s: string) => void }) {
  const suggestions = [
    'Scan this page for leads',
    'Find contact info on this page',
    'Explain what this page is about',
    'Plan an automation for me',
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.1 }}
      className="flex h-full flex-col items-center justify-center gap-5 px-2 pb-8 pt-4"
    >
      <div className="grid h-14 w-14 place-items-center rounded-2xl
                      bg-gradient-to-br from-amber-300 to-amber-500
                      shadow-[inset_0_1px_0_0_rgba(255,255,255,0.55),0_8px_24px_-8px_rgba(217,135,15,0.6)]">
        <SpiderMark size={30} />
      </div>

      <div className="text-center">
        <h2 className="font-display text-xl font-semibold text-ink-900 dark:text-ink-50">
          What should Spider do?
        </h2>
        <p className="mt-1 text-[13px] text-ink-500">
          Scan this page, find leads, plan automation — all from here.
        </p>
      </div>

      <div className="grid w-full grid-cols-2 gap-2">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => onSuggestion(s)}
            className="glass rounded-xl px-3 py-3 text-left text-[12px] leading-snug
                       text-ink-700 transition-all hover:brightness-105 active:scale-[0.97]
                       dark:text-ink-200"
          >
            {s}
          </button>
        ))}
      </div>

      {/* CH-5.3: About Spider AI pill button */}
      <button
        onClick={() => onSuggestion('about spider')}
        className="mt-1 flex items-center gap-1.5 px-3 py-1.5 rounded-full
                   border border-[var(--spider-border)] cursor-pointer
                   text-[11px] font-medium text-ink-500 dark:text-[rgba(242,231,210,0.45)]
                   hover:border-amber-500/50 hover:text-amber-700 dark:hover:text-amber-400
                   transition-colors"
      >
        <span className="h-1 w-1 rounded-full bg-amber-500/70 shrink-0" />
        About Spider AI
      </button>
    </motion.div>
  );
}

// ── Looping spider — small, elegant, anchored bottom-left of the chat area ───
// Respects prefers-reduced-motion: pauses motion, just shows a static spider.

function DanglingSpider({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 opacity-25 dark:opacity-30 z-0"
         aria-hidden>
      <motion.div
        animate={reducedMotion ? undefined : { y: [0, 5, 0] }}
        transition={reducedMotion ? undefined : { duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
      >
        {/* Silk thread */}
        <div
          className="mx-auto bg-gradient-to-b from-transparent via-amber-500/30 to-amber-500/15"
          style={{ width: '1px', height: '14px' }}
        />
        {/* Tiny spider body */}
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <ellipse cx="8" cy="7" rx="2.2" ry="2" fill="currentColor" className="text-amber-700/80 dark:text-amber-500/70" />
          <ellipse cx="8" cy="10.5" rx="3" ry="2.6" fill="currentColor" className="text-amber-700/80 dark:text-amber-500/70" />
          <path d="M5.5 7C4 5.5 2.5 5 1.8 5.5" stroke="currentColor" className="text-amber-700/60 dark:text-amber-500/55" strokeWidth="0.7" strokeLinecap="round" />
          <path d="M10.5 7C12 5.5 13.5 5 14.2 5.5" stroke="currentColor" className="text-amber-700/60 dark:text-amber-500/55" strokeWidth="0.7" strokeLinecap="round" />
          <path d="M5 8.5C3.5 8.5 2 9 1.5 10" stroke="currentColor" className="text-amber-700/60 dark:text-amber-500/55" strokeWidth="0.7" strokeLinecap="round" />
          <path d="M11 8.5C12.5 8.5 14 9 14.5 10" stroke="currentColor" className="text-amber-700/60 dark:text-amber-500/55" strokeWidth="0.7" strokeLinecap="round" />
          <path d="M5.5 11C4 12 3 13 2.5 13.8" stroke="currentColor" className="text-amber-700/60 dark:text-amber-500/55" strokeWidth="0.7" strokeLinecap="round" />
          <path d="M10.5 11C12 12 13 13 13.5 13.8" stroke="currentColor" className="text-amber-700/60 dark:text-amber-500/55" strokeWidth="0.7" strokeLinecap="round" />
        </svg>
      </motion.div>
    </div>
  );
}
