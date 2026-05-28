// sidepanel/components/ChatInput.tsx
// CH-16: FX-aware chat composer.
// Accepts fxState + reducedMotion from useSpiderFx; renders:
//   • SpiderSensePulse  — amber rings around scan icon while scanning (CH-16.1)
//   • RadarSweep        — amber gradient line sweeping composer bottom (CH-16.2)
//   • SignalLockedFlash — green border flash on successful scan (CH-16.3)

import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { GlassButton } from './glass/GlassButton';
import type { StreamStatus } from '../../hooks/useStreamingChat';
import type { ScanState } from '../../hooks/usePageScan';
import type { SpiderFxState } from '../../hooks/useSpiderFx';
import type { SensorMode } from '../../hooks/useSpiderSensor';

interface Props {
  value:           string;
  onChange:        (v: string) => void;
  onSubmit:        () => void;
  onStop:          () => void;
  status:          StreamStatus;
  disabled?:       boolean;
  onScan?:         () => void;
  scanState?:      ScanState;
  pageScanned?:    boolean;
  // CH-16
  fxState?:        SpiderFxState;
  reducedMotion?:  boolean;
  onSpiderSenses?: () => void;
  sensorMode?:     SensorMode;
  sensorPulse?:    boolean;
}

// ── Placeholder microcopy (CH-3) ───────────────────────────────────────────────

function getPlaceholder(
  scanState: ScanState | undefined,
  isStreaming: boolean,
  pageScanned: boolean,
  fxState: SpiderFxState,
): string {
  if (fxState === 'locked')         return 'Signal locked — ask about this page…';
  if (scanState === 'scanning')     return 'Spider Sense tingling…';
  if (isStreaming)                  return 'Tracing the web…';
  if (pageScanned)                  return 'Web sweep complete — ask about this page…';
  return 'Ask Spider AI anything…';
}

// ── CH-16.1: Pulse rings around the scan icon ──────────────────────────────────

function SpiderSensePulse({ active, reduced }: { active: boolean; reduced: boolean }) {
  if (!active || reduced) return null;
  return (
    <>
      {[0, 1].map((i) => (
        <motion.span
          key={i}
          className="absolute inset-0 rounded-full border border-amber-400/55 pointer-events-none"
          style={{ margin: '-5px' }}
          initial={{ scale: 1, opacity: 0.75 }}
          animate={{ scale: 2.8, opacity: 0 }}
          transition={{
            duration: 0.72,
            delay: i * 0.32,
            ease: 'easeOut',
            repeat: Infinity,
            repeatDelay: 0.1,
          }}
        />
      ))}
    </>
  );
}

// ── CH-16.2: Radar sweep across composer bottom ────────────────────────────────

function RadarSweep({ active, reduced }: { active: boolean; reduced: boolean }) {
  if (reduced) return null;
  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="radar"
          className="absolute bottom-0 left-0 h-px w-full pointer-events-none
                     bg-gradient-to-r from-transparent via-amber-400/75 to-transparent"
          initial={{ scaleX: 0, transformOrigin: 'left center', opacity: 1 }}
          animate={{ scaleX: 1, opacity: [1, 1, 0] }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.42, ease: 'easeInOut', times: [0, 0.75, 1] }}
        />
      )}
    </AnimatePresence>
  );
}

// ── CH-16.3: Signal locked flash on composer border ───────────────────────────

function SignalLockedFlash({ active, reduced }: { active: boolean; reduced: boolean }) {
  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="locked"
          className="absolute inset-0 rounded-2xl pointer-events-none border border-emerald-400/70"
          initial={{ opacity: 1 }}
          animate={{ opacity: reduced ? 0.4 : 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.1 : 1.4, ease: 'easeOut' }}
        />
      )}
    </AnimatePresence>
  );
}

// ── Spider Senses ripple: brand-only effect, amber web pulse across composer ─

function SpiderSensesRipple({ active, reduced }: { active: boolean; reduced: boolean }) {
  return (
    <AnimatePresence>
      {active && !reduced && (
        <>
          {[0, 1].map((i) => (
            <motion.div
              key={`senses-${i}`}
              className="absolute inset-0 rounded-2xl pointer-events-none border border-amber-400/60"
              initial={{ scale: 1, opacity: 0.55 }}
              animate={{ scale: 1.06, opacity: 0 }}
              transition={{ duration: 1.1, delay: i * 0.18, ease: 'easeOut' }}
              exit={{ opacity: 0 }}
              style={{ originX: 0.5, originY: 0.5 }}
            />
          ))}
        </>
      )}
      {active && reduced && (
        <motion.div
          key="senses-reduced"
          className="absolute inset-0 rounded-2xl pointer-events-none border border-amber-400/55"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4 }}
        />
      )}
    </AnimatePresence>
  );
}

