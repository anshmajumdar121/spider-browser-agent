// src/sidepanel/components/ResultCard.tsx
import type { AutomateResult, AutomateRun } from '../../types/automate';

function downloadFile(content: string, name: string, mime: string) {
  const a = document.createElement('a');
  a.href     = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name;
  a.click();
}

export function ResultCard({ result, run }: { result: AutomateResult; run: AutomateRun }) {
  return (
    <div className="glass rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--spider-border)]">
        <span className="text-[9px] font-mono uppercase tracking-[0.12em] font-bold text-amber-600 dark:text-amber-400">
          Result
        </span>
        <div className="flex gap-1.5">
          {result.exportPayload.csv && (
            <button
              onClick={() => downloadFile(result.exportPayload.csv!, `spider-${run.taskNumber}.csv`, 'text/csv')}
              className="text-[10px] px-2 py-0.5 rounded-md bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20 hover:bg-teal-500/20 transition-colors cursor-pointer"
            >CSV</button>
          )}
          <button
            onClick={() => downloadFile(result.exportPayload.json, `spider-${run.taskNumber}.json`, 'application/json')}
            className="text-[10px] px-2 py-0.5 rounded-md bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20 hover:bg-teal-500/20 transition-colors cursor-pointer"
          >JSON</button>
          {result.exportPayload.svgSummary && (
            <button
              onClick={() => downloadFile(result.exportPayload.svgSummary!, `spider-${run.taskNumber}.svg`, 'image/svg+xml')}
              className="text-[10px] px-2 py-0.5 rounded-md bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20 hover:bg-teal-500/20 transition-colors cursor-pointer"
            >SVG</button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="px-3 py-2 max-h-56 overflow-y-auto">
        {result.format === 'table' && result.rows && (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr>
                  {result.rows[0].map((h, i) => (
                    <th key={i} className="text-left text-amber-600 dark:text-amber-400 font-semibold uppercase tracking-wide px-2 py-1 border-b border-[var(--spider-border)] text-[10px]">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.slice(1).map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j} title={cell} className="text-ink-700 dark:text-ink-300 px-2 py-1.5 border-b border-[var(--spider-border)]/50">
                        {cell.length > 30 ? cell.slice(0, 30) + '…' : cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(result.format === 'list' || result.format === 'url_list') && result.items && (
          <ul className="flex flex-col gap-1">
            {result.items.map((item, i) => (
              <li key={i} className="text-[12px] text-ink-700 dark:text-ink-300 pl-2.5 border-l-2 border-amber-500/30 py-0.5">
                {result.format === 'url_list'
                  ? <a href={item} target="_blank" rel="noopener noreferrer" className="text-teal-600 dark:text-teal-400 hover:underline">{item}</a>
                  : item
                }
              </li>
            ))}
          </ul>
        )}

        {result.format === 'json' && (
          <pre className="text-[11px] text-ink-500 dark:text-ink-400 bg-black/20 rounded-xl p-2 overflow-x-auto whitespace-pre-wrap break-words font-mono">
            {JSON.stringify(JSON.parse(result.raw), null, 2)}
          </pre>
        )}

        {result.format === 'text' && (
          <pre className="text-[11px] text-ink-500 dark:text-ink-400 whitespace-pre-wrap break-words font-mono">
            {result.raw}
          </pre>
        )}
      </div>

      {/* Summary — only for structured formats (table/list/json) where the summary adds context.
           Skip for plain text since the summary just repeats the body. */}
      {result.format !== 'text' && result.summary && (
        <div className="px-3 py-1.5 border-t border-[var(--spider-border)] text-[10px] text-ink-400">
          {result.summary}
        </div>
      )}
    </div>
  );
}
