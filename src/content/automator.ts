// content/automator.ts
// All DOM actions Spider can perform on a live page.
// Each function returns { ok, result?, error? } so the agent loop can reason
// about failures without throwing.

import { highlight, clearHighlight, moveCursor } from './overlay';

export interface ActionResult {
  ok: boolean;
  result?: string;
  error?: string;
}

// ── Element finder ──────────────────────────────────────────────────────────
// Fallback chain: CSS selector → text match → aria-label → placeholder → title

export function findElement(target: string): Element | null {
  // 1. Try as CSS selector
  try {
    const el = document.querySelector(target);
    if (el) return el;
  } catch { /* invalid selector — try next */ }

  const lower = target.toLowerCase().trim();

  // 2. innerText contains (prioritise exact matches, then partial)
  const allVisible = Array.from(document.querySelectorAll<HTMLElement>(
    'a, button, input, select, textarea, label, [role="button"], [role="link"], [tabindex]',
  )).filter(isVisible);

  const byText = allVisible.find(
    (el) => el.innerText?.trim().toLowerCase() === lower,
  ) ?? allVisible.find(
    (el) => el.innerText?.trim().toLowerCase().includes(lower),
  );
  if (byText) return byText;

  // 3. aria-label
  const byAria = document.querySelector<Element>(`[aria-label*="${CSS.escape(target)}" i]`);
  if (byAria) return byAria;

  // 4. placeholder
  const byPlaceholder = document.querySelector<HTMLInputElement>(`[placeholder*="${CSS.escape(target)}" i]`);
  if (byPlaceholder) return byPlaceholder;

  // 5. title
  const byTitle = document.querySelector<Element>(`[title*="${CSS.escape(target)}" i]`);
  if (byTitle) return byTitle;

  // 6. name / id
  const byName = document.querySelector<Element>(`[name="${CSS.escape(target)}"], #${CSS.escape(target)}`);
  if (byName) return byName;

  // 7. Label text → associated input (handles "Customer name:", "First Name", etc.)
  //    Strips trailing colons and matches case-insensitively.
  const allLabels = Array.from(document.querySelectorAll<HTMLLabelElement>('label'));
  for (const lbl of allLabels) {
    const lblText = (lbl.innerText ?? lbl.textContent ?? '')
      .trim()
      .replace(/:+$/, '')   // strip trailing colon
      .toLowerCase();
    if (!lblText) continue;

    const matched = lblText === lower
      || lblText.includes(lower)
      || lower.includes(lblText);

    if (matched) {
      // 7a. via htmlFor attribute
      if (lbl.htmlFor) {
        const linked = document.getElementById(lbl.htmlFor);
        if (linked) return linked;
      }
      // 7b. input/select/textarea nested inside the label
      const inner = lbl.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea');
      if (inner) return inner;
      // 7c. immediately following sibling is an input
      const ns = lbl.nextElementSibling;
      if (ns && /^(INPUT|SELECT|TEXTAREA)$/.test(ns.tagName)) return ns as HTMLElement;
      // 7d. parent container holds an input (e.g. <td><label/></td><td><input/></td>)
      const container = lbl.closest('tr, .form-group, .form-row, .field, [class*="row"], [class*="field"]');
      if (container) {
        const inp = container.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea');
        if (inp) return inp;
      }
    }
  }

  // 8. Fuzzy: any input whose type/name/id partially matches
  const allInputs = Array.from(document.querySelectorAll<HTMLInputElement>(
    'input:not([type="hidden"]), select, textarea',
  )).filter(isVisible);
  const byAttr = allInputs.find((el) => {
    const haystack = [el.name, el.id, el.getAttribute('data-label'), el.getAttribute('data-field')]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(lower) || lower.includes(haystack.replace(/[-_]/g, ' '));
  });
  if (byAttr) return byAttr;

  return null;
}

function isVisible(el: HTMLElement): boolean {
  if (!el.offsetParent && el.tagName !== 'BODY') return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
}