// ── Spider Senses icon (web + radar) ──────────────────────────────────────────

function SensesIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="12" cy="12" r="2" />
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="2"  x2="12" y2="22" strokeLinecap="round" opacity="0.5" />
      <line x1="2"  y1="12" x2="22" y2="12" strokeLinecap="round" opacity="0.5" />
    </svg>
  );
}

// ── Error flash on composer border ────────────────────────────────────────────

function ErrorFlash({ active, reduced }: { active: boolean; reduced: boolean }) {
  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="error"
          className="absolute inset-0 rounded-2xl pointer-events-none border border-red-400/55"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.1 : 0.9, ease: 'easeOut' }}
        />
      )}
    </AnimatePresence>
  );
}

// ── Icons ──────────────────────────────────────────────────────────────────────

function ScanIcon({ scanning }: { scanning: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.5"
      className={scanning ? 'animate-pulse' : undefined}
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <line x1="12" y1="2"  x2="12" y2="6"  strokeLinecap="round" />
      <line x1="12" y1="18" x2="12" y2="22" strokeLinecap="round" />
      <line x1="2"  y1="12" x2="6"  y2="12" strokeLinecap="round" />
      <line x1="18" y1="12" x2="22" y2="12" strokeLinecap="round" />
    </svg>
  );
}

function DoneIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}


// ── Main component ─────────────────────────────────────────────────────────────

