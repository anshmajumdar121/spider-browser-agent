// agent/toolRouter.ts
// Dispatches agent tool calls.
//
// Execution order:
//   1. CDP via chrome.debugger (Playwright-MCP-compatible; reliable on all pages)
//   2. Content script fallback (for tools not yet in CDP layer, or if CDP unavailable)
//
// The CDP path uses the same low-level Chrome DevTools Protocol that
// Playwright and Puppeteer use under the hood, so it works on pages where
// ordinary content-script injection fails (React apps, shadow DOM, etc.).

import { getSessionBridge } from './cdpBridge';
import { scheduleStore } from '../utils/scheduleStore';

// Module-level constants — allocated once, not on every tool call
const EXTRACT_DATA_TARGETS = new Set(['tables', 'lists', 'links', 'headings', 'all']);
import {
  cdpClick,
  cdpType,
  cdpFillForm,
  cdpScroll,
  cdpSnapshot,
  cdpWaitFor,
  cdpEvaluate,
  cdpPressKey,
  cdpHover,
  cdpSelect,
  cdpClickByIndex,
  cdpTypeByIndex,
  cdpGetNetworkRequests,
  cdpGetCookies,
  cdpSetCookies,
  cdpScrollToElement,
  cdpReadClipboard,
  cdpWriteClipboard,
  cdpExtractData,
  cdpReplaceEditorContent,
  cdpReadErrors,
  cdpReadScreenText,
  cdpEditEditorLines,
  cdpWaitForElement,
  getElementRegistry,
} from './cdpAutomator';

export interface ToolResult {
  ok: boolean;
  result?: string;
  error?: string;
}

// ── Content-script helpers (fallback) ────────────────────────────────────────

async function getContentScriptPath(): Promise<string | null> {
  try {
    const manifest = chrome.runtime.getManifest() as {
      content_scripts?: Array<{ js?: string[] }>;
    };
    return manifest.content_scripts?.[0]?.js?.[0] ?? null;
  } catch {
    return null;
  }
}

async function waitForTabComplete(tabId: number, timeout = 8000): Promise<void> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.status === 'complete') return;

  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeout);
    function listener(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function sendToTab(
  tabId: number,
  action: Record<string, unknown>,
): Promise<ToolResult> {
  // Attempt 1: direct message (already-injected content script)
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      source: 'spider-background',
      action,
    }) as ToolResult | null;
    if (response) return response;
  } catch { /* fall through to injection */ }

  // Attempt 2: inject + retry (up to 2 times with increasing delay)
  const scriptPath = await getContentScriptPath();
  if (!scriptPath) {
    return { ok: false, error: 'Content script path not found in manifest.' };
  }

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await waitForTabComplete(tabId, 5000);
      await chrome.scripting.executeScript({ target: { tabId }, files: [scriptPath] });
      await new Promise<void>((r) => setTimeout(r, attempt === 1 ? 800 : 1500));

      const response = await chrome.tabs.sendMessage(tabId, {
        source: 'spider-background',
        action,
      }) as ToolResult | null;
      if (response) return response;
    } catch (err) {
      if (attempt === 2) {
        return {
          ok: false,
          error: `Cannot reach content script after ${attempt} attempts: ${
            err instanceof Error ? err.message : String(err)
          }`,
        };
      }
      await new Promise<void>((r) => setTimeout(r, 500));
    }
  }

  return { ok: false, error: 'Content script unreachable. Try reloading the page.' };
}

// ── Public tool dispatch ──────────────────────────────────────────────────────

