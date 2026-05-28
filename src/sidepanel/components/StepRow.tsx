// src/sidepanel/components/StepRow.tsx
// Universal step row — single unified badge (icon + status) + label + timing.
//
// Design: one 16×16 badge replaces the old bare-icon + separate dot pattern.
// The badge background tints to the category color; the icon inside is
// category-specific. On completion the badge keeps the category color so the
// type of completed action is still legible at a glance.

import { useEffect, useState } from 'react';
import {
  X, Globe, MousePointer2, Keyboard,
  FileText, Clock, Code2, Zap, ArrowUpDown, Clipboard,
  Table2, Wifi, Cookie, Layers,
} from 'lucide-react';
import { humanReadableAction, CATEGORY_COLOR } from '../../utils/humanReadableAction';

interface StepRowProps {
  /** Raw action object OR a pre-formatted string label */
  action:      Record<string, unknown> | string;
  status:      'pending' | 'active' | 'done' | 'error';
  durationMs?: number;
  /** Triggers slide-in animation on mount */
  isNew?:      boolean;
}

// ─── Category → resolved color ───────────────────────────────────────────────

const CATEGORY_HEX: Record<string, string> = {
  nav:      '#4f98a3',  // teal
  interact: '#c9870e',  // amber
  read:     '#5e9e3a',  // green
  wait:     '#a0613a',  // sienna
  script:   '#8a5fcf',  // violet
  system:   '#786a5a',  // warm grey
};

function categoryColor(category: string): string {
  return CATEGORY_HEX[category] ?? '#786a5a';
}

// ─── Tool name → specific icon (more precise than category buckets) ──────────

function ToolIcon({ tool, category, size = 9 }: {
  tool?: string;
  category: string;
  size?: number;
}) {
  switch (tool) {
    // Navigation
    case 'navigate':
    case 'navigate_back':      return <Globe size={size} />;

    // Clicks / interaction
    case 'click_element':
    case 'click':
    case 'hover_element':
    case 'hover':              return <MousePointer2 size={size} />;

    // Typing
    case 'type_element':
    case 'type':
    case 'press_key':
    case 'key':                return <Keyboard size={size} />;

    // Reading / snapshots
    case 'read_page':          return <FileText size={size} />;

    // Waiting
    case 'wait_for':
    case 'waitFor':            return <Clock size={size} />;

    // Scroll
    case 'scroll':
    case 'scroll_to_element':  return <ArrowUpDown size={size} />;

    // Script / evaluate
    case 'evaluate':           return <Code2 size={size} />;

    // Extract
    case 'extract_data':       return <Table2 size={size} />;

    // Clipboard
    case 'read_clipboard':
    case 'write_clipboard':    return <Clipboard size={size} />;

    // Network
    case 'get_network_requests': return <Wifi size={size} />;

    // Cookies
    case 'get_cookies':
    case 'set_cookies':        return <Cookie size={size} />;

    // Tabs
    case 'list_tabs':
    case 'open_tab':
    case 'switch_tab':
    case 'close_tab':          return <Layers size={size} />;

    // Category fallback
    default: {
      switch (category) {
        case 'nav':      return <Globe size={size} />;
        case 'interact': return <MousePointer2 size={size} />;
        case 'read':     return <FileText size={size} />;
        case 'wait':     return <Clock size={size} />;
        case 'script':   return <Code2 size={size} />;
        default:         return <Zap size={size} />;
      }
    }
  }
}

// ─── Unified badge ────────────────────────────────────────────────────────────
// Single element: tinted background + icon. No separate dot.
// The action icon is ALWAYS the category icon — it never switches to a checkmark.
// Done state = same icon at 55% opacity. This preserves what each step DID.

