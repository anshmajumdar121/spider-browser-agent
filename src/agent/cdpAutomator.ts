// agent/cdpAutomator.ts
// CDP implementations of all browser automation tools.
//
// Tool names intentionally mirror microsoft/playwright-mcp schema so the
// agent prompt stays compatible. Internally uses Chrome DevTools Protocol
// commands instead of the Playwright Node.js runtime:
//
//   browser_click    → Runtime.evaluate (find coords) + Input.dispatchMouseEvent
//   browser_type     → focus via evaluate + Input.insertText + synthetic events
//   browser_scroll   → Input.dispatchMouseEvent (mouseWheel)
//   browser_navigate → chrome.tabs.update  (avoids CDP Page.navigate MV3 issues)
//   browser_snapshot → Accessibility.getFullAXTree + Runtime.evaluate
//   browser_wait_for → Runtime.evaluate polling (500 ms intervals)
//   browser_evaluate → Runtime.evaluate (arbitrary JS)
//   browser_key      → Input.dispatchKeyEvent
//
// All functions return { ok, result?, error? } matching ToolResult in toolRouter.ts.

import type { CdpBridge } from './cdpBridge';

export interface CdpResult {
  ok: boolean;
  result?: string;
  error?: string;
}

// ── Indexed-element registry (browser-use style) ───────────────────────────────
// After each snapshot we tag every interactive element with an integer index
// and store its bounding box in this map (keyed by tabId). Subsequent
// click_element / type_element tools dispatch by index, which is far more
// reliable than text-matching because the LLM picks an exact element from the
// list it just saw.

export interface IndexedElement {
  idx:  number;             // 1-based index shown to the LLM
  type: string;             // 'button' | 'input[email]' | 'a' | 'select' | …
  text: string;             // best human-readable label
  role: 'clickable' | 'typeable' | 'selectable' | 'tab' | 'tab-active';
  rect: ElementRect;        // bounding box for clicks / overlays
  pos?: string;             // screen position e.g. "top-left", "mid-center", "bot-right"
  container?: string;       // "main" | "modal" | "sidebar" | "dropdown" | "fixed-overlay"
}

const elementRegistry = new Map<number, IndexedElement[]>();

// R-1 fix: persist the element registry to chrome.storage.session so that a
// Service Worker restart between cdpSnapshot and cdpClickByIndex doesn't silently
// lose all element indices and make every click fail with "No element [N]".
// chrome.storage.session survives SW restarts within the same browser session.
const SESSION_KEY = 'spider.elementRegistry';

export function getElementRegistry(tabId: number): IndexedElement[] {
  return elementRegistry.get(tabId) ?? [];
}

export function setElementRegistry(tabId: number, elements: IndexedElement[]): void {
  elementRegistry.set(tabId, elements);
  // Fire-and-forget persist — we never block the tool path on storage writes.
  chrome.storage.session
    .get(SESSION_KEY)
    .then((res) => {
      const stored = (res[SESSION_KEY] as Record<number, IndexedElement[]> | undefined) ?? {};
      stored[tabId] = elements;
      return chrome.storage.session.set({ [SESSION_KEY]: stored });
    })
    .catch(() => { /* non-fatal — in-memory copy still works */ });
}

export function clearElementRegistry(tabId: number): void {
  elementRegistry.delete(tabId);
  chrome.storage.session
    .get(SESSION_KEY)
    .then((res) => {
      const stored = (res[SESSION_KEY] as Record<number, IndexedElement[]> | undefined) ?? {};
      delete stored[tabId];
      return chrome.storage.session.set({ [SESSION_KEY]: stored });
    })
    .catch(() => {});
}

/**
 * Restore the element registry from chrome.storage.session after a SW restart.
 * Called at the start of cdpClickByIndex / cdpTypeByIndex when the in-memory
 * registry is empty but a session-persisted copy may exist.
 */
async function restoreElementRegistry(tabId: number): Promise<IndexedElement[]> {
  if (elementRegistry.has(tabId)) return elementRegistry.get(tabId)!;
  try {
    const res = await chrome.storage.session.get(SESSION_KEY);
    const stored = (res[SESSION_KEY] as Record<number, IndexedElement[]> | undefined) ?? {};
    const elements = stored[tabId] ?? [];
    if (elements.length > 0) {
      elementRegistry.set(tabId, elements); // warm in-memory cache
    }
    return elements;
  } catch {
    return [];
  }
}

// ── Element finder ─────────────────────────────────────────────────────────────
// Runs inside the page via Runtime.evaluate.
// Tries 6 strategies in priority order; first match wins.
// Returns full DOMRect + centre coords so callers can position both mouse events
// and the overlay ring without a second round-trip.

const FINDER_FN = /* js */ `
(function findElementCoords(target) {
  const lc = (target || '').toLowerCase().trim();
  if (!lc) return null;

  function coords(el) {
    if (!el) return null;
    try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch {}
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    return {
      x: r.left + r.width  / 2,
      y: r.top  + r.height / 2,
      top: r.top, left: r.left,
      width: r.width, height: r.height,
    };
  }

  // 1. <label> text → its associated control
  for (const lbl of document.querySelectorAll('label')) {
    if ((lbl.textContent || '').toLowerCase().trim().includes(lc)) {
      const ctrl = lbl.control || document.getElementById((lbl.htmlFor || ''));
      const c = coords(ctrl);
      if (c) return c;
    }
  }

  // 2. aria-label attribute
  for (const el of document.querySelectorAll('[aria-label]')) {
    if ((el.getAttribute('aria-label') || '').toLowerCase().includes(lc)) {
      const c = coords(el);
      if (c) return c;
    }
  }

  // 3. placeholder (inputs / textareas)
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if ((el.getAttribute('placeholder') || '').toLowerCase().includes(lc)) {
      const c = coords(el);
      if (c) return c;
    }
  }

  // 4. name / id attributes (inputs, selects, textareas)
  for (const el of document.querySelectorAll('input, select, textarea')) {
    const inp = el;
    if (((inp.name || '') + ' ' + (inp.id || '')).toLowerCase().includes(lc)) {
      const c = coords(el);
      if (c) return c;
    }
  }

  // 5. Button / link / role=button visible text
  const interactive = document.querySelectorAll(
    'button, a, [role="button"], [role="link"], input[type="submit"], input[type="button"]'
  );
  for (const el of interactive) {
    const t = ((el.textContent || '') + ' ' + (el.value || '')).toLowerCase().trim();
    if (t.includes(lc) || (lc.length > 3 && t.length > 0 && lc.startsWith(t))) {
      const c = coords(el);
      if (c) return c;
    }
  }

  // 6. Any visible element whose text contains the target (broad fallback)
  const allEls = document.querySelectorAll(
    'span, div, p, h1, h2, h3, h4, h5, li, td, th, option'
  );
  for (const el of allEls) {
    const directText = [...el.childNodes]
      .filter(n => n.nodeType === Node.TEXT_NODE)
      .map(n => n.textContent || '')
      .join('').toLowerCase().trim();
    if (directText.includes(lc)) {
      const c = coords(el);
      if (c) return c;
    }
  }

  return null;
})
`;

interface ElementRect {
  x: number; y: number;
  top: number; left: number;
  width: number; height: number;
}

async function findCoords(
  bridge: CdpBridge,
  target: string,
): Promise<ElementRect | null> {
  const res = await bridge.send<{
    result: { type: string; value?: ElementRect | null };
  }>('Runtime.evaluate', {
    expression: `(${FINDER_FN})(${JSON.stringify(target)})`,
    returnByValue: true,
  }).catch(() => null);

  return res?.result?.value ?? null;
}

// ── JS to focus a field and set its value React-compatibly ────────────────────

const FILL_FN = /* js */ `
(function fillField(target, value) {
  const lc = (target || '').toLowerCase().trim();

  function tryFill(el) {
    if (!el) return false;
    el.focus();
    const proto = Object.getPrototypeOf(el);
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (nativeSetter) nativeSetter.call(el, value);
    else if ('value' in el) el.value = value;
    else if (el.contentEditable === 'true') el.textContent = value;
    else return false;
    el.dispatchEvent(new Event('input',  { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // label association
  for (const lbl of document.querySelectorAll('label')) {
    if ((lbl.textContent || '').toLowerCase().trim().includes(lc)) {
      const ctrl = lbl.control || document.getElementById(lbl.htmlFor || '');
      if (tryFill(ctrl)) return true;
    }
  }
  // placeholder / name / id
  for (const el of document.querySelectorAll('input, select, textarea, [contenteditable]')) {
    const attrs = [
      el.getAttribute('placeholder'), el.name, el.id, el.getAttribute('aria-label')
    ].filter(Boolean).join(' ').toLowerCase();
    if (attrs.includes(lc)) {
      if (tryFill(el)) return true;
    }
  }
  return false;
})
`;

// ── Overlay injection ──────────────────────────────────────────────────────────
// Shows the amber ring + yellow cursor arrow in the live page via Runtime.evaluate.
// Mirrors the visual design of content/overlay.ts but runs entirely over CDP so
// it works even when the content script is not injected.

// Larger, more visible cursor — the previous 28×33 was too small to spot
// on busy pages like code editors. 40×46 with a stronger glow + heavier
// stroke makes Spider visibly present even at a glance.
const CURSOR_SVG_INLINE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="46" viewBox="0 0 24 28" fill="none">' +
  '<filter id="sc" x="-50%" y="-50%" width="200%" height="200%">' +
  '<feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="rgba(0,0,0,0.6)"/>' +
  '<feDropShadow dx="0" dy="0" stdDeviation="3"   flood-color="rgba(241,168,38,0.9)"/></filter>' +
  '<path d="M4 2L20 14L12.5 14.8L8.5 22L4 2Z" fill="#f1a826" stroke="#fff" ' +
  'stroke-width="2" stroke-linejoin="round" filter="url(#sc)"/></svg>';

