import {
  CommentBlock,
  MediaCommentColorKey,
  MediaTimestampNoteItem,
  normalizeMediaTimestampNotes,
  parseCommentBlocks,
  parseInlineRichTokens,
  formatTimeRangeBadge,
} from './mediaCommentHelpers';
import {
  getEdgeBookmarkContrast,
  getEdgeBookmarkDarkerBorder,
  normalizeEdgeBookmark,
} from './edgeBookmarkHelpers';
import { buildYouTubeUrlWithTimestamp, formatMediaTimestamp } from './timestampHelpers';
import { normalizeMediaMarkers } from './mediaHelpers';

/**
 * Sorts comments respecting manual drag-reorder (`order`) when present,
 * falling back cleanly to ascending timestamp order.
 */
export function sortMediaCommentsForExport(notes: MediaTimestampNoteItem[]): MediaTimestampNoteItem[] {
  const hasAnyOrder = notes.some((n) => typeof n.order === 'number');
  if (!hasAnyOrder) return [...notes].sort((a, b) => a.time - b.time);
  return [...notes].sort((a, b) => {
    const ao = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
    const bo = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.time - b.time;
  });
}

export function formatEdgeBookmarkExportTag(raw: unknown): string {
  const bm = normalizeEdgeBookmark(raw);
  if (!bm) return '';
  return bm.label ? `🏷 ${bm.label}` : '🏷 علامة ورقية';
}

export function renderEdgeBookmarkHtmlBadge(
  raw: unknown,
  escapeHtml: (s: string) => string
): string {
  const bm = normalizeEdgeBookmark(raw);
  if (!bm) return '';
  const fg = getEdgeBookmarkContrast(bm.color);
  const border = getEdgeBookmarkDarkerBorder(bm.color, 0.78);
  const text = bm.label ? `🏷 ${escapeHtml(bm.label)}` : '🏷 علامة';
  return `<span class="pdf-badge edge-bookmark-badge" style="display:inline-block;padding:1px 7px;margin-inline-start:6px;border-radius:4px;border:1px solid ${border};background:${bm.color};color:${fg};font-size:0.74em;font-weight:700;line-height:1.35;vertical-align:middle;">${text}</span>`;
}

/**
 * Pure muted scholarly ink hex palette for exports (matches in-app parchment theme).
 */
export interface ExportCommentInkHex {
  label: string;
  bg: string;
  border: string;
  accent: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  dot: string;
}

export const EXPORT_COMMENT_INKS: Record<MediaCommentColorKey, ExportCommentInkHex> = {
  amber: {
    label: 'فائدة عامة',
    bg: '#FDF9F0',
    border: '#DCC69E',
    accent: '#B97724',
    badgeBg: '#F6EBD3',
    badgeText: '#7B4911',
    badgeBorder: '#D5B883',
    dot: 'B97724',
  },
  emerald: {
    label: 'دليل / نص',
    bg: '#F2F6F1',
    border: '#BCD0C1',
    accent: '#3E7458',
    badgeBg: '#E5EFE7',
    badgeText: '#27513B',
    badgeBorder: '#AFC8B6',
    dot: '3E7458',
  },
  rose: {
    label: 'مهم جداً',
    bg: '#FAF2F0',
    border: '#DFBEB9',
    accent: '#A64444',
    badgeBg: '#F5E4E1',
    badgeText: '#7C2D2D',
    badgeBorder: '#D5AAA4',
    dot: 'A64444',
  },
  sky: {
    label: 'شرح / نقل',
    bg: '#F1F5F8',
    border: '#BDCEDB',
    accent: '#3D6A8A',
    badgeBg: '#E4EDF4',
    badgeText: '#284B66',
    badgeBorder: '#AAC2D4',
    dot: '3D6A8A',
  },
  violet: {
    label: 'سؤال / إشكال',
    bg: '#F5F2F8',
    border: '#CEC2D9',
    accent: '#73538C',
    badgeBg: '#ECE5F3',
    badgeText: '#523968',
    badgeBorder: '#C1B1CF',
    dot: '73538C',
  },
  orange: {
    label: 'قاعدة / ضابط',
    bg: '#FAF3EC',
    border: '#DFC2AB',
    accent: '#AF5E2C',
    badgeBg: '#F5E5D6',
    badgeText: '#7F3F19',
    badgeBorder: '#D5B090',
    dot: 'AF5E2C',
  },
  stone: {
    label: 'هامش / متابعة',
    bg: '#F5F0E7',
    border: '#D6CABA',
    accent: '#8A7966',
    badgeBg: '#EBE3D6',
    badgeText: '#4F4336',
    badgeBorder: '#C9BA9F',
    dot: '7C6D5C',
  },
};

