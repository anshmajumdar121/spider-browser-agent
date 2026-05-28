// src/utils/resultFormatter.ts
import type { AutomateResult, ResultFormat, ExportPayload } from '../types/automate';

export function inferResultFormat(task: string): ResultFormat {
  if (/\b(extract|scrape|list|find|get|collect|pull).*(name|email|phone|contact|price|address|title|company)/i.test(task)) return 'table';
  const t = task.toLowerCase();
  if (/\b(links?|urls?|href)\b/.test(t))                      return 'url_list';
  if (/\b(json|object|data|api|export)\b/.test(t))            return 'json';
  if (/\b(list|enumerate|bullet|items?|options?)\b/.test(t))  return 'list';
  return 'text';
}

export function parseResult(raw: string, task: string): AutomateResult {
  // 1. Try JSON array of objects
  try {
    const parsed = JSON.parse(raw);
    const rows   = jsonToRows(parsed);
    return build('table', raw, rows, buildCsv(rows), raw);
  } catch { /* not JSON */ }

  // 2. Try markdown table
  const mdRows = parseMarkdownTable(raw);
  if (mdRows && mdRows.length >= 2) {
    return build('table', raw, mdRows, buildCsv(mdRows), JSON.stringify(mdRows));
  }

  // 3. Try bulleted list
  const items = parseList(raw);
  if (items.length > 2) {
    const format: ResultFormat = items.some((i) => /^https?:\/\//.test(i)) ? 'url_list' : 'list';
    return build(format, raw, undefined, undefined, JSON.stringify(items), items);
  }

  // 4. Plain text fallback
  return build(inferResultFormat(task), raw, undefined, undefined, JSON.stringify({ result: raw }));
}

// ── helpers ───────────────────────────────────────────────────────────────────

function build(
  format:   ResultFormat,
  raw:      string,
  rows?:    string[][],
  csv?:     string,
  jsonStr?: string,
  items?:   string[],
): AutomateResult {
  const summary = rows
    ? `Extracted ${rows.length - 1} rows across ${rows[0]?.length ?? 0} fields.`
    : items
    ? `Found ${items.length} items.`
    : raw.slice(0, 120).replace(/\n/g, ' ') + (raw.length > 120 ? '…' : '');

  const exportPayload: ExportPayload = {
    csv,
    json:        jsonStr ?? JSON.stringify({ result: raw }),
    svgSummary:  rows ? buildSvg(rows) : undefined,
  };

  return { format, raw, rows, items, summary, exportPayload };
}

function parseMarkdownTable(text: string): string[][] | null {
  const lines = text.split('\n').filter((l) => l.trim().startsWith('|'));
  if (lines.length < 2) return null;
  const rows = lines
    .filter((l) => !/^\|[\s\-|]+\|$/.test(l.trim()))
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim()),
    );
  return rows.length >= 2 ? rows : null;
}

function parseList(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^[\-\*\d+\.\)]\s*/, '').trim())
    .filter((l) => l.length > 2);
}

function jsonToRows(obj: unknown): string[][] {
  if (
    Array.isArray(obj) &&
    obj.length > 0 &&
    typeof obj[0] === 'object' &&
    obj[0] !== null
  ) {
    const headers  = Object.keys(obj[0] as object);
    const dataRows = (obj as Record<string, unknown>[]).map((item) =>
      headers.map((h) => String(item[h] ?? '')),
    );
    return [headers, ...dataRows];
  }
  throw new Error('Not row-shaped');
}

function buildCsv(rows: string[][]): string {
  return rows
    .map((row) => row.map((c) => `"${c.replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

function buildSvg(rows: string[][]): string {
  const headers  = rows[0] ?? [];
  const data     = rows.slice(1);
  const maxCount = Math.max(data.length, 1);
  const bw = 36, gap = 10;
  const w  = headers.length * (bw + gap) + gap;
  const h  = 80;
  const bars = headers
    .map((header, i) => {
      const filled = data.filter((r) => r[i]?.trim()).length;
      const bh     = Math.round((filled / maxCount) * 48) + 4;
      const x      = gap + i * (bw + gap);
      const y      = h - bh - 16;
      return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="#d4a017" opacity="0.8"/>
        <text x="${x + bw / 2}" y="${h - 3}" text-anchor="middle" font-size="8" fill="#888">${header.slice(0, 7)}</text>
        <text x="${x + bw / 2}" y="${y - 3}" text-anchor="middle" font-size="9" fill="#eee">${filled}</text>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${bars}</svg>`;
}
