import { Masala, Folder } from '../types';
import { extractToggleBodyNodes, extractToggleTitleText } from './toggleHelpers';
import {
  QURAN_VERSE_SIZE_PRESETS,
  formatQuranVerseCitation,
  formatQuranVersePlainText,
  normalizeQuranVerseSize,
} from './quranHelpers';
import { buildInteractiveHtmlDocument } from './htmlInteractiveTemplate';
import {
  canDescendTransclusion,
  makeTransclusionCycleKey,
  sliceSectionNodes,
} from './sectionTransclusionHelpers';
import { isSuperBoldParagraph } from './editorHelpers';
import { buildYouTubeUrlWithTimestamp } from './timestampHelpers';
import {
  formatEdgeBookmarkExportTag,
  renderEdgeBookmarkHtmlBadge,
  renderLocalMediaMarkersHtml,
  renderLocalMediaMarkersMarkdown,
  renderLocalMediaMarkersPlainText,
  renderMediaCommentsHtml,
  renderMediaCommentsMarkdown,
  renderMediaCommentsPlainText,
} from './exportMediaHelpers';
import { normalizeSubPaperItems } from './subPaperDeckHelpers';

function escapeHtml(str: string): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeSafeExportUrl(raw: unknown, allowDataImage: boolean = false): string {
  if (typeof raw !== 'string') return '#';
  const trimmed = raw.trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return escapeHtml(trimmed);
  if (allowDataImage && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  try {
    const u = new URL(trimmed, 'http://localhost');
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return escapeHtml(trimmed);
    }
  } catch {
    // fallback blocked
  }
  return '#';
}

function sanitizeCssValue(raw: unknown, pattern: RegExp): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return pattern.test(trimmed) ? trimmed : '';
}

export interface ExportFootnote {
  id: string;
  number: number;
  note: string;
}

export interface ExportChapter {
  id: string;
  title: string;
  level: number;
  kind?: 'heading' | 'toggle' | 'pattern';
}

/**
 * Resolves the human-readable title of a /toggle block.
 * Uses `node.attrs.title` when present; if blank, falls back to the first non-empty text line inside the toggle.
 */
export function resolveToggleTitle(node: any, fallbackIndex?: number): string {
  const directTitle = extractToggleTitleText(node).trim();
  if (directTitle) return directTitle;

  // Fallback: inspect first text inside toggle body content
  const bodyNodes = extractToggleBodyNodes(node);
  function findFirstText(n: any): string {
    if (!n) return '';
    if (typeof n.text === 'string' && n.text.trim()) return n.text.trim();
    if (Array.isArray(n.content)) {
      for (const child of n.content) {
        const found = findFirstText(child);
        if (found) return found;
      }
    }
    return '';
  }

  let firstLine = '';
  for (const child of bodyNodes) {
    const found = findFirstText(child).split(/\r?\n/)[0]?.trim() || '';
    if (found) {
      firstLine = found;
      break;
    }
  }
  if (firstLine) {
    return firstLine.length > 65 ? `${firstLine.slice(0, 65).trim()}…` : firstLine;
  }

  return fallbackIndex ? `قائمة مطوية (${fallbackIndex})` : 'قائمة مطوية';
}

export function extractChapters(content: any): ExportChapter[] {
  if (!content) return [];
  const chapters: ExportChapter[] = [];
  const seen = new Set<string>();
  let idx = 0;
  let toggleIdx = 0;

  function traverse(node: any, toggleDepth = 0) {
    if (!node) return;
    if (node.type === 'heading') {
      const text = (node.content || []).map((c: any) => c.text || '').join('').trim();
      if (text && !seen.has(text)) {
        idx++;
        seen.add(text);
        chapters.push({
          id: `ch_${idx}`,
          title: text,
          level: Math.min(6, Math.max(1, node.attrs?.level || 2)),
          kind: 'heading',
        });
      }
    } else if (node.type === 'toggle' || node.type === 'toggleBlock') {
      toggleIdx++;
      const title = resolveToggleTitle(node, toggleIdx);
      if (title) {
        idx++;
        seen.add(title);
        chapters.push({
          id: `ch_${idx}`,
          title,
          level: Math.min(6, 2 + toggleDepth),
          kind: 'toggle',
        });
      }
    } else if (node.type === 'paragraph') {
      const text = (node.content || []).map((c: any) => c.text || '').join('').trim();
      if (
        text &&
        !seen.has(text) &&
        /^(فصل|الفصل|الباب|باب|مبحث|المبحث|مطلب|المطلب|فرع|الفرع|تمهيد|مقدمة|خاتمة)\b/i.test(text)
      ) {
        idx++;
        seen.add(text);
        chapters.push({
          id: `ch_${idx}`,
          title: text,
          level: 2,
          kind: 'pattern',
        });
      }
    }
    if (node.content && Array.isArray(node.content)) {
      const nextToggleDepth =
        node.type === 'toggle' || node.type === 'toggleBlock' ? toggleDepth + 1 : toggleDepth;
      for (const child of node.content) {
        traverse(child, nextToggleDepth);
      }
    }
  }

  traverse(content, 0);
  return chapters;
}

function renderRoadmapHtml(chapters: ExportChapter[], prefix = ''): string {
  if (!chapters || chapters.length === 0) return '';
  const togglesCount = chapters.filter((c) => c.kind === 'toggle').length;
  const headingsCount = chapters.length - togglesCount;
  return `
    <nav class="chapters-roadmap-box" style="margin: 22px 0 28px; padding: 18px 22px; background: #FFFDF9; border: 1px solid #FDE68A; border-right: 5px solid #B45309; border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
      <div style="font-weight: bold; color: #92400E; font-size: 1.05em; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 1.15em;">🧭</span>
          <span>فهرس الفصول والمباحث والقوائم المطوية</span>
        </div>
        <div style="display: flex; align-items: center; gap: 6px; font-size: 0.78em;">
          ${headingsCount > 0 ? `<span class="pdf-badge" style="background: #FEF3C7; color: #78350F; padding: 2px 9px; border-radius: 9999px; font-weight: bold; display: inline-block; line-height: 1.35; vertical-align: middle;">${headingsCount} مباحث</span>` : ''}
          ${togglesCount > 0 ? `<span class="pdf-badge" style="background: #E0F2FE; color: #075985; padding: 2px 9px; border-radius: 9999px; font-weight: bold; display: inline-block; line-height: 1.35; vertical-align: middle;">${togglesCount} قوائم مطوية</span>` : ''}
        </div>
      </div>
      <ul style="list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 7px;">
        ${chapters
          .map(
            (c, i) => `
          <li style="margin-right: ${(c.level - 1) * 14}px; display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 0.8em; font-family: monospace; color: #B45309; font-weight: bold; line-height: 1.3;">${i + 1}.</span>
            <a href="#${prefix}chap-${c.id}" style="color: ${c.kind === 'toggle' ? '#075985' : '#92400E'}; text-decoration: none; font-weight: 600; font-size: 0.95em; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span style="line-height: 1.3;">${c.kind === 'toggle' ? '▾' : '•'}</span>
              <span style="line-height: 1.5;">${escapeHtml(c.title)}</span>
              ${c.kind === 'toggle' ? `<span class="pdf-badge" style="font-size: 0.72em; color: #78716C; background: transparent; border: 1px solid #E7E5E4; padding: 0 6px; border-radius: 5px; display: inline-block; line-height: 1.4; vertical-align: middle; white-space: nowrap;">مطوية</span>` : ''}
            </a>
          </li>
        `
          )
          .join('')}
      </ul>
    </nav>
  `;
}

function renderFootnotesHtml(footnotes: ExportFootnote[], prefix = ''): string {
  if (!footnotes || footnotes.length === 0) return '';
  return `
    <div class="footnotes-section" style="margin-top: 48px; padding-top: 24px; border-top: 2px dashed #CBD5E1;">
      <h3 style="font-size: 1.15em; font-weight: bold; color: #78350F; margin-bottom: 14px; display: flex; align-items: center; gap: 8px;">
        <span>📑</span>
        <span>الهوامش والحواشي العلمية (${footnotes.length})</span>
      </h3>
      <ol style="padding-right: 24px; margin: 0; font-size: 0.9em; line-height: 1.85; color: #334155;">
        ${footnotes
          .map(
            (fn) => `
          <li id="${prefix}fn-${fn.id}" style="margin-bottom: 8px;">
            <span>${escapeHtml(fn.note || '(بدون توثيق)')}</span>
            <a href="#${prefix}fnref-${fn.id}" title="الرجوع لموضع الإحالة في المتن" style="color: #B45309; text-decoration: none; margin-right: 8px; font-weight: bold;">↩</a>
          </li>
        `
          )
          .join('')}
      </ol>
    </div>
  `;
}

function countWordsQuick(masala: Masala): number {
  if (typeof masala.wordCount === 'number' && masala.wordCount > 0) return masala.wordCount;
  const txt = (masala.plainText || '').trim();
  return txt ? txt.split(/\s+/).filter(Boolean).length : 0;
}