const OVERLAY_CSS = `
  @keyframes sp-pulse {
    0%,100%{
      box-shadow:
        0 0 0 3px rgba(241,168,38,.70),
        0 0 0 7px rgba(241,168,38,.18),
        0 0 16px 0 rgba(241,168,38,.25),
        inset 0 0 14px 0 rgba(241,168,38,.13);
    }
    50%{
      box-shadow:
        0 0 0 4px rgba(241,168,38,.90),
        0 0 0 11px rgba(241,168,38,.09),
        0 0 24px 0 rgba(241,168,38,.35),
        inset 0 0 22px 0 rgba(241,168,38,.22);
    }
  }
  @keyframes sp-in{from{opacity:0;transform:scale(.7) translateY(-6px)}to{opacity:1;transform:scale(1) translateY(0)}}
  @keyframes sp-ripple{0%{transform:scale(.6);opacity:.8}100%{transform:scale(2.6);opacity:0}}
  @keyframes sp-idle{0%,100%{filter:drop-shadow(0 2px 4px rgba(0,0,0,.4)) drop-shadow(0 0 8px rgba(241,168,38,.5))}50%{filter:drop-shadow(0 2px 4px rgba(0,0,0,.4)) drop-shadow(0 0 14px rgba(241,168,38,.8))}}
  #sp-ring{position:fixed;pointer-events:none;z-index:2147483646;border:3px solid #f1a826;border-radius:6px;
    background:rgba(241,168,38,.07);animation:sp-pulse 1.1s ease-in-out infinite;
    transition:top .18s cubic-bezier(.4,0,.2,1),left .18s cubic-bezier(.4,0,.2,1),
               width .18s cubic-bezier(.4,0,.2,1),height .18s cubic-bezier(.4,0,.2,1)}
  #sp-cursor{position:fixed;pointer-events:none;z-index:2147483647;display:flex;flex-direction:column;
    align-items:flex-start;gap:3px;transition:top .22s cubic-bezier(.4,0,.2,1),left .22s cubic-bezier(.4,0,.2,1),opacity .18s;
    animation:sp-in .2s ease-out forwards}
  #sp-cursor svg{display:block;animation:sp-idle 2.2s ease-in-out infinite}
  @keyframes sp-banner-pulse{0%,100%{box-shadow:0 4px 16px -4px rgba(241,168,38,.5),0 0 0 1px rgba(241,168,38,.25)}50%{box-shadow:0 4px 22px -4px rgba(241,168,38,.85),0 0 0 1px rgba(241,168,38,.5)}}
  @keyframes sp-banner-shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}
  #sp-banner{position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;
    display:flex;align-items:center;gap:8px;
    padding:7px 14px 7px 10px;
    background:linear-gradient(135deg,rgba(20,12,2,.96),rgba(35,22,5,.96));
    border-radius:999px;
    color:#fbeec3;
    font:600 11px/1 system-ui,-apple-system,'Segoe UI',sans-serif;
    letter-spacing:.04em;
    pointer-events:none;
    animation:sp-banner-pulse 2.4s ease-in-out infinite;
    backdrop-filter:blur(8px);
    -webkit-backdrop-filter:blur(8px);}
  #sp-banner::before{content:'';position:absolute;inset:0;border-radius:999px;
    background:linear-gradient(90deg,transparent,rgba(241,168,38,.18),transparent);
    background-size:200% 100%;
    animation:sp-banner-shimmer 2.6s linear infinite;
    pointer-events:none;}
  #sp-banner-dot{width:8px;height:8px;border-radius:50%;background:#f1a826;
    box-shadow:0 0 8px 0 rgba(241,168,38,.9);
    animation:sp-pulse 1.2s ease-in-out infinite;}
  #sp-banner-label{position:relative;z-index:1;}
  #sp-clabel{background:#f1a826;color:#1a0e00;font-family:system-ui,-apple-system,sans-serif;
    font-size:11px;font-weight:800;line-height:1;padding:3px 7px 4px;border-radius:5px;
    letter-spacing:.04em;white-space:nowrap;margin-left:6px;
    box-shadow:0 2px 8px rgba(241,168,38,.5),0 1px 3px rgba(0,0,0,.35)}
  #sp-ripple{position:fixed;pointer-events:none;z-index:2147483645;border-radius:50%;
    border:2.5px solid rgba(241,168,38,.7);animation:sp-ripple .55s ease-out forwards}
`;

/** Inject / update the overlay elements in the live page via CDP. Fire-and-forget. */
function cdpShowOverlay(
  bridge: CdpBridge,
  rect: ElementRect,
  action: 'click' | 'type' | 'scroll',
): void {
  // Build the inline script once (avoids template-literal escaping issues)
  const script = `
    (() => {
      const CSS = ${JSON.stringify(OVERLAY_CSS)};
      const SVG = ${JSON.stringify(CURSOR_SVG_INLINE)};
      const action = ${JSON.stringify(action)};
      const top=${rect.top}, left=${rect.left}, w=${rect.width}, h=${rect.height};
      const cx=${rect.x}, cy=${rect.y};

      if (!document.getElementById('sp-styles')) {
        const s = document.createElement('style');
        s.id = 'sp-styles';
        s.textContent = CSS;
        (document.head || document.documentElement).appendChild(s);
      }

      // Amber ring — position: fixed uses viewport-relative coords.
      // getBoundingClientRect() is also viewport-relative, so NO scrollY/X offset.
      let ring = document.getElementById('sp-ring');
      if (!ring) {
        ring = document.createElement('div');
        ring.id = 'sp-ring';
        document.documentElement.appendChild(ring);
      }
      Object.assign(ring.style, {
        top:  (top  - 3) + 'px',
        left: (left - 3) + 'px',
        width:  (w + 6) + 'px',
        height: (h + 6) + 'px',
      });

      // Yellow cursor — same: position: fixed, no scrollY/X
      let cur = document.getElementById('sp-cursor');
      if (!cur) {
        cur = document.createElement('div');
        cur.id = 'sp-cursor';
        cur.innerHTML = SVG + '<span id="sp-clabel">Spider</span>';
        document.documentElement.appendChild(cur);
      }
      const lbl = cur.querySelector('#sp-clabel');
      if (lbl) lbl.textContent = 'Spider';
      Object.assign(cur.style, {
        top:  (top  + Math.min(h * .2, 8))  + 'px',
        left: (left + Math.min(w * .2, 12)) + 'px',
        opacity: '1',
      });

      // Ripple on click — position: fixed, no scrollY/X
      if (action === 'click') {
        const r = document.createElement('div');
        r.id = 'sp-ripple';
        const sz = 28;
        Object.assign(r.style, {
          width: sz + 'px', height: sz + 'px',
          top:  (cy - sz / 2) + 'px',
          left: (cx - sz / 2) + 'px',
        });
        document.documentElement.appendChild(r);
        setTimeout(() => r.remove(), 600);
      }

      // Cursor stays persistent for the whole session — no auto-hide. The
      // previous 10s timeout meant the cursor vanished during the long LLM
      // thinking phases between actions, which was the most common user
      // complaint. cdpClearOverlay() removes it cleanly at end-of-task.
    })()
  `;
  // Fire-and-forget — do not await, visual feedback must not block automation
  bridge.send('Runtime.evaluate', { expression: script }).catch(() => {});
}

/**
 * Plant the cursor at the viewport centre so the user sees Spider "alive" on
 * the page immediately when a session starts — before any tool has run.
 * Idempotent: harmless if called multiple times.
 */
export function cdpInitOverlay(bridge: CdpBridge): void {
  const script = `
    (() => {
      const CSS = ${JSON.stringify(OVERLAY_CSS)};
      const SVG = ${JSON.stringify(CURSOR_SVG_INLINE)};

      if (!document.getElementById('sp-styles')) {
        const s = document.createElement('style');
        s.id = 'sp-styles';
        s.textContent = CSS;
        (document.head || document.documentElement).appendChild(s);
      }

      // Top-of-page status banner. Even when the cursor is obscured by
      // iframes or modal overlays, this banner remains visible and tells
      // the user "Spider is alive and working on this tab."
      if (!document.getElementById('sp-banner')) {
        const b = document.createElement('div');
        b.id = 'sp-banner';
        b.innerHTML =
          '<span id="sp-banner-dot"></span>' +
          '<span id="sp-banner-label">SPIDER IS WORKING</span>';
        document.documentElement.appendChild(b);
      }

      // Place cursor near top-centre of viewport on first appearance so it's
      // visible regardless of page content layout.
      if (!document.getElementById('sp-cursor')) {
        const cur = document.createElement('div');
        cur.id = 'sp-cursor';
        cur.innerHTML = SVG + '<span id="sp-clabel">Spider</span>';
        document.documentElement.appendChild(cur);
        Object.assign(cur.style, {
          top:  Math.max(60, window.innerHeight * 0.25) + 'px',
          left: Math.max(60, window.innerWidth  * 0.5) + 'px',
          opacity: '1',
        });
      }
    })()
  `;
  bridge.send('Runtime.evaluate', { expression: script }).catch(() => {});
}

/** Remove all Spider overlay elements from the page. */
export function cdpClearOverlay(bridge: CdpBridge): void {
  bridge.send('Runtime.evaluate', {
    expression: `
      (() => {
        ['sp-ring','sp-cursor','sp-ripple','sp-styles','sp-banner'].forEach(id => {
          document.getElementById(id)?.remove();
        });
        document.querySelectorAll('.sp-badge').forEach(b => b.remove());
        clearTimeout(window.__spOvTimer);
      })()
    `,
  }).catch(() => {});
}

// ── Public tool functions ─────────────────────────────────────────────────────

/**
 * Click the element matching `target` (text label, aria-label, placeholder…).
 * Mirrors: browser_click
 */
