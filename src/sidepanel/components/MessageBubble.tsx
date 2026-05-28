// sidepanel/components/MessageBubble.tsx
// Renders a single chat message with Spider structure:
//   - Spider Sense / Web Trace / Next Move sections (CH-1)
//   - Source chip on Web Trace when page was scanned (CH-7)
//   - Action buttons below sections when LLM outputs ## Actions (CH-6)
//   - One-click tab handoff via onAction callback (CH-8)

import { useState } from 'react';
import { motion } from 'framer-motion';
import type { ChatMessage } from '../../shared/types';
import { SPIDER_CREATOR, CREATOR_CARD_SENTINEL } from '../../shared/attribution';

// ── Action definitions (CH-6 / CH-8) ─────────────────────────────────────────

export type ActionId = 'extract_contacts' | 'extract_links' | 'build_icp' | 'plan_automation';

const ACTION_DEFS: Record<ActionId, { label: string }> = {
  extract_contacts: { label: 'Extract Contacts'  },
  extract_links:    { label: 'Links Mode'         },
  build_icp:        { label: 'Build ICP Profile'  },
  plan_automation:  { label: 'Plan Automation'    },
};

// ── Section definitions ────────────────────────────────────────────────────────

const SECTION_DEFS = [
  {
    marker:   '## Spider Sense',
    label:    'Spider Sense',
    dotCls:   'bg-amber-500',
    labelCls: 'text-amber-700 dark:text-amber-400',
  },
  {
    marker:   '## Web Trace',
    label:    'Web Trace',
    dotCls:   'bg-violet-400',
    labelCls: 'text-violet-700 dark:text-violet-400',
  },
  {
    marker:   '## Next Move',
    label:    'Next Move',
    dotCls:   'bg-emerald-500',
    labelCls: 'text-emerald-700 dark:text-emerald-400',
  },
] as const;

type SectionDef = (typeof SECTION_DEFS)[number];

// ── Action parsing (CH-6) ─────────────────────────────────────────────────────

function parseActions(content: string): ActionId[] {
  const idx = content.indexOf('## Actions');
  if (idx === -1) return [];
  const after = content.slice(idx + '## Actions'.length).trim();
  try {
    const match = after.match(/\[[\s\S]*?\]/);
    if (!match) return [];
    const parsed = JSON.parse(match[0]) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is ActionId => typeof x === 'string' && x in ACTION_DEFS);
  } catch {
    return [];
  }
}

function stripActions(content: string): string {
  const idx = content.indexOf('## Actions');
  return idx === -1 ? content : content.slice(0, idx).trimEnd();
}

// ── Section parsing ────────────────────────────────────────────────────────────

interface ParsedSection { def: SectionDef; body: string }

function parseSpiderSections(content: string): ParsedSection[] | null {
  const stripped = stripActions(content);
  if (!SECTION_DEFS.every((d) => stripped.includes(d.marker))) return null;

  return SECTION_DEFS.map((def, i) => {
    const next  = SECTION_DEFS[i + 1];
    const start = stripped.indexOf(def.marker) + def.marker.length;
    const end   = next ? stripped.indexOf(next.marker) : stripped.length;
    return { def, body: stripped.slice(start, end).trim() };
  });
}

// ── Inline markdown renderer (bold + inline code) ────────────────────────────
// Converts **text** → <strong>, `code` → <code> while preserving newlines.

function InlineMarkdown({ text }: { text: string }) {
  // Split on **bold** and `inline code` tokens
  const parts = text.split(/(\*\*(?:[^*]|\*(?!\*))+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
          return (
            <code
              key={i}
              className="rounded px-1 py-0.5 font-mono text-[11px]
                         bg-ink-100 dark:bg-ink-800
                         text-amber-700 dark:text-amber-400"
            >
              {part.slice(1, -1)}
            </code>
          );
        }
        return part || null;
      })}
    </>
  );
}

