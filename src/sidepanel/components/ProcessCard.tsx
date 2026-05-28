// src/sidepanel/components/ProcessCard.tsx
// Premium phase breakdown — strong visual hierarchy, Lucide icons, single pulse animation.
// Active phase is the "main character". Done phases step back. Pending phases whisper.

import { useEffect, useRef, useState } from 'react';
import {
  Check, X, Globe, MousePointer2, Keyboard,
  ChevronsUpDown, FileText, Camera, Clock, Code2,
  Zap, HelpCircle, ChevronRight,
} from 'lucide-react';
import type { AutomatePhase } from '../../types/automate';

// ─── Action label → Lucide icon ───────────────────────────────────────────────
// Maps humanReadableAction().label prefixes to the correct Lucide icon.

function ActionIcon({ label, size = 10 }: { label: string; size?: number }) {
  const l = label.toLowerCase();
  if (l.startsWith('navigate') || l.startsWith('go to'))
    return <Globe size={size} />;
  if (l.startsWith('click') || l.startsWith('hover') || l.startsWith('select'))
    return <MousePointer2 size={size} />;
  if (l.startsWith('type') || l.startsWith('fill') || l.startsWith('press'))
    return <Keyboard size={size} />;
  if (l.startsWith('scroll'))
    return <ChevronsUpDown size={size} />;
  if (l.startsWith('read') || l.startsWith('get text'))
    return <FileText size={size} />;
  if (l.startsWith('take screenshot'))
    return <Camera size={size} />;
  if (l.startsWith('wait'))
    return <Clock size={size} />;
  if (l.startsWith('run script') || l.startsWith('script') || l.startsWith('extract'))
    return <Code2 size={size} />;
  if (l.startsWith('ask'))
    return <HelpCircle size={size} />;
  return <Zap size={size} />;
}

// ─── ProcessCard ───────────────────────────────────────────────────────────────

export function ProcessCard({ phases }: { phases: AutomatePhase[] }) {
  const allPending = phases.every((p) => p.status === 'pending');

  return (
    <div className="process-card">
      {allPending ? (
        <div className="anim-phase anim-phase--active" style={{ animationDelay: '0ms' }}>
          <div className="anim-phase__header">
            <span className="anim-phase__num">—</span>
            <span className="anim-phase__label">Starting</span>
            <span className="anim-phase__status-icon">
              <span className="anim-phase__pulse-dot" />
            </span>
          </div>
          <div className="anim-phase__waiting">Connecting to page</div>
        </div>
      ) : (
        phases.map((phase, i) => (
          <AnimatedPhase key={phase.id} phase={phase} index={i} />
        ))
      )}
    </div>
  );
}

// ─── AnimatedPhase ─────────────────────────────────────────────────────────────

function AnimatedPhase({ phase, index }: { phase: AutomatePhase; index: number }) {
  // Client-side done override: if all steps have completed, treat the phase as
  // visually done even if the runner hasn't yet flipped phase.status to 'done'.
  const allStepsDone =
    phase.steps.length > 0 && phase.steps.every((s) => s.status === 'done');

  const effectiveStatus =
    phase.status === 'active' && allStepsDone ? 'done' : phase.status;

  const isActive  = effectiveStatus === 'active';
  const isDone    = effectiveStatus === 'done';
  const isError   = effectiveStatus === 'error';
  const isPending = effectiveStatus === 'pending';
  const stepsRef  = useRef<HTMLDivElement>(null);

  // Auto-scroll to newest step
  useEffect(() => {
    if (stepsRef.current) stepsRef.current.scrollTop = stepsRef.current.scrollHeight;
  }, [phase.steps.length]);

  const statusClass =
    isActive  ? 'anim-phase--active'  :
    isDone    ? 'anim-phase--done'    :
    isError   ? 'anim-phase--error'   :
    'anim-phase--pending';

  // Human-readable phase labels (OBSERVE → Observe)
  const phaseLabel =
    phase.label === 'OBSERVE' ? 'Observe' :
    phase.label === 'PLAN'    ? 'Plan'    :
    phase.label === 'EXECUTE' ? 'Execute' :
    phase.label;

  return (
    <div
      className={`anim-phase ${statusClass}`}
      style={{ animationDelay: `${index * 70}ms` }}
    >
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="anim-phase__header">
        <span className="anim-phase__num">{index + 1}</span>
        <span className="anim-phase__label">{phaseLabel}</span>

        {phase.steps.length > 0 && (
          <span className="anim-phase__step-count">
            {phase.steps.filter((s) => s.status === 'done').length}/{phase.steps.length}
          </span>
        )}

        <span className="anim-phase__status-icon">
          {isDone    && <Check       size={12} className="icon-phase-done"    />}
          {isError   && <X           size={12} className="icon-phase-error"   />}
          {isActive  && <span className="anim-phase__pulse-dot" />}
          {isPending && <ChevronRight size={11} className="icon-phase-pending" />}
        </span>
      </div>

      {/* ── Steps ──────────────────────────────────────────────────────────── */}
      {(isActive || isDone || isError) && phase.steps.length > 0 && (
        <div className="anim-phase__steps" ref={stepsRef}>
          {phase.steps.map((step, i) => (
            <AnimatedStep
              key={i}
              action={step.action}
              status={step.status}
              recoveryNote={step.recoveryNote}
              isLast={i === phase.steps.length - 1 && isActive}
            />
          ))}
        </div>
      )}

      {/* Active phase but no steps yet */}
      {isActive && phase.steps.length === 0 && (
        <div className="anim-phase__waiting">Working…</div>
      )}
    </div>
  );
}

// ─── AnimatedStep ──────────────────────────────────────────────────────────────

function AnimatedStep({
  action,
  status,
  recoveryNote,
  isLast,
}: {
  action:        string;
  status:        string;
  recoveryNote?: string;
  isLast:        boolean;
}) {
  const [visible, setVisible] = useState(false);

  // 30ms delay gives React time to mount before flipping opacity → slide-in
  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 30);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className={`anim-step ${visible ? 'anim-step--visible' : ''} anim-step--${status}`}>

      {/* Status / action icon — the only visual differentiation per step */}
      <span className="anim-step__icon">
        {status === 'done'  && <Check size={10} />}
        {status === 'error' && <X     size={10} />}
        {status !== 'done' && status !== 'error' && (
          isLast
            ? <span className="anim-step__active-mark" />
            : <ActionIcon label={action} size={10} />
        )}
      </span>

      <span className="anim-step__text">{action}</span>

      {recoveryNote && (
        <span className="anim-step__recovery">⚡ {recoveryNote}</span>
      )}
    </div>
  );
}