export async function cdpClick(bridge: CdpBridge, target: string): Promise<CdpResult> {
  const rect = await findCoords(bridge, target);
  if (!rect) {
    return { ok: false, error: `Element not found: "${target}"` };
  }

  const { x, y } = rect;
  const base = { x, y, button: 'left' as const, clickCount: 1, modifiers: 0 };

  // Show amber ring + yellow cursor BEFORE dispatching events (visual first)
  cdpShowOverlay(bridge, rect, 'click');

  try {
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved' });
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
    return {
      ok: true,
      result: `Clicked "${target}" at (${Math.round(x)}, ${Math.round(y)})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Click failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Type `text` into the field identified by `target`.
 * Uses React-compatible native setter + Input.insertText for belt-and-suspenders.
 * Mirrors: browser_type / browser_fill
 */
export async function cdpType(
  bridge: CdpBridge,
  target: string,
  text: string,
): Promise<CdpResult> {
  // Show typing overlay before we start (cursor shows "typing…")
  const rect = await findCoords(bridge, target);
  if (rect) cdpShowOverlay(bridge, rect, 'type');

  // Phase 1: JS fill (handles React controlled inputs)
  const filled = await bridge.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
    expression: `(${FILL_FN})(${JSON.stringify(target)}, ${JSON.stringify(text)})`,
    returnByValue: true,
  }).catch(() => null);

  if (filled?.result?.value) {
    return { ok: true, result: `Typed "${text}" into "${target}"` };
  }

  // Phase 2: Click to focus, then CDP insertText (handles vanilla inputs)
  const clickRes = await cdpClick(bridge, target);
  if (!clickRes.ok) {
    return { ok: false, error: `Cannot find field "${target}"` };
  }

  try {
    // Clear existing value first
    await bridge.send('Runtime.evaluate', {
      expression: `
        (() => {
          const el = document.activeElement;
          if (el && 'value' in el) { el.value = ''; el.dispatchEvent(new Event('input',{bubbles:true})); }
        })()
      `,
    });
    // Type new text character-by-character via insertText (triggers key events)
    await bridge.send('Input.insertText', { text });
    // Fire change event
    await bridge.send('Runtime.evaluate', {
      expression: `document.activeElement?.dispatchEvent(new Event('change',{bubbles:true}))`,
    });
    return { ok: true, result: `Typed "${text}" into "${target}"` };
  } catch (err) {
    return {
      ok: false,
      error: `Type failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Fill multiple form fields at once.
 * Mirrors: browser_fill (bulk variant)
 */
export async function cdpFillForm(
  bridge: CdpBridge,
  fields: Record<string, string>,
): Promise<CdpResult> {
  const succeeded: string[] = [];
  const failed: string[] = [];

  for (const [label, value] of Object.entries(fields)) {
    const res = await cdpType(bridge, label, String(value));
    if (res.ok) succeeded.push(`"${label}"`);
    else failed.push(`"${label}": ${res.error ?? 'not found'}`);
  }

  if (succeeded.length === 0) {
    return { ok: false, error: `No fields filled. ${failed.join('; ')}` };
  }
  const msg = `Filled ${succeeded.length} field(s): ${succeeded.join(', ')}`;
  return {
    ok: true,
    result: failed.length > 0 ? `${msg}. Failed: ${failed.join('; ')}` : msg,
  };
}

/**
 * Scroll the page up or down.
 * Mirrors: browser_scroll
 */
export async function cdpScroll(
  bridge: CdpBridge,
  direction: string,
  amount: number,
  selector?: string,
): Promise<CdpResult> {
  const deltaY = direction === 'up' ? -amount : amount;

  // H-6 fix: if a CSS selector is provided, dispatch the wheel event at the
  // center of that element so the element's own scroll handler fires — not
  // the main window. This fixes Gmail inbox, Slack threads, side panels, etc.
  if (selector) {
    const selectorJson = JSON.stringify(selector);
    const res = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
      expression: `(function(){
        var el = document.querySelector(${selectorJson});
        if (!el) return JSON.stringify({ error: 'Element not found: ' + ${selectorJson} });
        var r = el.getBoundingClientRect();
        return JSON.stringify({ cx: Math.round(r.left + r.width/2), cy: Math.round(r.top + r.height/2) });
      })()`,
      returnByValue: true,
    }).catch(() => null);

    const parsed = (() => {
      try { return JSON.parse(res?.result?.value ?? '{}') as { cx?: number; cy?: number; error?: string }; }
      catch { return {}; }
    })();

    if (parsed.error) {
      return { ok: false, error: parsed.error };
    }
    if (parsed.cx !== undefined && parsed.cy !== undefined) {
      cdpShowOverlay(bridge, { x: parsed.cx, y: parsed.cy, top: parsed.cy - 30, left: parsed.cx - 30, width: 60, height: 60 }, 'scroll');
      try {
        await bridge.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: parsed.cx,
          y: parsed.cy,
          deltaX: 0,
          deltaY,
          modifiers: 0,
        });
        return { ok: true, result: `Scrolled "${selector}" ${direction} by ${amount}px` };
      } catch (err) {
        return { ok: false, error: `Container scroll failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }
  }

  // R-2 fix: use the actual viewport centre from the page, not a hardcoded
  // (640,360) that fails on mobile-sized viewports and non-body scroll containers.
  const viewportRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `JSON.stringify({ w: window.innerWidth, h: window.innerHeight })`,
    returnByValue: true,
  }).catch(() => null);

  const vp = (() => {
    try { return JSON.parse(viewportRes?.result?.value ?? '{}') as { w: number; h: number }; }
    catch { return { w: 1280, h: 720 }; }
  })();

  const cx = Math.round(vp.w / 2);
  const cy = Math.round(vp.h / 2);

  cdpShowOverlay(bridge, { x: cx, y: cy, top: cy - 30, left: cx - 30, width: 60, height: 60 }, 'scroll');

  try {
    await bridge.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: cx,
      y: cy,
      deltaX: 0,
      deltaY,
      modifiers: 0,
    });
    return { ok: true, result: `Scrolled ${direction} by ${amount}px` };
  } catch (err) {
    return {
      ok: false,
      error: `Scroll failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Rich page snapshot: indexed interactive elements + main text content.
 * Mirrors: browser_snapshot.
 *
 * Each interactive element gets an integer index `idx` plus a stored bounding
 * box so that subsequent `click_element` / `type_element` tools can dispatch
 * by index — much more reliable than text matching.
 */
export async function cdpSnapshot(bridge: CdpBridge, tabId?: number): Promise<CdpResult> {
  // URL + title
  const metaRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `JSON.stringify({ url: location.href, title: document.title })`,
    returnByValue: true,
  }).catch(() => null);

  const meta = (() => {
    try { return JSON.parse(metaRes?.result?.value ?? '{}') as { url: string; title: string }; }
    catch { return { url: 'unknown', title: 'unknown' }; }
  })();

  // Clear any stale data-sp-idx attributes from a previous snapshot so we never
  // accidentally look up an element that was removed or re-ordered since then.
  await bridge.send('Runtime.evaluate', {
    expression: `document.querySelectorAll('[data-sp-idx]').forEach(el => el.removeAttribute('data-sp-idx'))`,
  }).catch(() => {});

  // Indexed interactive elements — each gets an idx + bounding rect.
  // SHADOW DOM support: the inner helper queryAllDeep pierces shadow roots so that
  // web-component based UIs (Salesforce, Shopify, Lit, Stencil) are visible.
  // INDEX CONSISTENCY: we stamp data-sp-idx="N" on every element so that
  // cdpClickByIndex can retrieve it via querySelector('[data-sp-idx="N"]') instead
  // of using nth-child position, which diverges from the snapshot order after a scroll.
  const indexedRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        // Shadow-piercing deep querySelectorAll — traverses all shadow roots recursively.
        function queryAllDeep(selector, root) {
          root = root || document;
          const found = [];
          try { found.push(...root.querySelectorAll(selector)); } catch(e) {}
          const all = [];
          try { all.push(...root.querySelectorAll('*')); } catch(e) {}
          for (const el of all) {
            if (el.shadowRoot) found.push(...queryAllDeep(selector, el.shadowRoot));
          }
          return found;
        }

        const SELECTOR =
          'input:not([type="hidden"]):not([disabled]),' +
          'select:not([disabled]),' +
          'textarea:not([disabled]),' +
          'button:not([disabled]),' +
          'a[href],' +
          '[role="button"]:not([aria-disabled="true"]),' +
          '[role="link"],' +
          '[role="checkbox"],' +
          '[role="radio"],' +
          '[role="tab"],' +
          '[role="menuitem"],' +
          '[role="option"],' +
          '[role="treeitem"],' +
          '[contenteditable="true"]';

        // ── Phase 1: standard interactive elements ──────────────────────────────
        const standardEls = new Set(queryAllDeep(SELECTOR));

        // ── Phase 2: tab discovery — catches ANY element type used as a tab
        // Many editors use <li>, <span>, <div> with onclick but no ARIA role.
        // We look for tablist containers (by role OR common class names) and
        // collect ALL their direct children that have visible text, regardless
        // of element tag. Duplicates with Phase 1 are merged, not doubled.
        const TAB_CONTAINER_SEL =
          '[role="tablist"],' +
          '.tabs,' +
          '.tab-list,' +
          '.tablist,' +
          '.tab-bar,' +
          '.tabbar,' +
          '.tab-strip,' +
          '.nav-tabs,' +
          '.editor-tabs,' +
          '.code-tabs,' +
          '.file-tabs,' +
          '[class*="tabBar"],' +
          '[class*="TabBar"],' +
          '[class*="tab-bar"],' +
          '[class*="tabList"],' +
          '[class*="TabList"]';

        const tabEls = new Set();
        document.querySelectorAll(TAB_CONTAINER_SEL).forEach(container => {
          // Collect direct children AND one level of grandchildren (handles ul > li or div > span patterns)
          const children = [...container.children];
          for (const child of children) {
            const r = child.getBoundingClientRect();
            const text = (child.textContent || '').trim();
            // Only include if it's small (tab-sized), visible, and has text — not a large content pane
            if (r.width > 4 && r.height > 4 && r.height < 80 && text && text.length < 100) {
              tabEls.add(child);
            }
            // Also check one level deeper (e.g. <ul class="tabs"><li><a>Tab</a></li></ul>)
            for (const grandchild of child.children) {
              const gr = grandchild.getBoundingClientRect();
              const gt = (grandchild.textContent || '').trim();
              if (gr.width > 4 && gr.height > 4 && gr.height < 80 && gt && gt.length < 100) {
                tabEls.add(grandchild);
              }
            }
          }
        });

        // Merge: tab elements go first (so they get low indices), then the rest
        const allEls = [...tabEls, ...standardEls.values()].filter((el, i, arr) => arr.indexOf(el) === i);

        return JSON.stringify(
          allEls
            .map(el => {
              const r = el.getBoundingClientRect();
              return { el, r };
            })
            .filter(({ r }) =>
              r.width > 4 && r.height > 4 &&
              r.top < (window.innerHeight + 200) &&
              r.bottom > -100
            )
            .slice(0, 160)
            .map(({ el, r }, i) => {
              const idx = i + 1;
              // Stamp the element with its index — cdpClickByIndex queries by this
              // attribute, not by array position, eliminating the snapshot/click
              // index mismatch on pages with off-screen elements.
              try { el.setAttribute('data-sp-idx', String(idx)); } catch(e) {}
              const tag = el.tagName.toLowerCase();
              const type = (el.type || '').toLowerCase();
              const tagType = tag + (type ? '[' + type + ']' : '');
              const ariaRole = (el.getAttribute('role') || '').toLowerCase();
              // A tab if: explicit role, or child of tablist container, or in tabEls
              const isTab = tabEls.has(el) ||
                ariaRole === 'tab' ||
                (el.parentElement && (
                  (el.parentElement.getAttribute('role') || '') === 'tablist' ||
                  el.parentElement.classList.contains('tabs') ||
                  el.parentElement.classList.contains('tab-list') ||
                  el.parentElement.classList.contains('tablist') ||
                  el.parentElement.classList.contains('tab-bar') ||
                  el.parentElement.classList.contains('tabbar')
                ));
              const isSelected = isTab && (
                el.getAttribute('aria-selected') === 'true' ||
                el.getAttribute('aria-current') === 'page' ||
                el.classList.contains('active') ||
                el.classList.contains('selected') ||
                el.classList.contains('current') ||
                el.classList.contains('is-active') ||
                el.classList.contains('is-selected')
              );
              const role =
                (tag === 'input' && /^(text|email|password|search|url|tel|number|date)$/.test(type)) ||
                tag === 'textarea' || el.getAttribute('contenteditable') === 'true'
                  ? 'typeable'
                  : tag === 'select'
                  ? 'selectable'
                  : isTab
                  ? (isSelected ? 'tab-active' : 'tab')
                  : 'clickable';
              const text = (
                (el.labels && el.labels[0] && el.labels[0].textContent) ||
                el.getAttribute('aria-label') ||
                el.getAttribute('placeholder') ||
                (el.textContent || '').trim() ||
                el.value ||
                el.name ||
                el.id ||
                tagType
              ).replace(/\\s+/g, ' ').trim().slice(0, 150);
              // Compute screen-quadrant position so the LLM knows WHERE the element is.
              // Vertical: top (top 33%), mid (middle 33%), bot (bottom 33%)
              // Horizontal: left (left 33%), center (middle 33%), right (right 33%)
              const cx = r.left + r.width / 2;
              const cy = r.top + r.height / 2;
              const vRow = cy < window.innerHeight * 0.33 ? 'top'
                         : cy < window.innerHeight * 0.66 ? 'mid' : 'bot';
              const vCol = cx < window.innerWidth * 0.33 ? 'left'
                         : cx < window.innerWidth * 0.66 ? 'center' : 'right';

              // Detect container context — helps the LLM know if it's in a modal,
              // sidebar, or overlay rather than the main page.
              // Wrapped in try/catch because SVGElement.className returns SVGAnimatedString
              // (not a string), and .getAttribute may throw on some shadow DOM elements.
              let container = 'main';
              try {
                let node = el.parentElement;
                while (node && node !== document.body && node !== document.documentElement) {
                  const role2 = (node.getAttribute ? node.getAttribute('role') || '' : '').toLowerCase();
                  // Use String() to safely convert SVGAnimatedString → string
                  const cls = typeof node.className === 'string' ? node.className : String(node.className?.baseVal ?? '');
                  const st = window.getComputedStyle(node);
                  if (role2 === 'dialog' || /modal|dialog|popup|overlay/i.test(cls)
                      || (st.position === 'fixed' && parseInt(st.zIndex || '0') > 100)) {
                    container = 'modal'; break;
                  }
                  if (role2 === 'complementary' || /sidebar|side.panel|drawer/i.test(cls)) {
                    container = 'sidebar'; break;
                  }
                  if (/dropdown|menu|listbox|popover/i.test(cls) || role2 === 'listbox' || role2 === 'menu') {
                    container = 'dropdown'; break;
                  }
                  node = node.parentElement;
                }
              } catch(e) { /* container detection is best-effort; default stays 'main' */ }

              return {
                idx,
                type: tagType,
                role,
                text,
                pos: vRow + '-' + vCol,
                container,
                rect: {
                  x: cx,
                  y: cy,
                  top: r.top, left: r.left,
                  width: r.width, height: r.height,
                },
              };
            })
        );
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const indexed = (() => {
    try {
      return JSON.parse(indexedRes?.result?.value ?? '[]') as IndexedElement[];
    } catch { return []; }
  })();

  // Persist registry so click_element / type_element can resolve indices.
  if (tabId !== undefined) {
    setElementRegistry(tabId, indexed);
  }

  // Draw numbered badges on the page so the user (and the screenshot the LLM
  // sees next) can correlate the index list with visible elements.
  cdpShowNumberedBadges(bridge, indexed);

  // Main page text (strips nav/footer/script noise)
  const textRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const clone = document.body.cloneNode(true);
        clone.querySelectorAll('script, style, svg, nav, footer, header, [aria-hidden="true"]')
          .forEach(el => el.remove());
        // 4 000 chars ≈ 1 000 tokens — enough for articles and long forms while
        // staying well under the context budget even after compression.
        return (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 4000);
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const mainText = textRes?.result?.value ?? '';

  const snapshot = {
    url: meta.url,
    title: meta.title,
    // Surface the indexed list as `interactive` for backwards compat with snapshot.ts
    // pos and container give the LLM spatial context for every element:
    //   pos       = screen quadrant e.g. "bot-right"
    //   container = surrounding context e.g. "modal", "sidebar", "main"
    // Together they let the agent reason about WHERE elements are without vision.
    interactive: indexed.map((e) => ({
      idx: e.idx,
      type: e.type,
      text: e.text,
      role: e.role,
      pos: e.pos,
      container: e.container,
    })),
    mainText,
  };

  return { ok: true, result: JSON.stringify(snapshot) };
}

// ── Numbered-badge overlay ─────────────────────────────────────────────────────
// Paints small colour-coded numbers next to every interactive element. Yellow =
// clickable, blue = typeable, purple = selectable. The LLM sees these in the
// next screenshot, which lets it confidently pick an index.

function cdpShowNumberedBadges(bridge: CdpBridge, elements: IndexedElement[]): void {
  if (elements.length === 0) return;

  const items = JSON.stringify(elements.map((e) => ({
    idx: e.idx, top: e.rect.top, left: e.rect.left, role: e.role,
  })));

  const script = `
    (() => {
      // Wipe stale badges
      document.querySelectorAll('.sp-badge').forEach(b => b.remove());
      const items = ${items};
      const FRAG = document.createDocumentFragment();
      for (const { idx, top, left, role } of items) {
        const b = document.createElement('div');
        b.className = 'sp-badge';
        b.textContent = idx;
        const bg = role === 'typeable'    ? '#3b82f6'
                 : role === 'selectable' ? '#8b5cf6'
                 : role === 'tab-active' ? '#0f9488'
                 : role === 'tab'        ? '#5eacad'
                                         : '#f1a826';
        Object.assign(b.style, {
          position: 'fixed',
          top:  (top - 9) + 'px',
          left: Math.max(2, left - 4) + 'px',
          background: bg,
          color: '#fff',
          font: '700 9px/1.4 system-ui,-apple-system,sans-serif',
          padding: '1px 5px 2px',
          borderRadius: '3px',
          zIndex: '2147483644',
          pointerEvents: 'none',
          boxShadow: '0 1px 3px rgba(0,0,0,.45)',
          minWidth: '12px',
          textAlign: 'center',
          letterSpacing: '.02em',
        });
        FRAG.appendChild(b);
      }
      (document.documentElement || document.body).appendChild(FRAG);
    })()
  `;
  bridge.send('Runtime.evaluate', { expression: script }).catch(() => {});
}

/** Remove the numbered index badges from the page. */
export function cdpClearBadges(bridge: CdpBridge): void {
  bridge.send('Runtime.evaluate', {
    expression: `document.querySelectorAll('.sp-badge').forEach(b => b.remove())`,
  }).catch(() => {});
}

// ── Index-based tools (browser-use style) ─────────────────────────────────────

/**
 * Click the element registered at `index` from the most recent snapshot.
 * Bypasses fragile text matching entirely.
 */
export async function cdpClickByIndex(
  bridge: CdpBridge,
  tabId: number,
  index: number,
): Promise<CdpResult> {
  // R-1: restore from session storage if the in-memory registry was cleared by a SW restart.
  const elements = await restoreElementRegistry(tabId);
  const el = elements.find((e) => e.idx === index);
  if (!el) {
    return {
      ok: false,
      error: `No element [${index}] in current snapshot. Call read_page first to rebuild the index.`,
    };
  }

  // INDEX-CONSISTENT CLICK: look up the element by its data-sp-idx attribute which
  // was stamped during cdpSnapshot. This is the only reliable way to find the same
  // element at click time — nth-child position diverges from snapshot order on any
  // page where elements exist outside the snapshot's viewport filter.
  const liveRectRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        // Query by the fingerprint attribute stamped at snapshot time.
        // Falls back to searching in shadow roots if the element is inside a shadow DOM.
        function findByIdx(idx, root) {
          root = root || document;
          const direct = root.querySelector('[data-sp-idx="' + idx + '"]');
          if (direct) return direct;
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) {
              const found = findByIdx(idx, el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }
        const el = findByIdx(${index});
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return null;
        return JSON.stringify({ x: r.left + r.width/2, y: r.top + r.height/2, top: r.top, left: r.left, width: r.width, height: r.height });
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const liveRect = (() => {
    try { return liveRectRes?.result?.value ? JSON.parse(liveRectRes.result.value) as ElementRect : null; }
    catch { return null; }
  })();

  // Item 2 fix: NEVER fall back to stored (potentially stale) coordinates.
  // If the live DOM lookup failed, the element moved or disappeared — return a
  // clear error so the agent knows to call read_page before retrying.
  // Old behaviour: `liveRect ?? el.rect` → could click on empty space silently.
  if (!liveRect) {
    return {
      ok: false,
      error: `Element [${index}] "${el.text}" moved or disappeared after the page changed. Call read_page to rebuild the screen map, then retry.`,
    };
  }
  const rect = liveRect;
  const { x, y } = rect;

  // Show the amber ring + cursor on the target before clicking
  cdpShowOverlay(bridge, rect, 'click');

  const base = { x, y, button: 'left' as const, clickCount: 1, modifiers: 0 };
  try {
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved' });
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
    return {
      ok: true,
      result: `Clicked [${index}] "${el.text}" at (${Math.round(x)}, ${Math.round(y)})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Click failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Type `text` into the element at `index`. Focuses the field first, clears its
 * value React-compatibly, then dispatches insertText.
 */
export async function cdpTypeByIndex(
  bridge: CdpBridge,
  tabId: number,
  index: number,
  text: string,
): Promise<CdpResult> {
  // R-1: restore from session storage if the in-memory registry was cleared by a SW restart.
  const elements = await restoreElementRegistry(tabId);
  const el = elements.find((e) => e.idx === index);
  if (!el) {
    return {
      ok: false,
      error: `No element [${index}] in current snapshot. Call read_page first.`,
    };
  }

  // Same data-sp-idx lookup as cdpClickByIndex — ensures we type into the exact
  // element from the snapshot, not the Nth element in current DOM order.
  const typeRectRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        function findByIdx(idx, root) {
          root = root || document;
          const direct = root.querySelector('[data-sp-idx="' + idx + '"]');
          if (direct) return direct;
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) { const f = findByIdx(idx, el.shadowRoot); if (f) return f; }
          }
          return null;
        }
        const el = findByIdx(${index});
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return null;
        return JSON.stringify({ x: r.left + r.width/2, y: r.top + r.height/2, top: r.top, left: r.left, width: r.width, height: r.height });
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const liveTypeRect = (() => {
    try { return typeRectRes?.result?.value ? JSON.parse(typeRectRes.result.value) as ElementRect : null; }
    catch { return null; }
  })();

  // Same safety rule as cdpClickByIndex: never use stale stored coordinates.
  if (!liveTypeRect) {
    return {
      ok: false,
      error: `Element [${index}] "${el.text}" moved or disappeared after the page changed. Call read_page to rebuild the screen map, then retry.`,
    };
  }
  const typeRect = liveTypeRect;

  // Show the ring + "typing" cursor before we start touching the field
  cdpShowOverlay(bridge, typeRect, 'type');

  // Click to focus, set value React-compatibly, fire input + change events
  const { x, y } = typeRect;
  const base = { x, y, button: 'left' as const, clickCount: 1, modifiers: 0 };
  try {
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved' });
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
    await bridge.send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
  } catch { /* focus is best-effort; insertText still works if it fails */ }

  // Try React-compatible setter first
  const setRes = await bridge.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const el = document.activeElement;
        if (!el) return false;
        const proto = Object.getPrototypeOf(el);
        const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (nativeSetter) nativeSetter.call(el, ${JSON.stringify(text)});
        else if ('value' in el) el.value = ${JSON.stringify(text)};
        else if (el.contentEditable === 'true') el.textContent = ${JSON.stringify(text)};
        else return false;
        el.dispatchEvent(new Event('input',  { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  if (setRes?.result?.value) {
    return { ok: true, result: `Typed "${text}" into [${index}] "${el.text}"` };
  }

  // Fallback: select-all then insertText so we replace, not append.
  // Without clearing first, a field containing "old" becomes "oldnew" — wrong.
  try {
    // Select all existing content and delete it before typing
    await bridge.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 });
    await bridge.send('Input.dispatchKeyEvent', { type: 'keyUp',   key: 'a', modifiers: 2, windowsVirtualKeyCode: 65 });
    await bridge.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', windowsVirtualKeyCode: 46 });
    await bridge.send('Input.dispatchKeyEvent', { type: 'keyUp',   key: 'Delete', windowsVirtualKeyCode: 46 });
    await bridge.send('Input.insertText', { text });
    return { ok: true, result: `Typed "${text}" into [${index}] "${el.text}"` };
  } catch (err) {
    return {
      ok: false,
      error: `Type failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Wait until `target` text appears anywhere on the page (polls every 500 ms).
 * Mirrors: browser_wait_for
 */
export async function cdpWaitFor(
  bridge: CdpBridge,
  target: string,
  timeout: number,
): Promise<CdpResult> {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    // M-1 fix: check both innerText AND the full DOM textContent (catches elements
    // with opacity:0, visibility:hidden, or inside shadow roots). innerText is
    // synchronous and misses content added by React/Vue after a state update —
    // textContent catches it even before the element is fully painted.
    const found = await bridge.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
      expression: `
        (() => {
          const t = ${JSON.stringify(target.toLowerCase())};
          if ((document.body.innerText || '').toLowerCase().includes(t)) return true;
          if ((document.body.textContent || '').toLowerCase().includes(t)) return true;
          // Also check shadow DOM — walk all shadow roots one level deep
          for (const el of document.querySelectorAll('*')) {
            if (el.shadowRoot) {
              if ((el.shadowRoot.textContent || '').toLowerCase().includes(t)) return true;
            }
          }
          return false;
        })()
      `,
      returnByValue: true,
    }).catch(() => null);

    if (found?.result?.value) {
      return { ok: true, result: `Found "${target}" on page` };
    }
    await new Promise<void>((r) => setTimeout(r, 300));
  }

  return {
    ok: false,
    error: `Timed out after ${timeout}ms waiting for "${target}"`,
  };
}

/**
 * H-5 fix: Wait for a CSS-selected element to reach a specific state.
 * Handles: visible, hidden, enabled, disabled.
 * Polls every 150ms to balance responsiveness vs. CPU cost.
 */
export async function cdpWaitForElement(
  bridge: CdpBridge,
  selector: string,
  state: 'visible' | 'hidden' | 'enabled' | 'disabled',
  timeout: number,
): Promise<CdpResult> {
  const deadline = Date.now() + timeout;
  const selectorJson = JSON.stringify(selector);
  const stateCheck = (() => {
    switch (state) {
      case 'visible':   return `(function(){var e=document.querySelector(${selectorJson});return e!=null&&e.offsetWidth>0&&e.offsetHeight>0&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';})()`;
      case 'hidden':    return `(function(){var e=document.querySelector(${selectorJson});return e==null||e.offsetWidth===0||e.offsetHeight===0||getComputedStyle(e).display==='none'||getComputedStyle(e).visibility==='hidden';})()`;
      case 'enabled':   return `(function(){var e=document.querySelector(${selectorJson});return e!=null&&!e.disabled&&!e.hasAttribute('disabled')&&!e.classList.contains('disabled')&&e.getAttribute('aria-disabled')!=='true';})()`;
      case 'disabled':  return `(function(){var e=document.querySelector(${selectorJson});return e!=null&&(e.disabled||e.hasAttribute('disabled')||e.classList.contains('disabled')||e.getAttribute('aria-disabled')==='true');})()`;
    }
  })();

  while (Date.now() < deadline) {
    const res = await bridge.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
      expression: stateCheck,
      returnByValue: true,
    }).catch(() => null);

    if (res?.result?.value === true) {
      return { ok: true, result: `Element "${selector}" reached state: ${state}` };
    }
    await new Promise<void>((r) => setTimeout(r, 150));
  }

  return {
    ok: false,
    error: `Timed out after ${timeout}ms waiting for element "${selector}" to be ${state}`,
  };
}

/**
 * Evaluate arbitrary JavaScript in the page context.
 * Mirrors: browser_evaluate
 */
export async function cdpEvaluate(
  bridge: CdpBridge,
  expression: string,
): Promise<CdpResult> {
  const res = await bridge.send<{
    result: { type: string; value?: unknown; description?: string };
    exceptionDetails?: { text: string };
  }>('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }).catch((err) => ({ error: String(err) }));

  if ('error' in res) return { ok: false, error: res.error };

  const r = (res as { result: { value?: unknown; description?: string }; exceptionDetails?: { text: string } });
  if (r.exceptionDetails) {
    return { ok: false, error: r.exceptionDetails.text };
  }
  const val = r.result.value ?? r.result.description ?? 'undefined';
  return {
    ok: true,
    result: typeof val === 'object' ? JSON.stringify(val) : String(val),
  };
}

/**
 * Press a named keyboard key (Enter, Tab, Escape, ArrowDown, etc.).
 * Mirrors: browser_press_key
 */
export async function cdpPressKey(bridge: CdpBridge, key: string): Promise<CdpResult> {
  // CDP key names differ slightly from DOM key names in some cases.
  const keyMap: Record<string, string> = {
    Enter: 'Return',
    Tab: 'Tab',
    Escape: 'Escape',
    Backspace: 'Backspace',
    Delete: 'Delete',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'Prior',
    PageDown: 'Next',
    Space: ' ',
    // Function keys
    F1: 'F1', F2: 'F2', F3: 'F3', F4: 'F4', F5: 'F5',
    F6: 'F6', F7: 'F7', F8: 'F8', F9: 'F9', F10: 'F10',
    F11: 'F11', F12: 'F12',
  };

  // M-4 fix: parse modifier combos like "Ctrl+A", "Ctrl+Shift+Z", "Meta+C".
  // Split on '+', last segment is the base key, preceding segments are modifiers.
  const parts = key.split('+');
  const baseKey = parts[parts.length - 1];
  const modifierParts = parts.slice(0, -1).map((m) => m.trim().toLowerCase());

  let modifiers = 0;
  if (modifierParts.includes('alt'))   modifiers |= 1;
  if (modifierParts.includes('ctrl') || modifierParts.includes('control')) modifiers |= 2;
  if (modifierParts.includes('meta') || modifierParts.includes('cmd') || modifierParts.includes('command')) modifiers |= 4;
  if (modifierParts.includes('shift')) modifiers |= 8;

  const nativeKey = keyMap[baseKey] ?? baseKey;

  // Virtual key codes for common keys (required by some browsers/sites)
  const vkMap: Record<string, number> = {
    'a': 65, 'b': 66, 'c': 67, 'd': 68, 'e': 69, 'f': 70, 'g': 71,
    'h': 72, 'i': 73, 'j': 74, 'k': 75, 'l': 76, 'm': 77, 'n': 78,
    'o': 79, 'p': 80, 'q': 81, 'r': 82, 's': 83, 't': 84, 'u': 85,
    'v': 86, 'w': 87, 'x': 88, 'y': 89, 'z': 90,
    'A': 65, 'B': 66, 'C': 67, 'Z': 90,
    'Return': 13, 'Tab': 9, 'Escape': 27, 'Backspace': 8, 'Delete': 46,
    'Up': 38, 'Down': 40, 'Left': 37, 'Right': 39,
    'Home': 36, 'End': 35, 'Prior': 33, 'Next': 34,
  };
  const vkCode = vkMap[nativeKey] ?? vkMap[baseKey.toLowerCase()] ?? 0;

  try {
    await bridge.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: nativeKey,
      modifiers,
      windowsVirtualKeyCode: vkCode,
    });
    await new Promise<void>((r) => setTimeout(r, 30));
    await bridge.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: nativeKey,
      modifiers,
      windowsVirtualKeyCode: vkCode,
    });
    return { ok: true, result: `Pressed key "${key}"` };
  } catch (err) {
    return {
      ok: false,
      error: `Key press failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Hover over an element (dispatches mousemove to its centre).
 * Mirrors: browser_hover
 */
export async function cdpHover(bridge: CdpBridge, target: string): Promise<CdpResult> {
  const coords = await findCoords(bridge, target);
  if (!coords) return { ok: false, error: `Element not found: "${target}"` };

  await bridge.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: coords.x,
    y: coords.y,
    button: 'none',
    modifiers: 0,
  });
  return { ok: true, result: `Hovered over "${target}"` };
}

/**
 * Select an <option> inside a <select> by its visible text.
 * Mirrors: browser_select
 */
export async function cdpSelect(
  bridge: CdpBridge,
  target: string,
  value: string,
): Promise<CdpResult> {
  const res = await bridge.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const lc = ${JSON.stringify(target.toLowerCase())};
        const val = ${JSON.stringify(value)};
        const selects = [...document.querySelectorAll('select')];
        for (const sel of selects) {
          const id = (sel.id + ' ' + sel.name + ' ' + (sel.ariaLabel || '')).toLowerCase();
          const lbl = sel.labels?.[0]?.textContent?.toLowerCase() || '';
          if (id.includes(lc) || lbl.includes(lc)) {
            for (const opt of sel.options) {
              if (opt.text.toLowerCase().includes(val.toLowerCase()) || opt.value.toLowerCase() === val.toLowerCase()) {
                sel.value = opt.value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
                sel.dispatchEvent(new Event('input',  { bubbles: true }));
                return true;
              }
            }
          }
        }
        return false;
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  return res?.result?.value
    ? { ok: true, result: `Selected "${value}" in "${target}"` }
    : { ok: false, error: `Could not select "${value}" in "${target}"` };
}

/**
 * Take a JPEG screenshot of the visible viewport.
 * Mirrors: browser_screenshot
 */
export async function cdpScreenshot(bridge: CdpBridge): Promise<CdpResult> {
  const res = await bridge.send<{ data: string }>('Page.captureScreenshot', {
    format: 'jpeg',
    quality: 75,
    captureBeyondViewport: false,
  }).catch((err) => ({ error: String(err) }));

  if ('error' in res) return { ok: false, error: res.error };
  return { ok: true, result: `data:image/jpeg;base64,${(res as { data: string }).data}` };
}

// ── Network request capture ────────────────────────────────────────────────────
// Uses the Performance API (already available in every page, no CDP events needed).
// Captures XHR and fetch calls with URLs, timing, and status codes.
// For JSON API responses, the agent can use evaluate() to re-fetch if needed.

/**
 * Get recent XHR/fetch network requests from the page's Performance API.
 * Returns a formatted list of API calls with URL, type, and duration.
 * The agent can use this to discover what data endpoints a page is hitting,
 * then use evaluate() to fetch specific endpoints directly.
 */
export async function cdpGetNetworkRequests(
  bridge: CdpBridge,
  maxEntries = 25,
): Promise<CdpResult> {
  const res = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const entries = performance.getEntriesByType('resource')
          .filter(e => {
            const t = e.initiatorType;
            // Only API calls — skip static assets
            return t === 'fetch' || t === 'xmlhttprequest' || t === 'other';
          })
          .slice(-${maxEntries})
          .map(e => ({
            url: e.name.length > 150 ? e.name.slice(0, 147) + '…' : e.name,
            type: e.initiatorType === 'xmlhttprequest' ? 'XHR' : e.initiatorType.toUpperCase(),
            durationMs: Math.round(e.duration),
            transferSize: e.transferSize || 0,
          }));
        return JSON.stringify(entries);
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const raw = res?.result?.value;
  if (!raw) return { ok: true, result: 'No network requests found (Performance API unavailable).' };

  try {
    const entries = JSON.parse(raw) as Array<{
      url: string; type: string; durationMs: number; transferSize: number;
    }>;
    if (entries.length === 0) {
      return { ok: true, result: 'No XHR/fetch requests captured yet on this page.' };
    }
    const lines = entries.map((e, i) => {
      const sizeStr = e.transferSize > 0 ? ` ${Math.round(e.transferSize / 1024)}KB` : '';
      return `${i + 1}. [${e.type}] ${e.url} — ${e.durationMs}ms${sizeStr}`;
    });
    return {
      ok: true,
      result: `Recent API calls (${entries.length}):\n${lines.join('\n')}\n\nTip: use evaluate("fetch('URL').then(r=>r.text())") to read a specific response.`,
    };
  } catch {
    return { ok: false, error: 'Failed to parse network entries.' };
  }
}

// ── Cookie management ──────────────────────────────────────────────────────────

interface CdpCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
}

/**
 * Get all cookies for the current page via CDP Network.getCookies.
 * Returns a formatted summary; sensitive values are truncated.
 */
export async function cdpGetCookies(bridge: CdpBridge): Promise<CdpResult> {
  const res = await bridge.send<{ cookies: CdpCookie[] }>(
    'Network.getCookies', {},
  ).catch((err) => ({ error: String(err) }));

  if ('error' in res) {
    return { ok: false, error: `Get cookies failed: ${(res as { error: string }).error}` };
  }

  const cookies = (res as { cookies: CdpCookie[] }).cookies ?? [];
  if (cookies.length === 0) {
    return { ok: true, result: 'No cookies set for this page.' };
  }

  // Group by domain for readability
  const byDomain = new Map<string, CdpCookie[]>();
  for (const c of cookies) {
    const list = byDomain.get(c.domain) ?? [];
    list.push(c);
    byDomain.set(c.domain, list);
  }

  const lines: string[] = [`Cookies (${cookies.length} total):`];
  byDomain.forEach((cs, domain) => {
    lines.push(`  ${domain}:`);
    for (const c of cs) {
      const val = c.value.length > 50 ? c.value.slice(0, 47) + '…' : c.value;
      const flags = [c.httpOnly ? 'httpOnly' : '', c.secure ? 'secure' : '', c.session ? 'session' : '']
        .filter(Boolean).join(', ');
      lines.push(`    ${c.name}=${val}${flags ? ` [${flags}]` : ''}`);
    }
  });

  return { ok: true, result: lines.join('\n') };
}

/**
 * Set (inject) one or more cookies via CDP Network.setCookies.
 * `cookies` should be an array of {name, value, domain?, path?, url?} objects.
 * Useful for restoring saved sessions or bypassing cookie consent walls.
 */
export async function cdpSetCookies(
  bridge: CdpBridge,
  cookies: Array<{ name: string; value: string; domain?: string; path?: string; url?: string }>,
): Promise<CdpResult> {
  if (!cookies || cookies.length === 0) {
    return { ok: false, error: 'set_cookies requires at least one cookie object.' };
  }

  const res = await bridge.send('Network.setCookies', { cookies }).catch((err) => ({
    error: String(err),
  }));

  if (res && typeof res === 'object' && 'error' in res) {
    return { ok: false, error: `Set cookies failed: ${(res as { error: string }).error}` };
  }

  return { ok: true, result: `Set ${cookies.length} cookie${cookies.length !== 1 ? 's' : ''} successfully.` };
}

// ── Scroll to element by index ────────────────────────────────────────────────

/**
 * Scroll the element at [index] into the viewport centre.
 * Uses the same data-sp-idx fingerprint as cdpClickByIndex so it works
 * even after partial-scrolls that shift DOM order.
 */
export async function cdpScrollToElement(
  bridge: CdpBridge,
  tabId: number,
  index: number,
): Promise<CdpResult> {
  const elements = await restoreElementRegistry(tabId);
  const el = elements.find((e) => e.idx === index);
  if (!el) {
    return {
      ok: false,
      error: `No element [${index}] in current snapshot. Call read_page first to rebuild the index.`,
    };
  }

  const scrollRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        function findByIdx(idx, root) {
          root = root || document;
          const direct = root.querySelector('[data-sp-idx="' + idx + '"]');
          if (direct) return direct;
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) {
              const found = findByIdx(idx, el.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        }
        const el = findByIdx(${index});
        if (!el) return JSON.stringify({ ok: false, error: 'Element not found in DOM' });
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const r = el.getBoundingClientRect();
        return JSON.stringify({ ok: true, tag: el.tagName, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const raw = scrollRes?.result?.value;
  if (!raw) return { ok: false, error: `Scroll to element [${index}] failed: element not reachable` };

  let parsed: { ok: boolean; error?: string; tag?: string; x?: number; y?: number };
  try { parsed = JSON.parse(raw); } catch { return { ok: false, error: 'Scroll result parse error' }; }

  if (!parsed.ok) return { ok: false, error: parsed.error ?? 'Scroll failed' };
  return { ok: true, result: `Scrolled element [${index}] (${parsed.tag}) into view at (${parsed.x}, ${parsed.y}).` };
}

// ── Clipboard tools ──────────────────────────────────────────────────────────

/**
 * Read the current clipboard text using navigator.clipboard.readText().
 * Requires the page to have clipboard-read permission (most pages do in extension context).
 */
export async function cdpReadClipboard(bridge: CdpBridge): Promise<CdpResult> {
  const res = await bridge.send<{ result: { value?: string; description?: string } }>('Runtime.evaluate', {
    expression: `
      (async () => {
        try {
          const text = await navigator.clipboard.readText();
          return JSON.stringify({ ok: true, text });
        } catch (e) {
          return JSON.stringify({ ok: false, error: e.message });
        }
      })()
    `,
    awaitPromise: true,
    returnByValue: true,
  }).catch((err) => ({ result: { value: JSON.stringify({ ok: false, error: String(err) }) } }));

  const raw = (res as { result: { value?: string } }).result?.value;
  if (!raw) return { ok: false, error: 'Clipboard read returned no result' };
  let parsed: { ok: boolean; text?: string; error?: string };
  try { parsed = JSON.parse(raw); } catch { return { ok: false, error: 'Clipboard parse error' }; }
  if (!parsed.ok) return { ok: false, error: `Clipboard read failed: ${parsed.error}` };
  const text = parsed.text ?? '';
  return { ok: true, result: text.length > 0 ? `Clipboard contains (${text.length} chars): ${text.slice(0, 500)}${text.length > 500 ? '…' : ''}` : 'Clipboard is empty.' };
}

/**
 * Write text to the clipboard using navigator.clipboard.writeText().
 */
export async function cdpWriteClipboard(bridge: CdpBridge, text: string): Promise<CdpResult> {
  const escaped = text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
  const res = await bridge.send<{ result: { value?: string; description?: string } }>('Runtime.evaluate', {
    expression: `
      (async () => {
        try {
          await navigator.clipboard.writeText(\`${escaped}\`);
          return JSON.stringify({ ok: true });
        } catch (e) {
          return JSON.stringify({ ok: false, error: e.message });
        }
      })()
    `,
    awaitPromise: true,
    returnByValue: true,
  }).catch((err) => ({ result: { value: JSON.stringify({ ok: false, error: String(err) }) } }));

  const raw = (res as { result: { value?: string } }).result?.value;
  if (!raw) return { ok: false, error: 'Clipboard write returned no result' };
  let parsed: { ok: boolean; error?: string };
  try { parsed = JSON.parse(raw); } catch { return { ok: false, error: 'Clipboard write parse error' }; }
  if (!parsed.ok) return { ok: false, error: `Clipboard write failed: ${parsed.error}` };
  return { ok: true, result: `Wrote ${text.length} characters to clipboard.` };
}

// ── Extract structured data from page ────────────────────────────────────────

/**
 * Extract structured data from the current page:
 * - Tables → row arrays
 * - Lists (ul/ol) → item arrays
 * - All links with text+href
 * - Page heading hierarchy
 * Returns a compact, LLM-friendly text summary.
 */
export async function cdpExtractData(
  bridge: CdpBridge,
  target: 'tables' | 'lists' | 'links' | 'headings' | 'all' = 'all',
): Promise<CdpResult> {
  const res = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const results = {};

        if (${JSON.stringify(target)} === 'tables' || ${JSON.stringify(target)} === 'all') {
          const tables = Array.from(document.querySelectorAll('table')).map((table, ti) => {
            const headers = Array.from(table.querySelectorAll('th')).map(th => th.innerText.trim()).filter(Boolean);
            const rows = Array.from(table.querySelectorAll('tr')).slice(headers.length > 0 ? 1 : 0).map(tr =>
              Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim())
            ).filter(r => r.some(Boolean));
            return { index: ti + 1, headers, rows: rows.slice(0, 50) };
          });
          if (tables.length) results.tables = tables;
        }

        if (${JSON.stringify(target)} === 'lists' || ${JSON.stringify(target)} === 'all') {
          const lists = Array.from(document.querySelectorAll('ul, ol')).slice(0, 10).map((list, li) => {
            const items = Array.from(list.querySelectorAll('li')).map(item => item.innerText.trim().split('\\n')[0]).filter(Boolean).slice(0, 30);
            return { index: li + 1, type: list.tagName.toLowerCase(), items };
          }).filter(l => l.items.length > 0);
          if (lists.length) results.lists = lists;
        }

        if (${JSON.stringify(target)} === 'links' || ${JSON.stringify(target)} === 'all') {
          const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 100).map(a => ({
            text: a.innerText.trim().slice(0, 80),
            href: a.href,
          })).filter(l => l.text && !l.href.startsWith('javascript:'));
          if (links.length) results.links = links;
        }

        if (${JSON.stringify(target)} === 'headings' || ${JSON.stringify(target)} === 'all') {
          const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4')).map(h => ({
            level: parseInt(h.tagName[1]),
            text: h.innerText.trim().slice(0, 120),
          })).filter(h => h.text);
          if (headings.length) results.headings = headings;
        }

        return JSON.stringify(results);
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const raw = res?.result?.value;
  if (!raw) return { ok: false, error: 'Data extraction failed' };

  let data: Record<string, unknown>;
  try { data = JSON.parse(raw); } catch { return { ok: false, error: 'Data extraction parse error' }; }

  const parts: string[] = [];

  const tables = data.tables as Array<{ index: number; headers: string[]; rows: string[][] }> | undefined;
  if (tables?.length) {
    parts.push(`## Tables (${tables.length})`);
    for (const t of tables) {
      parts.push(`### Table ${t.index}`);
      if (t.headers.length) parts.push(`Headers: ${t.headers.join(' | ')}`);
      for (const row of t.rows.slice(0, 20)) parts.push(row.join(' | '));
      if (t.rows.length > 20) parts.push(`… ${t.rows.length - 20} more rows`);
    }
  }

  const lists = data.lists as Array<{ index: number; type: string; items: string[] }> | undefined;
  if (lists?.length) {
    parts.push(`## Lists (${lists.length})`);
    for (const l of lists) {
      parts.push(`${l.type.toUpperCase()} list ${l.index}:`);
      for (const item of l.items.slice(0, 15)) parts.push(`  • ${item}`);
    }
  }

  const links = data.links as Array<{ text: string; href: string }> | undefined;
  if (links?.length) {
    parts.push(`## Links (${links.length})`);
    for (const lk of links.slice(0, 50)) parts.push(`  [${lk.text}] → ${lk.href}`);
  }

  const headings = data.headings as Array<{ level: number; text: string }> | undefined;
  if (headings?.length) {
    parts.push(`## Headings`);
    for (const h of headings) parts.push(`${'#'.repeat(h.level)} ${h.text}`);
  }

  if (parts.length === 0) return { ok: true, result: 'No structured data found on this page.' };
  return { ok: true, result: parts.join('\n') };
}

