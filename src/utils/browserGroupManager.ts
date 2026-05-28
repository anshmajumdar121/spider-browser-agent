// src/utils/browserGroupManager.ts
import type { BrowserContextGroup } from '../types/automate';
import { automateStore } from './automateStore';

const groups = new Map<number, BrowserContextGroup>();

export const browserGroupManager = {
  async syncGroups(): Promise<void> {
    const tabs = await chrome.tabs.query({});
    const openIds = new Set<number>();

    for (const tab of tabs) {
      if (!tab.id || !tab.url) continue;
      if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) continue;

      openIds.add(tab.id);

      if (!groups.has(tab.id)) {
        let domain = '';
        try { domain = new URL(tab.url).hostname; } catch { /* ignore */ }
        const prefKey = `autofix_${domain}`;
        const stored  = await chrome.storage.local.get(prefKey);
        groups.set(tab.id, {
          tabId:           tab.id,
          url:             tab.url,
          title:           tab.title ?? tab.url,
          favicon:         tab.favIconUrl ?? '',
          isActive:        tab.active,
          autoFixEnabled:  (stored[prefKey] as boolean | undefined) ?? true,
          runs:            [],
        });
      } else {
        const g   = groups.get(tab.id)!;
        g.url     = tab.url;
        g.title   = tab.title ?? tab.url;
        g.favicon = tab.favIconUrl ?? '';
        g.isActive = tab.active;
      }
    }

    // Remove closed tabs
    for (const id of groups.keys()) {
      if (!openIds.has(id)) groups.delete(id);
    }

    // Attach runs
    for (const [tabId, group] of groups) {
      group.runs = automateStore.getRunsByTab(tabId);
    }

    notify();
  },

  getGroups(): BrowserContextGroup[] {
    for (const [tabId, group] of groups) {
      group.runs = automateStore.getRunsByTab(tabId);
    }
    return [...groups.values()].sort((a, b) => {
      if (a.isActive && !b.isActive) return -1;
      if (!a.isActive && b.isActive) return 1;
      const aLast = a.runs.at(0)?.startedAt ?? 0;
      const bLast = b.runs.at(0)?.startedAt ?? 0;
      return bLast - aLast;
    });
  },

  getActiveTabId(): number | null {
    for (const [id, g] of groups) {
      if (g.isActive) return id;
    }
    return null;
  },

  setAutoFix(tabId: number, enabled: boolean): void {
    const g = groups.get(tabId);
    if (!g) return;
    g.autoFixEnabled = enabled;
    let domain = '';
    try { domain = new URL(g.url).hostname; } catch { /* ignore */ }
    chrome.storage.local.set({ [`autofix_${domain}`]: enabled });
    notify();
  },

  isAutoFixEnabled(tabId: number): boolean {
    return groups.get(tabId)?.autoFixEnabled ?? true;
  },

  /** Wipe all tracked groups so the UI starts fresh after a history clear. */
  clearAll(): void {
    groups.clear();
    notify();
  },
};

function notify(): void {
  chrome.runtime.sendMessage({ type: 'BROWSER_GROUPS_UPDATED' }).catch(() => {/* no listeners yet */});
}
