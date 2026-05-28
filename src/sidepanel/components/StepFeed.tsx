// src/sidepanel/components/StepFeed.tsx
// Flat step feed with spider-themed phase dividers and per-step timing.
//
// Replaces the old ProcessCard phase-breakdown.
// Phases become thin section dividers: ── SENSE ── / ── WEAVE ── / ── STRIKE ──
// Steps render as individual rows: [icon] [label] .................. [timing]
//
// Matches the reference screenshot's technical, editorial aesthetic.

import { useEffect, useRef, useState } from 'react';
import {
  X, Globe, MousePointer2, Keyboard,
  ChevronsUpDown, FileText, Camera, Clock, Code2,
  Zap, HelpCircle, Check,
} from 'lucide-react';
import type { AutomatePhase, AutomateStep } from '../../types/automate';

// ─── Category color map (matches StepRow.tsx) ────────────────────────────────

const CATEGORY_HEX: Record<string, string> = {
  nav:      '#4f98a3',
  interact: '#c9870e',
  read:     '#5e9e3a',
  wait:     '#a0613a',
  script:   '#8a5fcf',
  system:   '#786a5a',
};

function labelToCategory(label: string): string {
  const l = label.toLowerCase();
  if (l.startsWith('navigate') || l.startsWith('go to'))                    return 'nav';
  if (l.startsWith('screenshot') || l.startsWith('take screenshot'))        return 'read';
  if (l.startsWith('click') || l.startsWith('hover') || l.startsWith('select') ||
      l.startsWith('type') || l.startsWith('fill') || l.startsWith('press') ||
      l.startsWith('scroll'))                                                return 'interact';
  if (l.startsWith('read') || l.startsWith('get text') || l.startsWith('extract')) return 'read';
  if (l.startsWith('wait'))                                                  return 'wait';
  if (l.startsWith('run script') || l.startsWith('script'))                 return 'script';
  return 'system';
}

// ─── Action label → Lucide icon ──────────────────────────────────────────────
// Used for ALL states (pending, active, done, error).
// Done state keeps the same action icon — just at reduced opacity.
// This preserves what each step DID, rather than replacing it with a generic ✓.

function ActionIconInner({ label, size = 9 }: { label: string; size?: number }) {
  const l = label.toLowerCase();
  if (l.startsWith('navigate') || l.startsWith('go to'))     return <Globe size={size} />;
  if (l.startsWith('click') || l.startsWith('hover') || l.startsWith('select'))
                                                              return <MousePointer2 size={size} />;
  if (l.startsWith('type') || l.startsWith('fill') || l.startsWith('press'))
                                                              return <Keyboard size={size} />;
  if (l.startsWith('scroll'))                                return <ChevronsUpDown size={size} />;
  if (l.startsWith('read') || l.startsWith('get text'))      return <FileText size={size} />;
  if (l.startsWith('screenshot') || l.startsWith('take'))    return <Camera size={size} />;
  if (l.startsWith('wait'))                                   return <Clock size={size} />;
  if (l.startsWith('run script') || l.startsWith('extract')) return <Code2 size={size} />;
  if (l.startsWith('ask'))                                    return <HelpCircle size={size} />;
  return <Zap size={size} />;
}

// ─── Unified step badge ───────────────────────────────────────────────────────
// The action icon is ALWAYS the category icon — it never switches to a checkmark.
// Done state = same icon, just at 55% opacity + lighter background.
// This keeps step identity visible even after completion.