/**
 * Replace all content in a text editor or code editor.
 *
 * Tries three strategies in order:
 * 1. Monaco editor API (LeetCode, VS Code web) — `editor.getModel().setValue()`
 * 2. CodeMirror API — `editor.setValue()`
 * 3. Focus → Ctrl+A → Delete → type new content (universal fallback)
 *
 * This is the correct way to rewrite code in editors — typing at cursor
 * position ON TOP of existing code produces duplicated/broken output.
 */
export async function cdpReplaceEditorContent(
  bridge: CdpBridge,
  tabId: number,
  index: number,
  content: string,
): Promise<CdpResult> {
  // ── Strategy 1 & 2: editor JS API ─────────────────────────────────────────
  const apiRes = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const val = ${JSON.stringify(content)};

        // Monaco (LeetCode, VS Code web, any Monaco instance)
        if (typeof monaco !== 'undefined' && monaco.editor) {
          const eds = monaco.editor.getEditors ? monaco.editor.getEditors() : [];
          if (eds.length > 0) {
            const model = eds[0].getModel();
            if (model) {
              model.setValue(val);
              // Put cursor at end
              const lastLine = model.getLineCount();
              const lastCol  = model.getLineMaxColumn(lastLine);
              eds[0].setPosition({ lineNumber: lastLine, column: lastCol });
              eds[0].focus();
              return 'monaco';
            }
          }
        }

        // CodeMirror 5 (older LeetCode, many OSS editors)
        const cmEl = document.querySelector('.CodeMirror');
        if (cmEl && cmEl.CodeMirror) {
          cmEl.CodeMirror.setValue(val);
          cmEl.CodeMirror.focus();
          return 'codemirror';
        }

        // CodeMirror 6 / @codemirror/view EditorView
        const cmv = document.querySelector('[class*="cm-editor"]');
        if (cmv && cmv._cmView) {
          const view = cmv._cmView;
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: val } });
          view.focus();
          return 'codemirror6';
        }

        return null;
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const apiMethod = apiRes?.result?.value;
  if (apiMethod) {
    return { ok: true, result: `Editor content replaced via ${apiMethod} API (${content.length} chars).` };
  }

  // ── Strategy 3: universal keyboard fallback ────────────────────────────────
  // Click to focus, Ctrl+A to select all, Delete to clear, then type.
  const clickRes = await cdpClickByIndex(bridge, tabId, index);
  if (!clickRes.ok) {
    return { ok: false, error: `Could not focus editor element [${index}]: ${clickRes.error}` };
  }

  await new Promise<void>((r) => setTimeout(r, 80));

  // Select all — use Meta+A on Mac, Ctrl+A on other platforms.
  // We send both to be safe; the wrong one is a no-op.
  await bridge.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'a',
    modifiers: 2, // Ctrl
    windowsVirtualKeyCode: 65,
  });
  await new Promise<void>((r) => setTimeout(r, 30));
  await bridge.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'a',
    modifiers: 2,
    windowsVirtualKeyCode: 65,
  });
  await new Promise<void>((r) => setTimeout(r, 50));

  // Delete selection (Backspace or Delete — both clear selected range)
  await bridge.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'Backspace',
    windowsVirtualKeyCode: 8,
  });
  await new Promise<void>((r) => setTimeout(r, 30));
  await bridge.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Backspace',
    windowsVirtualKeyCode: 8,
  });
  await new Promise<void>((r) => setTimeout(r, 60));

  // Type the new content character by character via Input.insertText
  // (faster and more reliable than key events for large text blocks)
  await bridge.send('Input.insertText', { text: content });

  return { ok: true, result: `Editor content replaced via keyboard fallback (${content.length} chars).` };
}

