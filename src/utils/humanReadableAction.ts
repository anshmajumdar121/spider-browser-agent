// src/utils/humanReadableAction.ts
// Maps every possible agent action to a clean human-readable label + icon.
// Replaces the raw JSON fallback that produced ugly dumps like
// evaluate({"expression":"Array.from(document.querySelectorAll...

export interface ReadableAction {
  icon:     string;  // emoji icon for the action type
  label:    string;  // clean human-readable description
  category: 'nav' | 'interact' | 'read' | 'wait' | 'system' | 'script';
}

/**
 * Convert any agent action object into a human-readable label + icon.
 *
 * The object can be in two shapes:
 *   (a) merged:   { tool: 'navigate', url: 'https://...' }
 *   (b) nested:   { tool: 'navigate', params: { url: '...' } }
 *                 { name: 'navigate', arguments: { url: '...' } }
 */
export function humanReadableAction(action: Record<string, unknown>): ReadableAction {
  const tool = String(action.tool ?? action.name ?? action.type ?? '');

  // Params can live at top level (merged) OR nested under params/arguments/input
  const nested = (
    action.params   ??
    action.arguments ??
    action.input
  ) as Record<string, unknown> | undefined;

  // Prefer nested, fall back to the action object itself (merged shape)
  const p: Record<string, unknown> = nested ?? action;

  switch (tool) {
    // ── Navigation ──────────────────────────────────────────────────────────
    case 'navigate':
    case 'browser_navigate': {
      const url = String(p.url ?? p.href ?? '');
      const domain = safeHostname(url);
      return { icon: '🌐', label: `Navigate to ${domain || url.slice(0, 50)}`, category: 'nav' };
    }

    // ── Clicking ────────────────────────────────────────────────────────────
    case 'click_element':
    case 'browser_click': {
      const index = p.index ?? p.element ?? p.selector ?? '';
      const text  = String(p.text ?? p.label ?? p.value ?? '');
      // Prefer visible text label; fall back to plain element number (no brackets)
      return {
        icon:  '👆',
        label: text ? `Click "${text.slice(0, 40)}"` : `Click element ${index}`,
        category: 'interact',
      };
    }

    // ── Typing ──────────────────────────────────────────────────────────────
    case 'type_element':
    case 'browser_type':
    case 'browser_fill_form': {
      const text = String(p.text ?? p.value ?? p.input ?? '');
      // Omit the raw element index — it's a Playwright internal ref, not user-meaningful
      return {
        icon:  '⌨️',
        label: text ? `Type "${text.slice(0, 40)}"` : 'Type text',
        category: 'interact',
      };
    }

    // ── Scrolling ───────────────────────────────────────────────────────────
    case 'scroll':
    case 'browser_scroll': {
      const dir    = String(p.direction ?? 'down');
      const amount = p.amount ? ` ${p.amount}px` : '';
      return { icon: '↕️', label: `Scroll ${dir}${amount}`, category: 'interact' };
    }

    // ── Reading / Snapshotting ───────────────────────────────────────────────
    case 'read_page':
    case 'browser_snapshot':
    case 'dom.snapshot': {
      return { icon: '📋', label: 'Read page', category: 'read' };
    }

    // ── Screenshot ──────────────────────────────────────────────────────────
    case 'browser_screenshot':
    case 'cdpScreenshot': {
      return { icon: '📷', label: 'Take screenshot', category: 'read' };
    }

    // ── Waiting ─────────────────────────────────────────────────────────────
    case 'wait_for':
    case 'waitFor':
    case 'browser_wait_for': {
      const target = String(p.text ?? p.target ?? p.selector ?? p.condition ?? '');
      return { icon: '⏳', label: `Wait for "${target.slice(0, 40)}"`, category: 'wait' };
    }

    // ── Key press ───────────────────────────────────────────────────────────
    case 'press_key':
    case 'browser_press_key': {
      const key = String(p.key ?? p.code ?? '');
      return { icon: '⌨️', label: `Press ${key}`, category: 'interact' };
    }

    // ── Select dropdown ─────────────────────────────────────────────────────
    case 'select_element':
    case 'select':
    case 'browser_select': {
      const value  = String(p.value ?? p.option ?? '');
      const target = String(p.target ?? p.selector ?? '');
      return {
        icon:  '📌',
        label: value ? `Select "${value.slice(0, 30)}"${target ? ` in ${target}` : ''}` : 'Select option',
        category: 'interact',
      };
    }

    // ── Hover ───────────────────────────────────────────────────────────────
    case 'hover':
    case 'browser_hover': {
      const target = String(p.selector ?? p.target ?? p.index ?? '');
      return { icon: '🖱️', label: `Hover over ${target || 'element'}`, category: 'interact' };
    }

    // ── Fill form ───────────────────────────────────────────────────────────
    case 'fill_form': {
      const fields = p.fields as Record<string, string> | undefined;
      const keys = fields ? Object.keys(fields).slice(0, 3).join(', ') : '';
      return { icon: '📝', label: keys ? `Fill fields: ${keys}` : 'Fill form', category: 'interact' };
    }

    // ── JavaScript evaluate ─────────────────────────────────────────────────
    case 'evaluate':
    case 'browser_evaluate': {
      const expr = String(p.expression ?? p.script ?? '');
      return { icon: '⚙️', label: summarizeScript(expr), category: 'script' };
    }

    // ── Get text ────────────────────────────────────────────────────────────
    case 'browser_get_text':
    case 'get_text': {
      const sel = String(p.selector ?? '');
      return { icon: '📝', label: `Read text${sel ? ` from ${sel}` : ''}`, category: 'read' };
    }

    // ── Ask user ─────────────────────────────────────────────────────────────
    case 'ask': {
      const q = String(p.question ?? p.message ?? '');
      return { icon: '❓', label: `Ask: "${q.slice(0, 50)}"`, category: 'system' };
    }

    // ── Finish / done ────────────────────────────────────────────────────────
    case 'finish':
    case 'done': {
      const msg = String(p.summary ?? p.message ?? p.result ?? 'Task completed');
      return { icon: '✅', label: msg.slice(0, 70), category: 'system' };
    }

    // ── Tab info ─────────────────────────────────────────────────────────────
    case 'browser_tab_info': {
      return { icon: '🗂️', label: 'Get tab information', category: 'read' };
    }

    // ── Navigate back ─────────────────────────────────────────────────────────
    case 'navigate_back': {
      return { icon: '⬅️', label: 'Navigate back', category: 'nav' };
    }

    // ── Hover by index ────────────────────────────────────────────────────────
    case 'hover_element': {
      const idx = p.index ?? p.idx ?? '';
      return { icon: '🖱️', label: `Hover element [${idx}]`, category: 'interact' };
    }

    // ── Select by index ───────────────────────────────────────────────────────
    case 'select_option': {
      const opt = String(p.option ?? p.value ?? '');
      const idx = p.index ?? p.idx ?? '';
      return {
        icon: '📌',
        label: opt ? `Select "${opt.slice(0, 30)}"` : `Select option [${idx}]`,
        category: 'interact',
      };
    }

    // ── Network request capture ───────────────────────────────────────────────
    case 'get_network_requests': {
      return { icon: '📡', label: 'Read network API calls', category: 'read' };
    }

    // ── Cookie management ─────────────────────────────────────────────────────
    case 'get_cookies': {
      return { icon: '🍪', label: 'Read page cookies', category: 'read' };
    }
    case 'set_cookies': {
      const count = Array.isArray(p.cookies) ? p.cookies.length : 1;
      return { icon: '🍪', label: `Set ${count} cookie${count !== 1 ? 's' : ''}`, category: 'system' };
    }

    // ── Tab management ────────────────────────────────────────────────────────
    case 'list_tabs': {
      return { icon: '🗂️', label: 'List open tabs', category: 'read' };
    }
    case 'open_tab': {
      const url = String(p.url ?? p.href ?? '');
      const domain = url ? safeHostname(url) || url.slice(0, 40) : 'new tab';
      return { icon: '➕', label: `Open ${domain}`, category: 'nav' };
    }
    case 'switch_tab': {
      const match = String(p.match ?? p.title ?? p.url ?? p.index ?? p.tabId ?? '');
      return { icon: '🔀', label: `Switch to tab${match ? ` "${match.slice(0, 30)}"` : ''}`, category: 'nav' };
    }
    case 'close_tab': {
      return { icon: '✖️', label: 'Close tab', category: 'nav' };
    }

    // ── Schedule ──────────────────────────────────────────────────────────────
    case 'schedule_task': {
      const mins = Number(p.interval_minutes ?? p.minutes ?? 0);
      const taskLabel = String(p.task ?? '').slice(0, 40);
      const freq = mins >= 1440 ? `${Math.round(mins / 1440)}d` :
                   mins >= 60   ? `${Math.round(mins / 60)}h`   :
                   `${mins}m`;
      return { icon: '⏰', label: `Schedule every ${freq}: "${taskLabel}"`, category: 'system' };
    }
    case 'list_schedules': {
      return { icon: '📅', label: 'List scheduled tasks', category: 'read' };
    }
    case 'cancel_schedule': {
      const name = String(p.name ?? '').slice(0, 40);
      return { icon: '🗑️', label: `Cancel schedule "${name}"`, category: 'system' };
    }

    // ── Scroll to element ─────────────────────────────────────────────────
    case 'scroll_to_element': {
      const idx = p.index ?? p.element_index ?? '';
      return { icon: '🎯', label: `Scroll to element [${idx}]`, category: 'interact' };
    }

    // ── Clipboard ─────────────────────────────────────────────────────────
    case 'read_clipboard': {
      return { icon: '📋', label: 'Read clipboard', category: 'read' };
    }

    case 'write_clipboard': {
      const clipText = String(p.text ?? p.content ?? '').slice(0, 40);
      return { icon: '📋', label: `Copy to clipboard: "${clipText}"`, category: 'system' };
    }

    // ── Extract structured data ───────────────────────────────────────────
    case 'extract_data': {
      const tgt = String(p.target ?? 'data');
      const labels: Record<string, string> = {
        tables: 'Extract tables from page',
        lists: 'Extract lists from page',
        links: 'Extract all links',
        headings: 'Extract page headings',
        all: 'Extract structured data',
      };
      return { icon: '📊', label: labels[tgt] ?? 'Extract page data', category: 'read' };
    }

    // ── Edit specific lines in editor ────────────────────────────────────────
    case 'edit_editor_lines': {
      const op = String(p.operation ?? 'replace');
      const startL = p.start_line ?? p.startLine ?? '?';
      const endL   = p.end_line ?? p.endLine ?? startL;
      if (op === 'delete') return { icon: '🗑️', label: `Delete line${startL !== endL ? `s ${startL}–${endL}` : ` ${startL}`}`, category: 'interact' };
      if (op === 'insert') return { icon: '➕', label: `Insert after line ${startL}`, category: 'interact' };
      return { icon: '✏️', label: `Edit line${startL !== endL ? `s ${startL}–${endL}` : ` ${startL}`}`, category: 'interact' };
    }

    case 'replace_editor_content': {
      const preview = String(p.content ?? p.code ?? '').slice(0, 40);
      return {
        icon: '✏️',
        label: `Replace editor content${preview ? `: "${preview}${preview.length < 40 ? '' : '…'}"` : ''}`,
        category: 'interact',
      };
    }

    // ── Read errors / diagnostics ─────────────────────────────────────────────
    case 'read_errors': {
      return { icon: '🔍', label: 'Read errors & diagnostics', category: 'read' };
    }

    // ── Read visible screen text ───────────────────────────────────────────────
    case 'read_screen_text': {
      const sel = String(p.selector ?? '');
      return { icon: '👁️', label: sel ? `Read screen text (${sel})` : 'Read screen text', category: 'read' };
    }

    // ── Fallback: extract any meaningful string from args ─────────────────
    default: {
      // Try to get a meaningful string from params
      const firstString = Object.entries(p)
        .filter(([k, v]) => k !== 'tool' && k !== 'name' && typeof v === 'string' && (v as string).length > 2 && (v as string).length < 120)
        .map(([, v]) => v as string)
        .at(0);

      const label = firstString
        ? `${tool}: ${firstString.slice(0, 55)}`
        : tool ? tool.replace(/_/g, ' ') : 'Unknown action';

      return { icon: '🔧', label, category: 'system' };
    }
  }
}