function StepBadge({
  tool,
  category,
  status,
}: {
  tool?:     string;
  category:  string;
  status:    'pending' | 'active' | 'done' | 'error';
}) {
  const base  = status === 'error'  ? '#dd6974' : categoryColor(category);
  const color = status === 'active' ? '#c9870e' : base;

  // Background alpha — done is lighter than active, heavier than pending
  const bgAlpha = status === 'done'    ? '14'   // 8% — faint tint
                : status === 'active'  ? '22'   // 13%
                : status === 'error'   ? '1e'   // 12%
                : '10';                          // 6% — ghost

  const bg = color + bgAlpha;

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
        backgroundColor: bg,
        flexShrink:      0,
        color:           color,
        transition:      'background-color 200ms ease, color 200ms ease',
      }}
    >
      <span style={{ opacity: iconOpacity, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {status === 'error'
          ? <X size={9} />
          : <ToolIcon tool={tool} category={category} size={9} />}
      </span>
    </span>
  );
}

// ─── Timing formatter ─────────────────────────────────────────────────────────

function formatDuration(ms: number): string {
  if (ms >= 10000) return `${(ms / 1000).toFixed(0)}s`;
  if (ms >= 1000)  return `${(ms / 1000).toFixed(1)}s`;
  return `${ms}ms`;
}

function timingColor(ms: number, status: string): string {
  if (status !== 'done') return 'rgba(120, 104, 80, 0.40)';
  if (ms > 5000)  return '#b07a2a';   // amber — slow
  if (ms > 1000)  return 'rgba(120, 104, 80, 0.55)';
  return 'rgba(120, 104, 80, 0.35)';  // fast — barely visible
}

// ─── Label-prefix fallback for string actions ─────────────────────────────────

function labelToCategory(s: string): string {
  const l = s.toLowerCase();
  if (l.startsWith('navigate') || l.startsWith('go to'))                    return 'nav';
  if (l.startsWith('click') || l.startsWith('hover') || l.startsWith('type') ||
      l.startsWith('fill') || l.startsWith('select') || l.startsWith('press') ||
      l.startsWith('scroll'))                                                return 'interact';
  if (l.startsWith('read') || l.startsWith('take screenshot') ||
      l.startsWith('get text') || l.startsWith('extract'))                  return 'read';
  if (l.startsWith('wait'))                                                  return 'wait';
  if (l.startsWith('run script') || l.startsWith('script'))                 return 'script';
  return 'system';
}

// ─── StepRow ──────────────────────────────────────────────────────────────────

export function StepRow({ action, status, durationMs, isNew = false }: StepRowProps) {
  const [visible, setVisible] = useState(!isNew);

  useEffect(() => {
    if (!isNew) return;
    const t = setTimeout(() => setVisible(true), 30);
    return () => clearTimeout(t);
  }, [isNew]);

  const readable =
    typeof action === 'string'
      ? { icon: '', label: action, category: labelToCategory(action) }
      : humanReadableAction(action);

  // Extract tool name for specific icon lookup
  const toolName =
    typeof action === 'string'
      ? undefined
      : String(action.tool ?? action.name ?? action.type ?? '');

  const labelColor =
    status === 'done'    ? 'rgba(90, 86, 72, 0.50)'  :
    status === 'active'  ? '#c9870e'                   :
    status === 'error'   ? '#dd6974'                   :
    /* pending */          'rgba(138, 128, 112, 0.40)';

  return (
    <div
      className={`step-row step-row--${status} step-row--${readable.category}${isNew ? ' step-row--new' : ''}`}
      style={{
        opacity:    visible ? 1 : 0,
        transform:  visible ? 'translateX(0)' : 'translateX(-8px)',
        transition: 'opacity 200ms ease, transform 200ms ease',
      }}
    >
      {/* Single unified badge — icon + status in one element */}
      <StepBadge tool={toolName} category={readable.category} status={status} />

      <span className="step-row__label" style={{ color: labelColor }}>
        {readable.label}
      </span>

      {durationMs !== undefined && (
        <span
          className="step-row__timing"
          style={{ color: timingColor(durationMs, status) }}
        >
          {formatDuration(durationMs)}
        </span>
      )}
    </div>
  );
}

// Re-export for any sibling that imports from here
export { Keyboard };
// Expose CATEGORY_COLOR so callers can reference it
export { CATEGORY_COLOR };
