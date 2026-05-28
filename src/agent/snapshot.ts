// agent/snapshot.ts
// Formats a CDP page snapshot into a compact, indexed list the LLM can act on.
//
// The new format mirrors browser-use:
//   [1] input[email]  "Email"                  (typeable)
//   [2] input[password] "Password"             (typeable)
//   [3] button       "Sign in"                 (clickable)
//
// The LLM then calls:
//   {"tool":"type_element",  "index": 1, "text": "x@y.com"}
//   {"tool":"click_element", "index": 3}
//
// Click-by-index is far more reliable than fuzzy text matching because the LLM
// picks an EXACT element from the list it just saw.

import { routeTool } from './toolRouter';

export interface FormattedSnapshot {
  text: string;
}

interface IndexedEntry {
  idx:  number;
  type: string;
  text: string;
  role: 'clickable' | 'typeable' | 'selectable' | 'tab' | 'tab-active';
  pos?: string;        // screen location: "top-left", "mid-center", "bot-right", etc.
  container?: string;  // "main" | "modal" | "sidebar" | "dropdown"
}

export async function getPageSnapshot(tabId: number): Promise<FormattedSnapshot> {
  const res = await routeTool('read_page', { mode: 'full' }, tabId);

  if (!res.ok || !res.result) {
    return { text: `[Could not read page: ${res.error ?? 'unknown error'}]` };
  }

  try {
    const snap = JSON.parse(res.result) as {
      url?: string;
      title?: string;
      interactive?: IndexedEntry[];
      mainText?: string;
    };

    const lines: string[] = [
      `URL: ${snap.url ?? 'unknown'}`,
      `Title: ${snap.title ?? 'unknown'}`,
      '',
    ];

    const items = snap.interactive ?? [];

    if (items.length) {
      const typeables   = items.filter((e) => e.role === 'typeable');
      const selectables = items.filter((e) => e.role === 'selectable');
      const clickables  = items.filter((e) => e.role === 'clickable');
      const activeTabs  = items.filter((e) => e.role === 'tab-active');
      const inactiveTabs = items.filter((e) => e.role === 'tab');
      const allTabs     = [...activeTabs, ...inactiveTabs];

      lines.push('INTERACTIVE ELEMENTS — call by index, NOT by text:');
      lines.push('  Format: [idx] type "label" [pos]   where pos = screen location (top/mid/bot + left/center/right)');
      lines.push('  IMPORTANT: After any scroll, element positions and indices change. Always call read_page after scrolling.');
      lines.push('');

      // ── Tabs section — always first so the LLM sees tab context immediately
      // Helper: format a context tag for the LLM — position + container when non-main.
      // e.g. "[bot-right]", "[top-center, modal]", "[mid-left, sidebar]"
      // This tells the agent WHERE the element is AND what context it's in.
      const posTag = (e: IndexedEntry): string => {
        const parts: string[] = [];
        if (e.pos) parts.push(e.pos);
        if (e.container && e.container !== 'main') parts.push(e.container);
        return parts.length ? ` [${parts.join(', ')}]` : '';
      };

      if (allTabs.length > 0) {
        lines.push('IN-PAGE TABS — use click_element to switch tabs:');
        lines.push('  ★ = currently active/selected tab  |  [pos] = screen location');
        activeTabs.forEach((e) => {
          lines.push(`  [${e.idx}] ${e.type.padEnd(18)} "${e.text}"${posTag(e)} ★ (active)`);
        });
        inactiveTabs.forEach((e) => {
          lines.push(`  [${e.idx}] ${e.type.padEnd(18)} "${e.text}"${posTag(e)}`);
        });
        lines.push(`  NOTE: Only the active tab's content is visible. Click an inactive tab first, then read_page again.`);
        lines.push('');
      }

      if (typeables.length) {
        lines.push('Typeable fields (use type_element):');
        typeables.slice(0, 20).forEach((e) => {
          lines.push(`  [${e.idx}] ${e.type.padEnd(18)} "${e.text}"${posTag(e)}`);
        });
        lines.push('');
      }

      if (selectables.length) {
        lines.push('Dropdowns (use select_option with index on tool-calling path, or select by target on legacy path):');
        selectables.slice(0, 10).forEach((e) => {
          lines.push(`  [${e.idx}] ${e.type.padEnd(18)} "${e.text}"${posTag(e)}`);
        });
        lines.push('');
      }

      if (clickables.length) {
        lines.push('Clickable (use click_element):');
        clickables.slice(0, 50).forEach((e) => {
          lines.push(`  [${e.idx}] ${e.type.padEnd(18)} "${e.text}"${posTag(e)}`);
        });
        lines.push('');
      }
    }

    if (snap.mainText) {
      lines.push('Page content:');
      lines.push(snap.mainText.slice(0, 3500));
    }

    return { text: lines.join('\n') };
  } catch {
    return { text: res.result.slice(0, 2000) };
  }
}