// ── Category colour for UI dots ───────────────────────────────────────────────

export const CATEGORY_COLOR: Record<ReadableAction['category'], string> = {
  nav:      '#4f98a3',
  interact: '#d4a017',
  read:     '#6daa45',
  wait:     '#bb653b',
  script:   '#a86fdf',
  system:   '#6b6060',
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function safeHostname(url: string): string {
  try { return new URL(url).hostname; } catch { return ''; }
}

function summarizeScript(expr: string): string {
  const e = expr.trim();
  if (e.includes('querySelectorAll') && e.includes('href'))   return 'Extract all links from page';
  if (e.includes('querySelectorAll') && e.includes('text'))   return 'Extract text content from page';
  if (e.includes('querySelectorAll'))                          return 'Query page elements';
  if (e.includes('querySelector') && e.includes('click'))     return 'Script: click element';
  if (e.includes('scrollTo') || e.includes('scrollBy') || e.includes('scrollIntoView'))
    return 'Script: scroll page';
  if (e.includes('innerText') || e.includes('textContent'))   return 'Read page text content';
  if (e.includes('localStorage') || e.includes('sessionStorage')) return 'Access browser storage';
  if (e.includes('document.title'))                           return 'Read page title';
  if (e.includes('location.href') || e.includes('location.assign')) return 'Navigate via script';
  if (e.includes('form') && e.includes('submit'))             return 'Script: submit form';
  if (e.includes('Array.from'))
    return `Script: collect ${e.includes('href') ? 'links' : e.includes('text') ? 'text' : 'elements'}`;
  return `Run script: ${e.replace(/["\n\r\t]/g, ' ').slice(0, 48)}…`;
}