export async function routeTool(
  tool: string,
  args: Record<string, unknown>,
  tabId: number,
): Promise<ToolResult> {
  // Normalise common LLM arg name variations
  const target = (args.target ?? args.selector ?? args.element ?? args.field) as
    | string
    | undefined;
  const text = (args.text ?? args.value ?? args.content ?? args.input) as
    | string
    | undefined;
  const url = (args.url ?? args.href ?? args.link) as string | undefined;

  // Get active CDP bridge (set by loop.ts at task start)
  const bridge = getSessionBridge();
  const hasCdp = bridge?.attached ?? false;

  switch (tool) {
    // ── Navigate — always runs in the background ──────────────────────────────
    // Content script or CDP Page.navigate would both die when the page unloads.
    // chrome.tabs.update is the only safe approach in MV3.
    case 'navigate': {
      if (!url) return { ok: false, error: 'navigate requires a url argument' };
      try {
        await chrome.tabs.update(tabId, { url });
        return { ok: true, result: `Navigating to ${url}` };
      } catch (err) {
        return {
          ok: false,
          error: `Navigate failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // ── Click ─────────────────────────────────────────────────────────────────
    case 'click': {
      if (!target) return { ok: false, error: 'click requires a target argument' };
      if (hasCdp) {
        const res = await cdpClick(bridge!, target);
        if (res.ok) return res;
        // CDP failed → fall through to content script
        console.warn(`[Spider] CDP click failed ("${target}"): ${res.error} — trying content script`);
      }
      return sendToTab(tabId, { type: 'click', target });
    }

    // ── Type ──────────────────────────────────────────────────────────────────
    case 'type': {
      if (!target) return { ok: false, error: 'type requires a target argument' };
      if (text === undefined) return { ok: false, error: 'type requires a text argument' };
      if (hasCdp) {
        const res = await cdpType(bridge!, target, text);
        if (res.ok) return res;
        console.warn(`[Spider] CDP type failed ("${target}"): ${res.error} — trying content script`);
      }
      return sendToTab(tabId, { type: 'type', target, text });
    }

    // ── Fill form (bulk) ──────────────────────────────────────────────────────
    case 'fill_form': {
      const fields = args.fields as Record<string, string> | undefined;
      if (!fields || typeof fields !== 'object') {
        return { ok: false, error: 'fill_form requires fields: {"Label": "value", ...}' };
      }
      if (hasCdp) {
        const res = await cdpFillForm(bridge!, fields);
        if (res.ok) return res;
        console.warn(`[Spider] CDP fill_form partial/failed: ${res.error} — trying content script`);
      }
      return sendToTab(tabId, { type: 'fill_form', fields });
    }

    // ── Scroll ────────────────────────────────────────────────────────────────
    case 'scroll': {
      const direction = (args.direction as string) ?? 'down';
      const amount = (args.amount as number) ?? 300;
      // H-6 fix: pass optional CSS selector for container-level scrolling
      const scrollSelector = (args.selector ?? args.container) as string | undefined;
      if (hasCdp) {
        const res = await cdpScroll(bridge!, direction, amount, scrollSelector);
        if (res.ok) return res;
      }
      return sendToTab(tabId, { type: 'scroll', direction, amount });
    }

    // ── Read page / snapshot ──────────────────────────────────────────────────
    // Passing tabId lets cdpSnapshot persist the indexed element registry that
    // click_element / type_element resolve against.
    case 'read_page': {
      if (hasCdp) {
        const res = await cdpSnapshot(bridge!, tabId);
        if (res.ok) return res;
      }
      return sendToTab(tabId, { type: 'snapshot' });
    }

    // ── Click by index (browser-use style — preferred over text-match click) ──
    case 'click_element': {
      if (!hasCdp) return { ok: false, error: 'click_element requires CDP mode' };
      const index = Number(args.index ?? args.idx);
      if (!Number.isInteger(index) || index < 1) {
        return { ok: false, error: 'click_element requires {index: integer >= 1}' };
      }
      return cdpClickByIndex(bridge!, tabId, index);
    }

    // ── Type by index (preferred over text-match type) ───────────────────────
    case 'type_element': {
      if (!hasCdp) return { ok: false, error: 'type_element requires CDP mode' };
      const index = Number(args.index ?? args.idx);
      if (!Number.isInteger(index) || index < 1) {
        return { ok: false, error: 'type_element requires {index: integer >= 1}' };
      }
      if (text === undefined) {
        return { ok: false, error: 'type_element requires a text argument' };
      }
      return cdpTypeByIndex(bridge!, tabId, index, text);
    }

    // ── Wait for element ──────────────────────────────────────────────────────
    case 'waitFor': {
      if (!target) return { ok: false, error: 'waitFor requires a target argument' };
      const timeout = (args.timeout as number) ?? 8000;
      if (hasCdp) {
        return cdpWaitFor(bridge!, target, timeout);
      }
      return sendToTab(tabId, { type: 'waitFor', target, timeout });
    }

    // ── Wait for element state (H-5 fix) ─────────────────────────────────────
    // Waits for a CSS-selected element to reach visible|hidden|enabled|disabled.
    case 'wait_for_element': {
      if (!hasCdp) return { ok: false, error: 'wait_for_element requires CDP mode' };
      const elSelector = (args.selector ?? args.target) as string | undefined;
      const elState = (args.state ?? 'visible') as 'visible' | 'hidden' | 'enabled' | 'disabled';
      if (!elSelector) return { ok: false, error: 'wait_for_element requires a selector argument' };
      const timeout = (args.timeout as number) ?? 8000;
      return cdpWaitForElement(bridge!, elSelector, elState, timeout);
    }

    // ── Evaluate JS ───────────────────────────────────────────────────────────
    // Playwright-MCP equivalent: browser_evaluate
    case 'evaluate': {
      const expr = (args.expression ?? args.code ?? args.script) as string | undefined;
      if (!expr) return { ok: false, error: 'evaluate requires an expression argument' };
      if (hasCdp) {
        return cdpEvaluate(bridge!, expr);
      }
      return { ok: false, error: 'evaluate requires CDP mode' };
    }

    // ── Press key ─────────────────────────────────────────────────────────────
    // Playwright-MCP equivalent: browser_press_key
    case 'press_key':
    case 'key': {
      const key = (args.key ?? args.keyCode ?? target) as string | undefined;
      if (!key) return { ok: false, error: 'press_key requires a key argument' };
      if (hasCdp) {
        return cdpPressKey(bridge!, key);
      }
      return { ok: false, error: 'press_key requires CDP mode' };
    }

    // ── Hover (text-match, legacy XML path) ──────────────────────────────────
    // Playwright-MCP equivalent: browser_hover
    case 'hover': {
      if (!target) return { ok: false, error: 'hover requires a target argument' };
      if (hasCdp) {
        return cdpHover(bridge!, target);
      }
      return { ok: false, error: 'hover requires CDP mode' };
    }

    // ── Hover by index (function-calling path) ────────────────────────────────
    // Uses stored element registry (reliable) rather than fragile text-matching.
    case 'hover_element': {
      if (!hasCdp) return { ok: false, error: 'hover_element requires CDP mode' };
      const hoverIdx = Number(args.index ?? args.idx);
      if (!Number.isInteger(hoverIdx) || hoverIdx < 1) {
        return { ok: false, error: 'hover_element requires {index: integer >= 1}' };
      }
      const elements = getElementRegistry(tabId);
      const hoverEl = elements.find((e) => e.idx === hoverIdx);
      if (!hoverEl) {
        return {
          ok: false,
          error: `No element [${hoverIdx}] in current snapshot. Call read_page first.`,
        };
      }
      try {
        await bridge!.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: hoverEl.rect.x,
          y: hoverEl.rect.y,
          button: 'none',
          modifiers: 0,
        });
        return { ok: true, result: `Hovered over [${hoverIdx}] "${hoverEl.text}"` };
      } catch (err) {
        return { ok: false, error: `Hover failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    // ── Navigate back ─────────────────────────────────────────────────────────
    case 'navigate_back': {
      try {
        await chrome.tabs.goBack(tabId);
        return { ok: true, result: 'Navigated back one step in history' };
      } catch (err) {
        return {
          ok: false,
          error: `Navigate back failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // ── Select dropdown ───────────────────────────────────────────────────────
    // Playwright-MCP equivalent: browser_select_option
    // Handles both:
    //   (a) tool-calling path: select_option → select with {index, option}
    //   (b) legacy XML path: select with {target, option}
    // NOTE: the model may call either 'select' or 'select_option' — both handled here.
    case 'select_option':
    case 'select': {
      const option = (args.option ?? args.value ?? text) as string | undefined;
      if (!option) return { ok: false, error: 'select requires an option argument' };
      if (!hasCdp) return { ok: false, error: 'select requires CDP mode' };

      // BUG-1 fix: tool-calling path sends {index, option}, not {target, option}.
      // If an index is present, resolve the element's visible text from the registry
      // and use that as the target for cdpSelect — cdpSelect does text-matching
      // on the <select> element, so we need its label, not its position.
      const indexArg = args.index ?? args.idx;
      if (indexArg !== undefined) {
        const idx = Number(indexArg);
        if (Number.isInteger(idx) && idx >= 1) {
          const elements = getElementRegistry(tabId);
          const el = elements.find((e) => e.idx === idx);
          if (!el) {
            return {
              ok: false,
              error: `No element [${idx}] in current snapshot. Call read_page first to rebuild the index.`,
            };
          }
          return cdpSelect(bridge!, el.text, option);
        }
      }

      // Legacy path: {target, option}
      if (!target) return { ok: false, error: 'select requires a target or index argument' };
      return cdpSelect(bridge!, target, option);
    }

    // ── Get network requests ──────────────────────────────────────────────────
    // Returns recent XHR/fetch calls from the page's Performance timeline.
    // Useful for discovering what API endpoints a site uses.
    case 'get_network_requests': {
      if (!hasCdp) return { ok: false, error: 'get_network_requests requires CDP mode' };
      return cdpGetNetworkRequests(bridge!);
    }

    // ── Get cookies ───────────────────────────────────────────────────────────
    // Returns all cookies for the current page — session tokens, auth cookies, etc.
    case 'get_cookies': {
      if (!hasCdp) return { ok: false, error: 'get_cookies requires CDP mode' };
      return cdpGetCookies(bridge!);
    }

    // ── Set cookies ───────────────────────────────────────────────────────────
    // Inject cookies into the browser — useful for restoring saved sessions.
    case 'set_cookies': {
      if (!hasCdp) return { ok: false, error: 'set_cookies requires CDP mode' };
      const cookies = args.cookies as Array<{ name: string; value: string; domain?: string; path?: string }> | undefined;
      if (!Array.isArray(cookies) || cookies.length === 0) {
        return { ok: false, error: 'set_cookies requires {cookies: [{name, value, domain?, path?}]}' };
      }
      return cdpSetCookies(bridge!, cookies);
    }

    // ── List tabs ─────────────────────────────────────────────────────────────
    // Returns all open tabs with their index, title, and URL.
    case 'list_tabs': {
      try {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        if (tabs.length === 0) return { ok: true, result: 'No open tabs.' };
        const lines = tabs.map((t, i) =>
          `[${i + 1}] ${t.active ? '★ ' : ''}${t.title ?? 'Untitled'} — ${t.url ?? 'about:blank'} (tabId: ${t.id})`,
        );
        return { ok: true, result: `Open tabs (${tabs.length}):\n${lines.join('\n')}` };
      } catch (err) {
        return { ok: false, error: `List tabs failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    // ── Open tab ──────────────────────────────────────────────────────────────
    // Opens a new tab, optionally navigating to a URL.
    case 'open_tab': {
      const tabUrl = (args.url ?? args.href) as string | undefined;
      try {
        const newTab = await chrome.tabs.create({ url: tabUrl, active: true });
        return { ok: true, result: `Opened new tab (tabId: ${newTab.id})${tabUrl ? ` and navigated to ${tabUrl}` : ''}` };
      } catch (err) {
        return { ok: false, error: `Open tab failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    // ── Switch tab ────────────────────────────────────────────────────────────
    // Switches to a tab by tabId, tab number (1-based), or partial URL/title match.
    case 'switch_tab': {
      try {
        const tabIdArg = args.tabId ?? args.tab_id;
        const indexArg = args.index ?? args.number;
        const matchArg = (args.match ?? args.title ?? args.url) as string | undefined;

        let targetTabId: number | undefined;

        if (typeof tabIdArg === 'number') {
          targetTabId = tabIdArg;
        } else if (typeof indexArg === 'number') {
          const allTabs = await chrome.tabs.query({ currentWindow: true });
          const tab = allTabs[indexArg - 1];
          if (!tab?.id) return { ok: false, error: `No tab at index ${indexArg}. Use list_tabs to see open tabs.` };
          targetTabId = tab.id;
        } else if (matchArg) {
          const allTabs = await chrome.tabs.query({ currentWindow: true });
          const lc = matchArg.toLowerCase();
          const tab = allTabs.find(
            (t) => (t.title ?? '').toLowerCase().includes(lc) || (t.url ?? '').toLowerCase().includes(lc),
          );
          if (!tab?.id) return { ok: false, error: `No tab matching "${matchArg}". Use list_tabs to see open tabs.` };
          targetTabId = tab.id;
        } else {
          return { ok: false, error: 'switch_tab requires {tabId}, {index}, or {match} argument' };
        }

        await chrome.tabs.update(targetTabId, { active: true });
        const switched = await chrome.tabs.get(targetTabId);
        return { ok: true, result: `Switched to tab "${switched.title ?? 'Untitled'}" (${switched.url ?? ''})` };
      } catch (err) {
        return { ok: false, error: `Switch tab failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    // ── Close tab ─────────────────────────────────────────────────────────────
    // Closes a tab by tabId or the currently active tab if no argument given.
    case 'close_tab': {
      try {
        const closeTabIdArg = (args.tabId ?? args.tab_id) as number | undefined;
        const idToClose = closeTabIdArg ?? tabId;
        const closedTab = await chrome.tabs.get(idToClose).catch(() => null);
        await chrome.tabs.remove(idToClose);
        return { ok: true, result: `Closed tab "${closedTab?.title ?? idToClose}"` };
      } catch (err) {
        return { ok: false, error: `Close tab failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    // ── Schedule task ─────────────────────────────────────────────────────────
    // Creates a recurring alarm that re-runs a task automatically.
    case 'schedule_task': {
      const schedTask = (args.task ?? args.description) as string | undefined;
      const intervalRaw = args.interval_minutes ?? args.minutes ?? args.interval ?? 60;
      const intervalMinutes = Math.max(1, Number(intervalRaw));
      if (!schedTask) return { ok: false, error: 'schedule_task requires {task, interval_minutes}' };

      // Build a slug-safe name from the task text
      const name = `task_${schedTask.slice(0, 30).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${Date.now()}`;
      const freq = intervalMinutes >= 1440
        ? `every ${Math.round(intervalMinutes / 1440)} day(s)`
        : intervalMinutes >= 60
        ? `every ${Math.round(intervalMinutes / 60)} hour(s)`
        : `every ${intervalMinutes} minute(s)`;

      await scheduleStore.add({
        name,
        task: schedTask,
        intervalMinutes,
        createdAt: Date.now(),
      });

      return {
        ok: true,
        result: `Scheduled "${schedTask.slice(0, 60)}" to run ${freq}. Schedule name: "${name}". Use list_schedules to see all schedules or cancel_schedule to remove it.`,
      };
    }

    // ── List schedules ────────────────────────────────────────────────────────
    case 'list_schedules': {
      const all = await scheduleStore.getAll();
      if (all.length === 0) return { ok: true, result: 'No active schedules.' };
      const lines = all.map((s, i) => {
        const freq = s.intervalMinutes >= 1440
          ? `every ${Math.round(s.intervalMinutes / 1440)}d`
          : s.intervalMinutes >= 60
          ? `every ${Math.round(s.intervalMinutes / 60)}h`
          : `every ${s.intervalMinutes}m`;
        const last = s.lastRunAt ? `last ran ${new Date(s.lastRunAt).toLocaleTimeString()}` : 'never run';
        return `${i + 1}. "${s.name}" — ${freq} — "${s.task.slice(0, 50)}" (${last})`;
      });
      return { ok: true, result: `Active schedules (${all.length}):\n${lines.join('\n')}` };
    }

    // ── Cancel schedule ───────────────────────────────────────────────────────
    case 'cancel_schedule': {
      const scheduleName = (args.name ?? args.schedule_name ?? args.id) as string | undefined;
      if (!scheduleName) return { ok: false, error: 'cancel_schedule requires {name}. Use list_schedules to find the name.' };
      const removed = await scheduleStore.remove(scheduleName);
      return removed
        ? { ok: true, result: `Schedule "${scheduleName}" cancelled and removed.` }
        : { ok: false, error: `No schedule named "${scheduleName}". Use list_schedules to see active schedules.` };
    }

    // ── Scroll to element ──────────────────────────────────────────────────────
    case 'scroll_to_element': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for scroll_to_element' };
      const scrollIdx = Number(args.index ?? args.element_index ?? 0);
      if (!scrollIdx) return { ok: false, error: 'scroll_to_element requires {index}' };
      return cdpScrollToElement(bridge, tabId, scrollIdx);
    }

    // ── Clipboard ──────────────────────────────────────────────────────────────
    case 'read_clipboard': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for read_clipboard' };
      return cdpReadClipboard(bridge);
    }

    case 'write_clipboard': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for write_clipboard' };
      const clipText = args.text ?? args.content ?? args.value;
      if (typeof clipText !== 'string') return { ok: false, error: 'write_clipboard requires {text}' };
      return cdpWriteClipboard(bridge, clipText);
    }

    // ── Extract structured data ────────────────────────────────────────────────
    case 'extract_data': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for extract_data' };
      const dataTarget = (args.target ?? 'all') as 'tables' | 'lists' | 'links' | 'headings' | 'all';
      if (!EXTRACT_DATA_TARGETS.has(dataTarget)) return { ok: false, error: `extract_data target must be one of: tables, lists, links, headings, all` };
      return cdpExtractData(bridge, dataTarget);
    }

    // ── Replace editor content (Monaco / CodeMirror / keyboard fallback) ──────
    case 'replace_editor_content': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for replace_editor_content' };
      const editorIndex = Number(args.index ?? args.element ?? 0);
      const editorContent = String(args.content ?? args.code ?? '');
      if (!editorContent) return { ok: false, error: 'replace_editor_content requires {content}' };
      return cdpReplaceEditorContent(bridge, tabId, editorIndex, editorContent);
    }

    // ── Surgical line-level editor edits ──────────────────────────────────────
    case 'edit_editor_lines': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for edit_editor_lines' };
      const startLine = Number(args.start_line ?? args.startLine ?? 1);
      const endLine   = Number(args.end_line ?? args.endLine ?? startLine);
      const newText   = String(args.new_text ?? args.text ?? args.content ?? '');
      const op        = String(args.operation ?? 'replace') as 'replace' | 'insert' | 'delete';
      if (!['replace', 'insert', 'delete'].includes(op)) {
        return { ok: false, error: `edit_editor_lines operation must be "replace", "insert", or "delete"` };
      }
      return cdpEditEditorLines(bridge, startLine, endLine, newText, op);
    }

    // ── Read errors / diagnostics on the page ────────────────────────────────
    case 'read_errors': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for read_errors' };
      return cdpReadErrors(bridge);
    }

    // ── Read visible text from screen / panels ────────────────────────────────
    case 'read_screen_text': {
      if (!bridge) return { ok: false, error: 'CDP bridge required for read_screen_text' };
      const screenSelector = args.selector ? String(args.selector) : undefined;
      return cdpReadScreenText(bridge, screenSelector);
    }

    // ── AI Art Generation ─────────────────────────────────────────────────────
    // Generates professional AI art via Pollinations.ai (FLUX model, free, no
    // API key) and paints it directly onto the page's canvas.
    //
    // The image URL is passed to the page and loaded there — no base64 encoding,
    // no CDP expression-size limits, no service-worker→page data transfer.
    case 'draw_art':
    case 'generate_art':
    case 'paint_art': {
      const subject  = String(args.subject ?? args.description ?? args.prompt ?? target ?? '');
      const style    = String(args.style ?? 'digital art, vibrant colors, highly detailed, professional illustration');
      const selector = String(args.selector ?? '');
      const reqW     = Number(args.width  ?? 800);
      const reqH     = Number(args.height ?? 600);

      if (!subject) return { ok: false, error: 'draw_art requires a subject argument' };

      // ── Build Pollinations.ai URL (FLUX/Stable Diffusion, free) ─────────────
      const fullPrompt    = `${subject}, ${style}`;
      const encodedPrompt = encodeURIComponent(fullPrompt);
      const seed          = Math.floor(Math.random() * 999999);
      const imageUrl      = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${reqW}&height=${reqH}&nologo=true&seed=${seed}`;

      // ── Inject into page canvas via executeScript + args ─────────────────────
      // The page loads the image URL directly — simpler, no base64 overhead.
      // Canvas priority: user selector → canvas.main-canvas (jspaint.app) →
      //   largest by actual pixel area → error.
      type DrawResult = { ok: boolean; result?: string; error?: string };
      let injectResults: chrome.scripting.InjectionResult[];
      try {
        injectResults = await chrome.scripting.executeScript({
          target: { tabId },
          func: (imgUrl: string, sel: string, fallbackW: number, fallbackH: number): Promise<DrawResult> => {
            return new Promise((resolve) => {
              // Canvas resolution order
              let canvas: HTMLCanvasElement | null = null;
              if (sel) canvas = document.querySelector<HTMLCanvasElement>(sel);
              if (!canvas) canvas = document.querySelector<HTMLCanvasElement>('canvas.main-canvas');
              if (!canvas) {
                // Largest by actual pixel area (not offset — avoids HiDPI overlay picks)
                canvas = Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas'))
                  .reduce<HTMLCanvasElement | null>((best, c) => {
                    return (c.width * c.height) > ((best?.width ?? 0) * (best?.height ?? 0)) ? c : best;
                  }, null);
              }
              if (!canvas) { resolve({ ok: false, error: 'No canvas element found on this page' }); return; }

              const ctx = canvas.getContext('2d');
              if (!ctx)   { resolve({ ok: false, error: 'Cannot get 2D context from canvas' }); return; }

              const w = canvas.width  || fallbackW;
              const h = canvas.height || fallbackH;

              const img = new Image();
              img.onload  = () => { ctx.drawImage(img, 0, 0, w, h); resolve({ ok: true, result: `Art drawn on ${w}×${h} canvas` }); };
              img.onerror = () => resolve({ ok: false, error: 'Image failed to load — check network or CSP' });
              img.src = imgUrl;
            });
          },
          args: [imageUrl, selector, reqW, reqH],
        });
      } catch (err) {
        return { ok: false, error: `draw_art: script injection failed — ${String(err)}` };
      }

      const drawResult = injectResults?.[0]?.result as DrawResult | undefined;
      if (!drawResult) return { ok: false, error: 'draw_art: no result from injected script' };
      return drawResult.ok
        ? { ok: true,  result: drawResult.result ?? 'Art drawn successfully' }
        : { ok: false, error: drawResult.error   ?? 'Canvas draw failed' };
    }

    // ── Ask / finish (handled by loop.ts before reaching here) ────────────────
    case 'ask':
      return { ok: true, result: String(args.question ?? 'Asking user') };

    case 'finish':
      return { ok: true, result: String(args.summary ?? 'Done') };

    default:
      return { ok: false, error: `Unknown tool: "${tool}"` };
  }
}