function StepBadge({ label, status }: { label: string; status: string }) {
  const category = labelToCategory(label);
  const base  = status === 'error' ? '#dd6974' : (CATEGORY_HEX[category] ?? '#786a5a');
  const color = base;

  // Background alpha — done is lighter than active, heavier than pending
  const bgAlpha =
    status === 'done'   ? '14' :  // 8% — faint tint
    status === 'error'  ? '1e' :  // 12%
    status === 'active' ? '22' :  // 13%
    '0c';                          // 5% — ghost

  // Icon opacity — done is visibly faded but still readable
  const iconOpacity =
    status === 'done'    ? 0.55 :
    status === 'pending' ? 0.30 :
    1;

  return (
    <span
      aria-hidden="true"
      style={{
        display:         'flex',
        alignItems:      'center',
        justifyContent:  'center',
        width:           16,
        height:          16,
        borderRadius:    4,
        backgroundColor: color + bgAlpha,
        flexShrink:      0,
        color,
        transition:      'background-color 200ms ease, opacity 200ms ease',
      }}
    >
      <span style={{ opacity: iconOpacity, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {status === 'error'
          ? <X size={9} />
          : <ActionIconInner label={label} size={9} />}
      </span>
    </span>
  );
}

// ─── Phase → spider name ──────────────────────────────────────────────────────

const SPIDER_PHASE_NAME: Record<string, string> = {
  observe: 'SENSE',
  plan:    'WEAVE',
  execute: 'STRIKE',
};

// ─── Timing computation ───────────────────────────────────────────────────────

interface StepWithTiming extends AutomateStep {
  durationMs?: number;
}

function computeTimings(steps: AutomateStep[], phaseEndedAt?: number): StepWithTiming[] {
  return steps.map((step, i) => {
    let durationMs: number | undefined;
    if (step.status === 'done' || step.status === 'error') {
      if (i < steps.length - 1) {
        durationMs = steps[i + 1].ts - step.ts;
      } else if (phaseEndedAt) {
        durationMs = phaseEndedAt - step.ts;
      }
    }
    return { ...step, durationMs };
  });
}

function formatTiming(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

// ─── StepFeed ─────────────────────────────────────────────────────────────────

interface StepFeedProps {
  phases:   AutomatePhase[];
  isActive: boolean;
}

export function StepFeed({ phases, isActive }: StepFeedProps) {
  const feedRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to newest step
  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [phases.map((p) => p.steps.length).join(',')]);

  // Only render phases that are active/done/error (not pending)
  const visible = phases.filter(
    (p) => p.status !== 'pending' || p.steps.length > 0,
  );

  if (visible.length === 0 && isActive) {
    return (
      <div className="step-feed">
        <div className="step-feed__waiting">
          <span className="step-feed__waiting-dot" />
          Initializing…
        </div>
      </div>
    );
  }

  if (visible.length === 0) return null;

  return (
    <div className="step-feed" ref={feedRef}>
      {visible.map((phase) => {
        const name = SPIDER_PHASE_NAME[phase.id] || phase.label;
        const steps = computeTimings(phase.steps, phase.endedAt);
        const allDone =
          phase.steps.length > 0 &&
          phase.steps.every((s) => s.status === 'done');
        const effectiveStatus =
          phase.status === 'active' && allDone ? 'done' : phase.status;

        return (
          <div key={phase.id} className="step-feed__phase">
            {/* ── Phase divider ─────────────────────────────────────────── */}
            <div
              className={`step-feed__divider step-feed__divider--${effectiveStatus}`}
            >
              <span className="step-feed__divider-line" />
              <span className="step-feed__divider-name">{name}</span>
              {effectiveStatus === 'done' && (
                <Check size={9} className="step-feed__divider-check" />
              )}
              {effectiveStatus === 'active' && (
                <span className="step-feed__divider-pulse" />
              )}
              {effectiveStatus === 'error' && (
                <X size={9} className="step-feed__divider-error" />
              )}
              <span className="step-feed__divider-line" />
            </div>

            {/* ── Steps ─────────────────────────────────────────────────── */}
            {steps.map((step, i) => (
              <FeedRow
                key={i}
                step={step}
                isLast={
                  i === steps.length - 1 && effectiveStatus === 'active'
                }
              />
            ))}

            {/* Active with no steps yet */}
            {effectiveStatus === 'active' && phase.steps.length === 0 && (
              <div className="step-feed__waiting">
                <span className="step-feed__waiting-dot" />
                Working…
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── FeedRow ──────────────────────────────────────────────────────────────────

function FeedRow({
  step,
  isLast,
}: {
  step: StepWithTiming;
  isLast: boolean;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 30);
    return () => clearTimeout(t);
  }, []);

  const isDone  = step.status === 'done';
  const isError = step.status === 'error';

  // For active-but-not-last steps show category icon; for the last active step show pulse mark
  const effectiveStatus = isLast ? 'active' : step.status;

  const labelColor =
    isDone    ? 'rgba(90, 86, 72, 0.50)'  :
    isError   ? '#dd6974'                   :
    isLast    ? '#c9870e'                   :
    'rgba(138, 128, 112, 0.75)';

  const timingColor =
    step.durationMs === undefined ? '' :
    step.durationMs > 5000 ? '#b07a2a' :
    step.durationMs > 1000 ? 'rgba(120,104,80,0.55)' :
    'rgba(120,104,80,0.35)';

  return (
    <div
      className={`feed-row ${visible ? 'feed-row--visible' : ''} feed-row--${step.status}`}
    >
      {/* Unified badge — replaces separate icon + dot */}
      {isLast ? (
        // Active last step: amber pulse mark instead of badge
        <span className="feed-row__active-badge">
          <span className="feed-row__active-mark" />
        </span>
      ) : (
        <StepBadge label={step.action} status={effectiveStatus} />
      )}

      {/* Label */}
      <span className="feed-row__label" style={{ color: labelColor }}>
        {step.action}
      </span>

      {/* Trust indicators — inline, minimal */}
      {step.riskTier === 'high' && (
        <span title="High-risk action" style={{ fontSize: 9, color: '#c9870e', flexShrink: 0, lineHeight: 1 }}>⚠</span>
      )}
      {step.verification === 'verified' && (
        <span title="Outcome verified" style={{ fontSize: 9, color: '#5e9e3a', flexShrink: 0, lineHeight: 1 }}>✓</span>
      )}
      {step.verification === 'uncertain' && (
        <span title="Outcome uncertain" style={{ fontSize: 9, color: '#c9870e', flexShrink: 0, lineHeight: 1 }}>?</span>
      )}

      {/* Timing */}
      {step.durationMs !== undefined && (
        <span className="feed-row__timing" style={{ color: timingColor }}>
          {formatTiming(step.durationMs)}
        </span>
      )}

      {/* Evidence note — shown on failed steps */}
      {step.evidenceNote && step.status === 'error' && (
        <span className="feed-row__recovery" style={{ color: 'rgba(221,105,116,0.75)' }}>{step.evidenceNote}</span>
      )}

      {/* Recovery note */}
      {step.recoveryNote && (
        <span className="feed-row__recovery">{step.recoveryNote}</span>
      )}
    </div>
  );
}