export function getExportCommentInk(color?: string): ExportCommentInkHex {
  if (color && color in EXPORT_COMMENT_INKS) {
    return EXPORT_COMMENT_INKS[color as MediaCommentColorKey];
  }
  return EXPORT_COMMENT_INKS.amber;
}

export function stripRichCommentMarkup(raw: string): string {
  return (raw || '')
    .replace(/^(>>|<<|>|-|•)\s*/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/==([^=\n]+)==/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\[[rgbva]:([^\]\n]+)\]/g, '$1')
    .trim();
}

function renderInlineTokensHtml(text: string, escapeHtml: (s: string) => string): string {
  const tokens = parseInlineRichTokens(text);
  return tokens
    .map((t) => {
      let out = escapeHtml(t.text);
      if (t.color) out = `<span style="color:${t.color};font-weight:700;">${out}</span>`;
      if (t.bold) out = `<strong>${out}</strong>`;
      if (t.italic) out = `<em>${out}</em>`;
      if (t.highlight) {
        out = `<mark class="pdf-highlight" style="background:#F0DEB2;color:#2E241B;padding:0 3px;border-radius:3px;">${out}</mark>`;
      }
      return out;
    })
    .join('');
}

function renderCommentBlocksHtml(blocks: CommentBlock[], escapeHtml: (s: string) => string): string {
  return blocks
    .map((b) => {
      if (b.type === 'paragraph') {
        return `<p style="margin:0 0 0.45em 0;line-height:1.75;color:#33271D;">${renderInlineTokensHtml(b.text, escapeHtml)}</p>`;
      }
      if (b.type === 'quote') {
        return `<blockquote style="margin:0.4em 0;padding:4px 12px;border-right:2.5px solid #B98544;background:rgba(242,231,209,0.5);border-radius:4px;color:#524234;">${b.lines
          .map((l) => `<p style="margin:0 0 0.2em 0;line-height:1.7;">${renderInlineTokensHtml(l, escapeHtml)}</p>`)
          .join('')}</blockquote>`;
      }
      if (b.type === 'bullets') {
        return `<ul style="margin:0.35em 0;padding-right:20px;list-style-type:disc;color:#33271D;">${b.items
          .map((it) => `<li style="margin-bottom:0.2em;line-height:1.7;">${renderInlineTokensHtml(it, escapeHtml)}</li>`)
          .join('')}</ul>`;
      }
      return `<details open style="margin:0.45em 0;border:1px solid #D8CBB4;border-radius:7px;background:#FBF6EC;overflow:hidden;"><summary style="padding:5px 10px;font-weight:700;font-size:0.9em;color:#3B2E22;cursor:pointer;list-style:none;">▾ ${renderInlineTokensHtml(b.title, escapeHtml)}</summary><div style="padding:6px 12px;border-top:1px solid #DFD2BC;">${renderCommentBlocksHtml(b.blocks, escapeHtml)}</div></details>`;
    })
    .join('');
}

