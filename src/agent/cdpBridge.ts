// agent/cdpBridge.ts
// Manages a Chrome DevTools Protocol (CDP) session via chrome.debugger API.
//
// This gives Spider the same low-level browser control as Playwright/Selenium:
//   - Direct DOM access without content-script injection
//   - Reliable mouse/keyboard events via CDP Input domain
//   - Accessibility tree snapshots via Accessibility domain
//   - Works on pages where scripting injection is restricted
//   - Shadow DOM pierced automatically via Accessibility domain
//
// Protocol compatibility: CDP 1.3 (stable, Chrome 64+)
//
// Auto-update strategy: tool names mirror microsoft/playwright-mcp schema.
// CDP commands don't change — Chrome's DevTools Protocol is backward-compatible.
// Updating Playwright-MCP only requires matching new tool names in cdpAutomator.ts.

const PROTOCOL_VERSION = '1.3' as const;

export class CdpBridge {
  private _tabId: number | null = null;
  private _enabled = false;

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Attach the debugger to the given tab and enable required CDP domains.
   * Safe to call multiple times with the same tabId (no-op after first attach).
   */
  async attach(tabId: number): Promise<void> {
    if (this._tabId === tabId && this._enabled) return;
    if (this._tabId !== null && this._tabId !== tabId) await this.detach();

    try {
      await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
    } catch (err) {
      const msg = String(err);
      // DevTools open on this tab → debugger already attached externally.
      // We can still send commands — just skip our own attach.
      if (!msg.includes('already attached')) throw new Error(`CDP attach: ${msg}`);
    }

    this._tabId = tabId;
    await this._enableDomains();
  }

  /**
   * Detach from the current tab. Safe to call even if not attached.
   */
  async detach(): Promise<void> {
    if (this._tabId === null) return;
    const id = this._tabId;
    this._tabId = null;
    this._enabled = false;
    try {
      await chrome.debugger.detach({ tabId: id });
    } catch { /* ignore — may already be detached */ }
  }

  /**
   * Re-enable CDP domains after a page navigation (the page context resets,
   * but the debugger session stays attached to the tab across navigations).
   */
  async reEnable(): Promise<void> {
    this._enabled = false;
    await this._enableDomains();
  }

  // ── Command dispatch ───────────────────────────────────────────────────────

  /**
   * Send a CDP command and return its result.
   * Throws if the bridge is not attached.
   */
  async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    if (this._tabId === null) throw new Error('CdpBridge: not attached to any tab');
    return chrome.debugger.sendCommand(
      { tabId: this._tabId },
      method,
      params,
    ) as Promise<T>;
  }

  // ── Accessors ──────────────────────────────────────────────────────────────

  get attached(): boolean { return this._tabId !== null; }
  get tabId(): number | null { return this._tabId; }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async _enableDomains(): Promise<void> {
    if (!this._tabId) return;
    await Promise.allSettled([
      chrome.debugger.sendCommand({ tabId: this._tabId }, 'Runtime.enable', {}),
      chrome.debugger.sendCommand({ tabId: this._tabId }, 'Page.enable', {}),
      chrome.debugger.sendCommand({ tabId: this._tabId }, 'Accessibility.enable', {}),
      // Network domain — enables cookie access (Network.getCookies) and
      // response body capture (Network.getResponseBody) used by new tools.
      chrome.debugger.sendCommand({ tabId: this._tabId }, 'Network.enable', {}),
    ]);
    this._enabled = true;
  }
}

// ── Module-level session bridge ───────────────────────────────────────────────
// One bridge per agent run. toolRouter.ts reads it without needing it threaded
// through every call chain.

let _sessionBridge: CdpBridge | null = null;

export function getSessionBridge(): CdpBridge | null {
  return _sessionBridge;
}

export function setSessionBridge(bridge: CdpBridge | null): void {
  _sessionBridge = bridge;
}