/**
 * Surgically edit specific lines in a code editor WITHOUT replacing the entire file.
 *
 * Supports three operations:
 *   - replace: replace lines startLine..endLine with newText
 *   - insert:  insert newText AFTER startLine (endLine is ignored)
 *   - delete:  delete lines startLine..endLine (newText is ignored)
 *
 * Works with Monaco, CodeMirror 5/6, and plain textareas.
 */
export async function cdpEditEditorLines(
  bridge: CdpBridge,
  startLine: number,
  endLine: number,
  newText: string,
  operation: 'replace' | 'insert' | 'delete' = 'replace',
): Promise<CdpResult> {
  const res = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const start = ${startLine};
        const end   = ${endLine};
        const text  = ${JSON.stringify(newText)};
        const op    = ${JSON.stringify(operation)};

        // ── Monaco ──────────────────────────────────────────────────────────
        if (typeof monaco !== 'undefined' && monaco.editor) {
          const eds = monaco.editor.getEditors ? monaco.editor.getEditors() : [];
          if (eds.length > 0) {
            const model = eds[0].getModel();
            if (model) {
              const totalLines = model.getLineCount();

              if (op === 'insert') {
                // Insert after startLine
                const insertLine = Math.min(start, totalLines);
                const col = model.getLineMaxColumn(insertLine);
                model.pushEditOperations(
                  [],
                  [{ range: new monaco.Range(insertLine, col, insertLine, col), text: '\\n' + text }],
                  () => null,
                );
                eds[0].focus();
                return JSON.stringify({ engine: 'monaco', op, lines: text.split('\\n').length });
              }

              if (op === 'delete') {
                const s = Math.max(1, Math.min(start, totalLines));
                const e = Math.max(s, Math.min(end, totalLines));
                // Delete from start of line s to end of line e (including newline)
                const endCol = e < totalLines ? 1 : model.getLineMaxColumn(e);
                const endLn  = e < totalLines ? e + 1 : e;
                model.pushEditOperations(
                  [],
                  [{ range: new monaco.Range(s, 1, endLn, e < totalLines ? 1 : endCol), text: '' }],
                  () => null,
                );
                eds[0].focus();
                return JSON.stringify({ engine: 'monaco', op, deletedLines: e - s + 1 });
              }

              // replace
              const s = Math.max(1, Math.min(start, totalLines));
              const e = Math.max(s, Math.min(end, totalLines));
              const endCol = model.getLineMaxColumn(e);
              model.pushEditOperations(
                [],
                [{ range: new monaco.Range(s, 1, e, endCol), text: text }],
                () => null,
              );
              eds[0].setPosition({ lineNumber: s, column: 1 });
              eds[0].focus();
              return JSON.stringify({ engine: 'monaco', op, linesReplaced: e - s + 1, newLines: text.split('\\n').length });
            }
          }
        }

        // ── CodeMirror 5 ────────────────────────────────────────────────────
        const cmEl = document.querySelector('.CodeMirror');
        if (cmEl && cmEl.CodeMirror) {
          const cm = cmEl.CodeMirror;
          const totalLines = cm.lineCount();

          if (op === 'insert') {
            const ln = Math.min(start, totalLines) - 1;
            const lineLen = cm.getLine(ln)?.length ?? 0;
            cm.replaceRange('\\n' + text, { line: ln, ch: lineLen });
            cm.focus();
            return JSON.stringify({ engine: 'codemirror5', op, lines: text.split('\\n').length });
          }

          if (op === 'delete') {
            const s = Math.max(0, start - 1);
            const e = Math.min(end, totalLines);
            cm.replaceRange('', { line: s, ch: 0 }, { line: e, ch: 0 });
            cm.focus();
            return JSON.stringify({ engine: 'codemirror5', op, deletedLines: e - s });
          }

          // replace: lines are 0-indexed in CM5
          const s = Math.max(0, start - 1);
          const e = Math.min(end, totalLines) - 1;
          const endCh = cm.getLine(e)?.length ?? 0;
          cm.replaceRange(text, { line: s, ch: 0 }, { line: e, ch: endCh });
          cm.focus();
          return JSON.stringify({ engine: 'codemirror5', op, linesReplaced: e - s + 1 });
        }

        // ── CodeMirror 6 ────────────────────────────────────────────────────
        const cmv = document.querySelector('[class*="cm-editor"]');
        if (cmv && cmv._cmView) {
          const view = cmv._cmView;
          const doc = view.state.doc;
          const totalLines = doc.lines;

          if (op === 'insert') {
            const ln = Math.min(start, totalLines);
            const pos = doc.line(ln).to;
            view.dispatch({ changes: { from: pos, to: pos, insert: '\\n' + text } });
            view.focus();
            return JSON.stringify({ engine: 'codemirror6', op, lines: text.split('\\n').length });
          }

          if (op === 'delete') {
            const s = Math.max(1, Math.min(start, totalLines));
            const e = Math.max(s, Math.min(end, totalLines));
            const from = doc.line(s).from;
            const to = e < totalLines ? doc.line(e + 1).from : doc.line(e).to;
            view.dispatch({ changes: { from, to, insert: '' } });
            view.focus();
            return JSON.stringify({ engine: 'codemirror6', op, deletedLines: e - s + 1 });
          }

          // replace
          const s = Math.max(1, Math.min(start, totalLines));
          const e = Math.max(s, Math.min(end, totalLines));
          const from = doc.line(s).from;
          const to = doc.line(e).to;
          view.dispatch({ changes: { from, to, insert: text } });
          view.focus();
          return JSON.stringify({ engine: 'codemirror6', op, linesReplaced: e - s + 1 });
        }

        // ── Plain textarea/contenteditable fallback ─────────────────────────
        // Read full text, splice lines, write back.
        const textareas = document.querySelectorAll('textarea');
        if (textareas.length > 0) {
          const ta = textareas[0];
          const lines = ta.value.split('\\n');
          const s = Math.max(0, start - 1);
          const e = Math.min(end, lines.length);

          if (op === 'insert') {
            lines.splice(s + 1, 0, ...text.split('\\n'));
          } else if (op === 'delete') {
            lines.splice(s, e - s);
          } else {
            lines.splice(s, e - s, ...text.split('\\n'));
          }

          // Trigger React/Vue change detection
          const nativeSet = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          if (nativeSet) {
            nativeSet.call(ta, lines.join('\\n'));
            ta.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            ta.value = lines.join('\\n');
          }
          ta.focus();
          return JSON.stringify({ engine: 'textarea', op });
        }

        return null;
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const raw = res?.result?.value;
  if (!raw) {
    return { ok: false, error: 'No code editor detected on page. Use replace_editor_content for fallback.' };
  }

  try {
    const info = JSON.parse(raw) as Record<string, unknown>;
    const engine = info.engine ?? 'unknown';
    switch (operation) {
      case 'insert':
        return { ok: true, result: `Inserted ${info.lines ?? '?'} line(s) after line ${startLine} via ${engine}.` };
      case 'delete':
        return { ok: true, result: `Deleted line(s) ${startLine}–${endLine} via ${engine}.` };
      default:
        return { ok: true, result: `Replaced line(s) ${startLine}–${endLine} with ${(newText.split('\n')).length} line(s) via ${engine}.` };
    }
  } catch {
    return { ok: true, result: `Editor lines edited (${operation}) via detected editor.` };
  }
}