function renderCommentDocInlineHtml(
  nodes: any[] | undefined,
  escapeHtml: (s: string) => string,
  sanitizeUrl: (u: unknown) => string
): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (!node || typeof node !== 'object') return '';
      if (node.type === 'hardBreak') return '<br />';
      if (node.type === 'masalaLink') {
        const title = String(node.attrs?.title || 'مسألة');
        return `<span class="pdf-badge" style="display:inline-block;padding:0 5px;margin:0 2px;border-radius:4px;background:#E5EFE7;border:1px solid #AFC8B6;color:#27513B;font-size:0.86em;font-weight:700;">[[${escapeHtml(title)}]]</span>`;
      }
      if (node.type === 'linkMention') {
        const url = String(node.attrs?.url || '');
        const title = String(node.attrs?.title || url || 'رابط');
        return url
          ? `<a href="${sanitizeUrl(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:0 5px;margin:0 2px;border-radius:4px;background:#F5EBD6;border:1px solid #D4B98A;color:#7A4416;font-size:0.86em;font-weight:600;text-decoration:none;">🔗 ${escapeHtml(title)}</a>`
          : escapeHtml(title);
      }
      if (node.type === 'dateChip') {
        return `<span style="display:inline-block;padding:0 5px;margin:0 2px;border-radius:4px;background:#EFE7D8;border:1px solid #D6CABA;color:#574534;font-size:0.84em;font-weight:700;">${escapeHtml(String(node.attrs?.label || node.attrs?.isoDate || ''))}</span>`;
      }
      if (node.type === 'text') {
        let out = escapeHtml(String(node.text || ''));
        const marks = Array.isArray(node.marks) ? node.marks : [];
        for (const mk of marks) {
          if (!mk || typeof mk !== 'object') continue;
          if (mk.type === 'bold' || mk.type === 'superBold') out = `<strong>${out}</strong>`;
          else if (mk.type === 'italic') out = `<em>${out}</em>`;
          else if (mk.type === 'underline') out = `<u>${out}</u>`;
          else if (mk.type === 'strike') out = `<s>${out}</s>`;
          else if (mk.type === 'code') {
            out = `<code style="background:#EFE7D8;color:#7A4416;padding:0 3px;border-radius:3px;font-family:monospace;font-size:0.88em;">${out}</code>`;
          } else if (mk.type === 'highlight') {
            const bg = escapeHtml(String(mk.attrs?.color || '#F0DEB2'));
            out = `<mark class="pdf-highlight" style="background:${bg};color:#2E241B;padding:0 3px;border-radius:3px;">${out}</mark>`;
          } else if (mk.type === 'textStyle' && mk.attrs?.color) {
            out = `<span style="color:${escapeHtml(String(mk.attrs.color))};">${out}</span>`;
          } else if (mk.type === 'link' && mk.attrs?.href) {
            out = `<a href="${sanitizeUrl(mk.attrs.href)}" target="_blank" rel="noopener noreferrer" style="color:#8A4A1F;text-decoration:underline;">${out}</a>`;
          }
        }
        return out;
      }
      if (Array.isArray(node.content)) {
        return renderCommentDocInlineHtml(node.content, escapeHtml, sanitizeUrl);
      }
      return '';
    })
    .join('');
}