function escapeYamlStr(str: string): string {
  return (str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

export function masalaToPlainText(
  masala: Masala,
  options: { folderName?: string | null; masailMap?: Map<string, Masala>; depth?: number } = {}
): string {
  const words = countWordsQuick(masala);
  const mins = Math.max(1, Math.ceil(words / 180));
  let output = `جامع المسائل\n`;
  output += `========================================\n`;
  output += `المسألة: ${masala.title}\n`;
  if (options.folderName) {
    output += `الباب / المجلد: ${options.folderName}\n`;
  }
  if (masala.tags && masala.tags.length > 0) {
    output += `الوسوم: ${masala.tags.map((t) => `#${t}`).join(' ')}\n`;
  }
  output += `تاريخ التحرير: ${new Date(masala.updatedAt).toLocaleString('ar-SA')} | ${words} كلمة (~${mins} د قراءة)\n`;
  output += `========================================\n\n`;

  const footnotesCollector: ExportFootnote[] = [];
  let toggleCounter = 0;

  function extractInlineText(node: any): string {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (node.text) return node.text;
    if (node.type === 'footnote') {
      const num = footnotesCollector.length + 1;
      const fnId = node.attrs?.id || `fn_${num}`;
      const note = node.attrs?.note || '';
      footnotesCollector.push({ id: fnId, number: num, note });
      return ` [${num}] `;
    }
    if (node.type === 'linkMention') {
      const title = node.attrs?.title || node.attrs?.url || 'رابط';
      const url = node.attrs?.url || '';
      return url ? ` ${title} (${url}) ` : ` ${title} `;
    }
    if (node.type === 'masalaLink') {
      return ` «${node.attrs?.title || 'مسألة'}» `;
    }
    if (node.type === 'mediaTimestamp') {
      const lbl = node.attrs?.label || '00:00';
      const mt = node.attrs?.mediaTitle ? ` · ${node.attrs.mediaTitle}` : '';
      return ` [${lbl}${mt}] `;
    }
    if (node.type === 'dateChip') {
      return ` ${node.attrs?.label || node.attrs?.isoDate || ''} `;
    }
    if (node.type === 'hardBreak') return '\n';
    if (Array.isArray(node.content)) {
      return node.content.map(extractInlineText).join('');
    }
    return '';
  }

  function extractText(node: any, listDepth = 0): string {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (node.text) return node.text;

    const indent = '  '.repeat(listDepth);
    let res = '';
    if (node.type === 'footnote') {
      return extractInlineText(node);
    } else if (node.type === 'heading') {
      res += `\n[ ${extractInlineText(node).trim()} ]\n`;
    } else if (node.type === 'paragraph') {
      const line = extractInlineText(node);
      res += (line ? line : '') + '\n';
    } else if (node.type === 'bulletList') {
      const items = Array.isArray(node.content) ? node.content : [];
      res += '\n';
      items.forEach((li: any) => {
        const inner = (Array.isArray(li?.content) ? li.content : [])
          .map((c: any) => extractText(c, listDepth + 1).trim())
          .filter(Boolean)
          .join('\n' + indent + '  ');
        res += `${indent}• ${inner}\n`;
      });
      res += '\n';
    } else if (node.type === 'orderedList') {
      const start = Number(node.attrs?.start || 1) || 1;
      const items = Array.isArray(node.content) ? node.content : [];
      res += '\n';
      items.forEach((li: any, idx: number) => {
        const inner = (Array.isArray(li?.content) ? li.content : [])
          .map((c: any) => extractText(c, listDepth + 1).trim())
          .filter(Boolean)
          .join('\n' + indent + '   ');
        res += `${indent}${start + idx}. ${inner}\n`;
      });
      res += '\n';
    } else if (node.type === 'taskList') {
      const items = Array.isArray(node.content) ? node.content : [];
      res += '\n';
      items.forEach((ti: any) => {
        const mark = ti?.attrs?.checked ? '[☑]' : '[☐]';
        const inner = (Array.isArray(ti?.content) ? ti.content : [])
          .map((c: any) => extractText(c, listDepth + 1).trim())
          .filter(Boolean)
          .join(' ');
        res += `${indent}${mark} ${inner}\n`;
      });
      res += '\n';
    } else if (node.type === 'table') {
      const rows = Array.isArray(node.content) ? node.content : [];
      const rowCells = rows.map((row: any) =>
        (Array.isArray(row?.content) ? row.content : []).map((cell: any) =>
          extractInlineText(cell).replace(/\s+/g, ' ').trim()
        )
      );
      const colWidths: number[] = [];
      rowCells.forEach((cells: string[]) => {
        cells.forEach((val: string, ci: number) => {
          colWidths[ci] = Math.max(colWidths[ci] || 6, Math.min(36, val.length));
        });
      });
      res += '\n';
      rowCells.forEach((cells: string[], rIdx: number) => {
        const padded = cells.map((c: string, ci: number) => c.padEnd(colWidths[ci] || 8, ' '));
        res += `| ${padded.join(' | ')} |\n`;
        if (rIdx === 0) {
          res += `| ${colWidths.map((w) => '-'.repeat(w)).join(' | ')} |\n`;
        }
      });
      res += '\n';
    } else if (node.type === 'blockquote') {
      const inner = (node.content ? node.content.map((c: any) => extractText(c, listDepth)).join('') : '').trim();
      res += `\n» ${inner.replace(/\n/g, '\n» ')}\n\n`;
    } else if (node.type === 'callout') {
      const typeLabel =
        node.attrs?.type === 'benefit' ? 'فائدة' : node.attrs?.type === 'alert' ? 'تنبيه' : 'نقل';
      res += `\n--- [ ${typeLabel} ] ---\n${node.content ? node.content.map((c: any) => extractText(c, listDepth)).join('').trim() : ''}\n--------------------\n`;
    } else if (node.type === 'scholarlyQuote') {
      res += `\n« ${node.content ? node.content.map((c: any) => extractText(c, listDepth)).join('').trim() : ''} »\nالمصدر: ${node.attrs?.source || 'غير محدد'}\n`;
    } else if (node.type === 'toggle' || node.type === 'toggleBlock') {
      toggleCounter++;
      const tTitle = resolveToggleTitle(node, toggleCounter);
      const bodyTxt = extractToggleBodyNodes(node).map((c: any) => extractText(c, listDepth)).join('').trim();
      res += `\n▼ [قائمة مطوية] ${tTitle}:\n${bodyTxt}\n`;
    } else if (node.type === 'horizontalRule' || node.type === 'divider') {
      res += `\n────────────────────────────────────────\n`;
    } else if (node.type === 'image') {
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      res += `\n[صورة توثيقية] ${caption || node.attrs?.alt || node.attrs?.src || ''}\n`;
    } else if (node.type === 'audioBlock') {
      const title = node.attrs?.title || node.attrs?.filename || 'تسجيل صوتي';
      const mk = renderLocalMediaMarkersPlainText(node.attrs);
      res += `\n[ملف صوتي] ${title}${node.attrs?.source ? ` — ${node.attrs.source}` : ''}${mk ? `\n${mk}` : ''}\n`;
    } else if (node.type === 'videoBlock') {
      const title = node.attrs?.title || node.attrs?.filename || 'مقطع فيديو';
      const mk = renderLocalMediaMarkersPlainText(node.attrs);
      res += `\n[فيديو محلي] ${title}${node.attrs?.source ? ` — ${node.attrs.source}` : ''}${mk ? `\n${mk}` : ''}\n`;
    } else if (node.type === 'embedBlock') {
      const title = node.attrs?.title || 'محتوى مضمّن';
      const url = node.attrs?.url || '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const bmTag = formatEdgeBookmarkExportTag(node.attrs?.edgeBookmark);
      const comments = renderMediaCommentsPlainText(node.attrs?.bookmarks);
      res += `\n[تضمين]${bmTag ? ` [${bmTag}]` : ''} ${title}${url ? ` — ${url}` : ''}${caption ? `\n(${caption})` : ''}${comments ? `\n${comments}` : ''}\n`;
    } else if (node.type === 'bookmarkBlock') {
      const title = node.attrs?.title || node.attrs?.url || 'بطاقة مرجعية';
      const url = node.attrs?.url || '';
      const desc = typeof node.attrs?.description === 'string' ? node.attrs.description.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const bmTag = formatEdgeBookmarkExportTag(node.attrs?.edgeBookmark);
      const comments = renderMediaCommentsPlainText(node.attrs?.bookmarks);
      res += `\n[بطاقة مرجعية]${bmTag ? ` [${bmTag}]` : ''} ${title}${url ? ` — ${url}` : ''}${desc ? `\n${desc}` : ''}${caption ? `\n(${caption})` : ''}${comments ? `\n${comments}` : ''}\n`;
    } else if (
      node.type === 'linkMention' ||
      node.type === 'masalaLink' ||
      node.type === 'mediaTimestamp' ||
      node.type === 'dateChip'
    ) {
      res += extractInlineText(node);
    } else if (node.type === 'quranVerse') {
      const formatted = formatQuranVersePlainText({
        surahName: String(node.attrs?.surahName || ''),
        ayahStart: Number(node.attrs?.ayahStart || 1),
        ayahEnd: Number(node.attrs?.ayahEnd || node.attrs?.ayahStart || 1),
        text: String(node.attrs?.text || ''),
      });
      res += `\n${formatted}\n`;
    } else if (node.type === 'sectionTransclusion') {
      const mTitle = String(node.attrs?.masalaTitle || 'مسألة');
      const secTitle = String(node.attrs?.sectionTitle || '');
      const header = secTitle ? `${mTitle} › ${secTitle}` : mTitle;
      const targetDoc = node.attrs?.masalaId ? options.masailMap?.get(String(node.attrs.masalaId)) : undefined;
      const depth = options.depth ?? 0;
      if (targetDoc?.content && depth < 2) {
        const sliced = sliceSectionNodes(targetDoc.content, secTitle);
        if (sliced.found && sliced.nodes.length > 0) {
          res += `\n[قسم مضمّن: ${header}]\n`;
          res += sliced.nodes.map((n: any) => extractText(n, listDepth + 1)).join('');
          res += `\n[نهاية القسم المضمّن]\n`;
          return res;
        }
      }
      res += `\n[قسم مضمّن: ${header}]\n`;
    } else if (node.type === 'subPaperDeck') {
      const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const bmTag = formatEdgeBookmarkExportTag(node.attrs?.edgeBookmark);
      const items = normalizeSubPaperItems(node.attrs?.items);
      if (deckTitle || bmTag) {
        res += `\n[بطاقات صفحات فرعية${bmTag ? ` · ${bmTag}` : ''}]${deckTitle ? ` ${deckTitle}` : ''}\n`;
      }
      for (const it of items) {
        const body = it.content ? extractText(it.content, listDepth).trim() : '';
        res += `\n--- (${it.title}) ---\n${body}\n`;
      }
    } else if (node.content && Array.isArray(node.content)) {
      res += node.content.map((c: any) => extractText(c, listDepth)).join('');
    }
    return res;
  }

  if (masala.content && masala.content.content) {
    output += extractText(masala.content);
  } else if (masala.plainText) {
    output += masala.plainText;
  }

  if (footnotesCollector.length > 0) {
    output += `\n\n========================================\n`;
    output += `الهوامش والحواشي العلمية:\n`;
    footnotesCollector.forEach((fn) => {
      output += `[${fn.number}] ${fn.note || '(بدون توثيق)'}\n`;
    });
  }

  return output.trim();
}

interface MdRenderState {
  footnotes: ExportFootnote[];
  chapterQueues: Map<string, string[]>;
  prefix: string;
  toggleCounter: number;
  masailMap?: Map<string, Masala>;
  transclusionStack?: string[];
}

function consumeChapterId(state: MdRenderState, key: string): string | undefined {
  const list = state.chapterQueues.get(key);
  if (list && list.length > 0) {
    return list.shift();
  }
  return undefined;
}

function nodeToMd(node: any, state: MdRenderState, toggleDepth = 0): string {
  if (!node) return '';
  if (node.text) {
    let text = node.text;
    if (node.marks) {
      for (const mark of node.marks) {
        if (mark.type === 'bold' || mark.type === 'superBold') text = `**${text}**`;
        if (mark.type === 'italic') text = `*${text}*`;
        if (mark.type === 'underline') text = `<u>${text}</u>`;
        if (mark.type === 'highlight') text = `==${text}==`;
        if (mark.type === 'strike') text = `~~${text}~~`;
        if (mark.type === 'code') text = `\`${text}\``;
        if (mark.type === 'link' && mark.attrs?.href) text = `[${text}](${mark.attrs.href})`;
      }
    }
    return text;
  }

  const skipEagerMdInner = new Set([
    'footnote',
    'bulletList',
    'orderedList',
    'table',
    'toggle',
    'toggleBlock',
    'horizontalRule',
    'divider',
    'image',
    'audioBlock',
    'videoBlock',
    'embedBlock',
    'bookmarkBlock',
    'externalFile',
    'linkMention',
    'masalaLink',
    'sectionTransclusion',
    'subPaperDeck',
    'mediaTimestamp',
    'dateChip',
    'quranVerse',
  ]);
  const nextDepth =
    node.type === 'toggle' || node.type === 'toggleBlock' ? toggleDepth + 1 : toggleDepth;
  const inner =
    !skipEagerMdInner.has(node.type) && Array.isArray(node.content)
      ? node.content.map((c: any) => nodeToMd(c, state, nextDepth)).join('')
      : '';

  switch (node.type) {
    case 'footnote': {
      const num = state.footnotes.length + 1;
      const fnId = node.attrs?.id || `fn_${num}`;
      const note = node.attrs?.note || '';
      state.footnotes.push({ id: fnId, number: num, note });
      return `[^${num}]`;
    }
    case 'heading': {
      const plainTitle = (node.content || []).map((c: any) => c.text || '').join('').trim();
      const chapId = consumeChapterId(state, plainTitle);
      const anchorTag = chapId ? `<a id="${state.prefix}${chapId}"></a>\n` : '';
      const hashes = '#'.repeat(Math.min(6, Math.max(1, node.attrs?.level || 2)));
      return `\n${anchorTag}${hashes} ${inner.trim()}\n\n`;
    }
    case 'paragraph': {
      const plainTitle = (node.content || []).map((c: any) => c.text || '').join('').trim();
      const chapId = consumeChapterId(state, plainTitle);
      const anchorTag = chapId ? `<a id="${state.prefix}${chapId}"></a>\n` : '';
      return `${anchorTag}${inner}\n\n`;
    }
    case 'bulletList': {
      const items = Array.isArray(node.content) ? node.content : [];
      const out = items
        .map((li: any) => {
          const itemBody = (Array.isArray(li?.content) ? li.content : [])
            .map((c: any) => nodeToMd(c, state, toggleDepth).trim())
            .filter(Boolean)
            .join('\n  ');
          return `- ${itemBody}`;
        })
        .join('\n');
      return `\n${out}\n\n`;
    }
    case 'orderedList': {
      const start = Number(node.attrs?.start || 1) || 1;
      const items = Array.isArray(node.content) ? node.content : [];
      const out = items
        .map((li: any, idx: number) => {
          const itemBody = (Array.isArray(li?.content) ? li.content : [])
            .map((c: any) => nodeToMd(c, state, toggleDepth).trim())
            .filter(Boolean)
            .join('\n   ');
          return `${start + idx}. ${itemBody}`;
        })
        .join('\n');
      return `\n${out}\n\n`;
    }
    case 'listItem':
      return `- ${inner.trim()}\n`;
    case 'taskList':
      return `\n${inner}\n`;
    case 'taskItem':
      return `- [${node.attrs?.checked ? 'x' : ' '}] ${inner.trim()}\n`;
    case 'table': {
      const rows = Array.isArray(node.content) ? node.content : [];
      if (rows.length === 0) return '';
      const lines: string[] = [];
      rows.forEach((row: any, rowIdx: number) => {
        const cells = Array.isArray(row?.content)
          ? row.content.map((cell: any) =>
              nodeToMd(cell, state, toggleDepth).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()
            )
          : [];
        lines.push(`| ${cells.join(' | ')} |`);
        if (rowIdx === 0 && cells.length > 0) {
          lines.push(`| ${cells.map(() => '---').join(' | ')} |`);
        }
      });
      return `\n${lines.join('\n')}\n\n`;
    }
    case 'tableRow': {
      const cells = Array.isArray(node.content)
        ? node.content.map((cell: any) => nodeToMd(cell, state, toggleDepth).replace(/\n+/g, ' ').trim())
        : [];
      return `| ${cells.join(' | ')} |\n`;
    }
    case 'tableHeader':
    case 'tableCell':
      return inner;
    case 'blockquote':
      return `\n> ${inner.trim().replace(/\n/g, '\n> ')}\n\n`;
    case 'scholarlyQuote': {
      const quotedLines = inner.trim().replace(/\n/g, '\n> ');
      const sourceLine = node.attrs?.source
        ? `\n> \n> — **المصدر والتوثيق:** *${node.attrs.source}*`
        : '';
      return `\n> « ${quotedLines} »${sourceLine}\n\n`;
    }
    case 'callout': {
      const obsidianKind =
        node.attrs?.type === 'benefit'
          ? 'tip'
          : node.attrs?.type === 'alert'
            ? 'warning'
            : 'quote';
      const title =
        node.attrs?.type === 'benefit'
          ? '💡 فائدة نفيسة'
          : node.attrs?.type === 'alert'
            ? '⚠️ تنبيه محقق'
            : '📖 نقل وتحقيق';
      return `\n> [!${obsidianKind}] ${title}\n> ${inner.trim().replace(/\n/g, '\n> ')}\n\n`;
    }
    case 'toggleTitle':
      return inner;
    case 'toggleBody':
      return inner;
    case 'toggle':
    case 'toggleBlock': {
      state.toggleCounter++;
      const toggleTitle = resolveToggleTitle(node, state.toggleCounter);
      const chapId = consumeChapterId(state, toggleTitle);
      const anchorTag = chapId ? `<a id="${state.prefix}${chapId}"></a>\n` : '';
      const headingHashes = '#'.repeat(Math.min(6, 3 + toggleDepth));
      const bodyNodes = extractToggleBodyNodes(node);
      const bodyMd = bodyNodes.map((child: any) => nodeToMd(child, state, toggleDepth + 1)).join('');
      const cleanInner = bodyMd.trim() || '*(قائمة مطوية فارغة)*';
      const quotedInner = cleanInner
        .split('\n')
        .map((line: string) => `> ${line}`)
        .join('\n');

      return (
        `\n${anchorTag}${headingHashes} ▾ ${toggleTitle}\n\n` +
        `<details open>\n` +
        `<summary><b>📂 ${toggleTitle}</b></summary>\n\n` +
        `${quotedInner}\n\n` +
        `</details>\n\n`
      );
    }
    case 'horizontalRule':
    case 'divider':
      return `\n---\n\n`;
    case 'image': {
      const src = node.attrs?.src || '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const alt = caption || node.attrs?.alt || 'صورة توثيقية';
      return caption ? `\n![${alt}](${src})\n*${caption}*\n\n` : `\n![${alt}](${src})\n\n`;
    }
    case 'audioBlock': {
      const title = node.attrs?.title || node.attrs?.filename || 'تسجيل صوتي (MP3)';
      const src = node.attrs?.src || '';
      const source = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
      const mk = renderLocalMediaMarkersMarkdown(node.attrs, '> ');
      const parts = [`> 🔊 **ملف صوتي:** [${title}](${src})`];
      if (source) parts.push(`> *${source}*`);
      if (mk) parts.push(mk);
      return `\n${parts.join('\n')}\n\n`;
    }
    case 'videoBlock': {
      const title = node.attrs?.title || node.attrs?.filename || 'مقطع فيديو (MP4)';
      const src = node.attrs?.src || '';
      const source = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
      const mk = renderLocalMediaMarkersMarkdown(node.attrs, '> ');
      const parts = [`> 🎬 **فيديو محلي:** [${title}](${src})`];
      if (source) parts.push(`> *${source}*`);
      if (mk) parts.push(mk);
      return `\n${parts.join('\n')}\n\n`;
    }
    case 'embedBlock': {
      const title = node.attrs?.title || 'محتوى مضمّن';
      const url = String(node.attrs?.url || '');
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const bmTag = formatEdgeBookmarkExportTag(node.attrs?.edgeBookmark);
      const comments = renderMediaCommentsMarkdown(node.attrs?.bookmarks, url, '> ');
      const parts = [`> 📺 **تضمين:** [${title}](${url})${bmTag ? ` — \`${bmTag}\`` : ''}`];
      if (caption) parts.push(`> *${caption}*`);
      if (comments) parts.push(comments);
      return `\n${parts.join('\n')}\n\n`;
    }
    case 'bookmarkBlock': {
      const title = node.attrs?.title || node.attrs?.url || 'بطاقة مرجعية';
      const url = String(node.attrs?.url || '');
      const desc = typeof node.attrs?.description === 'string' ? node.attrs.description.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const bmTag = formatEdgeBookmarkExportTag(node.attrs?.edgeBookmark);
      const comments = renderMediaCommentsMarkdown(node.attrs?.bookmarks, url, '> ');
      const parts = [`> 🔖 **بطاقة مرجعية:** [${title}](${url})${bmTag ? ` — \`${bmTag}\`` : ''}`];
      if (desc) parts.push(`> ${desc}`);
      if (caption) parts.push(`> *${caption}*`);
      if (comments) parts.push(comments);
      return `\n${parts.join('\n')}\n\n`;
    }
    case 'externalFile': {
      const title = String(node.attrs?.displayName || node.attrs?.fileName || 'ملف خارجي');
      const pathStr = String(node.attrs?.filePath || '');
      const page = node.attrs?.targetPage ? ` (ص ${node.attrs.targetPage})` : '';
      const note = typeof node.attrs?.note === 'string' ? node.attrs.note.trim() : '';
      const parts = [`> 📎 **ملف مرتبط:** ${title}${page}`];
      if (note) parts.push(`> ${note}`);
      if (pathStr) parts.push(`> \`${pathStr}\``);
      return `\n${parts.join('\n')}\n\n`;
    }
    case 'linkMention': {
      const title = node.attrs?.title || node.attrs?.url || 'رابط';
      const url = node.attrs?.url || '';
      return url ? `[${title}](${url})` : title;
    }
    case 'masalaLink': {
      const title = node.attrs?.title || 'مسألة';
      return `[[${title}]]`;
    }
    case 'sectionTransclusion': {
      const mId = String(node.attrs?.masalaId || '');
      const mTitle = String(node.attrs?.masalaTitle || 'مسألة');
      const secTitle = String(node.attrs?.sectionTitle || '');
      const refLabel = secTitle ? `${mTitle}#${secTitle}` : mTitle;
      const stack = state.transclusionStack || [];
      const targetDoc = mId ? state.masailMap?.get(mId) : undefined;
      if (targetDoc?.content && canDescendTransclusion(stack, mId, secTitle, 2)) {
        const sliced = sliceSectionNodes(targetDoc.content, secTitle);
        if (sliced.found && sliced.nodes.length > 0) {
          const nestedState: MdRenderState = {
            ...state,
            transclusionStack: [...stack, makeTransclusionCycleKey(mId, secTitle)],
          };
          const innerMd = sliced.nodes
            .map((n: any) => nodeToMd(n, nestedState, toggleDepth))
            .join('')
            .trim();
          const quoted = innerMd
            .split('\n')
            .map((line: string) => `> ${line}`)
            .join('\n');
          return `\n> [!quote] 📑 ${refLabel}\n${quoted}\n\n`;
        }
      }
      return `\n![[${refLabel}]]\n\n`;
    }
    case 'subPaperDeck': {
      const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const bmTag = formatEdgeBookmarkExportTag(node.attrs?.edgeBookmark);
      const items = normalizeSubPaperItems(node.attrs?.items);
      const parts: string[] = [];
      if (deckTitle || bmTag) {
        parts.push(`### ${deckTitle || 'صفحات فرعية'}${bmTag ? ` — \`${bmTag}\`` : ''}`);
      }
      for (const it of items) {
        const bodyMd = it.content?.content
          ? it.content.content
              .map((c: any) => nodeToMd(c, state, toggleDepth))
              .join('')
              .trim()
          : '';
        parts.push(`#### ${it.title}\n\n${bodyMd || ''}`);
      }
      return `\n${parts.join('\n\n')}\n\n`;
    }
    case 'mediaTimestamp': {
      const label = node.attrs?.label || '00:00';
      const mediaTitle = typeof node.attrs?.mediaTitle === 'string' ? node.attrs.mediaTitle.trim() : '';
      const mediaSrc = typeof node.attrs?.mediaSrc === 'string' ? node.attrs.mediaSrc : '';
      const sec = typeof node.attrs?.seconds === 'number' ? node.attrs.seconds : 0;
      const ytUrl = mediaSrc ? buildYouTubeUrlWithTimestamp(mediaSrc, sec) : null;
      const display = mediaTitle ? `⏱ ${label} · ${mediaTitle}` : `⏱ ${label}`;
      return ytUrl ? `[${display}](${ytUrl})` : `[${display}]`;
    }
    case 'dateChip': {
      const label = node.attrs?.label || node.attrs?.isoDate || '';
      return `📅 ${label}`;
    }
    case 'quranVerse': {
      const formatted = formatQuranVersePlainText({
        surahName: String(node.attrs?.surahName || ''),
        ayahStart: Number(node.attrs?.ayahStart || 1),
        ayahEnd: Number(node.attrs?.ayahEnd || node.attrs?.ayahStart || 1),
        text: String(node.attrs?.text || ''),
      });
      return `> ${formatted}\n\n`;
    }
    default:
      return inner;
  }
}

function buildChapterQueues(chapters: ExportChapter[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const ch of chapters) {
    const existing = map.get(ch.title) || [];
    existing.push(ch.id);
    map.set(ch.title, existing);
  }
  return map;
}

function renderMarkdownToc(chapters: ExportChapter[], prefix = ''): string {
  if (!chapters || chapters.length === 0) return '';
  const togglesCount = chapters.filter((c) => c.kind === 'toggle').length;
  const headingsCount = chapters.length - togglesCount;
  const statsParts: string[] = [];
  if (headingsCount > 0) statsParts.push(`${headingsCount} فصول ومباحث`);
  if (togglesCount > 0) statsParts.push(`${togglesCount} قوائم مطوية`);

  let md = `## 🧭 فهرس المسألة وخريطة الانتقال السريع (${statsParts.join(' • ')})\n\n`;
  chapters.forEach((c, idx) => {
    const indent = '  '.repeat(Math.max(0, c.level - 1));
    const icon = c.kind === 'toggle' ? '▾ [قائمة مطوية] ' : '• ';
    const anchorTarget = `#${prefix}${c.id}`;
    md += `${indent}${idx + 1}. [${icon}${c.title}](${anchorTarget})\n`;
  });
  md += `\n---\n\n`;
  return md;
}

export interface SingleExportOptions {
  includeToc?: boolean;
  includeFootnotes?: boolean;
  includeFrontmatter?: boolean;
  folderName?: string | null;
  showBismillahHeader?: boolean;
  authorName?: string;
  masailMap?: Map<string, Masala>;
}

export function masalaToMarkdown(masala: Masala, options: SingleExportOptions = {}): string {
  const includeToc = options.includeToc !== false;
  const includeFootnotes = options.includeFootnotes !== false;
  const includeFrontmatter = options.includeFrontmatter !== false;
  const cleanAuthor = typeof options.authorName === 'string' ? options.authorName.trim() : '';
  const words = countWordsQuick(masala);

  let md = '';
  if (includeFrontmatter) {
    const yamlTags = (masala.tags || []).map((t) => `"${escapeYamlStr(t)}"`).join(', ');
    md += `---\n`;
    md += `title: "${escapeYamlStr(masala.title)}"\n`;
    if (cleanAuthor) md += `author: "${escapeYamlStr(cleanAuthor)}"\n`;
    if (options.folderName) md += `folder: "${escapeYamlStr(options.folderName)}"\n`;
    if (yamlTags) md += `tags: [${yamlTags}]\n`;
    md += `word_count: ${words}\n`;
    if (masala.isFinished) md += `finished: true\n`;
    md += `updated: "${masala.updatedAt}"\n`;
    md += `source: "جامع المسائل"\n`;
    md += `---\n\n`;
  }

  if (options.showBismillahHeader) {
    md += `> **﷽ — بسم الله الرحمن الرحيم**\n\n`;
  }

  md += `<a id="top"></a>\n# ${masala.title}\n\n`;
  if (cleanAuthor) {
    md += `**إعداد:** ${cleanAuthor}\n\n`;
  }
  if (masala.tags && masala.tags.length > 0) {
    md += `**الوسوم:** ${masala.tags.map((t) => `\`#${t}\``).join(' ')}\n\n`;
  }
  md += `*تاريخ التحرير: ${new Date(masala.updatedAt).toLocaleString('ar-SA')} • ${words} كلمة*\n\n---\n\n`;

  const chapters = extractChapters(masala.content);
  if (includeToc && chapters.length > 0) {
    md += renderMarkdownToc(chapters, '');
  }

  const state: MdRenderState = {
    footnotes: [],
    chapterQueues: buildChapterQueues(chapters),
    prefix: '',
    toggleCounter: 0,
    masailMap: options.masailMap,
    transclusionStack: [makeTransclusionCycleKey(masala.id, '')],
  };

  if (masala.content && masala.content.content) {
    md += masala.content.content.map((c: any) => nodeToMd(c, state, 0)).join('');
  } else if (masala.plainText) {
    md += masala.plainText;
  }

  if (includeFootnotes && state.footnotes.length > 0) {
    md += `\n\n---\n\n### 📑 الهوامش والحواشي العلمية (${state.footnotes.length}):\n\n`;
    state.footnotes.forEach((fn) => {
      md += `[^${fn.number}]: ${fn.note || '(بدون توثيق)'}\n\n`;
    });
  }

  return md.trim() + '\n';
}

