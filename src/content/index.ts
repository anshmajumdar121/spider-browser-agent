// content/index.ts
// Spider content script — injected on-demand by the background service worker.
// Guards against double-injection (CRXJS may inject multiple times on HMR).

import { click, type as typeText, scroll, waitFor, snapshot, findElement } from './automator';
import { highlight, clearHighlight, moveCursor } from './overlay';

// Injection guard — set a flag so re-injection is a no-op.
if ((window as unknown as Record<string, unknown>).__spiderInjected) {
  // Already running — do nothing.
} else {
  (window as unknown as Record<string, unknown>).__spiderInjected = true;
  init();
}

function init() {
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.source !== 'spider-background') return false;

    handleAction(msg.action)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err) }));

    return true; // keep channel open for async response
  });
}

async function handleAction(action: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  switch (action.type) {
    case 'click': {
      const target = action.target as string;
      let result = click(target);
      if (!result.ok && result.error?.includes('not found')) {
        const el = await adaptiveFind(target);
        if (el) {
          (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
          moveCursor(el, 'click');
          highlight(el);
          try {
            (el as HTMLElement).click();
            el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            el.dispatchEvent(new MouseEvent('mouseup',   { bubbles: true }));
            el.dispatchEvent(new MouseEvent('click',     { bubbles: true }));
            result = { ok: true, result: `Clicked (adaptive): ${el.tagName.toLowerCase()} "${(el as HTMLElement).innerText?.slice(0, 60) || target}"` };
          } catch (err) {
            result = { ok: false, error: `Adaptive click failed: ${err instanceof Error ? err.message : String(err)}` };
          }
        }
      }
      if (result.ok) saveTargetFingerprint(target);
      return result;
    }

    case 'type': {
      const target = action.target as string;
      const text = action.text as string;
      let result = typeText(target, text);
      if (!result.ok && result.error?.includes('not found')) {
        const el = await adaptiveFind(target);
        if (el) {
          const input = el as HTMLInputElement;
          if ('value' in input || el.getAttribute('contenteditable') !== null) {
            (el as HTMLElement).scrollIntoView({ block: 'center' });
            moveCursor(el, 'type');
            highlight(el);
            (el as HTMLElement).focus();
            if ('value' in input) {
              const nativeSetter = Object.getOwnPropertyDescriptor(
                Object.getPrototypeOf(input), 'value',
              )?.set;
              if (nativeSetter) nativeSetter.call(input, text);
              else input.value = text;
            } else {
              (el as HTMLElement).textContent = text;
            }
            el.dispatchEvent(new Event('input',  { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            result = { ok: true, result: `Typed (adaptive) "${text}" into ${target}` };
          }
        }
      }
      if (result.ok) saveTargetFingerprint(target);
      return result;
    }

    case 'scroll':
      return scroll(action.direction as 'up' | 'down', action.amount as number | undefined);

    case 'navigate':
      // Navigation is handled by chrome.tabs.update in the background service worker.
      // Doing it here would kill the content script before sendResponse fires.
      return { ok: false, error: 'navigate must be handled in the background, not the content script' };

    case 'waitFor':
      return waitFor(action.target as string, action.timeout as number | undefined);

    case 'snapshot':
      return { ok: true, result: JSON.stringify(snapshot()) };

    case 'fill_form': {
      // Bulk fill: action.fields = { "Field Label": "value", ... }
      const fields = action.fields as Record<string, string> | undefined;
      if (!fields) return { ok: false, error: 'fill_form requires a fields object' };
      const results: string[] = [];
      const errors: string[] = [];
      for (const [label, value] of Object.entries(fields)) {
        const r = await handleAction({ type: 'type', target: label, text: String(value) }) as { ok: boolean; error?: string };
        if (r.ok) results.push(`"${label}"`);
        else errors.push(`"${label}": ${r.error ?? 'not found'}`);
      }
      if (results.length === 0) return { ok: false, error: `No fields filled. ${errors.join('; ')}` };
      const msg = `Filled ${results.length} field(s): ${results.join(', ')}`;
      return { ok: true, result: errors.length > 0 ? `${msg}. Failed: ${errors.join('; ')}` : msg };
    }

    case 'clearHighlight':
      clearHighlight();
      return { ok: true };

    case 'detectPatterns': {
      const { detectRepeatingBlocks } = await import('../extract/patternDetect');
      const patterns = detectRepeatingBlocks();
      return { ok: true, result: JSON.stringify(patterns) };
    }

    case 'extractFields': {
      const { extractFields } = await import('../extract/fieldExtract');
      const { detectRepeatingBlocks } = await import('../extract/patternDetect');
      const patterns = detectRepeatingBlocks();
      const fields = action.fields as string[];
      const patternIdx = (action.patternIndex as number) ?? 0;
      if (!patterns[patternIdx]) return { ok: false, error: 'No pattern found' };
      const rows = extractFields(patterns[patternIdx], fields);
      return { ok: true, result: JSON.stringify(rows) };
    }

    default:
      return { ok: false, error: `Unknown action type: ${action.type}` };
  }
}

// ── Adaptive selector helpers ───────────────────────────────────────────────

/**
 * Try to locate an element via stored fingerprint relocation.
 */
async function adaptiveFind(target: string): Promise<Element | null> {
  try {
    const { loadFingerprint } = await import('../selectors/store');
    const { relocate } = await import('../selectors/relocate');
    const fp = await loadFingerprint(window.location.hostname, target);
    if (!fp) return null;
    return relocate(fp);
  } catch {
    return null;
  }
}

/**
 * Fire-and-forget: build and save a fingerprint for a successfully found target.
 */
function saveTargetFingerprint(target: string): void {
  Promise.resolve().then(async () => {
    const el = findElement(target);
    if (!el) return;
    const { buildFingerprint } = await import('../selectors/fingerprint');
    const { saveFingerprint } = await import('../selectors/store');
    const fp = buildFingerprint(el);
    await saveFingerprint(window.location.hostname, target, fp);
  }).catch(() => { /* ignore save errors */ });
}