function renderCommentDocBlocksHtml(
  nodes: any[] | undefined,
  escapeHtml: (s: string) => string,
  sanitizeUrl: (u: unknown) => string
): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (!node || typeof node !== 'object') return '';
      if (node.type === 'toggle' || node.type === 'toggleBlock') {
        const titleNode = Array.isArray(node.content)
          ? node.content.find((c: any) => c?.type === 'toggleTitle')
          : null;
        const bodyNode = Array.isArray(node.content)
          ? node.content.find((c: any) => c?.type === 'toggleBody')
          : null;
        const bodyChildren = Array.isArray(bodyNode?.content)
          ? bodyNode.content
          : Array.isArray(node.content)
            ? node.content.filter((c: any) => c?.type !== 'toggleTitle')
            : [];
        const titleHtml = titleNode?.content?.length
          ? renderCommentDocInlineHtml(titleNode.content, escapeHtml, sanitizeUrl)
          : escapeHtml(String(node.attrs?.title || 'طية'));
        return `<details open style="margin:0.45em 0;border:1px solid #D8CBB4;border-radius:7px;background:#FBF6EC;overflow:hidden;"><summary style="padding:5px 10px;font-weight:700;font-size:0.9em;color:#3B2E22;cursor:pointer;list-style:none;">▾ ${titleHtml}</summary><div style="padding:6px 12px;border-top:1px solid #DFD2BC;">${renderCommentDocBlocksHtml(bodyChildren, escapeHtml, sanitizeUrl)}</div></details>`;
      }
      if (node.type === 'paragraph') {
        const inner = renderCommentDocInlineHtml(node.content, escapeHtml, sanitizeUrl);
        return inner ? `<p style="margin:0 0 0.45em 0;line-height:1.75;color:#33271D;">${inner}</p>` : '';
      }
      if (node.type === 'heading') {
        return `<h4 style="margin:0.3em 0;font-weight:800;color:#2E241B;font-size:0.98em;">${renderCommentDocInlineHtml(node.content, escapeHtml, sanitizeUrl)}</h4>`;
      }
      if (node.type === 'blockquote' || node.type === 'scholarlyQuote') {
        return `<blockquote style="margin:0.4em 0;padding:4px 12px;border-right:2.5px solid #B98544;background:rgba(242,231,209,0.5);border-radius:4px;color:#524234;">${renderCommentDocBlocksHtml(node.content, escapeHtml, sanitizeUrl)}</blockquote>`;
      }
      if (node.type === 'callout') {
        const isAlert = node.attrs?.type === 'alert';
        return `<div style="margin:0.4em 0;padding:6px 12px;border-radius:7px;background:${isAlert ? '#FAF2F0' : '#F2F6F1'};border:1px solid ${isAlert ? '#DFBEB9' : '#BCD0C1'};border-right:3px solid ${isAlert ? '#A64444' : '#3E7458'};">${renderCommentDocBlocksHtml(node.content, escapeHtml, sanitizeUrl)}</div>`;
      }
      if (node.type === 'bulletList') {
        const items = (Array.isArray(node.content) ? node.content : [])
          .map((li: any) => `<li style="margin-bottom:0.2em;line-height:1.7;">${renderCommentDocBlocksHtml(li?.content, escapeHtml, sanitizeUrl)}</li>`)
          .join('');
        return `<ul style="margin:0.35em 0;padding-right:20px;list-style-type:disc;color:#33271D;">${items}</ul>`;
      }
      if (node.type === 'orderedList') {
        const items = (Array.isArray(node.content) ? node.content : [])
          .map((li: any) => `<li style="margin-bottom:0.2em;line-height:1.7;">${renderCommentDocBlocksHtml(li?.content, escapeHtml, sanitizeUrl)}</li>`)
          .join('');
        return `<ol style="margin:0.35em 0;padding-right:20px;list-style-type:decimal;color:#33271D;">${items}</ol>`;
      }
      if (node.type === 'taskList') {
        const items = (Array.isArray(node.content) ? node.content : [])
          .map(
            (ti: any) =>
              `<li style="margin-bottom:0.2em;line-height:1.7;list-style:none;">${ti?.attrs?.checked ? '☑' : '☐'} ${renderCommentDocBlocksHtml(ti?.content, escapeHtml, sanitizeUrl)}</li>`
          )
          .join('');
        return `<ul style="margin:0.35em 0;padding-right:8px;color:#33271D;">${items}</ul>`;
      }
      if (node.type === 'quranVerse') {
        return `<div style="margin:0.4em 0;padding:6px 12px;border-radius:7px;background:#FAF3E3;border:1px solid #DCC69E;color:#2E241B;">﴿ ${escapeHtml(String(node.attrs?.text || ''))} ﴾</div>`;
      }
      if (node.type === 'horizontalRule' || node.type === 'divider') {
        return `<hr style="margin:0.5em 0;border:0;border-top:1px solid #D8CBB4;" />`;
      }
      if (Array.isArray(node.content)) {
        return renderCommentDocBlocksHtml(node.content, escapeHtml, sanitizeUrl);
      }
      return '';
    })
    .join('');
}

