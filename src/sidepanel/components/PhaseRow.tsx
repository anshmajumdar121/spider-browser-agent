// src/sidepanel/components/PhaseRow.tsx
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { AutomatePhase } from '../../types/automate';

const PHASE_NUM: Record<AutomatePhase['id'], number> = { observe: 1, plan: 2, execute: 3 };

const PhaseIcon = ({ id }: { id: AutomatePhase['id'] }) => {
  if (id === 'observe') return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="3"/><path d="M2 12s3-9 10-9 10 9 10 9-3 9-10 9-10-9-10-9z"/>
    </svg>
  );
  if (id === 'plan') return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/>
      <line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>
    </svg>
  );
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <polygon points="5 3 19 12 5 21 5 3"/>
    </svg>
  );
};

export function PhaseRow({ phase }: { phase: AutomatePhase }) {
  const [open, setOpen] = useState(phase.status === 'active' || phase.status === 'done');

  useEffect(() => {
    if (phase.steps.length > 0 && phase.status !== 'pending') setOpen(true);
  }, [phase.steps.length, phase.status]);

  const colorCls =
    phase.status === 'done'   ? 'text-emerald-500 dark:text-emerald-400' :
    phase.status === 'error'  ? 'text-red-500'                           :
    phase.status === 'active' ? 'text-amber-500 dark:text-amber-400'     :
    'text-ink-400 dark:text-ink-600';

  const StatusBadge = () => {
    if (phase.status === 'done')  return <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-emerald-500"><polyline points="20 6 9 17 4 12"/></svg>;
    if (phase.status === 'error') return <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-red-500"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
    if (phase.status === 'active') return (
      <motion.svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-amber-500" animate={{ rotate: 360 }} transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}>
        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
      </motion.svg>
    );
    return <span className="h-2 w-2 rounded-full border border-ink-300 dark:border-ink-600 inline-block"/>;
  };

  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 py-1.5 px-2 -mx-2 rounded-lg hover:bg-ink-100/50 dark:hover:bg-ink-800/50 transition-colors cursor-pointer"
      >
        <span className="shrink-0 w-4 flex justify-center items-center"><StatusBadge /></span>
        <span className={`${colorCls} shrink-0`}><PhaseIcon id={phase.id} /></span>
        <span className={`text-[11px] font-semibold uppercase tracking-wider ${colorCls}`}>
          Phase {PHASE_NUM[phase.id]} · {phase.label}
        </span>
        {phase.steps.length > 0 && (
          <span className="text-[9px] text-ink-400 ml-auto mr-1">
            {phase.steps.filter((s) => s.status === 'done').length}/{phase.steps.length}
          </span>
        )}
        <svg
          width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
          className="text-ink-400 shrink-0 transition-transform duration-200"
          style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)' }}
        >
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="steps"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="ml-6 mt-0.5 flex flex-col gap-0.5 pb-1 border-l border-[var(--spider-border)] pl-3">
              {phase.steps.map((step) => (
                <div key={step.index} className="flex items-start gap-2">
                  <span className={`mt-0.5 shrink-0 text-[10px] ${
                    step.status === 'done'  ? 'text-emerald-500' :
                    step.status === 'error' ? 'text-red-500'     :
                    'text-amber-500'
                  }`}>
                    {step.status === 'done' ? '✓' : step.status === 'error' ? '✗' : '·'}
                  </span>
                  <span className={`text-[10px] leading-relaxed ${
                    step.status === 'error' ? 'text-red-500 dark:text-red-400' :
                    step.status === 'done'  ? 'text-ink-700 dark:text-ink-300' :
                    'text-ink-400'
                  }`}>
                    {step.action}
                    {step.recoveryNote && (
                      <span className="ml-1 text-amber-600 dark:text-amber-400 italic">⚡ {step.recoveryNote}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