interface HtmlRenderState {
  footnotes: ExportFootnote[];
  chapterQueues: Map<string, string[]>;
  prefix: string;
  toggleCounter: number;
  masailMap?: Map<string, Masala>;
  transclusionStack?: string[];
  inSuperBoldGroup?: boolean;
}

function renderHtmlBlockList(nodes: any[], state: HtmlRenderState): string {
  if (!Array.isArray(nodes) || nodes.length === 0) return '';
  let out = '';
  let i = 0;
  while (i < nodes.length) {
    if (isSuperBoldParagraph(nodes[i])) {
      const groupHtmlParts: string[] = [];
      const prevFlag = state.inSuperBoldGroup;
      state.inSuperBoldGroup = true;
      try {
        while (i < nodes.length && isSuperBoldParagraph(nodes[i])) {
          groupHtmlParts.push(nodeToHtml(nodes[i], state));
          i++;
        }
      } finally {
        state.inSuperBoldGroup = prevFlag;
      }
      out += `<div class="super-bold-group" data-super-bold-group="true" style="background:#FDFBF7;border:1px solid rgba(180,83,9,0.13);border-radius:12px;padding:10px 16px;margin:0.85em 0;box-shadow:0 5px 18px -4px rgba(28,25,23,0.08),0 1px 4px rgba(28,25,23,0.04);page-break-inside:avoid;">${groupHtmlParts.join('')}</div>`;
    } else {
      out += nodeToHtml(nodes[i], state);
      i++;
    }
  }
  return out;
}

