// extract/patternDetect.ts
// Finds repeating structural patterns on a page (e.g., product cards, table rows).
// Runs in the content script context.

export interface RepeatingPattern {
  containerSelector: string;
  itemSelector: string;
  itemCount: number;
  sampleFields: string[];
}

const PRICE_RE = /\$|€|£|USD|price/i;
const RATING_RE = /★|star|rating|\d+(\.\d+)?\s*\/\s*\d+/i;

/**
 * Detect repeating structural patterns on the current page.
 * Returns top 3 patterns sorted by item count descending.
 */
export function detectRepeatingBlocks(): RepeatingPattern[] {
  const candidates: Array<{
    container: Element;
    items: Element[];
    tag: string;
    sharedClasses: string[];
    score: number;
  }> = [];

  // Walk all elements that could be containers
  const allElements = document.body.querySelectorAll('*');

  for (let i = 0; i < allElements.length; i++) {
    const el = allElements[i];
    const children = el.children;
    if (children.length < 3) continue;

    // Group children by tag name
    const byTag = new Map<string, Element[]>();
    for (let j = 0; j < children.length; j++) {
      const child = children[j];
      const tag = child.tagName;
      const group = byTag.get(tag);
      if (group) group.push(child);
      else byTag.set(tag, [child]);
    }

    for (const [tag, siblings] of byTag) {
      if (siblings.length < 3) continue;

      // Find shared CSS classes (at least 2 matching)
      const sharedClasses = findSharedClasses(siblings);
      if (sharedClasses.length < 2) continue;

      // Filter: items must be visible
      const visibleItems = siblings.filter((s) => {
        const rect = s.getBoundingClientRect();
        return rect.height > 30 && rect.width > 50;
      });

      if (visibleItems.length < 3) continue;

      // Score: number of matching siblings + structural similarity
      const structuralScore = computeStructuralSimilarity(visibleItems);
      const textLengthScore = computeTextLengthSimilarity(visibleItems);
      const score = visibleItems.length * 10 + structuralScore * 5 + textLengthScore * 3;

      candidates.push({
        container: el,
        items: visibleItems,
        tag,
        sharedClasses,
        score,
      });
    }
  }

  // Sort by score descending, take top 3
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.slice(0, 3);

  return top.map((c) => {
    const containerSelector = buildSelector(c.container);
    const classSelector = c.sharedClasses.map((cls) => `.${CSS.escape(cls)}`).join('');
    const itemSelector = `${containerSelector} > ${c.tag.toLowerCase()}${classSelector}`;
    const sampleFields = guessSampleFields(c.items[0]);

    return {
      containerSelector,
      itemSelector,
      itemCount: c.items.length,
      sampleFields,
    };
  });
}

/** Find CSS classes shared by all siblings. */
function findSharedClasses(elements: Element[]): string[] {
  if (elements.length === 0) return [];

  const first = elements[0];
  const shared: string[] = [];

  for (const cls of first.classList) {
    if (elements.every((el) => el.classList.contains(cls))) {
      shared.push(cls);
    }
  }

  return shared;
}

/** Compute structural similarity based on child tag counts. */
function computeStructuralSimilarity(items: Element[]): number {
  if (items.length < 2) return 0;

  const signatures = items.map((item) => {
    const counts = new Map<string, number>();
    for (let i = 0; i < item.children.length; i++) {
      const tag = item.children[i].tagName;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return counts;
  });

  // Compare each pair with the first
  const ref = signatures[0];
  let totalMatch = 0;

  for (let i = 1; i < signatures.length; i++) {
    const sig = signatures[i];
    let matching = 0;
    let total = 0;
    for (const [tag, count] of ref) {
      total += count;
      matching += Math.min(count, sig.get(tag) ?? 0);
    }
    for (const [tag, count] of sig) {
      if (!ref.has(tag)) total += count;
    }
    totalMatch += total > 0 ? matching / total : 0;
  }

  return totalMatch / (signatures.length - 1);
}

/** Compute text length similarity across items. */
function computeTextLengthSimilarity(items: Element[]): number {
  const lengths = items.map((it) => (it.textContent ?? '').trim().length);
  if (lengths.length < 2) return 0;

  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  if (mean === 0) return 0;

  const variance = lengths.reduce((sum, l) => sum + Math.pow(l - mean, 2), 0) / lengths.length;
  const stddev = Math.sqrt(variance);
  const cv = stddev / mean; // coefficient of variation

  // Lower CV = more similar = higher score
  return Math.max(0, 1 - cv);
}

/** Build a CSS selector for an element. */
function buildSelector(el: Element): string {
  // Try ID first
  if (el.id) {
    return `#${CSS.escape(el.id)}`;
  }

  // Build a path
  const parts: string[] = [];
  let current: Element | null = el;

  while (current && current !== document.body && parts.length < 4) {
    let segment = current.tagName.toLowerCase();

    if (current.id) {
      parts.unshift(`#${CSS.escape(current.id)}`);
      break;
    }

    // Add first class if available for specificity
    if (current.classList.length > 0) {
      segment += `.${CSS.escape(current.classList[0])}`;
    }

    // Add nth-child if needed
    const parent = current.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter((c) => c.tagName === current!.tagName);
      if (sameTag.length > 1) {
        segment += `:nth-child(${Array.from(parent.children).indexOf(current) + 1})`;
      }
    }

    parts.unshift(segment);
    current = current.parentElement;
  }

  return parts.join(' > ');
}

/** Guess sample field names from the first item in a pattern. */
function guessSampleFields(item: Element): string[] {
  const fields: string[] = [];

  // Collect text blocks
  const textBlocks: Array<{ text: string; el: Element }> = [];
  collectTextBlocks(item, textBlocks);

  // Sort by text length descending
  const sorted = [...textBlocks].sort((a, b) => b.text.length - a.text.length);

  // Title: longest text block
  if (sorted.length > 0) {
    fields.push('title');
  }

  // Description: second-longest text block
  if (sorted.length > 1) {
    fields.push('description');
  }

  // Price: element matching price regex
  const hasPrice = textBlocks.some((b) => PRICE_RE.test(b.text));
  if (hasPrice) {
    fields.push('price');
  }

  // Image: has <img>
  if (item.querySelector('img')) {
    fields.push('image');
  }

  // Link: has <a>
  if (item.querySelector('a[href]')) {
    fields.push('link');
  }

  // Rating: matches rating regex
  const hasRating = textBlocks.some((b) => RATING_RE.test(b.text));
  if (hasRating) {
    fields.push('rating');
  }

  return fields;
}

/** Collect leaf text blocks from an element. */
function collectTextBlocks(el: Element, result: Array<{ text: string; el: Element }>): void {
  // If this element has direct text content and few children, treat it as a text block
  const text = (el.textContent ?? '').trim();
  if (text && el.children.length === 0) {
    result.push({ text, el });
    return;
  }

  for (let i = 0; i < el.children.length; i++) {
    collectTextBlocks(el.children[i], result);
  }
}
