// utils/structuredResult.ts
// Parse free-form LLM finish summaries into structured tables when possible.
// Used by FinishCard to render lead/listing/link results as tables with exports.

export type StructuredRow = Record<string, string>;

export interface StructuredResult {
  columns: string[];
  rows: StructuredRow[];
}

const URL_RE = /(https?:\/\/[^\s)]+)/i;

/** Truncate display URLs to anchor-text form. */
export function shortUrl(u: string, maxLen = 38): string {
  try {
    const url = new URL(u);
    const path = url.pathname.length > 1 ? url.pathname : '';
    const full = url.hostname + path;
    return full.length > maxLen ? full.slice(0, maxLen - 1) + '…' : full;
  } catch { return u.length > maxLen ? u.slice(0, maxLen - 1) + '…' : u; }
}

/**
 * Try to parse the summary as a numbered/bulleted list where each item has a
 * title/price/url shape. Returns null if no structure can be inferred.
 *
 * Recognized patterns:
 *   "1. ₹9,999 – iPhone 15 (Gonda, UP) https://..."
 *   "1. Title — description (Location) https://..."
 *   "- Title: ₹X URL"
 */
export function parseStructuredResult(summary: string): StructuredResult | null {
  if (!summary || summary.length < 40) return null;

  // Split into list items: line starts with "N." or "- " or "• "
  const lines = summary.split('\n');
  const itemChunks: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current.length) { itemChunks.push(current.join(' ')); current = []; }
      continue;
    }
    if (/^(\d+[.)]\s|[-•]\s)/.test(trimmed)) {
      if (current.length) { itemChunks.push(current.join(' ')); current = []; }
      current.push(trimmed.replace(/^(\d+[.)]\s|[-•]\s)/, ''));
    } else if (current.length) {
      current.push(trimmed);
    }
  }
  if (current.length) itemChunks.push(current.join(' '));

  if (itemChunks.length < 2) return null;

  // Parse each chunk into fields
  const rows: StructuredRow[] = [];
  for (const chunk of itemChunks) {
    let url = '';
    const urlMatch = chunk.match(URL_RE);
    if (urlMatch) url = urlMatch[1];
    const rest = chunk.replace(URL_RE, '').trim();

    // Try to find a price (₹/$/€ prefix or large number)
    let price = '';
    const priceMatch = rest.match(/(₹|\$|€|£|Rs\.?\s?)\s?[\d.,]+/);
    if (priceMatch) price = priceMatch[0].trim();

    // Try to find a location: text in parentheses near the end
    let location = '';
    const locMatch = rest.match(/\(([^)]+)\)\s*$/);
    if (locMatch) location = locMatch[1].trim();

    // Title is what's left after stripping price + location
    let title = rest;
    if (price)    title = title.replace(price, '');
    if (locMatch) title = title.replace(locMatch[0], '');
    title = title.replace(/[–—-]/g, ' ').replace(/\s+/g, ' ').trim();
    title = title.replace(/^[:\s.,-]+|[:\s.,-]+$/g, '');

    // Only accept this row if at least two of (title, price, url, location) exist
    const hasFields = [title, price, url, location].filter(Boolean).length;
    if (hasFields < 2) continue;

    rows.push({
      Title:    title    || '—',
      Price:    price    || '—',
      Location: location || '—',
      URL:      url      || '—',
    });
  }

  if (rows.length < 2) return null;

  return {
    columns: ['Title', 'Price', 'Location', 'URL'],
    rows,
  };
}

/** Build a JSON Blob for download. */
export function buildJsonBlob(task: string, result: StructuredResult): Blob {
  const payload = {
    task,
    generatedAt: new Date().toISOString(),
    columns:     result.columns,
    rows:        result.rows,
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

/** Build a premium-styled SVG of the result table. */
export function buildResultSvg(task: string, result: StructuredResult, label: string): string {
  const W      = 760;
  const HDR_H  = 110;
  const ROW_H  = 28;
  const MAX_ROWS = 10;
  const visibleRows = result.rows.slice(0, MAX_ROWS);
  const extra = result.rows.length - visibleRows.length;
  const tableH = (visibleRows.length + 1) * ROW_H;
  const H = HDR_H + tableH + (extra > 0 ? 24 : 0) + 30;

  // Approximate column widths
  const cols = result.columns;
  const colW = [W * 0.36, W * 0.18, W * 0.18, W * 0.28];

  const esc = (s: string) => s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  let body = '';
  // Header row
  let x = 24;
  cols.forEach((c, i) => {
    body += `<text x="${x}" y="${HDR_H + 18}" font-family="ui-monospace, monospace" font-size="11" fill="#d97706" letter-spacing="1.5">${esc(c.toUpperCase())}</text>`;
    x += colW[i];
  });
  body += `<line x1="20" y1="${HDR_H + ROW_H - 6}" x2="${W - 20}" y2="${HDR_H + ROW_H - 6}" stroke="#d97706" stroke-opacity="0.3" />`;

  // Data rows
  visibleRows.forEach((row, ri) => {
    const y = HDR_H + ROW_H * (ri + 1) + 18;
    x = 24;
    cols.forEach((c, ci) => {
      const raw = row[c] || '';
      const display = c === 'URL' && raw !== '—' ? shortUrl(raw, 36) : truncate(raw, c === 'Title' ? 38 : 22);
      body += `<text x="${x}" y="${y}" font-family="ui-sans-serif, system-ui" font-size="12" fill="#1a1410">${esc(display)}</text>`;
      x += colW[ci];
    });
    if (ri < visibleRows.length - 1) {
      body += `<line x1="20" y1="${HDR_H + ROW_H * (ri + 2) - 6}" x2="${W - 20}" y2="${HDR_H + ROW_H * (ri + 2) - 6}" stroke="#fef3c7" />`;
    }
  });

  if (extra > 0) {
    body += `<text x="24" y="${HDR_H + tableH + 18}" font-family="ui-monospace, monospace" font-size="11" fill="#a16207">+ ${extra} more row${extra > 1 ? 's' : ''}</text>`;
  }

  const taskShort = truncate(task.replace(/\n/g, ' '), 90);
  const ts = new Date().toLocaleString();

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" rx="16" fill="#fef9ec" />
  <rect x="0" y="0" width="${W}" height="68" rx="16" fill="#1a1410" />
  <text x="24" y="34" font-family="ui-sans-serif, system-ui" font-size="18" font-weight="700" fill="#f2e7d2">Spider · ${esc(label)}</text>
  <text x="24" y="54" font-family="ui-monospace, monospace" font-size="10" fill="#d97706" letter-spacing="1.5">RESULT · ${esc(ts.toUpperCase())}</text>
  <text x="24" y="92" font-family="ui-sans-serif, system-ui" font-size="12" fill="#3a2a18">${esc(taskShort)}</text>
  ${body}
</svg>`;
}

/** Trigger a browser download of a Blob/string with given filename. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 100);
}
