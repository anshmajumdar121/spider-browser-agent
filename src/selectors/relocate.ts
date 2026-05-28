// selectors/relocate.ts
// Score candidate DOM elements against a stored fingerprint and return the
// best structural match — enables surviving site redesigns.

import type { ElementFingerprint } from './fingerprint';

/**
 * Jaccard similarity between two string sets: |intersection| / |union|.
 * Returns 0 when both sets are empty.
 */
export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Score a candidate element (0-100) against a fingerprint.
 */
function scoreCandidate(fp: ElementFingerprint, el: Element): number {
  let score = 0;

  // Tag match: +15
  if (el.tagName.toLowerCase() === fp.tag) score += 15;

  // ID match: +20
  if (fp.id && el.id === fp.id) score += 20;

  // Class Jaccard similarity: up to +20
  const fpClasses = new Set(fp.classes);
  const elClasses = new Set(Array.from(el.classList));
  score += jaccardSimilarity(fpClasses, elClasses) * 20;

  // Attr similarity: up to +15 (matching key attrs / total key attrs)
  const fpAttrKeys = Object.keys(fp.attrs);
  if (fpAttrKeys.length > 0) {
    let matched = 0;
    for (const key of fpAttrKeys) {
      if (el.getAttribute(key) === fp.attrs[key]) matched++;
    }
    score += (matched / fpAttrKeys.length) * 15;
  }

  // Text prefix match: +10 if first 20 chars match
  const elText = ((el as HTMLElement).innerText ?? el.textContent ?? '').trim();
  const fpPrefix20 = fp.textPrefix.slice(0, 20);
  const elPrefix20 = elText.slice(0, 20);
  if (fpPrefix20.length > 0 && elPrefix20 === fpPrefix20) score += 10;

  // Parent chain similarity: up to +10
  if (fp.parentChain.length > 0) {
    let chainScore = 0;
    let cursor: Element | null = el.parentElement;
    const chainLen = fp.parentChain.length;
    for (let i = 0; i < chainLen && cursor && cursor !== document.documentElement; i++) {
      const expected = fp.parentChain[i];
      const tagMatch = cursor.tagName.toLowerCase() === expected.tag;
      const classMatch = jaccardSimilarity(
        new Set(expected.classes),
        new Set(Array.from(cursor.classList)),
      );
      chainScore += (tagMatch ? 0.5 : 0) + classMatch * 0.5;
      cursor = cursor.parentElement;
    }
    score += (chainScore / chainLen) * 10;
  }

  // Position among siblings: +5
  if (el.parentElement) {
    const sameTag = Array.from(el.parentElement.children).filter((c) => c.tagName === el.tagName);
    const idx = sameTag.indexOf(el);
    if (idx === fp.positionAmongSiblings) score += 5;
  }

  // Text pattern match: +5
  if (classifyTextQuick(elText) === fp.textPattern) score += 5;

  return score;
}

/**
 * Quick text classification (mirrors fingerprint.ts logic).
 */
function classifyTextQuick(text: string): string {
  const trimmed = text.slice(0, 50);
  if (/\$\d|€\d|£\d|USD|price/i.test(trimmed)) return 'price-like';
  if (/^https?:\/\//i.test(trimmed)) return 'url-like';
  if (/\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/.test(trimmed) ||
      /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(trimmed)) return 'date-like';
  if (trimmed.length > 20) return 'title-like';
  return 'generic';
}

/**
 * Relocate an element by structural fingerprint.
 *
 * @param fingerprint  Previously stored fingerprint
 * @param candidates   Optional pre-filtered candidate list; defaults to all
 *                     elements matching the fingerprint's tag
 * @returns Best-matching element if score >= 35, else null
 */
export function relocate(fingerprint: ElementFingerprint, candidates?: Element[]): Element | null {
  const pool = candidates ?? Array.from(document.querySelectorAll(fingerprint.tag));
  if (pool.length === 0) return null;

  let bestEl: Element | null = null;
  let bestScore = 0;

  for (const el of pool) {
    const s = scoreCandidate(fingerprint, el);
    if (s > bestScore) {
      bestScore = s;
      bestEl = el;
    }
  }

  return bestScore >= 35 ? bestEl : null;
}