/**
 * Read all visible error messages, compiler diagnostics, and result output
 * from the current page.
 *
 * Checks in order:
 * 1. Monaco editor diagnostic markers (compile errors, type errors, lint warnings)
 * 2. CodeMirror lint diagnostics
 * 3. LeetCode / HackerRank / competitive-programming result panels
 * 4. Any element with error/warning/fail/wrong class names
 * 5. ARIA alert/status live regions
 * 6. Browser console errors (via stored log)
 *
 * Returns a clean, structured error report the LLM can reason over.
 */
export async function cdpReadErrors(bridge: CdpBridge): Promise<CdpResult> {
  const res = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression: `
      (() => {
        const out = { editorErrors: [], domErrors: [], output: null, consoleErrors: [] };

        // ── 1. Monaco editor diagnostics ────────────────────────────────────
        try {
          if (typeof monaco !== 'undefined' && monaco.editor) {
            const models = monaco.editor.getModels ? monaco.editor.getModels() : [];
            for (const model of models) {
              const markers = monaco.editor.getModelMarkers({ resource: model.uri });
              for (const m of markers) {
                out.editorErrors.push({
                  severity: m.severity >= 8 ? 'ERROR' : m.severity >= 4 ? 'WARN' : 'INFO',
                  line: m.startLineNumber,
                  col: m.startColumn,
                  message: m.message,
                  source: m.source || 'editor',
                });
              }
            }
          }
        } catch (_) {}

        // ── 2. CodeMirror lint messages ─────────────────────────────────────
        try {
          const cmEl = document.querySelector('.CodeMirror');
          if (cmEl && cmEl.CodeMirror) {
            const lintState = cmEl.CodeMirror.state.lint;
            if (lintState && lintState.marked) {
              lintState.marked.forEach(m => {
                out.editorErrors.push({ severity: 'LINT', message: m.message || String(m) });
              });
            }
          }
        } catch (_) {}

        // ── 3. Result / output panels ────────────────────────────────────────
        // Covers LeetCode, HackerRank, Codeforces, Replit, CodeSandbox, etc.
        const resultSelectors = [
          // LeetCode
          '[data-e2e-locator="console-result"]',
          '[data-e2e-locator="submission-result"]',
          '.result-container', '.result__32Wc',
          '[class*="result-panel"]', '[class*="ResultPanel"]',
          '[class*="console-result"]',
          // Generic code output panels
          '.output-panel', '.output-container', '[class*="output"]',
          '.console-output', '[class*="ConsoleOutput"]',
          '.terminal-output', '.stderr', '.stdout',
          // Compiler / test result areas
          '[class*="testcase"]', '[class*="TestCase"]',
          '[class*="compile"]', '[class*="CompileError"]',
          // Error toasts and alerts
          '[role="alert"]', '[aria-live="assertive"]', '[aria-live="polite"]',
          '.error-message', '[class*="error-message"]',
          '.alert-error', '.alert-danger',
        ];

        const seenTexts = new Set();
        for (const sel of resultSelectors) {
          try {
            const els = document.querySelectorAll(sel);
            for (const el of els) {
              const text = (el.innerText || el.textContent || '').trim();
              if (text.length > 2 && !seenTexts.has(text.slice(0, 100))) {
                seenTexts.add(text.slice(0, 100));
                if (!out.output) out.output = text.slice(0, 1500);
                else out.domErrors.push(text.slice(0, 500));
              }
            }
          } catch (_) {}
        }

        // ── 4. Elements with error/fail/wrong class names ────────────────────
        try {
          const errorClassEls = document.querySelectorAll(
            '[class*="error"]:not(script):not(style), ' +
            '[class*="Error"]:not(script):not(style), ' +
            '[class*="wrong"]:not(script):not(style), ' +
            '[class*="Wrong"]:not(script):not(style), ' +
            '[class*="fail"]:not(script):not(style), ' +
            '[class*="Fail"]:not(script):not(style)'
          );
          for (const el of errorClassEls) {
            const text = (el.innerText || el.textContent || '').trim();
            if (text.length > 3 && text.length < 600 && !seenTexts.has(text.slice(0, 100))) {
              seenTexts.add(text.slice(0, 100));
              out.domErrors.push(text.slice(0, 400));
            }
          }
        } catch (_) {}

        // ── 5. Spider-injected console log ───────────────────────────────────
        if (window.__spiderConsoleErrors && window.__spiderConsoleErrors.length) {
          out.consoleErrors = window.__spiderConsoleErrors.slice(-5);
        }

        return JSON.stringify(out);
      })()
    `,
    returnByValue: true,
  }).catch(() => null);

  const raw = res?.result?.value;
  if (!raw) return { ok: true, result: 'No errors found on page.' };

  let data: {
    editorErrors: Array<{ severity: string; line?: number; col?: number; message: string; source?: string }>;
    domErrors: string[];
    output: string | null;
    consoleErrors: string[];
  };
  try { data = JSON.parse(raw); }
  catch { return { ok: true, result: 'No errors found on page.' }; }

  const parts: string[] = [];

  if (data.editorErrors.length) {
    parts.push('=== EDITOR DIAGNOSTICS ===');
    for (const e of data.editorErrors.slice(0, 20)) {
      const loc = e.line ? ` (line ${e.line}${e.col ? `, col ${e.col}` : ''})` : '';
      parts.push(`[${e.severity}]${loc} ${e.message}${e.source ? ` — ${e.source}` : ''}`);
    }
  }

  if (data.output) {
    parts.push('=== EXECUTION OUTPUT / RESULT ===');
    parts.push(data.output);
  }

  if (data.domErrors.length) {
    parts.push('=== PAGE ERROR MESSAGES ===');
    for (const e of data.domErrors.slice(0, 5)) parts.push(e);
  }

  if (data.consoleErrors.length) {
    parts.push('=== CONSOLE ERRORS ===');
    for (const e of data.consoleErrors) parts.push(e);
  }

  if (parts.length === 0) return { ok: true, result: 'No errors detected on the page.' };
  return { ok: true, result: parts.join('\n') };
}