// ── Code block renderer ───────────────────────────────────────────────────────
// Box shell animates in first (scale + fade), code content fades in after.
// Previewable languages (html/css/js) show an inline iframe preview panel.

const PREVIEWABLE = new Set(['html', 'htm', 'css', 'js', 'javascript']);

function buildPreviewSrc(lang: string, code: string): string {
  const l = lang.toLowerCase();
  if (l === 'html' || l === 'htm') {
    return code;
  }
  if (l === 'css') {
    return (
      `<!DOCTYPE html><html><head>` +
      `<style>body{margin:0;padding:12px;font-family:sans-serif;font-size:13px}</style>` +
      `<style>${code}</style></head>` +
      `<body><p class="preview-hint" style="color:#888;font-size:11px">` +
      `CSS preview — add HTML in the code to see rendered elements</p></body></html>`
    );
  }
  if (l === 'js' || l === 'javascript') {
    return (
      `<!DOCTYPE html><html><head></head><body>` +
      `<script>\ntry{\n${code}\n}catch(e){document.body.innerHTML='<pre style="color:red;font-size:11px;padding:8px">'+e+'</pre>';}<\/script>` +
      `</body></html>`
    );
  }
  return code;
}

function PreviewIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="2" y="3" width="20" height="15" rx="2" />
      <path d="M8 21h8M12 18v3" strokeLinecap="round" />
    </svg>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied,      setCopied]      = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const displayLang  = lang || 'code';
  const canPreview   = PREVIEWABLE.has(displayLang.toLowerCase());

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* unavailable */ }
  }

  const headerBtnCls =
    'flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium ' +
    'transition-colors cursor-pointer ';

  return (
    // Box shell animates in first — scale from 0.93 → 1 + fade, origin top
    <motion.div
      initial={{ opacity: 0, scaleY: 0.88, y: -4 }}
      animate={{ opacity: 1,  scaleY: 1,    y: 0  }}
      transition={{ type: 'spring', stiffness: 340, damping: 28 }}
      style={{ transformOrigin: 'top' }}
      className="my-1.5 overflow-hidden rounded-xl border border-[var(--spider-border)]
                 bg-ink-900 dark:bg-[rgba(0,0,0,0.55)]"
    >
      {/* ── Header row ── */}
      <div className="flex items-center justify-between gap-2
                      border-b border-white/[0.06]
                      bg-ink-800/70 dark:bg-black/40
                      px-3 py-1.5">
        {/* Language badge */}
        <span className="font-mono text-[10px] uppercase tracking-[0.12em]
                         text-ink-400 dark:text-[rgba(242,231,210,0.35)]">
          {displayLang}
        </span>

        {/* Action buttons — right side */}
        <div className="flex items-center gap-0.5">
          {/* Preview — only for previewable languages */}
          {canPreview && (
            <button
              onClick={() => setShowPreview((p) => !p)}
              aria-label={showPreview ? 'Close preview' : 'Open preview'}
              title={showPreview ? 'Close preview' : 'Preview output'}
              className={headerBtnCls + (
                showPreview
                  ? 'text-amber-400'
                  : 'text-ink-400 dark:text-[rgba(242,231,210,0.38)] hover:text-amber-400'
              )}
            >
              <PreviewIcon />
              {showPreview ? 'Close' : 'Preview'}
            </button>
          )}

          {/* Copy */}
          <button
            onClick={handleCopy}
            aria-label="Copy code"
            title="Copy"
            className={headerBtnCls + (
              copied
                ? 'text-emerald-400'
                : 'text-ink-400 dark:text-[rgba(242,231,210,0.38)] hover:text-ink-100'
            )}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {/* ── Code body — fades in after the box has arrived ── */}
      <motion.pre
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.13, duration: 0.2 }}
        className="overflow-x-auto px-3 py-2.5 text-[12px] leading-relaxed font-mono
                   text-ink-100 dark:text-[rgba(242,231,210,0.9)]"
      >
        <code>{code}</code>
      </motion.pre>

      {/* ── Inline preview panel ── */}
      {canPreview && showPreview && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ type: 'spring', stiffness: 280, damping: 26 }}
          className="border-t border-white/[0.06]"
        >
          {/* Preview label strip */}
          <div className="flex items-center gap-1.5 px-3 py-1
                          bg-amber-500/8 border-b border-amber-500/15">
            <span className="h-1 w-1 rounded-full bg-amber-500 shrink-0" />
            <span className="text-[9px] font-mono uppercase tracking-[0.14em]
                             text-amber-600 dark:text-amber-400">
              Preview
            </span>
          </div>
          {/* Sandboxed iframe */}
          <iframe
            key={code}                          // remount when code changes
            srcDoc={buildPreviewSrc(displayLang, code)}
            sandbox="allow-scripts"
            title="Code preview"
            className="w-full bg-white"
            style={{ height: '220px', border: 'none', display: 'block' }}
          />
        </motion.div>
      )}
    </motion.div>
  );
}