function consumeHtmlChapterId(state: HtmlRenderState, key: string): string | undefined {
  const list = state.chapterQueues.get(key);
  if (list && list.length > 0) {
    return list.shift();
  }
  return undefined;
}

function nodeToHtml(node: any, state: HtmlRenderState): string {
  if (!node) return '';
  if (node.text) {
    let t = escapeHtml(node.text);
    if (node.marks) {
      for (const mark of node.marks) {
        if (mark.type === 'bold') t = `<strong>${t}</strong>`;
        if (mark.type === 'superBold') {
          t = state.inSuperBoldGroup
            ? `<span data-super-bold="true" class="super-bold-mark" style="font-weight:700;">${t}</span>`
            : `<span data-super-bold="true" class="super-bold-mark" style="font-weight:700;background:rgba(251,244,226,0.78);border-radius:5px;padding:0 4px;">${t}</span>`;
        }
        if (mark.type === 'italic') t = `<em>${t}</em>`;
        if (mark.type === 'underline') t = `<u>${t}</u>`;
        if (mark.type === 'strike') t = `<s>${t}</s>`;
        if (mark.type === 'code')
          t = `<code class="pdf-code" style="background:#f3f4f6;padding:1px 5px;border-radius:4px;display:inline-block;line-height:1.3;vertical-align:middle;">${t}</code>`;
        if (mark.type === 'textStyle') {
          let styles = '';
          const safeColor = sanitizeCssValue(mark.attrs?.color, /^[#a-zA-Z0-9(),.\s%-]{1,40}$/);
          const safeSize = sanitizeCssValue(mark.attrs?.fontSize, /^[0-9.]{1,10}(px|pt|em|rem|%)?$/i);
          if (safeColor) styles += `color:${safeColor};`;
          if (safeSize) styles += `font-size:${safeSize};`;
          if (styles) t = `<span style="${styles}">${t}</span>`;
        }
        if (mark.type === 'highlight') {
          const safeBg = sanitizeCssValue(mark.attrs?.color, /^[#a-zA-Z0-9(),.\s%-]{1,40}$/);
          if (safeBg) {
            t = `<mark class="pdf-highlight" style="background-color:${safeBg};color:inherit;padding:0 3px;border-radius:3px;box-decoration-break:clone;-webkit-box-decoration-break:clone;">${t}</mark>`;
          }
        }
        if (mark.type === 'link' && mark.attrs?.href) {
          t = `<a href="${sanitizeSafeExportUrl(mark.attrs.href)}" target="_blank" rel="noopener noreferrer" style="color:#92400e;text-decoration:underline;">${t}</a>`;
        }
      }
    }
    return t;
  }

  const skipEagerHtmlInner = new Set([
    'footnote',
    'table',
    'toggle',
    'toggleBlock',
    'horizontalRule',
    'divider',
    'image',
    'audioBlock',
    'videoBlock',
    'embedBlock',
    'bookmarkBlock',
    'externalFile',
    'linkMention',
    'masalaLink',
    'sectionTransclusion',
    'subPaperDeck',
    'mediaTimestamp',
    'dateChip',
    'quranVerse',
  ]);
  const inner =
    !skipEagerHtmlInner.has(node.type) && Array.isArray(node.content)
      ? node.content.map((c: any) => nodeToHtml(c, state)).join('')
      : '';

  switch (node.type) {
    case 'footnote': {
      const num = state.footnotes.length + 1;
      const fnId = node.attrs?.id || `fn_${num}`;
      const note = node.attrs?.note || '';
      state.footnotes.push({ id: fnId, number: num, note });
      return `<a href="#${state.prefix}fn-${fnId}" id="${state.prefix}fnref-${fnId}" class="footnote-ref pdf-badge" title="حاشية [${num}]: ${escapeHtml(note || 'بدون توثيق')}" style="color:#b45309; text-decoration:none; font-weight:bold; font-size:0.75em; vertical-align:middle; display:inline-block; line-height:1.25; margin:0 2px; padding:1px 5px; background:#fef3c7; border-radius:4px; border:1px solid #fde68a; font-family:monospace; scroll-margin-top:120px;">[${num}]</a>`;
    }
    case 'heading': {
      const text = (node.content || []).map((c: any) => c.text || '').join('').trim();
      const chapId = consumeHtmlChapterId(state, text);
      const idAttr = chapId ? ` id="${state.prefix}chap-${chapId}" tabindex="-1"` : '';
      const lvl = node.attrs?.level || 2;
      const safeAlign = sanitizeCssValue(node.attrs?.textAlign, /^(left|right|center|justify|start|end)$/i);
      const alignCss = safeAlign ? `text-align:${safeAlign};` : '';
      const dirAttr = node.attrs?.dir ? ` dir="${escapeHtml(node.attrs.dir)}"` : '';
      const bmBadge = renderEdgeBookmarkHtmlBadge(node.attrs?.edgeBookmark, escapeHtml);
      return `<h${lvl}${idAttr}${dirAttr} style="margin-top:1.5em;margin-bottom:0.5em;font-weight:bold;color:#111827;scroll-margin-top:72px;${alignCss}">${inner}${bmBadge}</h${lvl}>`;
    }
    case 'paragraph': {
      const text = (node.content || []).map((c: any) => c.text || '').join('').trim();
      const chapId = consumeHtmlChapterId(state, text);
      const idAttr = chapId ? ` id="${state.prefix}chap-${chapId}" tabindex="-1"` : '';
      const safeAlign = sanitizeCssValue(node.attrs?.textAlign, /^(left|right|center|justify|start|end)$/i);
      const alignCss = safeAlign ? `text-align:${safeAlign};` : '';
      const dirAttr = node.attrs?.dir ? ` dir="${escapeHtml(node.attrs.dir)}"` : '';
      const marginCss = state.inSuperBoldGroup ? 'margin-top:0;margin-bottom:0.32em;' : 'margin-bottom:1em;';
      const bmBadge = renderEdgeBookmarkHtmlBadge(node.attrs?.edgeBookmark, escapeHtml);
      return `<p${idAttr}${dirAttr} style="${marginCss}line-height:1.8;scroll-margin-top:72px;${alignCss}">${inner || '<br>'}${bmBadge}</p>`;
    }
    case 'bulletList':
      return `<ul style="list-style-type:disc;padding-right:24px;margin-bottom:1em;">${inner}</ul>`;
    case 'orderedList':
      return `<ol style="list-style-type:decimal;padding-right:24px;margin-bottom:1em;">${inner}</ol>`;
    case 'listItem':
      return `<li style="margin-bottom:0.25em;">${inner}</li>`;
    case 'taskList':
      return `<ul class="export-task-list" style="list-style:none;padding-right:8px;margin-bottom:1em;">${inner}</ul>`;
    case 'taskItem': {
      const isChecked = Boolean(node.attrs?.checked);
      return `<li class="export-task-item" data-checked="${isChecked ? 'true' : 'false'}" style="margin-bottom:0.35em;display:flex;align-items:flex-start;gap:8px;"><input type="checkbox"${isChecked ? ' checked' : ''} aria-label="عنصر مهمة" /><div class="task-text">${inner}</div></li>`;
    }
    case 'table': {
      const rows = Array.isArray(node.content) ? node.content : [];
      const firstRowIsHeader =
        rows.length > 0 &&
        Array.isArray(rows[0]?.content) &&
        rows[0].content.some((c: any) => c?.type === 'tableHeader');
      const theadHtml = firstRowIsHeader ? `<thead>${nodeToHtml(rows[0], state)}</thead>` : '';
      const bodyRows = firstRowIsHeader ? rows.slice(1) : rows;
      const tbodyHtml = `<tbody>${bodyRows.map((r: any) => nodeToHtml(r, state)).join('')}</tbody>`;
      return `<div class="table-scroll-wrap" tabindex="0" role="region" aria-label="جدول منظم"><table style="border-collapse:collapse;width:100%;margin:0;border:1px solid #d6d3d1;">${theadHtml}${tbodyHtml}</table></div>`;
    }
    case 'tableRow':
      return `<tr>${inner}</tr>`;
    case 'tableHeader':
      return `<th style="border:1px solid #d6d3d1;background:#f5f5f4;padding:8px 10px;text-align:right;font-weight:700;">${inner}</th>`;
    case 'tableCell':
      return `<td style="border:1px solid #e7e5e4;padding:8px 10px;text-align:right;">${inner}</td>`;
    case 'blockquote':
      return `<blockquote style="border-right:4px solid #d1d5db;padding-right:16px;margin:1em 0;color:#374151;font-style:italic;">${inner}</blockquote>`;
    case 'scholarlyQuote':
      return `
        <div class="scholarly-quote-export" style="margin:1.5em 0;padding:16px 20px;background:#FAF8F5;border-right:4px solid #b45309;border-radius:6px;">
          <div style="font-size:1.05em;line-height:1.9;color:#1f2937;">«${inner}»</div>
          ${node.attrs?.source ? `<div style="margin-top:8px;font-size:0.85em;color:#78350f;font-weight:600;text-align:left;direction:rtl;">المصدر: ${escapeHtml(node.attrs.source)}</div>` : ''}
        </div>
      `;
    case 'callout': {
      const isBenefit = node.attrs?.type === 'benefit';
      const isAlert = node.attrs?.type === 'alert';
      const borderColor = isBenefit ? '#047857' : isAlert ? '#b91c1c' : '#1d4ed8';
      const bgColor = isBenefit ? '#ECFDF5' : isAlert ? '#FEF2F2' : '#EFF6FF';
      const titleText = isBenefit ? 'فائدة نفيسة' : isAlert ? 'تنبيه محقق' : 'نقل وتحقيق';
      return `
        <div class="callout-export" style="margin:1.5em 0;padding:16px 20px;background:${bgColor};border-right:4px solid ${borderColor};border-radius:6px;">
          <div style="font-weight:bold;color:${borderColor};margin-bottom:6px;">${titleText}</div>
          <div style="line-height:1.8;">${inner}</div>
        </div>
      `;
    }
    case 'toggleTitle':
      return inner;
    case 'toggleBody':
      return inner;
    case 'toggle':
    case 'toggleBlock': {
      state.toggleCounter++;
      const toggleTitle = resolveToggleTitle(node, state.toggleCounter);
      const chapId = consumeHtmlChapterId(state, toggleTitle);
      const idAttr = chapId ? ` id="${state.prefix}chap-${chapId}"` : '';
      const titleNode = Array.isArray(node.content)
        ? node.content.find((c: any) => c && c.type === 'toggleTitle')
        : null;
      const renderedTitleHtml =
        titleNode && Array.isArray(titleNode.content) && titleNode.content.length > 0
          ? titleNode.content.map((c: any) => nodeToHtml(c, state)).join('')
          : escapeHtml(toggleTitle);
      const bodyNodes = extractToggleBodyNodes(node);
      const renderedBodyHtml = renderHtmlBlockList(bodyNodes, state);
      return `
        <details${idAttr} class="scholarly-toggle-export" style="margin:0.35em 0;background:transparent;border:0;scroll-margin-top:76px;" open>
          <summary class="scholarly-toggle-summary" style="font-weight:700;cursor:pointer;color:inherit;background:transparent;padding:3px 4px;list-style:none;display:flex;align-items:baseline;gap:7px;">
            <span class="toggle-arrow" aria-hidden="true" style="display:inline-block;font-size:0.8em;color:#8E7B64;transition:transform 140ms ease;flex-shrink:0;">▾</span>
            <span class="toggle-title-text" style="min-width:0;flex:1;">${renderedTitleHtml}</span>
          </summary>
          <div class="scholarly-toggle-body" style="margin:2px 9px 6px 0;padding:2px 14px 2px 0;border-right:1.5px solid #DFD2BC;">${renderedBodyHtml}</div>
        </details>
      `;
    }
    case 'horizontalRule':
    case 'divider':
      return `<hr style="margin:2em 0;border:0;border-top:2px solid #e5e7eb;" />`;
    case 'image': {
      const src = sanitizeSafeExportUrl(node.attrs?.src || '', true);
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const alt = escapeHtml(caption || node.attrs?.alt || 'صورة توثيقية');
      return `<figure style="margin:1.5em auto;text-align:center;max-width:100%;"><img src="${src}" alt="${alt}" style="max-width:100%;border-radius:6px;box-shadow:0 1px 3px rgba(0,0,0,0.1);display:block;margin:0 auto;" />${
        caption
          ? `<figcaption style="margin-top:6px;padding:5px 12px;background:#f5f5f4;border:1px solid #e7e5e4;border-radius:6px;font-size:0.78em;color:#57534e;display:inline-block;max-width:92%;line-height:1.5;">${escapeHtml(caption)}</figcaption>`
          : ''
      }</figure>`;
    }
    case 'audioBlock': {
      const title = escapeHtml(node.attrs?.title || node.attrs?.filename || 'تسجيل صوتي (MP3)');
      const source = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
      const markersHtml = renderLocalMediaMarkersHtml(node.attrs, escapeHtml);
      return `<div style="margin:1.1em 0;padding:10px 14px;background:#FBF6EC;border:1px solid #DFD2BC;border-right:3px solid #8A4A1F;border-radius:10px;font-size:0.92em;color:#2E241B;page-break-inside:avoid;"><div>🔊 <strong>ملف صوتي مرفق:</strong> ${title}</div>${markersHtml}${
        source
          ? `<div style="margin-top:6px;padding-top:5px;border-top:1px solid #E5D9C4;font-size:0.82em;color:#6B5946;">${escapeHtml(source)}</div>`
          : ''
      }</div>`;
    }
    case 'videoBlock': {
      const title = escapeHtml(node.attrs?.title || node.attrs?.filename || 'مقطع فيديو (MP4)');
      const source = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
      const markersHtml = renderLocalMediaMarkersHtml(node.attrs, escapeHtml);
      return `<div style="margin:1.1em 0;padding:10px 14px;background:#FBF6EC;border:1px solid #DFD2BC;border-right:3px solid #8A4A1F;border-radius:10px;font-size:0.92em;color:#2E241B;page-break-inside:avoid;"><div>🎬 <strong>مقطع فيديو مرفق:</strong> ${title}</div>${markersHtml}${
        source
          ? `<div style="margin-top:6px;padding-top:5px;border-top:1px solid #E5D9C4;font-size:0.82em;color:#6B5946;">${escapeHtml(source)}</div>`
          : ''
      }</div>`;
    }
    case 'embedBlock': {
      const title = escapeHtml(node.attrs?.title || 'محتوى مضمّن');
      const rawUrl = String(node.attrs?.url || '');
      const urlHref = sanitizeSafeExportUrl(rawUrl);
      const urlText = escapeHtml(rawUrl);
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const commentsHtml = renderMediaCommentsHtml(
        node.attrs?.bookmarks,
        rawUrl,
        escapeHtml,
        (u) => sanitizeSafeExportUrl(u)
      );
      const bmBadge = renderEdgeBookmarkHtmlBadge(node.attrs?.edgeBookmark, escapeHtml);
      return `<div class="media-card-export" style="margin:1.2em 0;padding:12px 16px;background:#FBF6EC;border:1px solid #DFD2BC;border-right:3px solid #8A4A1F;border-radius:12px;font-size:0.92em;color:#2E241B;"><div>📺 <strong>تضمين:</strong> <a href="${urlHref}" target="_blank" rel="noopener noreferrer" style="color:#7A4416;text-decoration:underline;">${title}</a>${bmBadge}</div>${
        urlText ? `<div dir="ltr" style="margin-top:4px;font-size:0.78em;color:#7A6854;font-family:monospace;word-break:break-all;">${urlText}</div>` : ''
      }${
        caption
          ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #E5D9C4;font-size:0.82em;color:#6B5946;">${escapeHtml(caption)}</div>`
          : ''
      }${commentsHtml}</div>`;
    }
    case 'bookmarkBlock': {
      const title = escapeHtml(node.attrs?.title || node.attrs?.url || 'بطاقة مرجعية');
      const rawUrl = String(node.attrs?.url || '');
      const urlHref = sanitizeSafeExportUrl(rawUrl);
      const urlText = escapeHtml(rawUrl);
      const desc = typeof node.attrs?.description === 'string' ? node.attrs.description.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      const commentsHtml = renderMediaCommentsHtml(
        node.attrs?.bookmarks,
        rawUrl,
        escapeHtml,
        (u) => sanitizeSafeExportUrl(u)
      );
      const bmBadge = renderEdgeBookmarkHtmlBadge(node.attrs?.edgeBookmark, escapeHtml);
      return `<div class="media-card-export" style="margin:1.2em 0;padding:12px 16px;background:#FBF6EC;border:1px solid #DFD2BC;border-right:3px solid #8A4A1F;border-radius:12px;font-size:0.92em;color:#2E241B;"><div>🔖 <strong><a href="${urlHref}" target="_blank" rel="noopener noreferrer" style="color:#2E241B;text-decoration:none;">${title}</a></strong>${bmBadge}</div>${
        desc ? `<div style="margin-top:4px;font-size:0.86em;color:#6B5946;">${escapeHtml(desc)}</div>` : ''
      }${
        urlText ? `<div dir="ltr" style="margin-top:5px;font-size:0.76em;color:#8E7B64;font-family:monospace;word-break:break-all;">${urlText}</div>` : ''
      }${
        caption
          ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #E5D9C4;font-size:0.82em;color:#6B5946;">${escapeHtml(caption)}</div>`
          : ''
      }${commentsHtml}</div>`;
    }
    case 'externalFile': {
      const title = escapeHtml(node.attrs?.displayName || node.attrs?.fileName || 'ملف خارجي');
      const pathText = escapeHtml(String(node.attrs?.filePath || ''));
      const page = node.attrs?.targetPage ? ` — صفحة ${Number(node.attrs.targetPage)}` : '';
      const note = typeof node.attrs?.note === 'string' ? node.attrs.note.trim() : '';
      return `<div style="margin:1.2em 0;padding:12px 16px;background:#FAF9F6;border:1px solid #E7E5E4;border-right:4px solid #BE123C;border-radius:10px;font-size:0.92em;color:#1F2937;"><div>📎 <strong>${title}</strong>${escapeHtml(page)}</div>${
        note ? `<div style="margin-top:4px;font-size:0.86em;color:#4B5563;">${escapeHtml(note)}</div>` : ''
      }${
        pathText ? `<div dir="ltr" style="margin-top:5px;font-size:0.76em;color:#6B7280;font-family:monospace;word-break:break-all;">${pathText}</div>` : ''
      }</div>`;
    }
    case 'linkMention': {
      const title = escapeHtml(node.attrs?.title || node.attrs?.url || 'رابط');
      const urlHref = sanitizeSafeExportUrl(node.attrs?.url || '');
      return `<a href="${urlHref}" target="_blank" rel="noopener noreferrer" class="pdf-badge" style="display:inline-block;padding:1px 8px;margin:0 2px;background:#F5F5F4;border:1px solid #D6D3D1;border-radius:6px;color:#292524;text-decoration:none;font-size:0.88em;font-weight:600;line-height:1.35;vertical-align:middle;">🔗 ${title}</a>`;
    }
    case 'masalaLink': {
      const title = escapeHtml(node.attrs?.title || 'مسألة');
      return `<span class="pdf-badge" style="display:inline-block;padding:1px 7px;margin:0 2px;background:#F0FDFA;border:1px solid #99F6E4;border-radius:6px;color:#0F766E;font-size:0.9em;font-weight:700;line-height:1.35;vertical-align:middle;">${title}</span>`;
    }
    case 'sectionTransclusion': {
      const mId = String(node.attrs?.masalaId || '');
      const mTitle = String(node.attrs?.masalaTitle || 'مسألة');
      const secTitle = String(node.attrs?.sectionTitle || '');
      const stack = state.transclusionStack || [];
      const targetDoc = mId ? state.masailMap?.get(mId) : undefined;
      let innerHtml = '';
      if (targetDoc?.content && canDescendTransclusion(stack, mId, secTitle, 2)) {
        const sliced = sliceSectionNodes(targetDoc.content, secTitle);
        if (sliced.found && sliced.nodes.length > 0) {
          const nestedState: HtmlRenderState = {
            ...state,
            transclusionStack: [...stack, makeTransclusionCycleKey(mId, secTitle)],
          };
          innerHtml = sliced.nodes.map((n: any) => nodeToHtml(n, nestedState)).join('');
        }
      }
      const headerLabel = secTitle
        ? `${escapeHtml(mTitle)} › ${escapeHtml(secTitle)}`
        : escapeHtml(mTitle);
      return `<div class="transclusion-export" style="margin:14px 0;padding:12px 16px;background:#FAF9F6;border:1px solid #E7E5E4;border-right:4px solid #0F766E;border-radius:10px;page-break-inside:avoid;"><div style="font-size:0.88em;font-weight:800;color:#0F766E;margin-bottom:${innerHtml ? '8px' : '0'};">📑 ${headerLabel}</div>${innerHtml}</div>`;
    }
    case 'subPaperDeck': {
      const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const bmBadge = renderEdgeBookmarkHtmlBadge(node.attrs?.edgeBookmark, escapeHtml);
      const items = normalizeSubPaperItems(node.attrs?.items);
      const headerHtml =
        deckTitle || bmBadge
          ? `<div class="sub-paper-deck-head" data-keep-with-next="true" style="font-size:0.98em;font-weight:800;color:#6F3E13;padding:6px 10px;margin:6px 0 8px;border-bottom:1.5px solid #DFD2BC;">${escapeHtml(deckTitle || 'صفحات فرعية')}${bmBadge}</div>`
          : '';
      const itemsHtml = items
        .map((it) => {
          const safeColor =
            sanitizeCssValue(it.color || '#8A4A1F', /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/) ||
            '#8A4A1F';
          const bodyHtml = it.content?.content
            ? it.content.content
                .filter((c: any) => {
                  if (!c) return false;
                  if (c.type === 'paragraph' && (!c.content || c.content.length === 0)) return false;
                  return true;
                })
                .map((c: any) => nodeToHtml(c, state))
                .join('')
            : '';
          return `<div class="sub-paper-item-export" data-accent="${safeColor}" style="margin:10px 0;padding:12px 16px;background:#FFFDF8;border:1px solid #E5D9C4;border-right:4px solid ${safeColor};border-radius:10px;page-break-inside:avoid;break-inside:avoid;"><div class="sub-paper-item-head" data-keep-with-next="true" style="font-size:0.95em;font-weight:800;color:${safeColor};padding-bottom:${bodyHtml ? '5px' : '0'};margin-bottom:${bodyHtml ? '8px' : '0'};border-bottom:${bodyHtml ? '1px dashed #EADFCB' : 'none'};">${escapeHtml(it.title)}</div>${bodyHtml ? `<div class="sub-paper-item-body">${bodyHtml}</div>` : ''}</div>`;
        })
        .join('');
      return `<div class="sub-paper-deck-export" style="margin:12px 0;">${headerHtml}${itemsHtml}</div>`;
    }
    case 'mediaTimestamp': {
      const label = escapeHtml(node.attrs?.label || '00:00');
      const mediaTitle = typeof node.attrs?.mediaTitle === 'string' ? node.attrs.mediaTitle.trim() : '';
      const mediaSrc = typeof node.attrs?.mediaSrc === 'string' ? node.attrs.mediaSrc : '';
      const sec = typeof node.attrs?.seconds === 'number' ? node.attrs.seconds : 0;
      const ytUrl = mediaSrc ? buildYouTubeUrlWithTimestamp(mediaSrc, sec) : null;
      const innerChip = `⏱ ${label}${mediaTitle ? `<span dir="rtl" style="font-family:inherit;font-size:0.88em;font-weight:600;border-right:1px solid #D4B98A;padding-right:5px;margin-right:4px;">${escapeHtml(mediaTitle)}</span>` : ''}`;
      if (ytUrl) {
        return `<a href="${sanitizeSafeExportUrl(ytUrl)}" target="_blank" rel="noopener noreferrer" dir="ltr" class="pdf-badge" style="display:inline-block;padding:1px 7px;margin:0 2px;background:#F5EBD6;border:1px solid #D4B98A;border-radius:6px;color:#7A4416;font-family:monospace;font-size:0.84em;font-weight:700;line-height:1.35;vertical-align:middle;text-decoration:none;">${innerChip}</a>`;
      }
      return `<span dir="ltr" class="pdf-badge" style="display:inline-block;padding:1px 7px;margin:0 2px;background:#F5EBD6;border:1px solid #D4B98A;border-radius:6px;color:#7A4416;font-family:monospace;font-size:0.84em;font-weight:700;line-height:1.35;vertical-align:middle;">${innerChip}</span>`;
    }
    case 'dateChip': {
      const label = escapeHtml(node.attrs?.label || node.attrs?.isoDate || '');
      return `<span class="pdf-badge" style="display:inline-block;padding:1px 8px;margin:0 2px;background:#F0FDFA;border:1px solid #99F6E4;border-radius:6px;color:#0F766E;font-size:0.86em;font-weight:700;line-height:1.35;vertical-align:middle;">📅 ${label}</span>`;
    }
    case 'quranVerse': {
      const text = escapeHtml(String(node.attrs?.text || ''));
      const preset = QURAN_VERSE_SIZE_PRESETS[normalizeQuranVerseSize(node.attrs?.size)];
      const citation = escapeHtml(
        formatQuranVerseCitation(
          String(node.attrs?.surahName || ''),
          Number(node.attrs?.ayahStart || 1),
          Number(node.attrs?.ayahEnd || node.attrs?.ayahStart || 1)
        )
      );
      return `<div class="quran-verse-export" style="margin:${preset.exportMargin};padding:${preset.exportPadding};background:#FAF7F0;border:1px solid #FDE68A;border-radius:10px;page-break-inside:avoid;"><p style="margin:0;font-family:'Amiri','Traditional Arabic',serif;font-size:${preset.fontSizeEm};line-height:${preset.lineHeight};color:#1C1917;text-align:right;">﴿ ${text} ﴾</p><div style="margin-top:4px;text-align:left;font-size:${preset.exportCitationFontSize};font-weight:700;color:#92400E;">${citation}</div></div>`;
    }
    default:
      return inner;
  }
}

export function masalaToPrintableHtml(
  masala: Masala,
  fontFamily: string = 'Amiri',
  options: SingleExportOptions = {}
): string {
  const includeToc = options.includeToc !== false;
  const includeFootnotes = options.includeFootnotes !== false;

  const chapters = extractChapters(masala.content);
  const state: HtmlRenderState = {
    footnotes: [],
    chapterQueues: buildChapterQueues(chapters),
    prefix: '',
    toggleCounter: 0,
    masailMap: options.masailMap,
    transclusionStack: [makeTransclusionCycleKey(masala.id, '')],
  };

  let bodyHtml = '';
  if (masala.content && masala.content.content) {
    bodyHtml = renderHtmlBlockList(masala.content.content, state);
  } else if (masala.plainText) {
    bodyHtml = `<p>${escapeHtml(masala.plainText).replace(/\n/g, '<br>')}</p>`;
  }

  const roadmapHtml = includeToc ? renderRoadmapHtml(chapters) : '';
  const footnotesHtml = includeFootnotes ? renderFootnotesHtml(state.footnotes) : '';

  const tagsHtml =
    masala.tags && masala.tags.length > 0
      ? `<div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
        ${masala.tags.map((t) => `<span class="pdf-badge" style="background:#f3f4f6;color:#374151;padding:2px 10px;border-radius:12px;font-size:0.85em;font-weight:bold;display:inline-block;line-height:1.35;vertical-align:middle;">#${escapeHtml(t)}</span>`).join('')}
       </div>`
      : '';

  const words =
    typeof masala.wordCount === 'number' && masala.wordCount > 0
      ? masala.wordCount
      : (masala.plainText || '').trim().split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.round(words / 180));
  const dateLabel = new Date(masala.updatedAt).toLocaleDateString('ar-SA');

  const cleanAuthor = typeof options.authorName === 'string' ? options.authorName.trim() : '';
  const bismillahBanner = options.showBismillahHeader
    ? `<div style="text-align:center;font-size:13pt;color:#92400e;font-weight:bold;margin-bottom:8px;">﷽ — بسم الله الرحمن الرحيم</div>`
    : '';
  const authorMeta = cleanAuthor
    ? `<span> • إعداد: ${escapeHtml(cleanAuthor)}</span>`
    : '';

  const headerHtml = `
    <div class="header">
      ${bismillahBanner}
      <div style="font-size: 11pt; color: #b45309; margin-bottom: 6px; font-weight: bold;">جامع المسائل — صحيفة توثيقية محررة</div>
      <h1>${escapeHtml(masala.title)}</h1>
      <div class="meta">
        <span>تاريخ التحرير: ${dateLabel}</span>${authorMeta}
      </div>
      ${tagsHtml}
    </div>`;

  const sidebarTocHtml = includeToc
    ? chapters
        .map(
          (c) =>
            `<a href="#chap-${c.id}" class="${c.level > 1 ? 'toc-sub' : ''}">${c.kind === 'toggle' ? '▾ ' : '• '}${escapeHtml(c.title)}</a>`
        )
        .join('')
    : '';

  const contentInnerHtml = `
    <div class="content">
      ${roadmapHtml}
      <div class="body">
        ${bodyHtml}
      </div>
      ${footnotesHtml}
    </div>`;

  return buildInteractiveHtmlDocument({
    title: masala.title || 'جامع المسائل',
    fontFamily,
    headerHtml,
    bodyHtml: contentInnerHtml,
    sidebarTocHtml,
    stats: {
      words,
      readingMinutes,
      dateLabel,
    },
    isCompendium: false,
  });
}

// ==========================================
// الموسوعة الشاملة لكافة المسائل (Compendium Exports)
// ==========================================

export function allMasailToCompendiumHtml(
  masail: Masala[],
  folders: Folder[],
  fontFamily: string = 'Amiri',
  options: Pick<SingleExportOptions, 'showBismillahHeader' | 'authorName'> = {}
): string {
  const activeMasail = masail.filter((m) => !m.isDeleted && !m.isArchived);
  const totalCount = activeMasail.length;
  const folderMap = new Map<string, string>();
  folders.forEach((f) => folderMap.set(f.id, f.name));

  // Folder usage counts for interactive reader pills
  const folderCounts = new Map<string, { id: string; name: string; count: number }>();
  let totalWords = 0;

  const sidebarParts: string[] = [];

  // Table of contents items
  const tocHtml = activeMasail
    .map((m, idx) => {
      const fid = m.folderId || 'NONE';
      const folderName = m.folderId ? folderMap.get(m.folderId) || 'عام' : 'غير مصنف';
      const existingFilter = folderCounts.get(fid);
      if (existingFilter) existingFilter.count += 1;
      else folderCounts.set(fid, { id: fid, name: folderName, count: 1 });

      const mWords =
        typeof m.wordCount === 'number' && m.wordCount > 0
          ? m.wordCount
          : (m.plainText || '').trim().split(/\s+/).filter(Boolean).length;
      totalWords += mWords;

      const chapters = extractChapters(m.content);
      sidebarParts.push(
        `<a href="#masala-${m.id}">${idx + 1}. ${escapeHtml(m.title)}</a>`
      );
      chapters.forEach((c) => {
        sidebarParts.push(
          `<a href="#m${idx + 1}_chap-${c.id}" class="toc-sub">${c.kind === 'toggle' ? '▾ ' : '• '}${escapeHtml(c.title)}</a>`
        );
      });

      return `
      <li style="margin-bottom: 8px; padding: 6px 0; border-bottom: 1px dotted #e2e8f0;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <a href="#masala-${m.id}" style="color: #1e3a8a; text-decoration: none; font-weight: bold;">
            ${idx + 1}. ${escapeHtml(m.title)}
          </a>
          <span class="pdf-badge" style="font-size: 0.85em; color: #64748b; background: #f1f5f9; padding: 2px 8px; border-radius: 12px; display: inline-block; line-height: 1.35; vertical-align: middle;">
            ${escapeHtml(folderName || 'عام')}
          </span>
        </div>
        ${
          chapters.length > 0
            ? `<div style="margin-top: 4px; padding-right: 18px; display: flex; flex-wrap: wrap; gap: 8px; font-size: 0.82em; align-items: center;">
                ${chapters
                  .map(
                    (c) =>
                      `<a href="#m${idx + 1}_chap-${c.id}" class="pdf-badge" style="color: ${c.kind === 'toggle' ? '#0369a1' : '#92400e'}; text-decoration: none; background: ${c.kind === 'toggle' ? '#f0f9ff' : '#fffbeb'}; padding: 1px 8px; border-radius: 6px; border: 1px solid ${c.kind === 'toggle' ? '#bae6fd' : '#fde68a'}; display: inline-block; line-height: 1.35; vertical-align: middle;">${c.kind === 'toggle' ? '▾ ' : '• '}${escapeHtml(c.title)}</a>`
                  )
                  .join('')}
               </div>`
            : ''
        }
      </li>
    `;
    })
    .join('');

  const activeMap = new Map<string, Masala>();
  activeMasail.forEach((m) => activeMap.set(m.id, m));

  // Masail content
  const masailHtml = activeMasail
    .map((m, idx) => {
      const chapters = extractChapters(m.content);
      const prefix = `m${idx + 1}_`;
      const state: HtmlRenderState = {
        footnotes: [],
        chapterQueues: buildChapterQueues(chapters),
        prefix,
        toggleCounter: 0,
        masailMap: activeMap,
        transclusionStack: [makeTransclusionCycleKey(m.id, '')],
      };

      let body = '';
      if (m.content && m.content.content) {
        body = renderHtmlBlockList(m.content.content, state);
      } else if (m.plainText) {
        body = `<p>${escapeHtml(m.plainText).replace(/\n/g, '<br>')}</p>`;
      }

      const roadmapHtml = renderRoadmapHtml(chapters, prefix);
      const footnotesHtml = renderFootnotesHtml(state.footnotes, prefix);

      const folderName = m.folderId ? folderMap.get(m.folderId) : null;
      const tagsHtml =
        m.tags && m.tags.length > 0
          ? `<div style="margin-top: 8px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
          ${m.tags.map((t) => `<span class="pdf-badge" style="background: #f1f5f9; color: #334155; padding: 2px 8px; border-radius: 10px; font-size: 0.8em; font-weight: 600; display: inline-block; line-height: 1.35; vertical-align: middle;">#${escapeHtml(t)}</span>`).join('')}
         </div>`
          : '';

      return `
      <section id="masala-${m.id}" tabindex="-1" data-folder-id="${escapeHtml(m.folderId || 'NONE')}" class="masala-entry" style="page-break-before: always; margin-bottom: 50px; padding-top: 25px; border-top: 2px solid #e2e8f0;">
        <div style="font-size: 11pt; color: #b45309; font-weight: bold; margin-bottom: 4px;">المسألة رقم (${idx + 1}) ${folderName ? `— باب: ${escapeHtml(folderName)}` : ''}</div>
        <h2 style="font-size: 22pt; color: #0f172a; margin: 0 0 12px 0; line-height: 1.35;">${escapeHtml(m.title)}</h2>
        <div style="font-size: 10pt; color: #64748b; margin-bottom: 15px;">
          <span>تاريخ التحرير: ${new Date(m.updatedAt).toLocaleDateString('ar-SA')}</span>
        </div>
        ${tagsHtml}
        ${roadmapHtml}
        <div class="masala-body" style="margin-top: 20px;">
          ${body}
        </div>
        ${footnotesHtml}
      </section>
    `;
    })
    .join('');

  const dateLabel = new Date().toLocaleDateString('ar-SA');
  const cleanAuthor = typeof options.authorName === 'string' ? options.authorName.trim() : '';
  const coverHtml = `
    <div class="cover">
      ${options.showBismillahHeader ? '<div style="font-size:14pt;color:#92400e;font-weight:bold;margin-bottom:10px;">﷽ — بسم الله الرحمن الرحيم</div>' : ''}
      <h1>جامع المسائل</h1>
      <div class="subtitle">الموسوعة التوثيقية التامة لكافة الأبحاث والمسائل المحررة</div>
      <div class="stats">
        <span>مجموع المسائل: ${totalCount} مسألة</span> • 
        <span>المجلدات: ${folders.length} باب</span> • 
        <span>تاريخ التصدير: ${dateLabel}</span>${cleanAuthor ? ` • <span>إعداد: ${escapeHtml(cleanAuthor)}</span>` : ''}
      </div>
    </div>`;

  const containerHtml = `
    <div class="container">
      <div class="toc">
        <h2>فهرس المسائل والأبواب والقوائم المطوية</h2>
        <ol>
          ${tocHtml}
        </ol>
      </div>

      <div class="masail-compendium">
        ${masailHtml}
      </div>
    </div>`;

  return buildInteractiveHtmlDocument({
    title: 'جامع المسائل — الموسوعة التوثيقية الكاملة',
    fontFamily,
    headerHtml: coverHtml,
    bodyHtml: containerHtml,
    sidebarTocHtml: sidebarParts.join(''),
    folderFilters: Array.from(folderCounts.values()),
    stats: {
      masailCount: totalCount,
      foldersCount: folders.length,
      words: totalWords,
      readingMinutes: Math.max(1, Math.round(totalWords / 180)),
      dateLabel,
    },
    isCompendium: true,
  });
}

export function allMasailToCompendiumMarkdown(
  masail: Masala[],
  folders: Folder[],
  options: Pick<SingleExportOptions, 'showBismillahHeader' | 'authorName'> = {}
): string {
  const activeMasail = masail.filter((m) => !m.isDeleted && !m.isArchived);
  const folderMap = new Map<string, string>();
  folders.forEach((f) => folderMap.set(f.id, f.name));
  const totalWords = activeMasail.reduce((s, m) => s + countWordsQuick(m), 0);
  const cleanAuthor = typeof options.authorName === 'string' ? options.authorName.trim() : '';

  let md = `---\ntitle: "جامع المسائل — الموسوعة الشاملة"\n${cleanAuthor ? `author: "${escapeYamlStr(cleanAuthor)}"\n` : ''}masail_count: ${activeMasail.length}\ntotal_words: ${totalWords}\nexported_at: "${new Date().toISOString()}"\nsource: "جامع المسائل"\n---\n\n`;
  if (options.showBismillahHeader) {
    md += `> **﷽ — بسم الله الرحمن الرحيم**\n\n`;
  }
  md += `<a id="top"></a>\n# جامع المسائل — الموسوعة الشاملة\n\n`;
  md += `${cleanAuthor ? `**إعداد:** ${cleanAuthor} | ` : ''}*تاريخ التصدير: ${new Date().toLocaleString('ar-SA')}* | *مجموع المسائل: ${activeMasail.length}* | *إجمالي الكلمات: ${totalWords.toLocaleString('ar-EG')}*\n\n`;
  md += `## 🧭 فهرس المسائل والمباحث والقوائم المطوية\n\n`;

  activeMasail.forEach((m, idx) => {
    const fName = m.folderId ? folderMap.get(m.folderId) : 'عام';
    const masalaAnchor = `masala_${idx + 1}`;
    const prefix = `m${idx + 1}_`;
    const chapters = extractChapters(m.content);
    md += `${idx + 1}. [**${m.title}**](#${masalaAnchor}) - *(${fName || 'عام'})*\n`;
    chapters.forEach((c) => {
      const subIndent = '   ' + '  '.repeat(Math.max(0, c.level - 1));
      const icon = c.kind === 'toggle' ? '▾ [قائمة مطوية] ' : '• ';
      md += `${subIndent}- [${icon}${c.title}](#${prefix}${c.id})\n`;
    });
  });

  md += `\n---\n\n`;

  const activeMap = new Map<string, Masala>();
  activeMasail.forEach((m) => activeMap.set(m.id, m));

  activeMasail.forEach((m, idx) => {
    const masalaAnchor = `masala_${idx + 1}`;
    const prefix = `m${idx + 1}_`;
    const chapters = extractChapters(m.content);

    md += `<a id="${masalaAnchor}"></a>\n## (${idx + 1}) ${m.title}\n\n`;
    if (m.folderId) {
      md += `**الباب / المجلد:** ${folderMap.get(m.folderId) || 'عام'}\n\n`;
    }
    if (m.tags && m.tags.length > 0) {
      md += `**الوسوم:** ${m.tags.map((t) => `\`#${t}\``).join(' ')}\n\n`;
    }
    md += `*تاريخ التحرير: ${new Date(m.updatedAt).toLocaleString('ar-SA')}*\n\n`;

    if (chapters.length > 0) {
      md += renderMarkdownToc(chapters, prefix);
    }

    const state: MdRenderState = {
      footnotes: [],
      chapterQueues: buildChapterQueues(chapters),
      prefix,
      toggleCounter: 0,
      masailMap: activeMap,
      transclusionStack: [makeTransclusionCycleKey(m.id, '')],
    };

    if (m.content && m.content.content) {
      md += m.content.content.map((c: any) => nodeToMd(c, state, 0)).join('');
    } else if (m.plainText) {
      md += m.plainText + '\n\n';
    }

    if (state.footnotes.length > 0) {
      md += `\n\n### 📑 الهوامش والحواشي العلمية (${state.footnotes.length}):\n\n`;
      state.footnotes.forEach((fn) => {
        md += `[^${fn.number}]: ${fn.note || '(بدون توثيق)'}\n\n`;
      });
    }
    md += `\n[⬆️ العودة إلى الفهرس العام](#top)\n\n---\n\n`;
  });

  return md.trim() + '\n';
}

export function allMasailToCompendiumPlainText(masail: Masala[], folders: Folder[]): string {
  const activeMasail = masail.filter((m) => !m.isDeleted && !m.isArchived);
  const folderMap = new Map<string, string>();
  folders.forEach((f) => folderMap.set(f.id, f.name));
  const totalWords = activeMasail.reduce((s, m) => s + countWordsQuick(m), 0);

  let txt = `========================================================\n`;
  txt += `            جامع المسائل — الموسوعة الشاملة\n`;
  txt += `   تاريخ التصدير: ${new Date().toLocaleString('ar-SA')} | المسائل: ${activeMasail.length} | الكلمات: ${totalWords}\n`;
  txt += `========================================================\n\n`;

  if (activeMasail.length > 1) {
    txt += `فهرس المسائل المختارة:\n`;
    activeMasail.forEach((m, idx) => {
      const fName = m.folderId ? folderMap.get(m.folderId) : 'عام';
      txt += `  ${idx + 1}. ${m.title} — (${fName || 'عام'} • ${countWordsQuick(m)} كلمة)\n`;
    });
    txt += `\n========================================================\n\n`;
  }

  const txtMap = new Map<string, Masala>();
  activeMasail.forEach((m) => txtMap.set(m.id, m));

  activeMasail.forEach((m, idx) => {
    const fName = m.folderId ? folderMap.get(m.folderId) || 'عام' : null;
    txt += `\n[ مسألة رقم ${idx + 1} ]: ${m.title}\n`;
    if (fName) {
      txt += `الباب: ${fName}\n`;
    }
    if (m.tags && m.tags.length > 0) {
      txt += `الوسوم: ${m.tags.map((t) => `#${t}`).join(' ')}\n`;
    }
    txt += `--------------------------------------------------------\n`;
    txt += masalaToPlainText(m, { folderName: fName, masailMap: txtMap });
    txt += `\n\n========================================================\n`;
  });

  return txt;
}

export function masalaToJson(masala: Masala, folderName?: string | null): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      exportedBy: 'جامع المسائل',
      version: '2.0',
      stats: {
        wordCount: countWordsQuick(masala),
        chaptersCount: extractChapters(masala.content).length,
      },
      folderName: folderName || null,
      masala,
    },
    null,
    2
  );
}