export function renderMediaCommentsHtml(
  rawBookmarks: unknown,
  rawMediaUrl: string,
  escapeHtml: (s: string) => string,
  sanitizeUrl: (u: unknown) => string
): string {
  const notes = sortMediaCommentsForExport(normalizeMediaTimestampNotes(rawBookmarks));
  if (notes.length === 0) return '';

  const itemsHtml = notes
    .map((n) => {
      const ink = getExportCommentInk(n.color);
      const timeLabel = formatTimeRangeBadge(n.time, n.endTime);
      const ytUrl = rawMediaUrl ? buildYouTubeUrlWithTimestamp(rawMediaUrl, n.time) : null;
      const badgeHtml = ytUrl
        ? `<a href="${sanitizeUrl(ytUrl)}" target="_blank" rel="noopener noreferrer" dir="ltr" class="pdf-badge" style="display:inline-block;padding:1px 7px;border-radius:6px;border:1px solid ${ink.badgeBorder};background:${ink.badgeBg};color:${ink.badgeText};font-family:monospace;font-size:0.8em;font-weight:700;text-decoration:none;line-height:1.35;vertical-align:middle;">⏱ ${escapeHtml(timeLabel)}</a>`
        : `<span dir="ltr" class="pdf-badge" style="display:inline-block;padding:1px 7px;border-radius:6px;border:1px solid ${ink.badgeBorder};background:${ink.badgeBg};color:${ink.badgeText};font-family:monospace;font-size:0.8em;font-weight:700;line-height:1.35;vertical-align:middle;">⏱ ${escapeHtml(timeLabel)}</span>`;
      const pinHtml = n.pinned
        ? `<span class="pdf-badge" style="display:inline-block;padding:1px 6px;border-radius:5px;background:#A6651D;color:#FFFBF4;font-size:0.72em;font-weight:700;line-height:1.35;vertical-align:middle;">📌 مثبت</span>`
        : '';
      const edgeBmHtml = n.edgeBookmark
        ? renderEdgeBookmarkHtmlBadge(n.edgeBookmark, escapeHtml)
        : '';
      const titleHtml = n.title
        ? `<strong style="font-size:0.92em;color:#2E241B;">${escapeHtml(n.title)}</strong>`
        : '';
      const tagsHtml =
        n.tags && n.tags.length > 0
          ? n.tags
              .map(
                (t) =>
                  `<span class="pdf-badge" style="display:inline-block;padding:0 5px;border-radius:4px;background:#EFE7D8;color:#665441;font-size:0.72em;font-weight:600;line-height:1.35;vertical-align:middle;">#${escapeHtml(t)}</span>`
              )
              .join(' ')
          : '';
      const bodyHtml = n.doc
        ? renderCommentDocBlocksHtml(n.doc.content, escapeHtml, sanitizeUrl)
        : renderCommentBlocksHtml(parseCommentBlocks(n.label), escapeHtml);

      return `<div class="media-comment-item" style="margin:6px 0;padding:8px 12px;background:${ink.bg};border:1px solid ${ink.border};border-right:3px solid ${ink.accent};border-radius:8px;page-break-inside:avoid;">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:${bodyHtml ? '5px' : '0'};">${badgeHtml}${pinHtml}${edgeBmHtml}${titleHtml}${tagsHtml}</div>
        ${bodyHtml ? `<div style="font-size:0.9em;">${bodyHtml}</div>` : ''}
      </div>`;
    })
    .join('');

  return `<div class="media-comments-export" style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(139,107,63,0.18);">
    <div style="font-size:0.8em;font-weight:700;color:#6B4A2B;margin-bottom:4px;">💬 التعليقات والفوائد الزمنية (${notes.length})</div>
    ${itemsHtml}
  </div>`;
}

function renderInlineTokensMd(text: string): string {
  const tokens = parseInlineRichTokens(text);
  return tokens
    .map((t) => {
      let out = t.text;
      if (t.bold) out = `**${out}**`;
      if (t.italic) out = `*${out}*`;
      if (t.highlight) out = `==${out}==`;
      return out;
    })
    .join('');
}

function renderCommentBlocksMd(blocks: CommentBlock[], quotePrefix: string): string[] {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.type === 'paragraph') {
      lines.push(`${quotePrefix}${renderInlineTokensMd(b.text)}`);
    } else if (b.type === 'quote') {
      for (const ql of b.lines) {
        lines.push(`${quotePrefix}> ${renderInlineTokensMd(ql)}`);
      }
    } else if (b.type === 'bullets') {
      for (const it of b.items) {
        lines.push(`${quotePrefix}- ${renderInlineTokensMd(it)}`);
      }
    } else if (b.type === 'toggle') {
      lines.push(`${quotePrefix}<details open><summary><b>${renderInlineTokensMd(b.title)}</b></summary>`);
      lines.push(`${quotePrefix}`);
      lines.push(...renderCommentBlocksMd(b.blocks, quotePrefix));
      lines.push(`${quotePrefix}</details>`);
    }
  }
  return lines;
}

