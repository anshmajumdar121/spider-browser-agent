// content/mainContent.ts
// Readability-style main content extractor.
// Scores DOM blocks by text density, paragraph density, and class names.
// Returns the highest-scoring block's text, cleaned up.

const NOISE_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'svg', 'iframe',
  'header', 'footer', 'nav', 'aside', 'form',
]);

const POSITIVE_CLASSES = /article|content|main|post|body|entry|text|story|blog/i;
const NEGATIVE_CLASSES = /nav|footer|sidebar|ad|banner|menu|widget|comment|modal|popup|cookie/i;

interface ScoredBlock {
  el: Element;
  score: number;
  text: string;
}

function cleanText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  // Remove noise elements
  clone.querySelectorAll(
    'script, style, noscript, template, [aria-hidden="true"], .hidden, [style*="display:none"]'
  ).forEach((n) => n.remove());
  return (clone as HTMLElement).innerText?.replace(/\s+/g, ' ').trim() ?? '';
}

function scoreElement(el: HTMLElement): number {
  let score = 0;

  // Tag bonus
  const tag = el.tagName.toLowerCase();
  if (tag === 'article') score += 30;
  if (tag === 'main') score += 25;
  if (tag === 'section') score += 10;
  if (tag === 'div') score += 5;

  // Class/id scoring
  const cls = (el.className + ' ' + el.id).toLowerCase();
  if (POSITIVE_CLASSES.test(cls)) score += 25;
  if (NEGATIVE_CLASSES.test(cls)) score -= 30;

  // Text density: text length vs DOM size
  const text = cleanText(el);
  const textLen = text.length;
  const htmlLen = el.innerHTML.length;
  if (htmlLen > 0) score += (textLen / htmlLen) * 50;

  // Paragraph count bonus
  const paraCount = el.querySelectorAll('p').length;
  score += Math.min(paraCount * 2, 20);

  // Penalize if mostly links
  const linkText = Array.from(el.querySelectorAll('a'))
    .map((a) => (a as HTMLElement).innerText).join(' ').length;
  if (textLen > 0 && linkText / textLen > 0.5) score -= 20;

  // Size check: must have enough text to be "main content"
  if (textLen < 100) score -= 50;

  return score;
}

export function extractMainContent(maxChars = 2000): string {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(
    'article, main, [role="main"], section, .content, #content, #main, .main, .post, .article, div'
  )).filter((el) => {
    if (NOISE_TAGS.has(el.tagName.toLowerCase())) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 100 && rect.height > 50;
  });

  if (candidates.length === 0) {
    return cleanText(document.body).slice(0, maxChars);
  }

  const scored: ScoredBlock[] = candidates.map((el) => ({
    el,
    score: scoreElement(el),
    text: cleanText(el),
  }));

  scored.sort((a, b) => b.score - a.score);

  // Take the best candidate
  const best = scored[0];
  return best.text.slice(0, maxChars);
}