export function ChatInput({
  value, onChange, onSubmit, onStop, status, disabled,
  onScan, scanState = 'idle', pageScanned = false,
  fxState = 'idle', reducedMotion = false,
  onSpiderSenses,
  sensorMode = 'off',
  sensorPulse = false,
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [value]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (status !== 'streaming') onSubmit();
    }
  }

  const isStreaming = status === 'streaming';
  const isScanning  = scanState === 'scanning';
  const isDone      = scanState === 'done';
  const isError     = scanState === 'error';

  const placeholder = getPlaceholder(scanState, isStreaming, pageScanned, fxState);

  // Composer shell border tint — combines transient FX with persistent sensor mode
  const sensorRing =
    sensorPulse                ? 'ring-1 ring-amber-400/60 shadow-[0_0_28px_-4px_rgba(217,135,15,0.55)]' :
    sensorMode === 'active'    ? 'ring-1 ring-amber-400/30 shadow-[0_0_18px_-6px_rgba(217,135,15,0.25)]' :
    sensorMode === 'arming'    ? 'ring-1 ring-amber-400/55 shadow-[0_0_26px_-4px_rgba(217,135,15,0.45)]' : '';
  const fxRing =
    fxState === 'scanning' ? 'ring-1 ring-amber-400/35 shadow-[0_0_18px_-6px_rgba(217,135,15,0.28)]' :
    fxState === 'senses'   ? 'ring-1 ring-amber-400/45 shadow-[0_0_22px_-4px_rgba(217,135,15,0.4)]' :
    fxState === 'locked'   ? 'ring-1 ring-emerald-400/30' :
    fxState === 'error'    ? 'ring-1 ring-red-400/25' : '';
  // Sensor takes precedence when active (persistent); otherwise show transient FX
  const shellGlow = sensorMode !== 'off' ? sensorRing : fxRing;

  const scanBtnCls =
    isDone      ? 'text-emerald-500' :
    isError     ? 'text-red-400'     :
    isScanning  ? 'text-amber-500'   :
    'text-ink-400 hover:text-ink-600 dark:hover:text-[#f2e7d2]';

  return (
    <div
      className={`glass relative flex flex-col rounded-2xl gap-0 transition-shadow duration-200 overflow-hidden ${shellGlow}`}
      style={{ padding: 'clamp(6px, 1.8vw, 12px)' }}
    >

      {/* CH-16.2: Radar sweep */}
      <RadarSweep active={fxState === 'scanning'} reduced={reducedMotion} />

      {/* CH-16.3: Signal locked flash */}
      <SignalLockedFlash active={fxState === 'locked'} reduced={reducedMotion} />

      {/* Spider Senses ripple */}
      <SpiderSensesRipple active={fxState === 'senses'} reduced={reducedMotion} />

      {/* Error flash */}
      <ErrorFlash active={fxState === 'error'} reduced={reducedMotion} />

      {/* Main row: textarea + send/stop */}
      <div className="flex items-end gap-2">
        <textarea
          ref={ref}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled || isStreaming || isScanning}
          placeholder={placeholder}
          className={[
            'flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-relaxed',
            'text-ink-900 placeholder:text-ink-400 dark:text-ink-50 dark:placeholder:text-ink-500',
            'focus:outline-none',
            'max-h-[120px] overflow-y-auto',
          ].join(' ')}
        />

        <AnimatePresence mode="wait">
          {isStreaming ? (
            <motion.div key="stop"
              initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}>
              <GlassButton variant="secondary" size="sm" onClick={onStop}
                aria-label="Stop generation" className="shrink-0 rounded-xl">
                <span className="h-3 w-3 rounded-sm bg-ink-800 dark:bg-ink-100" />
              </GlassButton>
            </motion.div>
          ) : (
            <motion.div key="send"
              initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}>
              <GlassButton variant="primary" size="sm" onClick={onSubmit}
                disabled={!value.trim() || disabled || isScanning}
                aria-label="Send message" className="shrink-0 rounded-xl">
                ↑
              </GlassButton>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Secondary row: scan + senses */}
      {onScan && (
        <div className="flex items-center gap-3 px-2 pb-1 pt-0.5">
          {onScan && (
            <button
              onClick={onScan}
              disabled={isScanning || isStreaming || disabled}
              aria-disabled={isScanning || isStreaming || disabled}
              aria-busy={isScanning}
              aria-label={isScanning ? 'Scanning current page' : 'Scan current page'}
              className={`flex items-center gap-1.5 text-[10px] font-medium transition-colors cursor-pointer
                          disabled:cursor-not-allowed disabled:opacity-40 disabled:pointer-events-none
                          ${scanBtnCls}`}
            >
              {/* CH-16.1: Pulse rings around the scan icon */}
              <span className="relative inline-flex items-center justify-center">
                <SpiderSensePulse active={fxState === 'scanning'} reduced={reducedMotion} />
                <AnimatePresence mode="wait">
                  {isDone ? (
                    <motion.span key="done"
                      initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.6, opacity: 0 }}>
                      <DoneIcon />
                    </motion.span>
                  ) : (
                    <motion.span key="scan"
                      initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.8, opacity: 0 }}>
                      <ScanIcon scanning={isScanning} />
                    </motion.span>
                  )}
                </AnimatePresence>
              </span>
              <span>
                {fxState === 'locked'  ? 'Signal locked' :
                 isScanning            ? 'Sensing…'      :
                 isDone                ? 'Scanned'        :
                 isError               ? 'Scan failed'   : 'Scan page'}
              </span>
            </button>
          )}

          {/* Spider Senses — persistent toggle (off / arming / active) */}
          {onSpiderSenses && (
            <button
              onClick={onSpiderSenses}
              disabled={sensorMode === 'arming'}
              aria-pressed={sensorMode === 'active'}
              aria-label={
                sensorMode === 'active' ? 'Disable Spider Senses' :
                sensorMode === 'arming' ? 'Spider Senses arming' :
                'Enable Spider Senses'
              }
              title={
                sensorMode === 'active' ? 'Spider Senses active — click to disable' :
                sensorMode === 'arming' ? 'Arming…' :
                'Spider Senses — enable sensor mode'
              }
              className={`flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer
                          disabled:cursor-wait
                          ${sensorMode === 'active'
                            ? 'text-amber-500'
                            : sensorMode === 'arming'
                              ? 'text-amber-500/70 animate-pulse'
                              : 'text-ink-400 hover:text-amber-700 dark:hover:text-amber-400'}`}
            >
              <SensesIcon />
              <span className="hidden sm:inline">
                {sensorMode === 'active' ? 'Senses on' : sensorMode === 'arming' ? 'Arming…' : 'Senses'}
              </span>
            </button>
          )}

        </div>
      )}
    </div>
  );
}