function renderCommentDocInlineMd(nodes?: any[]): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (!node || typeof node !== 'object') return '';
      if (node.type === 'hardBreak') return '  \n';
      if (node.type === 'masalaLink') return `[[${String(node.attrs?.title || 'مسألة')}]]`;
      if (node.type === 'linkMention') {
        const url = String(node.attrs?.url || '');
        const title = String(node.attrs?.title || url || 'رابط');
        return url ? `[${title}](${url})` : title;
      }
      if (node.type === 'dateChip') return String(node.attrs?.label || node.attrs?.isoDate || '');
      if (node.type === 'text') {
        let out = String(node.text || '');
        const marks = Array.isArray(node.marks) ? node.marks : [];
        for (const mk of marks) {
          if (!mk || typeof mk !== 'object') continue;
          if (mk.type === 'bold' || mk.type === 'superBold') out = `**${out}**`;
          else if (mk.type === 'italic') out = `*${out}*`;
          else if (mk.type === 'highlight') out = `==${out}==`;
          else if (mk.type === 'strike') out = `~~${out}~~`;
          else if (mk.type === 'code') out = `\`${out}\``;
          else if (mk.type === 'link' && mk.attrs?.href) out = `[${out}](${mk.attrs.href})`;
        }
        return out;
      }
      return Array.isArray(node.content) ? renderCommentDocInlineMd(node.content) : '';
    })
    .join('');
}

function renderCommentDocBlocksMd(nodes: any[] | undefined, quotePrefix: string): string[] {
  if (!Array.isArray(nodes)) return [];
  const lines: string[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'toggle' || node.type === 'toggleBlock') {
      const titleNode = Array.isArray(node.content)
        ? node.content.find((c: any) => c?.type === 'toggleTitle')
        : null;
      const bodyNode = Array.isArray(node.content)
        ? node.content.find((c: any) => c?.type === 'toggleBody')
        : null;
      const bodyChildren = Array.isArray(bodyNode?.content)
        ? bodyNode.content
        : Array.isArray(node.content)
          ? node.content.filter((c: any) => c?.type !== 'toggleTitle')
          : [];
      const title = titleNode?.content?.length
        ? renderCommentDocInlineMd(titleNode.content)
        : String(node.attrs?.title || 'طية');
      lines.push(`${quotePrefix}<details open><summary><b>${title}</b></summary>`);
      lines.push(`${quotePrefix}`);
      lines.push(...renderCommentDocBlocksMd(bodyChildren, quotePrefix));
      lines.push(`${quotePrefix}</details>`);
    } else if (node.type === 'paragraph') {
      const t = renderCommentDocInlineMd(node.content);
      if (t.trim()) lines.push(`${quotePrefix}${t}`);
    } else if (node.type === 'heading') {
      const t = renderCommentDocInlineMd(node.content);
      if (t.trim()) lines.push(`${quotePrefix}**${t}**`);
    } else if (node.type === 'blockquote' || node.type === 'scholarlyQuote') {
      lines.push(...renderCommentDocBlocksMd(node.content, `${quotePrefix}> `));
    } else if (node.type === 'callout') {
      lines.push(...renderCommentDocBlocksMd(node.content, `${quotePrefix}> `));
    } else if (node.type === 'bulletList') {
      for (const li of Array.isArray(node.content) ? node.content : []) {
        const sub = renderCommentDocBlocksMd(li?.content, '');
        if (sub.length > 0) lines.push(`${quotePrefix}- ${sub.join(' ')}`);
      }
    } else if (node.type === 'orderedList') {
      let idx = 1;
      for (const li of Array.isArray(node.content) ? node.content : []) {
        const sub = renderCommentDocBlocksMd(li?.content, '');
        if (sub.length > 0) lines.push(`${quotePrefix}${idx++}. ${sub.join(' ')}`);
      }
    } else if (node.type === 'taskList') {
      for (const ti of Array.isArray(node.content) ? node.content : []) {
        const mark = ti?.attrs?.checked ? '[x]' : '[ ]';
        const sub = renderCommentDocBlocksMd(ti?.content, '');
        if (sub.length > 0) lines.push(`${quotePrefix}- ${mark} ${sub.join(' ')}`);
      }
    } else if (node.type === 'quranVerse') {
      lines.push(`${quotePrefix}> ﴿ ${String(node.attrs?.text || '')} ﴾`);
    } else if (node.type === 'horizontalRule' || node.type === 'divider') {
      lines.push(`${quotePrefix}---`);
    } else if (Array.isArray(node.content)) {
      lines.push(...renderCommentDocBlocksMd(node.content, quotePrefix));
    }
  }
  return lines;
}

