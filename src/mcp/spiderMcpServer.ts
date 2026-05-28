// mcp/spiderMcpServer.ts
// Spider's MCP server — exposes all browser automation tools over the
// Model Context Protocol so external AI clients (Claude Desktop, Cursor,
// VS Code Copilot, etc.) can call them directly.
//
// Architecture:
//   External AI client
//       ↓ (via MCP-B extension or native host)
//   chrome.runtime.connect({ name: 'spider-mcp' })
//       ↓ ExtensionServerTransport (from @mcp-b/transports)
//   BrowserMcpServer (from @mcp-b/webmcp-ts-sdk)
//       ↓ CDP (chrome.debugger)
//   Browser tab
//
// Each incoming Port connection gets its own BrowserMcpServer instance.
// CDP bridges are pooled per tabId and reused across tool calls.

import { BrowserMcpServer } from '@mcp-b/webmcp-ts-sdk';
import { ExtensionServerTransport } from '@mcp-b/transports';
import { z } from 'zod';
import { CdpBridge } from '../agent/cdpBridge';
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
  cdpScreenshot,
} from '../agent/cdpAutomator';

// ── Port name ─────────────────────────────────────────────────────────────────

export const SPIDER_MCP_PORT = 'spider-mcp' as const;

// ── CDP bridge pool ───────────────────────────────────────────────────────────
// One bridge per tab. Reused across tool calls to avoid re-attaching.

const bridges = new Map<number, CdpBridge>();

async function getBridge(tabId: number): Promise<CdpBridge> {
  const existing = bridges.get(tabId);
  if (existing?.attached) return existing;

  const bridge = new CdpBridge();
  await bridge.attach(tabId);
  bridges.set(tabId, bridge);
  return bridge;
}

async function getActiveTabId(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab found');
  return tab.id;
}

// ── Helper: wait for a tab to finish loading ──────────────────────────────────