// ── Rich content parser ───────────────────────────────────────────────────────
// Splits text on code fences and returns interleaved text/code segments.

type ContentPart = { type: 'text'; text: string } | { type: 'code'; lang: string; code: string };
type TextBlock =
  | { type: 'text'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] };

function parseContentParts(text: string): ContentPart[] {
  const parts: ContentPart[] = [];
  // Match ```lang\ncontent\n``` (lang optional, greedy within fence pair)
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(text)) !== null) {
    if (m.index > last) parts.push({ type: 'text', text: text.slice(last, m.index) });
    parts.push({ type: 'code', lang: m[1].trim(), code: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) });
  return parts.length ? parts : [{ type: 'text', text }];
}

function isMarkdownTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length >= 4;
}

function parseTableCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function isMarkdownTableSeparator(line: string): boolean {
  if (!isMarkdownTableRow(line)) return false;
  const cells = parseTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseTextBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  const pending: string[] = [];
  const lines = text.split('\n');

  function flushText() {
    if (pending.length === 0) return;
    blocks.push({ type: 'text', text: pending.join('\n') });
    pending.length = 0;
  }

  for (let i = 0; i < lines.length; i++) {
    const current = lines[i];
    const next = lines[i + 1];

    if (next !== undefined && isMarkdownTableRow(current) && isMarkdownTableSeparator(next)) {
      flushText();
      const headers = parseTableCells(current);
      const rows: string[][] = [];
      i += 2;

      while (i < lines.length && isMarkdownTableRow(lines[i])) {
        const row = parseTableCells(lines[i]);
        rows.push(row);
        i++;
      }
      i--;
      blocks.push({ type: 'table', headers, rows });
    } else {
      pending.push(current);
    }
  }

  flushText();
  return blocks.length ? blocks : [{ type: 'text', text }];
}

function MarkdownTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="my-2 max-w-full overflow-x-auto rounded-xl border border-[var(--spider-border)]">
      <table className="w-full min-w-[260px] border-collapse text-left text-[12px] leading-snug">
        <thead className="bg-amber-500/[0.08] dark:bg-amber-500/[0.10]">
          <tr>
            {headers.map((header, i) => (
              <th
                key={i}
                className="border-b border-[var(--spider-border)] px-2.5 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-amber-700 dark:text-amber-400"
              >
                <InlineMarkdown text={header} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="odd:bg-ink-100/[0.35] dark:odd:bg-white/[0.025]">
              {headers.map((_, cellIndex) => (
                <td
                  key={cellIndex}
                  className="border-t border-[var(--spider-border)] px-2.5 py-2 align-top text-ink-700 dark:text-[rgba(242,231,210,0.78)]"
                >
                  <InlineMarkdown text={row[cellIndex] ?? ''} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RichText({ text }: { text: string }) {
  return (
    <>
      {parseTextBlocks(text).map((block, i) =>
        block.type === 'table' ? (
          <MarkdownTable key={i} headers={block.headers} rows={block.rows} />
        ) : (
          <span key={i} style={{ whiteSpace: 'pre-wrap' }} className="text-sm leading-relaxed">
            <InlineMarkdown text={block.text} />
          </span>
        )
      )}
    </>
  );
}

// ── Rich content renderer ─────────────────────────────────────────────────────
// Renders text (with inline markdown) interleaved with styled code blocks.

function RichContent({ text }: { text: string }) {
  const parts = parseContentParts(text);
  // If no code fences, keep the fast path (single span)
  if (parts.length === 1 && parts[0].type === 'text') {
    return <RichText text={parts[0].text} />;
  }
  return (
    <div className="flex flex-col">
      {parts.map((part, i) =>
        part.type === 'code' ? (
          <CodeBlock key={i} lang={part.lang} code={part.code} />
        ) : (
          <RichText key={i} text={part.text} />
        )
      )}
    </div>
  );
}

// ── Streaming section renderer ─────────────────────────────────────────────────
// Hides ## Actions while streaming (avoids raw JSON flash).

function StreamingSpiderContent({ content }: { content: string }) {
  // Drop everything from ## Actions onwards while streaming.
  const displayContent = content.includes('## Actions')
    ? content.slice(0, content.indexOf('## Actions')).trimEnd()
    : content;

  const parts = displayContent.split(/(## (?:Spider Sense|Web Trace|Next Move))/);

  return (
    <div className="flex flex-col">
      {parts.map((part, i) => {
        const def = SECTION_DEFS.find((d) => d.marker === part) as SectionDef | undefined;

        if (def) {
          const isFirst = !parts.slice(0, i).some((p) => SECTION_DEFS.some((d) => d.marker === p));
          return (
            <div key={i}
              className={`flex items-center gap-1.5 mb-1.5 ${
                isFirst ? '' : 'mt-4 pt-3 border-t border-[var(--spider-border)]'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${def.dotCls}`} />
              <span className={`text-[9px] font-bold uppercase tracking-[0.15em] ${def.labelCls}`}>
                {def.label}
              </span>
            </div>
          );
        }

        return <RichText key={i} text={part} />;
      })}
    </div>
  );
}

// ── Complete section renderer (CH-1 + CH-6 + CH-7) ────────────────────────────

function SpiderSections({
  sections, actions, pageSource, onAction,
}: {
  sections:   ParsedSection[];
  actions?:   ActionId[];
  pageSource?: { url: string; title: string } | null;
  onAction?:  (action: ActionId) => void;
}) {
  return (
    <div className="flex flex-col">
      {sections.map(({ def, body }, i) => (
        <div key={def.label}>
          <div className={`flex items-center gap-1.5 mb-1.5 ${
            i > 0 ? 'mt-4 pt-3 border-t border-[var(--spider-border)]' : ''
          }`}>
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${def.dotCls}`} />
            <span className={`text-[9px] font-bold uppercase tracking-[0.15em] ${def.labelCls}`}>
              {def.label}
            </span>
            {/* CH-7: source chip on Web Trace */}
            {def.label === 'Web Trace' && pageSource && (
              <span
                className="ml-auto text-[9px] font-mono text-ink-400 dark:text-[rgba(242,231,210,0.38)] truncate max-w-[130px]"
                title={pageSource.url}
              >
                ← {pageSource.title.slice(0, 28) || 'current page'}
              </span>
            )}
          </div>
          <RichContent text={body} />
        </div>
      ))}

      {/* CH-6: action buttons */}
      {actions && actions.length > 0 && onAction && (
        <div className="mt-3 pt-3 border-t border-[var(--spider-border)] flex flex-wrap gap-1.5">
          {actions.map((id) => {
            const def = ACTION_DEFS[id];
            return (
              <button
                key={id}
                onClick={() => onAction(id)}
                className="px-2.5 py-1 rounded-lg text-[10px] font-medium transition-colors cursor-pointer
                           border border-[var(--spider-border)]
                           text-ink-600 dark:text-[rgba(242,231,210,0.65)]
                           hover:bg-amber-500/10 hover:border-amber-500/40
                           dark:hover:border-amber-500/30"
              >
                {def.label} →
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── CH-5.2: Creator info card — premium redesign ──────────────────────────────

function CreatorCard() {
  return (
    <div className="flex flex-col gap-0 min-w-[220px]">

      {/* Header row */}
      <div className="flex items-center gap-3 pb-3">
        <div className="h-9 w-9 rounded-xl shrink-0
                        bg-gradient-to-br from-amber-300 to-amber-500
                        shadow-[inset_0_1px_0_0_rgba(255,255,255,0.45)]
                        flex items-center justify-center">
          <svg width="21" height="21" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <ellipse cx="16" cy="13" rx="4.5" ry="4" fill="rgba(15,12,8,0.92)" />
            <ellipse cx="16" cy="21" rx="5.5" ry="5" fill="rgba(15,12,8,0.92)" />
            <path d="M12 11.5C9.5 9 5 6.5 3.5 7.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M20 11.5C22.5 9 27 6.5 28.5 7.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M11.5 13C8.5 12 4 12 2.5 13.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M20.5 13C23.5 12 28 12 29.5 13.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M11 15.5C8 17 4 19.5 3 21.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M21 15.5C24 17 28 19.5 29 21.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M12 19C9.5 21.5 6 25.5 5 27.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M20 19C22.5 21.5 26 25.5 27 27.5" stroke="rgba(15,12,8,0.92)" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="14" cy="11.5" r="1" fill="white" opacity="0.9" />
            <circle cx="18" cy="11.5" r="1" fill="white" opacity="0.9" />
          </svg>
        </div>
        <div className="flex flex-col">
          <span className="text-[14px] font-semibold text-ink-900 dark:text-ink-50 leading-tight">
            Spider AI
          </span>
          <span className="text-[10px] font-mono text-ink-400 dark:text-[rgba(242,231,210,0.4)]">
            Beta v1
          </span>
        </div>
      </div>

      {/* Divider */}
      <div className="h-px bg-[var(--spider-border)] mb-3" />

      {/* Data rows */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[9px] font-mono uppercase tracking-[0.12em] text-ink-400 dark:text-[rgba(242,231,210,0.38)] shrink-0">
            Developer
          </span>
          <span className="text-[12px] font-medium text-ink-800 dark:text-ink-100">
            {SPIDER_CREATOR.displayName}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-[9px] font-mono uppercase tracking-[0.12em] text-ink-400 dark:text-[rgba(242,231,210,0.38)] shrink-0">
            GitHub
          </span>
          <a
            href={SPIDER_CREATOR.github}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 px-2 py-0.5 rounded-md
                       bg-amber-500/12 border border-amber-500/30
                       text-[11px] font-mono text-amber-700 dark:text-amber-400
                       hover:bg-amber-500/22 hover:border-amber-500/50
                       transition-colors cursor-pointer"
          >
            @{SPIDER_CREATOR.handle}
            <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 10L10 2M10 2H5M10 2v5" />
            </svg>
          </a>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-[9px] font-mono uppercase tracking-[0.12em] text-ink-400 dark:text-[rgba(242,231,210,0.38)] shrink-0">
            LinkedIn
          </span>
          <a
            href={SPIDER_CREATOR.linkedin}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 px-2 py-0.5 rounded-md
                       bg-sky-500/10 border border-sky-500/25
                       text-[11px] font-mono text-sky-700 dark:text-sky-300
                       hover:bg-sky-500/18 hover:border-sky-500/45
                       transition-colors cursor-pointer"
          >
            Profile
            <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 10L10 2M10 2H5M10 2v5" />
            </svg>
          </a>
        </div>
      </div>

      {/* Footer: attribution lock notice */}
      <div className="mt-3 pt-2.5 border-t border-[var(--spider-border)] flex items-center gap-1.5">
        <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"
             className="text-amber-500 shrink-0">
          <rect x="2" y="5" width="8" height="6" rx="1" />
          <path d="M4 5V3.5a2 2 0 014 0V5" strokeLinecap="round" />
        </svg>
        <span className="text-[9px] font-mono text-ink-400 dark:text-[rgba(242,231,210,0.38)] uppercase tracking-[0.08em]">
          verified attribution · protected
        </span>
      </div>

    </div>
  );
}

// ── Copy/Repeat helpers ───────────────────────────────────────────────────────

/** Strip markdown markers + Actions JSON to produce clean copyable plain text. */
function cleanForCopy(content: string): string {
  // Drop the Actions JSON block entirely
  const noActions = content.includes('## Actions')
    ? content.slice(0, content.indexOf('## Actions')).trimEnd()
    : content;
  // Drop "## " section markers but keep their labels
  return noActions.replace(/^## /gm, '').replace(/\*\*/g, '').trim();
}

function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15V5a2 2 0 012-2h10" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RepeatIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <polyline points="17 1 21 5 17 9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 11V9a4 4 0 014-4h14" strokeLinecap="round" />
      <polyline points="7 23 3 19 7 15" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 13v2a4 4 0 01-4 4H3" strokeLinecap="round" />
    </svg>
  );
}

function MessageActionBar({
  text, userPrompt, onRepeat,
}: {
  text:       string;
  userPrompt?: string;
  onRepeat?:   (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(cleanForCopy(text));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* clipboard unavailable */ }
  }

  return (
    <div className="mt-3 pt-2 border-t border-[var(--spider-border)] flex items-center gap-1.5">
      <button
        onClick={handleCopy}
        aria-label="Copy message"
        title="Copy"
        className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                    transition-colors cursor-pointer
                    ${copied
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-ink-400 dark:text-[rgba(242,231,210,0.4)] hover:text-amber-700 dark:hover:text-amber-400'}`}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? 'Copied' : 'Copy'}
      </button>

      {onRepeat && userPrompt && (
        <button
          onClick={() => onRepeat(userPrompt)}
          aria-label="Repeat this request"
          title="Repeat — re-run the same request"
          className="flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium
                     text-ink-400 dark:text-[rgba(242,231,210,0.4)]
                     hover:text-amber-700 dark:hover:text-amber-400
                     transition-colors cursor-pointer"
        >
          <RepeatIcon />
          Repeat
        </button>
      )}
    </div>
  );
}

// ── User message hover action bar ────────────────────────────────────────────
// Appears below user bubbles on hover. Copy copies the raw content; Repeat
// re-submits it through the chat pipeline.

function UserHoverBar({
  content, onRepeat,
}: {
  content:  string;
  onRepeat?: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* unavailable */ }
  }

  const btnCls =
    'flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium transition-colors cursor-pointer ' +
    'text-ink-400 dark:text-[rgba(242,231,210,0.38)] hover:text-ink-700 dark:hover:text-amber-400';

  return (
    <div
      className="flex items-center justify-end gap-0.5 mt-0.5
                 opacity-0 group-hover:opacity-100
                 transition-opacity duration-150"
    >
      <button onClick={handleCopy} aria-label="Copy prompt" title="Copy" className={btnCls}>
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? 'Copied' : 'Copy'}
      </button>
      {onRepeat && (
        <button
          onClick={() => onRepeat(content)}
          aria-label="Repeat this prompt"
          title="Repeat — re-send this message"
          className={btnCls}
        >
          <RepeatIcon />
          Repeat
        </button>
      )}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export interface PageSource { url: string; title: string }

interface Props {
  message:     ChatMessage;
  pageSource?: PageSource | null;
  onAction?:   (action: ActionId) => void;
  /** The user prompt that triggered this assistant message (for Repeat). */
  triggerPrompt?: string;
  onRepeat?:    (text: string) => void;
}

export function MessageBubble({ message, pageSource, onAction, triggerPrompt, onRepeat }: Props) {
  const isUser      = message.role === 'user';
  const isStreaming  = message.status === 'streaming';
  const isError     = message.status === 'error';
  const isCancelled = message.status === 'cancelled';

  if (message.role === 'system') return null;

  const isCreatorCard = !isUser && message.content === CREATOR_CARD_SENTINEL;
  const showActionBar = !isUser && !isStreaming && !isCreatorCard && !isError && !isCancelled && !!message.content;

  const parsedSections = !isUser && !isStreaming && !isCreatorCard && message.content
    ? parseSpiderSections(message.content)
    : null;

  const actions = !isUser && !isStreaming && !isCreatorCard && message.content
    ? parseActions(message.content)
    : [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
    >
      {/* ── User message ── */}
      {isUser && (
        // `group` enables hover-reveal of the UserHoverBar below
        <div className="group flex flex-col items-end max-w-[85%]">
          <div className="rounded-2xl px-4 py-3 text-sm leading-relaxed
                          bg-amber-400/90 text-ink-900
                          shadow-[0_4px_16px_-4px_rgba(217,135,15,0.4)]">
            <span style={{ whiteSpace: 'pre-wrap' }}>{message.content}</span>
          </div>
          {/* Hover-reveal Copy + Repeat bar */}
          <UserHoverBar content={message.content} onRepeat={onRepeat} />
        </div>
      )}

      {/* ── Assistant / system message ── */}
      {!isUser && (
        <div
          className={[
            'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
            'glass text-ink-800 dark:text-ink-100',
            isError     ? 'border border-red-400/40' : '',
            isCancelled ? 'opacity-60' : '',
          ].join(' ')}
        >
          {/* Empty streaming placeholder */}
          {isStreaming && !message.content && (
            <span className="flex gap-1 py-1">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500 [animation-delay:0ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500 [animation-delay:120ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-500 [animation-delay:240ms]" />
            </span>
          )}

          {/* CH-5.2: Creator card (pre-LLM bypass reply) */}
          {isCreatorCard && <CreatorCard />}

          {/* Message content */}
          {!isCreatorCard && message.content && (
            <>
              {isStreaming ? (
                <div>
                  <StreamingSpiderContent content={message.content} />
                  <span className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-amber-500" />
                </div>
              ) : parsedSections ? (
                <SpiderSections
                  sections={parsedSections}
                  actions={actions}
                  pageSource={pageSource}
                  onAction={onAction}
                />
              ) : (
                /* Feature B: code-aware rich renderer */
                <RichContent text={message.content} />
              )}
            </>
          )}

          {/* Copy + Repeat action bar (assistant messages only) */}
          {showActionBar && (
            <MessageActionBar
              text={message.content}
              userPrompt={triggerPrompt}
              onRepeat={onRepeat}
            />
          )}

          {/* Cancelled footer */}
          {isCancelled && (
            <p className="mt-1 text-[10px] opacity-60">(stopped)</p>
          )}

          {/* Error display — compact card, never duplicate content */}
          {isError && (
            <div className={`${message.content ? 'mt-2 pt-2 border-t border-red-400/20' : ''} flex flex-col gap-1`}>
              <div className="flex items-start gap-1.5">
                <span className="text-red-500 dark:text-red-400 mt-0.5 shrink-0">⚠</span>
                <p className="text-[12px] leading-snug text-red-600 dark:text-red-400 break-words">
                  {message.error ?? 'Something went wrong'}
                </p>
              </div>
              {message.error && message.error.includes('API') && (
                <p className="text-[10px] text-ink-400 dark:text-ink-500 pl-5">
                  {message.error.includes('401') || message.error.includes('Incorrect API key')
                    ? 'Check your API key in Settings.'
                    : message.error.includes('400') && message.error.includes('messages')
                    ? 'Your endpoint may use a different API format. Check Settings.'
                    : message.error.includes('429') || message.error.includes('rate')
                    ? 'Rate limit hit — wait a moment and retry.'
                    : 'Check your endpoint and API key in Settings.'}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}
