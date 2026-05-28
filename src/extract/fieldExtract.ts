// extract/fieldExtract.ts
// Given a pattern and field names, extract structured data from each item.
// Runs in the content script context.

import type { RepeatingPattern } from './patternDetect';

const PRICE_RE = /\$|€|£|USD|price/i;

/**
 * Extract structured fields from each item matching the given pattern.
 */
export function extractFields(
  pattern: RepeatingPattern,
  fields: string[],
): Record<string, string>[] {
  const container = document.querySelector(pattern.containerSelector);
  if (!container) return [];

  const items = container.querySelectorAll(
    // Build a selector relative to container: just the item part
    pattern.itemSelector.startsWith(pattern.containerSelector)
      ? pattern.itemSelector.slice(pattern.containerSelector.length).trim().replace(/^>\s*/, '')
      : pattern.itemSelector,
  );

  const rows: Record<string, string>[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i] as Element;
    const row: Record<string, string> = {};

    for (const field of fields) {
      row[field] = extractField(item, field);
    }

    // Only add non-empty rows
    if (Object.values(row).some((v) => v !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

function extractField(item: Element, field: string): string {
  const normalized = field.toLowerCase().trim();

  switch (normalized) {
    case 'title':
      return extractTitle(item);
    case 'price':
      return extractPrice(item);
    case 'image':
      return extractImage(item);
    case 'link':
    case 'url':
      return extractLink(item);
    case 'description':
      return extractDescription(item);
    case 'rating':
      return extractRating(item);
    default:
      return extractCustomField(item, normalized);
  }
}

/** Title: longest text in h2, h3, a, or span. */
function extractTitle(item: Element): string {
  const candidates = item.querySelectorAll('h1, h2, h3, h4, a, span');
  let longest = '';

  for (let i = 0; i < candidates.length; i++) {
    const text = (candidates[i].textContent ?? '').trim();
    if (text.length > longest.length) {
      longest = text;
    }
  }

  return longest;
}

/** Price: element matching price regex. */
function extractPrice(item: Element): string {
  // Walk all text nodes to find price-like content
  const allEls = item.querySelectorAll('*');
  for (let i = 0; i < allEls.length; i++) {
    const el = allEls[i];
    if (el.children.length > 0) continue; // only leaf elements
    const text = (el.textContent ?? '').trim();
    if (PRICE_RE.test(text)) {
      return text;
    }
  }
  return '';
}

/** Image: first img's src. */
function extractImage(item: Element): string {
  const img = item.querySelector('img');
  if (!img) return '';
  return img.getAttribute('src') ?? img.getAttribute('data-src') ?? '';
}

/** Link: first a's href. */
function extractLink(item: Element): string {
  const a = item.querySelector('a[href]');
  if (!a) return '';
  const href = a.getAttribute('href') ?? '';
  try {
    return new URL(href, document.baseURI).href;
  } catch {
    return href;
  }
}

/** Description: second-longest text block. */
function extractDescription(item: Element): string {
  const blocks: Array<{ text: string }> = [];

  const allEls = item.querySelectorAll('*');
  for (let i = 0; i < allEls.length; i++) {
    const el = allEls[i];
    if (el.children.length > 0) continue;
    const text = (el.textContent ?? '').trim();
    if (text) blocks.push({ text });
  }

  blocks.sort((a, b) => b.text.length - a.text.length);

  // Return second-longest (first is likely title)
  return blocks[1]?.text ?? '';
}

/** Rating: element matching rating patterns. */
function extractRating(item: Element): string {
  const ratingRe = /★|star|rating|\d+(\.\d+)?\s*\/\s*\d+/i;
  const allEls = item.querySelectorAll('*');
  for (let i = 0; i < allEls.length; i++) {
    const el = allEls[i];
    if (el.children.length > 0) continue;
    const text = (el.textContent ?? '').trim();
    if (ratingRe.test(text)) {
      return text;
    }
  }
  return '';
}

/**
 * Custom field: try matching class/data-attr containing the field name,
 * then fall back to innerText substring match.
 */
function extractCustomField(item: Element, fieldName: string): string {
  // Try elements with class or data attribute containing the field name
  const allEls = item.querySelectorAll('*');
  for (let i = 0; i < allEls.length; i++) {
    const el = allEls[i];
    const className = el.className;
    if (typeof className === 'string' && className.toLowerCase().includes(fieldName)) {
      const text = (el.textContent ?? '').trim();
      if (text) return text;
    }
    // Check data attributes
    for (const attr of el.getAttributeNames()) {
      if (attr.startsWith('data-') && attr.toLowerCase().includes(fieldName)) {
        const val = el.getAttribute(attr) ?? '';
        if (val) return val;
        const text = (el.textContent ?? '').trim();
        if (text) return text;
      }
    }
  }

  // Fallback: look for elements whose text content might relate to the field
  for (let i = 0; i < allEls.length; i++) {
    const el = allEls[i];
    if (el.children.length > 0) continue;
    const text = (el.textContent ?? '').trim();
    if (text && text.toLowerCase().includes(fieldName)) {
      return text;
    }
  }

  return '';
}
