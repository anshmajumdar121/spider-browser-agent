// hooks/useSettings.ts
// Reactive settings hook. Reads from background, writes back, and stays in
// sync across re-renders (and even across multiple side-panel instances).

import { useCallback, useEffect, useState } from 'react';
import { envelope, sendToBackground } from '../shared/messages';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types';

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Load once on mount.
  useEffect(() => {
    let cancelled = false;
    sendToBackground(envelope('settings.get', {}))
      .then((res) => {
        if (cancelled) return;
        if (res.ok) setSettings(res.data);
        else setError(res.error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  // Listen for settings changes made from other contexts (e.g. a settings dialog
  // opened in another tab). chrome.storage.onChanged fires in every context.
  useEffect(() => {
    function handleChange(
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) {
      if (area !== 'local') return;
      const change = changes['spider.settings'];
      if (!change) return;
      const newVal = change.newValue as Settings | undefined;
      if (newVal) setSettings(newVal);
    }
    chrome.storage.onChanged.addListener(handleChange);
    return () => chrome.storage.onChanged.removeListener(handleChange);
  }, []);

  const save = useCallback(async (patch: Partial<Settings>): Promise<boolean> => {
    const res = await sendToBackground(envelope('settings.set', patch));
    if (res.ok) {
      setSettings(res.data);
      return true;
    }
    setError(res.error);
    return false;
  }, []);

  return { settings, loading, error, save };
}