/**
 * Read all visible text content from the screen — useful for reading code editor
 * content, output panels, result areas, and anything that is displayed but not
 * captured by read_page's interactive element list.
 *
 * Optionally scoped to a CSS selector (e.g. ".output-panel", ".monaco-editor").
 */
export async function cdpReadScreenText(
  bridge: CdpBridge,
  selector?: string,
): Promise<CdpResult> {
  const expression = `
    (() => {
      ${selector
        ? `const root = document.querySelector(${JSON.stringify(selector)});
           if (!root) return 'Element not found: ' + ${JSON.stringify(selector)};
           return (root.innerText || root.textContent || '').trim().slice(0, 4000);`
        : `
        // Read Monaco editor content if present
        const monacoTexts = [];
        try {
          if (typeof monaco !== 'undefined' && monaco.editor) {
            for (const ed of (monaco.editor.getEditors ? monaco.editor.getEditors() : [])) {
              monacoTexts.push('=== CODE EDITOR CONTENT ===\\n' + ed.getModel()?.getValue() || '');
            }
          }
        } catch (_) {}

        // Read CodeMirror content
        const cmEl = document.querySelector('.CodeMirror');
        if (cmEl && cmEl.CodeMirror) {
          monacoTexts.push('=== CODE EDITOR CONTENT ===\\n' + cmEl.CodeMirror.getValue());
        }

        // Read visible output/result panels
        const panels = [];
        const outputSelectors = [
          '[data-e2e-locator="console-result"]', '[data-e2e-locator="submission-result"]',
          '.output-panel', '.console-output', '.result-container',
          '[class*="output"]', '[class*="result"]', '[class*="console"]',
          '[role="log"]', '[role="status"]',
        ];
        const seen = new Set();
        for (const sel of outputSelectors) {
          try {
            for (const el of document.querySelectorAll(sel)) {
              const t = (el.innerText || el.textContent || '').trim();
              if (t.length > 5 && !seen.has(t.slice(0, 80))) {
                seen.add(t.slice(0, 80));
                panels.push(t.slice(0, 1000));
              }
            }
          } catch (_) {}
        }

        const sections = [
          ...monacoTexts,
          ...(panels.length ? ['=== OUTPUT / RESULTS ===', ...panels] : []),
        ].join('\\n\\n');

        // Fall back to full page text if nothing specific found
        if (!sections.trim()) {
          const clone = document.body.cloneNode(true);
          clone.querySelectorAll('script,style,svg,nav,footer,header').forEach(e => e.remove());
          return (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 4000);
        }

        return sections.slice(0, 4000);
      `}
    })()
  `;

  const res = await bridge.send<{ result: { value?: string } }>('Runtime.evaluate', {
    expression,
    returnByValue: true,
  }).catch(() => null);

  const text = (res?.result?.value ?? '').trim();
  if (!text) return { ok: true, result: 'No text content found.' };
  return { ok: true, result: text };
}

/**
 * Inject a console error logger into the page so Spider can retrieve JS errors
 * via read_errors. Call once after page load.
 */
export async function cdpInjectConsoleCapture(bridge: CdpBridge): Promise<void> {
  await bridge.send('Runtime.evaluate', {
    expression: `
      if (!window.__spiderConsoleErrors) {
        window.__spiderConsoleErrors = [];
        const orig = console.error.bind(console);
        console.error = (...args) => {
          window.__spiderConsoleErrors.push(args.map(String).join(' '));
          if (window.__spiderConsoleErrors.length > 20) window.__spiderConsoleErrors.shift();
          orig(...args);
        };
      }
    `,
    returnByValue: false,
  }).catch(() => {});
}