export function extractCommentDocPlainText(doc: any): string {
  if (!doc || typeof doc !== 'object') return '';
  const lines: string[] = [];
  const walk = (n: any, prefix = '') => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'toggle' || n.type === 'toggleBlock') {
      const titleNode = Array.isArray(n.content)
        ? n.content.find((c: any) => c?.type === 'toggleTitle')
        : null;
      const bodyNode = Array.isArray(n.content)
        ? n.content.find((c: any) => c?.type === 'toggleBody')
        : null;
      const bodyChildren = Array.isArray(bodyNode?.content)
        ? bodyNode.content
        : Array.isArray(n.content)
          ? n.content.filter((c: any) => c?.type !== 'toggleTitle')
          : [];
      const titleTxt = titleNode ? extractCommentDocPlainText(titleNode) : String(n.attrs?.title || 'طية');
      if (titleTxt.trim()) lines.push(`${prefix}▾ ${titleTxt.trim()}`);
      for (const c of bodyChildren) walk(c, `${prefix}  `);
      return;
    }
    if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'toggleTitle') {
      const inline = (Array.isArray(n.content) ? n.content : [])
        .map((c: any) => {
          if (!c || typeof c !== 'object') return '';
          if (c.type === 'text') return String(c.text || '');
          if (c.type === 'masalaLink') return `[[${String(c.attrs?.title || 'مسألة')}]]`;
          if (c.type === 'linkMention') return String(c.attrs?.title || c.attrs?.url || 'رابط');
          if (c.type === 'dateChip') return String(c.attrs?.label || c.attrs?.isoDate || '');
          if (c.type === 'hardBreak') return ' ';
          return '';
        })
        .join('')
        .trim();
      if (inline) lines.push(`${prefix}${inline}`);
      return;
    }
    if (n.type === 'quranVerse') {
      lines.push(`${prefix}﴿ ${String(n.attrs?.text || '')} ﴾`);
      return;
    }
    if (Array.isArray(n.content)) {
      for (const c of n.content) walk(c, prefix);
    }
  };
  walk(doc);
  return lines.join('\n').trim();
}

export function renderMediaCommentsMarkdown(
  rawBookmarks: unknown,
  rawMediaUrl: string,
  quotePrefix = '> '
): string {
  const notes = sortMediaCommentsForExport(normalizeMediaTimestampNotes(rawBookmarks));
  if (notes.length === 0) return '';
  const out: string[] = [`${quotePrefix}`, `${quotePrefix}**💬 التعليقات والفوائد الزمنية (${notes.length}):**`];
  for (const n of notes) {
    const timeLabel = formatTimeRangeBadge(n.time, n.endTime);
    const ytUrl = rawMediaUrl ? buildYouTubeUrlWithTimestamp(rawMediaUrl, n.time) : null;
    const tsPart = ytUrl ? `[⏱ ${timeLabel}](${ytUrl})` : `[⏱ ${timeLabel}]`;
    const meta: string[] = [tsPart];
    if (n.pinned) meta.push('📌');
    if (n.edgeBookmark) meta.push(formatEdgeBookmarkExportTag(n.edgeBookmark));
    if (n.title) meta.push(`**${n.title}**`);
    if (n.tags && n.tags.length > 0) meta.push(n.tags.map((t) => `#${t}`).join(' '));
    out.push(`${quotePrefix}`);
    out.push(`${quotePrefix}- ${meta.join(' — ')}`);
    const bodyLines = n.doc
      ? renderCommentDocBlocksMd(n.doc.content, `${quotePrefix}  `)
      : renderCommentBlocksMd(parseCommentBlocks(n.label), `${quotePrefix}  `);
    out.push(...bodyLines);
  }
  return out.join('\n');
}