// ── click ────────────────────────────────────────────────────────────────────

export function click(target: string): ActionResult {
  const el = findElement(target);
  if (!el) return { ok: false, error: `Element not found: "${target}"` };

  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  moveCursor(el, 'click');
  highlight(el);

  try {
    (el as HTMLElement).click();
    // Dispatch synthetic mouse events for JS-only click handlers
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('mouseup',   { bubbles: true }));
    el.dispatchEvent(new MouseEvent('click',     { bubbles: true }));
    return { ok: true, result: `Clicked: ${el.tagName.toLowerCase()} "${(el as HTMLElement).innerText?.slice(0, 60) || target}"` };
  } catch (err) {
    return { ok: false, error: `Click failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// ── type ─────────────────────────────────────────────────────────────────────

export function type(target: string, text: string): ActionResult {
  const el = findElement(target);
  if (!el) return { ok: false, error: `Element not found: "${target}"` };

  const input = el as HTMLInputElement;
  if (!('value' in input) && el.getAttribute('contenteditable') === null) {
    return { ok: false, error: `Element "${target}" is not an input field` };
  }

  el.scrollIntoView({ block: 'center' });
  moveCursor(el, 'type');
  highlight(el);
  (el as HTMLElement).focus();

  if ('value' in input) {
    // Native value setter to trigger React/Vue change events
    const nativeInputSetter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input), 'value',
    )?.set;
    if (nativeInputSetter) {
      nativeInputSetter.call(input, text);
    } else {
      input.value = text;
    }
  } else {
    (el as HTMLElement).textContent = text;
  }

  el.dispatchEvent(new Event('input',  { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));

  return { ok: true, result: `Typed "${text}" into ${target}` };
}

// ── scroll ───────────────────────────────────────────────────────────────────

export function scroll(direction: 'up' | 'down', amount = 300): ActionResult {
  window.scrollBy({ top: direction === 'down' ? amount : -amount, behavior: 'smooth' });
  return { ok: true, result: `Scrolled ${direction} by ${amount}px` };
}

// ── navigate ──────────────────────────────────────────────────────────────────

export function navigate(url: string): ActionResult {
  clearHighlight();
  try {
    window.location.href = url;
    return { ok: true, result: `Navigating to ${url}` };
  } catch (err) {
    return { ok: false, error: `Navigation failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// ── waitFor ───────────────────────────────────────────────────────────────────

export function waitFor(target: string, timeout = 8000): Promise<ActionResult> {
  return new Promise((resolve) => {
    // Check immediately
    if (findElement(target)) {
      resolve({ ok: true, result: `"${target}" is already present` });
      return;
    }

    const deadline = Date.now() + timeout;

    const observer = new MutationObserver(() => {
      if (findElement(target)) {
        observer.disconnect();
        clearTimeout(timer);
        resolve({ ok: true, result: `"${target}" appeared` });
      } else if (Date.now() > deadline) {
        observer.disconnect();
        resolve({ ok: false, error: `Timeout: "${target}" did not appear within ${timeout}ms` });
      }
    });

    observer.observe(document.body, { childList: true, subtree: true, attributes: true });

    const timer = setTimeout(() => {
      observer.disconnect();
      resolve({ ok: false, error: `Timeout: "${target}" did not appear within ${timeout}ms` });
    }, timeout);
  });
}

// ── snapshot ──────────────────────────────────────────────────────────────────
// Returns a compact, LLM-friendly summary of the current page state.
// Keeps it under ~2000 chars so it fits in context without wasting tokens.

export interface PageSnapshot {
  url: string;
  title: string;
  interactive: InteractiveEl[];
  mainText: string;
}

interface InteractiveEl {
  type: string;
  text: string;
  selector: string;
  value?: string;
}

// Build a map from input element → its label text, for snapshot use.
function buildLabelMap(): Map<HTMLElement, string> {
  const map = new Map<HTMLElement, string>();

  document.querySelectorAll<HTMLLabelElement>('label').forEach((lbl) => {
    const labelText = (lbl.innerText ?? lbl.textContent ?? '')
      .trim()
      .replace(/:+$/, '');
    if (!labelText) return;

    // Via htmlFor
    if (lbl.htmlFor) {
      const linked = document.getElementById(lbl.htmlFor) as HTMLElement | null;
      if (linked) { map.set(linked, labelText); return; }
    }
    // Input inside label
    const inner = lbl.querySelector<HTMLElement>('input, select, textarea');
    if (inner) { map.set(inner, labelText); return; }
    // Immediately-following sibling input
    const ns = lbl.nextElementSibling as HTMLElement | null;
    if (ns && /^(INPUT|SELECT|TEXTAREA)$/.test(ns.tagName)) {
      map.set(ns, labelText);
    }
  });

  return map;
}

export function snapshot(): PageSnapshot {
  const interactive: InteractiveEl[] = [];
  const labelMap = buildLabelMap();

  document.querySelectorAll<HTMLElement>(
    'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]',
  ).forEach((el) => {
    if (!isVisible(el)) return;

    const tag = el.tagName.toLowerCase();
    const inputType = el.getAttribute('type') ?? '';

    // Try multiple sources for display text, with label lookup as priority for inputs
    const text = (
      labelMap.get(el) ||                        // ← associated label (new)
      el.innerText?.trim() ||
      el.getAttribute('aria-label') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      (inputType === 'submit' || inputType === 'button' ? el.getAttribute('value') : '') ||
      el.getAttribute('name') ||
      ''
    ).slice(0, 80);

    if (!text) return;

    // Build a stable selector: prefer id, then name attr, then class+tag
    let selector = tag;
    if (el.id) {
      selector = `#${el.id}`;
    } else if (el.getAttribute('name')) {
      selector = `${tag}[name="${el.getAttribute('name')}"]`;
    } else if (el.className) {
      const cls = (el.className as string).split(' ').filter(Boolean).slice(0, 2).join('.');
      if (cls) selector = `${tag}.${cls}`;
    }

    const typeLabel = inputType ? `${tag}[${inputType}]` : tag;
    const item: InteractiveEl = { type: typeLabel, text, selector };
    if ('value' in el && (el as HTMLInputElement).value) {
      item.value = (el as HTMLInputElement).value.slice(0, 60);
    }
    interactive.push(item);
  });

  // Deduplicate by text
  const seen = new Set<string>();
  const deduped = interactive.filter((el) => {
    if (seen.has(el.text)) return false;
    seen.add(el.text);
    return true;
  }).slice(0, 30);

  // Main content — find highest text-density block
  const mainText = getMainText();

  return {
    url: window.location.href,
    title: document.title,
    interactive: deduped,
    mainText,
  };
}

function getMainText(): string {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(
    'article, main, [role="main"], section, .content, #content, #main, .main, .post, .article',
  ));

  // Fallback to body if no semantic containers found
  const body = candidates.length > 0 ? candidates[0] : document.body;

  const clone = body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, style, nav, footer, header, aside, [aria-hidden="true"], template')
    .forEach((el) => el.remove());

  const text = (clone.innerText || '').replace(/\s+/g, ' ').trim();

  // Try to find the densest text block among candidates
  if (candidates.length > 1) {
    const best = candidates
      .map((el) => {
        const clone2 = el.cloneNode(true) as HTMLElement;
        clone2.querySelectorAll('script, style, nav, footer').forEach((n) => n.remove());
        const t = (clone2.innerText || '').replace(/\s+/g, ' ').trim();
        const density = t.length / Math.max(el.innerHTML.length, 1);
        return { text: t, density };
      })
      .sort((a, b) => b.density - a.density)[0];
    if (best && best.text.length > 100) return best.text.slice(0, 1800);
  }

  return text.slice(0, 1800);
}
