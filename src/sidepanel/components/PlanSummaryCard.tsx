// src/sidepanel/components/PlanSummaryCard.tsx
// Collapsible card showing the LLM's planned action list.
// Matches the "Plan — N steps" layout with Lucide icons and premium hierarchy.
// Steps show checkmark as they complete; active step is highlighted in amber.

import { useState } from 'react';
import { Network, Check, Circle, ChevronRight } from 'lucide-react';
import { humanReadableAction } from '../../utils/humanReadableAction';
import type { PlanStep } from '../../agent/loop';

interface PlanSummaryCardProps {
  steps:          PlanStep[];   // from the most recent 'plan' AgentEvent
  completedCount: number;       // how many steps have tool_end=ok
  isActive:       boolean;
}

export function PlanSummaryCard({ steps, completedCount, isActive }: PlanSummaryCardProps) {
  // Start expanded so users can see the plan steps as they execute.
  // The card is compact enough that it doesn't crowd the timeline.
  const [collapsed, setCollapsed] = useState(false);

  if (steps.length === 0) return null;

  return (
    <div className={`plan-summary-card ${isActive ? 'plan-summary-card--active' : ''}`}>

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="plan-summary-card__header"
      >
        <Network size={13} className="plan-summary-card__net-icon" />
        <span className="plan-summary-card__title">
          Plan — {steps.length} step{steps.length !== 1 ? 's' : ''}
        </span>
        {isActive && <span className="plan-summary-card__running-dot" />}
        <ChevronRight
          size={12}
          className="plan-summary-card__chevron"
          style={{
            transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)',
            transition: 'transform 200ms ease',
          }}
        />
      </button>

      {/* ── Steps ───────────────────────────────────────────────────────────── */}
      {!collapsed && (
        <div className="plan-summary-card__steps">
          {steps.map((step, i) => {
            const readable  = humanReadableAction({ tool: step.tool, ...step.args });
            const isDone    = i < completedCount;
            const isCurrent = i === completedCount && isActive;

            return (
              <div
                key={i}
                className={`plan-step ${
                  isDone    ? 'plan-step--done'    :
                  isCurrent ? 'plan-step--active'  :
                  'plan-step--pending'
                }`}
              >
                {/* Step status indicator */}
                <span className="plan-step__status-icon">
                  {isDone    ? <Check  size={10} /> :
                   isCurrent ? <span className="plan-step__current-dot" /> :
                   <Circle size={8} />}
                </span>

                <span className="plan-step__label">{readable.label}</span>

                {/* Small amber pulse only on the currently active step */}
                {isCurrent && <span className="plan-step__active-dot" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