export function allMasailToCompendiumJson(
  masail: Masala[],
  folders: Folder[],
  settings: any
): string {
  const activeMasail = masail.filter((m) => !m.isDeleted && !m.isArchived);
  const folderMap = new Map<string, string>();
  folders.forEach((f) => folderMap.set(f.id, f.name));
  const folderBreakdown: Record<string, number> = {};
  const tagSummary: Record<string, number> = {};
  let totalWords = 0;

  activeMasail.forEach((m) => {
    totalWords += countWordsQuick(m);
    const fName = (m.folderId ? folderMap.get(m.folderId) : 'غير مصنفة') || 'غير مصنفة';
    folderBreakdown[fName] = (folderBreakdown[fName] || 0) + 1;
    (m.tags || []).forEach((t) => {
      tagSummary[t] = (tagSummary[t] || 0) + 1;
    });
  });

  const dump = {
    exportedAt: new Date().toISOString(),
    exportedBy: 'جامع المسائل',
    version: '2.0',
    stats: {
      totalMasail: masail.length,
      activeMasail: activeMasail.length,
      foldersCount: folders.length,
      totalWords,
      estimatedReadingMinutes: Math.max(1, Math.ceil(totalWords / 180)),
      folderBreakdown,
      tagSummary,
    },
    settings,
    folders,
    masail,
  };
  return JSON.stringify(dump, null, 2);
}

