// src/sidepanel/components/SpiderModeTag.tsx
// Auto-detected complexity mode indicator.
//
// SILK — complex tasks: multi-phase planning (SENSE → WEAVE → STRIKE)
// FANG — simple tasks: quick planning (SENSE → STRIKE)
//
// Mode is NEVER user-selectable. Spider detects it from the task text.

import { Layers, Zap } from 'lucide-react';

export type SpiderMode = 'silk' | 'fang';

/**
 * Heuristic complexity detection from task text.
 * Errs toward SILK — better to over-plan than under-plan.
 */
export function detectSpiderMode(task: string): SpiderMode {
  const words = task.split(/\s+/).length;
  const hasConditional   = /\b(if|when|unless|while|whether)\b/i.test(task);
  const hasSequence      = /\b(first|then|next|finally|after that|step\s?\d)\b/i.test(task);
  const hasMultipleUrls  = (task.match(/https?:\/\//g) || []).length > 1;
  const hasMultipleVerbs = (task.match(/\b(find|click|type|scroll|open|navigate|search|fill|submit|download|extract|scrape|compare|check)\b/gi) || []).length > 2;

  if (words > 30 || hasConditional || hasSequence || hasMultipleUrls || hasMultipleVerbs) {
    return 'silk';
  }
  return 'fang';
}

export function SpiderModeTag({ mode }: { mode: SpiderMode }) {
  const isSilk = mode === 'silk';

  return (
    <span className={`spider-mode-tag spider-mode-tag--${mode}`}>
      {isSilk
        ? <Layers size={8} className="spider-mode-tag__icon" />
        : <Zap    size={8} className="spider-mode-tag__icon" />}
      <span className="spider-mode-tag__label">{isSilk ? 'SILK' : 'FANG'}</span>
    </span>
  );
}
