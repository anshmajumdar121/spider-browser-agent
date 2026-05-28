// extract/toMarkdown.ts
// Converts cleaned HTML to compact markdown for LLM consumption.
// Runs in the content script context.

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG',
  'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER',
  'FORM', 'HEADER', 'HGROUP', 'MAIN', 'NAV', 'SECTION', 'SUMMARY',
]);

/**
 * Convert a DOM element to compact markdown suitable for LLM consumption.
 */
export function toMarkdown(el: Element): string {
  const md = convert(el);
  // Collapse multiple blank lines to max 2, then trim
  return md.replace(/\n{3,}/g, '\n\n').trim();
}

function convert(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as Element;
  const tag = el.tagName;

  // Headings
  const headingMatch = /^H([1-6])$/.exec(tag);
  if (headingMatch) {
    const level = parseInt(headingMatch[1], 10);
    const prefix = '#'.repeat(level) + ' ';
    const text = getInlineContent(el).trim();
    return text ? `\n\n${prefix}${text}\n\n` : '';
  }

  switch (tag) {
    case 'P':
      return `\n\n${getInlineContent(el).trim()}\n\n`;

    case 'A': {
      const href = el.getAttribute('href') ?? '';
      const text = getInlineContent(el).trim();
      if (!text) return '';
      if (!href) return text;
      const resolvedHref = resolveUrl(href);
      return `[${text}](${resolvedHref})`;
    }

    case 'IMG': {
      const alt = el.getAttribute('alt')?.trim();
      const src = el.getAttribute('src') ?? '';
      if (!alt) return '';
      const resolvedSrc = resolveUrl(src);
      return `![${alt}](${resolvedSrc})`;
    }

    case 'UL':
      return `\n\n${convertList(el, false)}\n\n`;

    case 'OL':
      return `\n\n${convertList(el, true)}\n\n`;

    case 'TABLE':
      return `\n\n${convertTable(el)}\n\n`;

    case 'STRONG':
    case 'B': {
      const text = getInlineContent(el).trim();
      return text ? `**${text}**` : '';
    }

    case 'EM':
    case 'I': {
      const text = getInlineContent(el).trim();
      return text ? `*${text}*` : '';
    }

    case 'CODE': {
      const text = el.textContent?.trim() ?? '';
      return text ? `\`${text}\`` : '';
    }

    case 'PRE': {
      const text = el.textContent?.trim() ?? '';
      return text ? `\n\n\`\`\`\n${text}\n\`\`\`\n\n` : '';
    }

    case 'BR':
      return '\n';

    case 'LI':
      // Handled by convertList — fallback: just inline content
      return getInlineContent(el).trim();

    default: {
      // Block vs inline
      if (BLOCK_TAGS.has(tag)) {
        const content = convertChildren(el).trim();
        return content ? `\n${content}\n` : '';
      }
      // Inline: just children
      return convertChildren(el);
    }
  }
}

function convertChildren(el: Element): string {
  let result = '';
  for (let i = 0; i < el.childNodes.length; i++) {
    result += convert(el.childNodes[i]);
  }
  return result;
}

/** Get inline content (recursively converts children). */
function getInlineContent(el: Element): string {
  return convertChildren(el);
}

function convertList(el: Element, ordered: boolean): string {
  const items: string[] = [];
  let idx = 1;
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (child.tagName === 'LI') {
      const text = getInlineContent(child).trim();
      if (text) {
        items.push(ordered ? `${idx}. ${text}` : `- ${text}`);
        idx++;
      }
    }
  }
  return items.join('\n');
}

function convertTable(table: Element): string {
  const rows: string[][] = [];

  const trs = table.querySelectorAll('tr');
  for (let i = 0; i < trs.length; i++) {
    const cells: string[] = [];
    const tds = trs[i].querySelectorAll('th, td');
    for (let j = 0; j < tds.length; j++) {
      cells.push(getInlineContent(tds[j]).trim().replace(/\|/g, '\\|'));
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  if (rows.length === 0) return '';

  // Normalize column count
  const colCount = Math.max(...rows.map((r) => r.length));
  const normalized = rows.map((r) => {
    while (r.length < colCount) r.push('');
    return r;
  });

  const header = `| ${normalized[0].join(' | ')} |`;
  const separator = `| ${normalized[0].map(() => '---').join(' | ')} |`;
  const body = normalized.slice(1).map((r) => `| ${r.join(' | ')} |`);

  return [header, separator, ...body].join('\n');
}

function resolveUrl(href: string): string {
  if (!href || href.startsWith('http://') || href.startsWith('https://') || href.startsWith('data:') || href.startsWith('mailto:')) {
    return href;
  }
  try {
    return new URL(href, document.baseURI).href;
  } catch {
    return href;
  }
}