// Resilient file download with Blob + Data URI fallback
export function downloadFile(filename: string, content: string, mimeType: string): boolean {
  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    return true;
  } catch (err) {
    console.warn('Blob download failed, trying data URL fallback', err);
    try {
      const dataUrl = 'data:' + mimeType + ',' + encodeURIComponent(content);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return true;
    } catch (e2) {
      console.error('All download mechanisms failed', e2);
      return false;
    }
  }
}

// Print / Save as PDF via persistent offscreen A4 iframe (never destroys the iframe while Chromium's Print/PDF dialog is open)
export function printHtmlViaIframe(html: string, suggestedPdfTitle?: string) {
  try {
    const existing = document.getElementById('aljami-print-frame') as HTMLIFrameElement | null;
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'aljami-print-frame';
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = '794px';
    iframe.style.height = '1123px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const prevTitle = document.title;
    if (suggestedPdfTitle) {
      document.title = suggestedPdfTitle;
    }

    let hasPrinted = false;
    const triggerPrint = () => {
      if (hasPrinted) return;
      hasPrinted = true;
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (e) {
        console.warn('Print error', e);
      } finally {
        if (suggestedPdfTitle) {
          setTimeout(() => {
            document.title = prevTitle;
          }, 1200);
        }
      }
    };

    iframe.onload = () => {
      setTimeout(triggerPrint, 250);
    };

    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      // Fallback if onload already fired synchronously on about:blank write
      setTimeout(triggerPrint, 550);
    }
  } catch (err) {
    console.error('Print iframe error', err);
  }
}
