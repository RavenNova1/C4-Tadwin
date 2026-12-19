import { sanitizeLinkUrl } from './editorHelpers';

export function escapeHtml(raw: string): string {
  return (raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Returns true when plain text contains recognizable Markdown formatting constructs
 * so pasting normal Arabic prose is never unexpectedly altered.
 */
export function hasMarkdownSyntax(raw: string): boolean {
  const text = (raw || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return false;
  if (/^#{1,4}\s+\S/m.test(text)) return true;
  if (/```[\s\S]+?```/.test(text)) return true;
  if (/\*\*[^\s*\n](?:[^*\n]*[^\s*\n])?\*\*/.test(text)) return true;
  if (/~~[^\s~\n](?:[^~\n]*[^\s~\n])?~~/.test(text)) return true;
  if (/\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(text)) return true;
  if (/^>\s+\S/m.test(text)) return true;
  if (/^\s*[-*+]\s+\S/m.test(text)) return true;
  if (/^\s*\d+\.\s+\S/m.test(text)) return true;
  if (/\n\s*\|?\s*:?-{3,}:?\s*\|/.test(text)) return true;
  if (/^(?:---|___|\*\*\*)\s*$/m.test(text)) return true;
  if (/`[^`\n]+`/.test(text)) return true;
  return false;
}

function renderInlineMarkdown(escapedLine: string): string {
  // Extract inline code first so *, **, etc. inside `code` remain literal
  const codeTokens: string[] = [];
  let s = escapedLine.replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Markdown links [label](url)
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label, rawUrl) => {
    const unescapedUrl = rawUrl.replace(/&amp;/g, '&');
    const safeHref = sanitizeLinkUrl(unescapedUrl);
    if (!safeHref) return `${label} (${rawUrl})`;
    return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold (**...** or __...__)
  s = s.replace(/\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^\n_](?:[^\n]*?[^\n_])?)__/g, '<strong>$1</strong>');

  // Strikethrough (~~...~~)
  s = s.replace(/~~([^\n~](?:[^\n]*?[^\n~])?)~~/g, '<s>$1</s>');

  // Italic (*...*) avoiding nested **bold** or mid-identifier ASCII asterisks
  s = s.replace(/(?<![A-Za-z0-9_*])\*([^\s*\n](?:[^*\n]*?[^\s*\n])?)\*(?![A-Za-z0-9_*])/g, '<em>$1</em>');

  // Restore inline code
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeTokens[Number(idx)] || '');
  return s;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?::?-{3,}:?\s*\|?)?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((c) => c.trim());
}

/**
 * Converts Markdown into clean, XSS-safe HTML compatible with both
 * TipTap editors and rich preview viewers.
 */
export function markdownToHtml(raw: string): string {
  const text = (raw || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Fenced code block ```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) i++;
      out.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
      continue;
    }

    // 2. Headings (# to ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      out.push(`<h${level}>${renderInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      i++;
      continue;
    }

    // 3. Horizontal rule
    if (/^(?:---|___|\*\*\*)\s*$/.test(trimmed)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // 4. Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thHtml = headers
        .map((h) => `<th>${renderInlineMarkdown(escapeHtml(h))}</th>`)
        .join('');
      const trHtml = rows
        .map(
          (row) =>
            `<tr>${headers
              .map((_, colIdx) => `<td>${renderInlineMarkdown(escapeHtml(row[colIdx] || ''))}</td>`)
              .join('')}</tr>`
        )
        .join('');
      out.push(`<table><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>`);
      continue;
    }

    // 5. Blockquote (> ...)
    if (/^>\s?/.test(trimmed)) {
      const quoteParas: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        const inner = lines[i].trim().replace(/^>\s?/, '');
        if (inner) quoteParas.push(`<p>${renderInlineMarkdown(escapeHtml(inner))}</p>`);
        i++;
      }
      out.push(`<blockquote>${quoteParas.join('') || '<p></p>'}</blockquote>`);
      continue;
    }

    // 6. Unordered list (- or * or +)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*+]\s+/, '');
        items.push(`<li><p>${renderInlineMarkdown(escapeHtml(itemText))}</p></li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // 7. Ordered list (1. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li><p>${renderInlineMarkdown(escapeHtml(itemText))}</p></li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // 8. Normal paragraph lines (coalesce consecutive non-special lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith('```') ||
        /^(#{1,4})\s+/.test(curTrim) ||
        /^(?:---|___|\*\*\*)\s*$/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        /^[-*+]\s+/.test(curTrim) ||
        /^\d+\.\s+/.test(curTrim) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(renderInlineMarkdown(escapeHtml(cur)));
      i++;
    }
    out.push(`<p>${paraLines.join('<br>')}</p>`);
  }

  return out.join('');
}

/**
 * Checks ClipboardEvent for Markdown text (when clipboard lacks rich formatted HTML)
 * and inserts converted rich nodes into the active TipTap editor cleanly.
 */
export function tryHandleMarkdownPaste(
  editor: { isEditable?: boolean; isDestroyed?: boolean; chain: () => any } | null,
  event: ClipboardEvent
): boolean {
  if (!editor || editor.isDestroyed || editor.isEditable === false) return false;
  const rawText = event.clipboardData?.getData('text/plain') || '';
  if (!rawText.trim() || !hasMarkdownSyntax(rawText)) return false;

  const rawHtml = event.clipboardData?.getData('text/html') || '';
  const hasRichFormattingTags =
    Boolean(rawHtml) &&
    /<(strong|b|em|i|h[1-6]|ul|ol|li|table|blockquote|pre|code|a)\b/i.test(rawHtml) &&
    !/<(pre|code)[^>]*>[\s\S]*\*\*/i.test(rawHtml);
  if (hasRichFormattingTags) return false;

  const html = markdownToHtml(rawText);
  if (!html) return false;
  event.preventDefault();
  editor.chain().focus().insertContent(html).run();
  return true;
}