export function renderMediaCommentsPlainText(rawBookmarks: unknown): string {
  const notes = sortMediaCommentsForExport(normalizeMediaTimestampNotes(rawBookmarks));
  if (notes.length === 0) return '';
  const lines: string[] = [`  التعليقات والفوائد الزمنية (${notes.length}):`];
  for (const n of notes) {
    const ts = formatTimeRangeBadge(n.time, n.endTime);
    const bmTag = n.edgeBookmark ? `[${formatEdgeBookmarkExportTag(n.edgeBookmark)}]` : '';
    const head = [`[${ts}]`, n.pinned ? '📌' : '', bmTag, n.title || ''].filter(Boolean).join(' ');
    const tags = n.tags && n.tags.length > 0 ? ` (${n.tags.map((t) => `#${t}`).join(' ')})` : '';
    lines.push(`  • ${head}${tags}`);
    const body = n.doc ? extractCommentDocPlainText(n.doc) : stripRichCommentMarkup(n.label);
    if (body) {
      for (const bl of body.split('\n')) {
        if (bl.trim()) lines.push(`      ${bl.trim()}`);
      }
    }
  }
  return lines.join('\n');
}

export function formatLocalMediaMetaText(attrs: Record<string, any> | undefined): {
  markers: ReturnType<typeof normalizeMediaMarkers>;
  abLabel: string;
} {
  const markers = normalizeMediaMarkers(attrs?.markers);
  const ls = typeof attrs?.loopStart === 'number' && Number.isFinite(attrs.loopStart) ? attrs.loopStart : null;
  const le = typeof attrs?.loopEnd === 'number' && Number.isFinite(attrs.loopEnd) ? attrs.loopEnd : null;
  const abLabel =
    ls !== null && le !== null && le > ls
      ? `A→B: ${formatMediaTimestamp(ls)} – ${formatMediaTimestamp(le)}`
      : '';
  return { markers, abLabel };
}

export function renderLocalMediaMarkersHtml(
  attrs: Record<string, any> | undefined,
  escapeHtml: (s: string) => string
): string {
  const { markers, abLabel } = formatLocalMediaMetaText(attrs);
  if (markers.length === 0 && !abLabel) return '';
  const chips: string[] = [];
  if (abLabel) {
    chips.push(
      `<span dir="ltr" class="pdf-badge" style="display:inline-block;padding:1px 7px;border-radius:5px;background:#F3E5CA;border:1px solid #CFAF7A;color:#6B3A14;font-family:monospace;font-size:0.78em;font-weight:700;line-height:1.35;vertical-align:middle;">🔁 ${escapeHtml(abLabel)}</span>`
    );
  }
  for (const m of markers) {
    chips.push(
      `<span class="pdf-badge" style="display:inline-block;padding:1px 7px;border-radius:5px;background:#FDF9F0;border:1px solid #D5B883;color:#6B4A2B;font-size:0.78em;font-weight:600;line-height:1.35;vertical-align:middle;"><span dir="ltr" style="font-family:monospace;font-weight:700;">${escapeHtml(formatMediaTimestamp(m.time))}</span> ${escapeHtml(m.label || '')}</span>`
    );
  }
  return `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;">${chips.join('')}</div>`;
}

export function renderLocalMediaMarkersMarkdown(
  attrs: Record<string, any> | undefined,
  quotePrefix = '> '
): string {
  const { markers, abLabel } = formatLocalMediaMetaText(attrs);
  if (markers.length === 0 && !abLabel) return '';
  const lines: string[] = [];
  if (abLabel) lines.push(`${quotePrefix}🔁 \`${abLabel}\``);
  if (markers.length > 0) {
    lines.push(`${quotePrefix}**العلامات الزمنية:**`);
    for (const m of markers) {
      lines.push(`${quotePrefix}- \`[${formatMediaTimestamp(m.time)}]\` ${m.label || ''}`);
    }
  }
  return lines.join('\n');
}

export function renderLocalMediaMarkersPlainText(attrs: Record<string, any> | undefined): string {
  const { markers, abLabel } = formatLocalMediaMetaText(attrs);
  if (markers.length === 0 && !abLabel) return '';
  const lines: string[] = [];
  if (abLabel) lines.push(`  [${abLabel}]`);
  for (const m of markers) {
    lines.push(`  • [${formatMediaTimestamp(m.time)}] ${m.label || ''}`);
  }
  return lines.join('\n');
}