function waitForTabLoad(tabId: number, timeout = 12000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeout);
    function listener(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        setTimeout(resolve, 600);
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// ── MCP server factory ────────────────────────────────────────────────────────

function createSpiderMcpServer(): BrowserMcpServer {
  const server = new BrowserMcpServer(
    { name: 'Spider', version: '4.0.0' },
  );

  // ── browser_navigate ────────────────────────────────────────────────────────
  server.tool(
    'browser_navigate',
    'Navigate the active browser tab to a URL and wait for the page to load',
    { url: z.string().url().describe('Full URL to navigate to') },
    async ({ url }) => {
      const tabId = await getActiveTabId();
      await chrome.tabs.update(tabId, { url });
      await waitForTabLoad(tabId);
      // Re-enable CDP domains after navigation (page context resets)
      const bridge = bridges.get(tabId);
      if (bridge?.attached) await bridge.reEnable();
      return { content: [{ type: 'text' as const, text: `Navigated to ${url}` }] };
    },
  );

  // ── browser_click ───────────────────────────────────────────────────────────
  server.tool(
    'browser_click',
    'Click an element identified by its visible text, label, placeholder, or aria-label',
    { target: z.string().describe('Visible text or label of the element to click') },
    async ({ target }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpClick(bridge, target);
      if (!res.ok) throw new Error(res.error ?? `Could not click "${target}"`);
      return { content: [{ type: 'text' as const, text: res.result ?? 'Clicked' }] };
    },
  );

  // ── browser_type ────────────────────────────────────────────────────────────
  server.tool(
    'browser_type',
    'Type text into a form field identified by its label, placeholder, or name',
    {
      target: z.string().describe('Label, placeholder, or name of the input field'),
      text: z.string().describe('Text to type'),
    },
    async ({ target, text }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpType(bridge, target, text);
      if (!res.ok) throw new Error(res.error ?? `Could not type into "${target}"`);
      return { content: [{ type: 'text' as const, text: res.result ?? 'Typed' }] };
    },
  );

  // ── browser_fill_form ───────────────────────────────────────────────────────
  server.tool(
    'browser_fill_form',
    'Fill multiple form fields at once. More efficient than calling browser_type for each field.',
    {
      fields: z.record(z.string()).describe(
        'Map of field labels to values, e.g. {"Email": "user@example.com", "Password": "secret123"}',
      ),
    },
    async ({ fields }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpFillForm(bridge, fields);
      if (!res.ok) throw new Error(res.error ?? 'Form fill failed');
      return { content: [{ type: 'text' as const, text: res.result ?? 'Form filled' }] };
    },
  );

  // ── browser_scroll ──────────────────────────────────────────────────────────
  server.tool(
    'browser_scroll',
    'Scroll the page up or down',
    {
      direction: z.enum(['up', 'down']).describe('Scroll direction'),
      amount: z.number().optional().describe('Pixels to scroll (default 300)'),
    },
    async ({ direction, amount = 300 }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpScroll(bridge, direction, amount);
      return { content: [{ type: 'text' as const, text: res.result ?? 'Scrolled' }] };
    },
  );

  // ── browser_snapshot ────────────────────────────────────────────────────────
  server.tool(
    'browser_snapshot',
    'Get a structured snapshot of the current page: URL, title, interactive elements, and visible text',
    {},
    async () => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpSnapshot(bridge);
      if (!res.ok) throw new Error(res.error ?? 'Snapshot failed');
      return { content: [{ type: 'text' as const, text: res.result ?? '' }] };
    },
  );

  // ── browser_wait_for ────────────────────────────────────────────────────────
  server.tool(
    'browser_wait_for',
    'Wait until specific text appears anywhere on the page',
    {
      target: z.string().describe('Text string to wait for on the page'),
      timeout: z.number().optional().describe('Maximum wait time in ms (default 8000)'),
    },
    async ({ target, timeout = 8000 }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpWaitFor(bridge, target, timeout);
      if (!res.ok) throw new Error(res.error ?? `Timed out waiting for "${target}"`);
      return { content: [{ type: 'text' as const, text: res.result ?? 'Found' }] };
    },
  );

  // ── browser_evaluate ────────────────────────────────────────────────────────
  server.tool(
    'browser_evaluate',
    'Execute JavaScript in the page context and return the result',
    { expression: z.string().describe('JavaScript expression to evaluate in the page') },
    async ({ expression }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpEvaluate(bridge, expression);
      if (!res.ok) throw new Error(res.error ?? 'Evaluate failed');
      return { content: [{ type: 'text' as const, text: res.result ?? 'undefined' }] };
    },
  );

  // ── browser_press_key ───────────────────────────────────────────────────────
  server.tool(
    'browser_press_key',
    'Press a keyboard key. Useful for submitting forms (Enter), navigating dropdowns (ArrowDown), or dismissing dialogs (Escape)',
    {
      key: z.string().describe(
        'Key name: Enter, Tab, Escape, Backspace, Delete, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp, PageDown, Space',
      ),
    },
    async ({ key }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpPressKey(bridge, key);
      if (!res.ok) throw new Error(res.error ?? `Key press failed: ${key}`);
      return { content: [{ type: 'text' as const, text: res.result ?? `Pressed ${key}` }] };
    },
  );

  // ── browser_hover ───────────────────────────────────────────────────────────
  server.tool(
    'browser_hover',
    'Move the mouse over an element (triggers hover states, tooltips, dropdown menus)',
    { target: z.string().describe('Visible text or label of the element to hover over') },
    async ({ target }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpHover(bridge, target);
      if (!res.ok) throw new Error(res.error ?? `Could not hover over "${target}"`);
      return { content: [{ type: 'text' as const, text: res.result ?? 'Hovered' }] };
    },
  );

  // ── browser_select ──────────────────────────────────────────────────────────
  server.tool(
    'browser_select',
    'Select an option from a <select> dropdown element',
    {
      target: z.string().describe('Label or name of the dropdown'),
      option: z.string().describe('Visible text of the option to select'),
    },
    async ({ target, option }) => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpSelect(bridge, target, option);
      if (!res.ok) throw new Error(res.error ?? `Could not select "${option}" in "${target}"`);
      return { content: [{ type: 'text' as const, text: res.result ?? 'Selected' }] };
    },
  );

  // ── browser_screenshot ──────────────────────────────────────────────────────
  server.tool(
    'browser_screenshot',
    'Capture a screenshot of the current browser tab as a JPEG image',
    {},
    async () => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpScreenshot(bridge);
      if (!res.ok) throw new Error(res.error ?? 'Screenshot failed');
      const base64 = (res.result ?? '').replace('data:image/jpeg;base64,', '');
      return {
        content: [{
          type: 'image' as const,
          data: base64,
          mimeType: 'image/jpeg',
        }],
      };
    },
  );

  // ── browser_get_text ────────────────────────────────────────────────────────
  server.tool(
    'browser_get_text',
    'Get the full visible text content of the current page (up to 5000 characters)',
    {},
    async () => {
      const tabId = await getActiveTabId();
      const bridge = await getBridge(tabId);
      const res = await cdpEvaluate(
        bridge,
        `document.body.innerText.replace(/\\s+/g,' ').trim().slice(0,5000)`,
      );
      if (!res.ok) throw new Error(res.error ?? 'Get text failed');
      return { content: [{ type: 'text' as const, text: res.result ?? '' }] };
    },
  );

  // ── browser_tab_info ────────────────────────────────────────────────────────
  server.tool(
    'browser_tab_info',
    'Get the current tab URL, title, and loading status',
    {},
    async () => {
      const tabId = await getActiveTabId();
      const tab = await chrome.tabs.get(tabId);
      const info = JSON.stringify({
        url: tab.url,
        title: tab.title,
        status: tab.status,
        tabId,
      }, null, 2);
      return { content: [{ type: 'text' as const, text: info }] };
    },
  );

  return server;
}

// ── Port connection handler ───────────────────────────────────────────────────
// Called from background/index.ts for every incoming 'spider-mcp' port.

export function handleMcpPortConnection(port: chrome.runtime.Port): void {
  const transport = new ExtensionServerTransport(port, {
    keepAlive: true,
    keepAliveInterval: 25000, // less than Chrome's 30s SW timeout
  });

  const server = createSpiderMcpServer();

  server.connect(transport).catch((err: Error) => {
    console.error('[Spider] MCP server connection error:', err);
  });
}
