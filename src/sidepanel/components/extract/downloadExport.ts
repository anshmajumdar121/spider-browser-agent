// extract/downloadExport.ts — FE-18: hardened export via chrome.downloads

export type ExportFormat = 'csv' | 'json';

export interface ExportOptions {
  rows:    Record<string, string>[];
  columns: string[];
  mode:    string;               // 'current-page' | 'links' | 'icps'
  format:  ExportFormat;
  onDone?: (success: boolean, filename: string) => void;
}

function buildFilename(mode: string, format: ExportFormat): string {
  const now  = new Date();
  const date = now.toISOString().slice(0, 10);                      // 2026-05-15
  const time = now.toTimeString().slice(0, 5).replace(':', '');     // 1418
  return `spider-${mode}-${date}-${time}.${format}`;
}

export function downloadExport({ rows, columns, mode, format, onDone }: ExportOptions): void {
  let content: string;
  let mimeType: string;

  if (format === 'csv') {
    content = [
      columns.join(','),
      ...rows.map((r) =>
        columns.map((c) => `"${(r[c] ?? '').replace(/"/g, '""')}"`).join(','),
      ),
    ].join('\n');
    mimeType = 'text/csv';
  } else {
    content = JSON.stringify(rows, null, 2);
    mimeType = 'application/json';
  }

  const blob     = new Blob([content], { type: mimeType });
  const url      = URL.createObjectURL(blob);
  const filename = buildFilename(mode, format);

  chrome.downloads.download({ url, filename, saveAs: false }, (downloadId) => {
    URL.revokeObjectURL(url);
    const success = downloadId !== undefined && !chrome.runtime.lastError;
    onDone?.(success, filename);
  });
}
