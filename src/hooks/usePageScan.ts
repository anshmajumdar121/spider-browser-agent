// hooks/usePageScan.ts
// CH-2: Fetch the current tab's DOM snapshot for chat context injection.

import { useState, useCallback } from 'react';
import { envelope, sendToBackground } from '../shared/messages';

export type ScanState = 'idle' | 'scanning' | 'done' | 'error';

export interface PageScanResult {
  url:   string;
  title: string;
  text:  string;
}

export function usePageScan() {
  const [state,  setState]  = useState<ScanState>('idle');
  const [result, setResult] = useState<PageScanResult | null>(null);

  const scan = useCallback(async (): Promise<PageScanResult | null> => {
    setState('scanning');
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab');

      const res = await sendToBackground(envelope('dom.snapshot', { tabId: tab.id }));
      if (!res.ok) throw new Error(res.error);
      if (!res.data.ok) throw new Error(res.data.error ?? 'Snapshot failed');

      // Result is a JSON string: { url, title, interactive, mainText }
      let mainText = '';
      try {
        const snap = JSON.parse(String(res.data.result ?? '{}')) as {
          url?: string; title?: string; mainText?: string;
        };
        mainText = snap.mainText ?? String(res.data.result ?? '');
      } catch {
        mainText = String(res.data.result ?? '').slice(0, 2500);
      }

      const scanResult: PageScanResult = {
        url:   tab.url   ?? '',
        title: tab.title ?? '',
        text:  mainText.slice(0, 2500),
      };
      setResult(scanResult);
      setState('done');
      return scanResult;
    } catch {
      setState('error');
      return null;
    }
  }, []);

  const reset = useCallback(() => {
    setState('idle');
    setResult(null);
  }, []);

  return { scan, state, result, reset };
}
