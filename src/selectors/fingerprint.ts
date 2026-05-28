// selectors/fingerprint.ts
// Builds a structural fingerprint from a DOM element that can relocate it
// even after site redesigns.

export type TextPattern = 'price-like' | 'title-like' | 'date-like' | 'url-like' | 'generic';

export interface ElementFingerprint {
  tag: string;
  id?: string;
  classes: string[];
  attrs: Record<string, string>;       // key attrs: name, type, role, data-*, etc.
  textPrefix: string;                   // first 50 chars of innerText
  parentChain: Array<{
    tag: string;
    classes: string[];
    indexAmongSiblings: number;
  }>;                                   // up to 5 ancestors
  childCount: number;
  positionAmongSiblings: number;
  textPattern: TextPattern;
}

// Key attributes worth capturing for identity matching.
const KEY_ATTRS = ['name', 'type', 'role', 'placeholder', 'href', 'src'];

/**
 * Build a relocatable fingerprint for a DOM element.
 */
export function buildFingerprint(el: Element): ElementFingerprint {
  const tag = el.tagName.toLowerCase();
  const id = el.id || undefined;
  const classes = Array.from(el.classList);

  // Collect key attributes + any data-* attributes
  const attrs: Record<string, string> = {};
  for (const name of KEY_ATTRS) {
    const val = el.getAttribute(name);
    if (val != null) attrs[name] = val;
  }
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith('data-')) {
      attrs[attr.name] = attr.value;
    }
  }

  // Text prefix: first 50 chars, trimmed
  const rawText = (el as HTMLElement).innerText ?? el.textContent ?? '';
  const textPrefix = rawText.trim().slice(0, 50);

  // Parent chain: up to 5 ancestors
  const parentChain: ElementFingerprint['parentChain'] = [];
  let cursor: Element | null = el.parentElement;
  for (let i = 0; i < 5 && cursor && cursor !== document.documentElement; i++) {
    const siblingIndex = indexAmongSameTagSiblings(cursor);
    parentChain.push({
      tag: cursor.tagName.toLowerCase(),
      classes: Array.from(cursor.classList),
      indexAmongSiblings: siblingIndex,
    });
    cursor = cursor.parentElement;
  }

  const childCount = el.children.length;
  const positionAmongSiblings = indexAmongSameTagSiblings(el);
  const textPattern = classifyText(textPrefix);

  return { tag, id, classes, attrs, textPrefix, parentChain, childCount, positionAmongSiblings, textPattern };
}

/**
 * Index of `el` among siblings sharing the same tag name.
 */
function indexAmongSameTagSiblings(el: Element): number {
  const parent = el.parentElement;
  if (!parent) return 0;
  const sameTag = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
  return sameTag.indexOf(el);
}

/**
 * Classify text content by simple regex heuristics.
 */
function classifyText(text: string): TextPattern {
  if (/\$\d|€\d|£\d|USD|price/i.test(text)) return 'price-like';
  if (/^https?:\/\//i.test(text)) return 'url-like';
  if (/\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/.test(text) ||
      /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(text)) return 'date-like';
  if (text.length > 20) return 'title-like';
  return 'generic';
}
