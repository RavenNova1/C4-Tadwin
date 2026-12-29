import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { Masala, Folder } from '../types';
import { getTodayIsoDate } from './dateChipHelpers';
import {
  masalaToPrintableHtml,
  allMasailToCompendiumHtml,
} from './exporter';
import {
  type PdfTheme,
  type PdfQuality,
  type PdfMarginPreset,
  type PdfNumeralStyle,
  type PdfPageSize,
  type PdfProgressInfo,
  type PdfExportOptions,
  DEFAULT_PDF_EXPORT_OPTIONS,
  loadPdfExportPrefs,
  savePdfExportPrefs,
} from './pdfPrefs';

export {
  type PdfTheme,
  type PdfQuality,
  type PdfMarginPreset,
  type PdfNumeralStyle,
  type PdfPageSize,
  type PdfProgressInfo,
  type PdfExportOptions,
  DEFAULT_PDF_EXPORT_OPTIONS,
  loadPdfExportPrefs,
  savePdfExportPrefs,
};

export function resolvePdfPageDimensions(pageSize?: PdfPageSize): {
  format: string | [number, number];
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  pxToMm: number;
} {
  if (pageSize === 'b5') {
    return {
      format: [176, 250],
      widthMm: 176,
      heightMm: 250,
      widthPx: 665,
      heightPx: 945,
      pxToMm: 176 / 665,
    };
  }
  if (pageSize === 'letter') {
    return {
      format: 'letter',
      widthMm: 215.9,
      heightMm: 279.4,
      widthPx: 816,
      heightPx: 1056,
      pxToMm: 215.9 / 816,
    };
  }
  return {
    format: 'a4',
    widthMm: 210,
    heightMm: 297,
    widthPx: 794,
    heightPx: 1123,
    pxToMm: 210 / 794,
  };
}

interface ThemePalette {
  paperBg: string;
  textMain: string;
  textSoft: string;
  textMuted: string;
  accent: string;
  accentBg: string;
  accentBorder: string;
  borderSoft: string;
  headerBg: string;
  quoteBg: string;
  verseBg: string;
  coverBg: string;
  coverBorder: string;
}

function getThemePalette(theme: PdfTheme): ThemePalette {
  switch (theme) {
    case 'parchment':
      return {
        paperBg: '#FBF7ED',
        textMain: '#292118',
        textSoft: '#574837',
        textMuted: '#786552',
        accent: '#854D0E',
        accentBg: '#FEF3C7',
        accentBorder: '#E7C982',
        borderSoft: '#DFD1B8',
        headerBg: '#F6EEDC',
        quoteBg: '#F6EEDC',
        verseBg: '#F5EBD5',
        coverBg: '#F7F0E1',
        coverBorder: '#92400E',
      };
    case 'academic':
      return {
        paperBg: '#FFFFFF',
        textMain: '#0F172A',
        textSoft: '#334155',
        textMuted: '#64748B',
        accent: '#065F46',
        accentBg: '#ECFDF5',
        accentBorder: '#A7F3D0',
        borderSoft: '#CBD5E1',
        headerBg: '#F8FAFC',
        quoteBg: '#F8FAFC',
        verseBg: '#F0FDF4',
        coverBg: '#ECFDF5',
        coverBorder: '#047857',
      };
    case 'classic':
    default:
      return {
        paperBg: '#FFFFFF',
        textMain: '#18181B',
        textSoft: '#475569',
        textMuted: '#64748B',
        accent: '#92400E',
        accentBg: '#FEF3C7',
        accentBorder: '#FDE68A',
        borderSoft: '#E2DFD7',
        headerBg: '#FFFDF9',
        quoteBg: '#FAF8F5',
        verseBg: '#FAF7F0',
        coverBg: '#FFFBEB',
        coverBorder: '#B45309',
      };
  }
}

function getMarginConfig(preset: PdfMarginPreset): { top: number; bottom: number; x: number } {
  switch (preset) {
    case 'compact':
      return { top: 34, bottom: 38, x: 38 };
    case 'wide':
      return { top: 56, bottom: 62, x: 64 };
    case 'balanced':
    default:
      return { top: 44, bottom: 50, x: 50 };
  }
}

function getCanvasScale(quality: PdfQuality): number {
  switch (quality) {
    case 'ultra':
      return 3;
    case 'standard':
      return 2;
    case 'high':
    default:
      return 2.5;
  }
}

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

function formatPageNumber(num: number, style: PdfNumeralStyle): string {
  const s = String(num);
  if (style !== 'arabic') return s;
  return s.replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)] || d);
}

function sanitizePdfFilename(raw: string): string {
  const cleaned = (raw || 'جامع_المسائل')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .trim()
    .slice(0, 70);
  return cleaned || 'جامع_المسائل';
}

function triggerPdfBlobDownload(blob: Blob, filename: string): boolean {
  const finalName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = finalName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 3000);
    return true;
  } catch (err) {
    console.error('Failed to trigger PDF blob download:', err);
    return false;
  }
}

function isHeadingOrHeaderEl(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return true;
  if (el.classList.contains('masala-entry-header')) return true;
  if (el.classList.contains('sub-paper-deck-head')) return true;
  if (el.classList.contains('sub-paper-item-head')) return true;
  if (el.getAttribute('data-keep-with-next') === 'true') return true;
  return false;
}

function isVisuallyEmptyBlock(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (['img', 'hr', 'svg', 'table', 'iframe', 'video', 'audio'].includes(tag)) return false;
  if (el.querySelector('img, hr, svg, table, iframe, video, audio')) return false;
  const text = (el.textContent || '').replace(/[\u00A0\u200B\s]+/g, '');
  return text.length === 0;
}

/**
 * Splits a multi-row <table> cleanly into page-sized table fragments,
 * preserving <thead> on every continuation fragment.
 */
function splitTallTableIntoChunks(
  table: HTMLTableElement,
  doc: Document,
  maxChunkHeight: number,
  forcePageBreakFirst: boolean
): HTMLElement[] {
  const thead = table.querySelector('thead');
  const tbody = table.querySelector('tbody');
  const rows = Array.from(
    tbody ? tbody.querySelectorAll(':scope > tr') : table.querySelectorAll(':scope > tr')
  ) as HTMLTableRowElement[];

  if (rows.length <= 2) {
    if (forcePageBreakFirst) table.setAttribute('data-page-break-before', 'true');
    return [table];
  }

  const headHeight = thead ? thead.offsetHeight || 38 : 0;
  const safeLimit = Math.max(220, maxChunkHeight - 24);
  const chunks: HTMLElement[] = [];

  let currentRows: HTMLTableRowElement[] = [];
  let accHeight = headHeight;

  const flushChunk = () => {
    if (currentRows.length === 0) return;
    const clonedTable = table.cloneNode(false) as HTMLTableElement;
    clonedTable.style.marginTop = chunks.length === 0 ? table.style.marginTop || '10px' : '4px';
    clonedTable.style.marginBottom = '10px';
    clonedTable.style.width = '100%';
    if (thead) {
      clonedTable.appendChild(thead.cloneNode(true));
    }
    const newTbody = doc.createElement('tbody');
    currentRows.forEach((r) => newTbody.appendChild(r.cloneNode(true)));
    clonedTable.appendChild(newTbody);
    if (chunks.length === 0 && forcePageBreakFirst) {
      clonedTable.setAttribute('data-page-break-before', 'true');
    }
    chunks.push(clonedTable);
    currentRows = [];
    accHeight = headHeight;
  };

  rows.forEach((row) => {
    const rh = Math.max(28, row.offsetHeight || 34);
    if (accHeight + rh > safeLimit && currentRows.length > 0) {
      flushChunk();
    }
    currentRows.push(row);
    accHeight += rh;
  });
  flushChunk();

  return chunks.length > 0 ? chunks : [table];
}

/**
 * Splits a tall <ul>/<ol> across page boundaries cleanly while preserving numbering for <ol>.
 */
function splitTallListIntoChunks(
  listEl: HTMLElement,
  doc: Document,
  maxChunkHeight: number,
  forcePageBreakFirst: boolean
): HTMLElement[] {
  const items = Array.from(listEl.children).filter(
    (c) => c.tagName.toLowerCase() === 'li'
  ) as HTMLElement[];
  if (items.length <= 2) {
    if (forcePageBreakFirst) listEl.setAttribute('data-page-break-before', 'true');
    return [listEl];
  }

  const isOrdered = listEl.tagName.toLowerCase() === 'ol';
  const baseStart = isOrdered ? Number(listEl.getAttribute('start') || '1') || 1 : 1;
  const safeLimit = Math.max(200, maxChunkHeight - 20);
  const chunks: HTMLElement[] = [];

  let currentItems: HTMLElement[] = [];
  let accHeight = 0;
  let runningIdx = baseStart;
  let chunkStartIdx = baseStart;

  const flush = () => {
    if (currentItems.length === 0) return;
    const cloneList = listEl.cloneNode(false) as HTMLElement;
    if (isOrdered) cloneList.setAttribute('start', String(chunkStartIdx));
    currentItems.forEach((li) => cloneList.appendChild(li.cloneNode(true)));
    if (chunks.length === 0 && forcePageBreakFirst) {
      cloneList.setAttribute('data-page-break-before', 'true');
    }
    chunks.push(cloneList);
    currentItems = [];
    accHeight = 0;
    chunkStartIdx = runningIdx;
  };

  items.forEach((li) => {
    const lh = Math.max(24, li.offsetHeight || 28);
    if (accHeight + lh > safeLimit && currentItems.length > 0) {
      flush();
    }
    currentItems.push(li);
    accHeight += lh;
    runningIdx += 1;
  });
  flush();

  return chunks.length > 0 ? chunks : [listEl];
}

/**
 * Unpacks tall composite elements cleanly into sequential atomic DOM blocks
 * so no block overflows a single A4 sheet or gets sliced mid-line.
 */
function collectAtomicPrintBlocks(
  rootContainer: HTMLElement,
  doc: Document,
  maxPageBodyHeight: number,
  palette: ThemePalette,
  opts: Required<Omit<PdfExportOptions, 'onProgress'>>
): HTMLElement[] {
  const result: HTMLElement[] = [];
  let seenFirstMasala = false;

  function processElement(el: HTMLElement, forcePageBreakBefore = false) {
    const tag = el.tagName.toLowerCase();
    if (el.classList.contains('no-print') || tag === 'script' || tag === 'style') {
      return;
    }

    if (el.classList.contains('cover')) {
      if (!opts.includeCoverPage) return;
      el.setAttribute('data-is-cover', 'true');
      el.style.border = `2px solid ${palette.coverBorder}`;
      el.style.outline = `1px solid ${palette.accentBorder}`;
      el.style.outlineOffset = '-8px';
      el.style.background = palette.coverBg;
      el.style.borderRadius = '12px';
      el.style.padding = '48px 34px';
      el.style.margin = '28px 0';
      el.style.minHeight = `${Math.round(maxPageBodyHeight * 0.78)}px`;
      el.style.display = 'flex';
      el.style.flexDirection = 'column';
      el.style.justifyContent = 'center';
      el.style.alignItems = 'center';
      el.style.textAlign = 'center';
      result.push(el);
      return;
    }

    const rectHeight = el.offsetHeight || el.getBoundingClientRect().height;

    // 1. Always unwrap structural wrappers (including interactive template shells)
    if (
      el.classList.contains('paper-sheet') ||
      el.classList.contains('content') ||
      el.classList.contains('container') ||
      el.classList.contains('masail-compendium') ||
      el.classList.contains('body') ||
      el.classList.contains('masala-body') ||
      el.classList.contains('table-scroll-wrap')
    ) {
      const children = Array.from(el.children) as HTMLElement[];
      children.forEach((child, idx) => {
        processElement(child, forcePageBreakBefore && idx === 0);
      });
      return;
    }

    if (el.classList.contains('masala-entry')) {
      const shouldBreak = seenFirstMasala && opts.startMasailOnNewPage;
      seenFirstMasala = true;
      const children = Array.from(el.children) as HTMLElement[];
      children.forEach((child, idx) => {
        processElement(child, idx === 0 ? shouldBreak || forcePageBreakBefore : false);
      });
      return;
    }

    // 2. <details> toggle block -> unpack header + non-empty child blocks cleanly
    // whenever it's tall enough to cause awkward page gaps or clipping.
    if (tag === 'details' && rectHeight > maxPageBodyHeight * 0.28) {
      const summary = el.querySelector(':scope > summary') as HTMLElement | null;
      const bodyDiv = el.querySelector(':scope > div') as HTMLElement | null;

      if (summary) {
        const headerCard = doc.createElement('div');
        headerCard.setAttribute('data-keep-with-next', 'true');
        headerCard.style.cssText = `margin: 8px 0 3px; padding: 3px 4px; font-weight: 700; color: ${palette.textMain}; display: flex; align-items: baseline; gap: 7px; direction: rtl;`;
        headerCard.innerHTML = summary.innerHTML;
        if (forcePageBreakBefore) headerCard.setAttribute('data-page-break-before', 'true');
        result.push(headerCard);
      }

      if (bodyDiv) {
        const innerChildren = Array.from(bodyDiv.children) as HTMLElement[];
        if (innerChildren.length > 0) {
          innerChildren.forEach((child) => {
            if (isVisuallyEmptyBlock(child)) return;
            const childTag = child.tagName.toLowerCase();
            if (childTag === 'details' || child.classList.contains('sub-paper-deck-export')) {
              processElement(child, false);
              return;
            }
            const wrapped = doc.createElement('div');
            wrapped.style.cssText = `margin: 0 9px 0 0; padding: 2px 13px 2px 0; border-right: 1.5px solid ${palette.borderSoft}; direction: rtl;`;
            const cloned = child.cloneNode(true) as HTMLElement;
            cloned.style.marginTop = '2px';
            cloned.style.marginBottom = '4px';
            wrapped.appendChild(cloned);
            result.push(wrapped);
          });
        } else if (!isVisuallyEmptyBlock(bodyDiv)) {
          const wrapped = doc.createElement('div');
          wrapped.style.cssText = `margin: 0 9px 0 0; padding: 2px 13px 2px 0; border-right: 1.5px solid ${palette.borderSoft}; direction: rtl;`;
          wrapped.innerHTML = bodyDiv.innerHTML;
          result.push(wrapped);
        }
      }
      return;
    }

    // 2.25. Sub-Paper Deck -> ALWAYS unpack so individual cards flow cleanly across pages with zero slicing!
    if (el.classList.contains('sub-paper-deck-export')) {
      const children = Array.from(el.children) as HTMLElement[];
      children.forEach((child, idx) => {
        if (isVisuallyEmptyBlock(child)) return;
        processElement(child, forcePageBreakBefore && idx === 0);
      });
      return;
    }

    // 2.3. Individual Sub-Paper card -> keep together when it fits, or unpack cleanly if very tall!
    if (el.classList.contains('sub-paper-item-export')) {
      if (isVisuallyEmptyBlock(el)) return;
      if (rectHeight > maxPageBodyHeight * 0.72) {
        const accentColor = el.getAttribute('data-accent') || palette.accent;
        const head = el.querySelector(':scope > .sub-paper-item-head') as HTMLElement | null;
        const body = el.querySelector(':scope > .sub-paper-item-body') as HTMLElement | null;
        if (head) {
          const headClone = head.cloneNode(true) as HTMLElement;
          headClone.setAttribute('data-keep-with-next', 'true');
          headClone.style.cssText = `margin: 10px 0 0; padding: 8px 14px; background: #FFFDF8; border: 1px solid #E5D9C4; border-bottom: 1px dashed #EADFCB; border-right: 4px solid ${accentColor}; border-radius: 8px 8px 0 0; font-size: 0.95em; font-weight: 800; color: ${accentColor}; direction: rtl;`;
          if (forcePageBreakBefore) headClone.setAttribute('data-page-break-before', 'true');
          result.push(headClone);
        }
        if (body) {
          const bodyChildren = Array.from(body.children) as HTMLElement[];
          bodyChildren.forEach((child) => {
            if (isVisuallyEmptyBlock(child)) return;
            const childWrap = doc.createElement('div');
            childWrap.style.cssText = `margin: 0; padding: 5px 14px; background: #FFFDF8; border-right: 4px solid ${accentColor}; border-left: 1px solid #E5D9C4; direction: rtl;`;
            const cloned = child.cloneNode(true) as HTMLElement;
            cloned.style.marginTop = '2px';
            cloned.style.marginBottom = '4px';
            childWrap.appendChild(cloned);
            result.push(childWrap);
          });
        }
        return;
      }
      if (forcePageBreakBefore) el.setAttribute('data-page-break-before', 'true');
      result.push(el);
      return;
    }

    // 2.5. Tall media card with timestamp comments -> keep header together and unpack each comment card cleanly
    if (el.classList.contains('media-card-export') && rectHeight > maxPageBodyHeight * 0.65) {
      const commentsBox = el.querySelector(':scope > .media-comments-export') as HTMLElement | null;
      if (commentsBox) {
        const cardHead = el.cloneNode(true) as HTMLElement;
        cardHead.querySelector(':scope > .media-comments-export')?.remove();
        cardHead.setAttribute('data-keep-with-next', 'true');
        if (forcePageBreakBefore) cardHead.setAttribute('data-page-break-before', 'true');
        result.push(cardHead);
        const commentItems = Array.from(commentsBox.children) as HTMLElement[];
        commentItems.forEach((ci) => {
          ci.style.marginRight = '10px';
          result.push(ci);
        });
        return;
      }
    }

    // 3. Tall TOC / Roadmap / Footnotes sections -> unpack per entry
    if (
      (el.classList.contains('chapters-roadmap-box') ||
        el.classList.contains('toc') ||
        el.classList.contains('footnotes-section')) &&
      rectHeight > maxPageBodyHeight * 0.72
    ) {
      const boxStyles = el.classList.contains('chapters-roadmap-box')
        ? `background: ${palette.headerBg}; border: 1px solid ${palette.accentBorder}; border-radius: 8px; padding: 10px 14px; margin: 4px 0;`
        : el.classList.contains('toc')
          ? `background: ${palette.headerBg}; border: 1px solid ${palette.borderSoft}; border-radius: 6px; padding: 8px 14px; margin: 3px 0;`
          : `border-top: 1px solid ${palette.borderSoft}; padding: 8px 0; margin: 4px 0;`;

      const heading = el.querySelector(':scope > h2, :scope > h3, :scope > .toc-title') as HTMLElement | null;
      if (heading) {
        const titleCard = doc.createElement('div');
        titleCard.setAttribute('data-keep-with-next', 'true');
        titleCard.style.cssText = `${boxStyles} font-weight: bold; color: ${palette.accent};`;
        titleCard.innerHTML = heading.innerHTML;
        if (forcePageBreakBefore) titleCard.setAttribute('data-page-break-before', 'true');
        result.push(titleCard);
      }

      const listContainer = el.querySelector(':scope > ul, :scope > ol');
      const items = listContainer
        ? (Array.from(listContainer.children) as HTMLElement[])
        : (Array.from(el.children).filter((c) => c !== heading) as HTMLElement[]);

      items.forEach((item, idx) => {
        const rowCard = doc.createElement('div');
        rowCard.style.cssText = `padding: 6px 14px; margin: 3px 0; background: ${palette.paperBg}; border-bottom: 1px dashed ${palette.borderSoft}; border-radius: 4px; direction: rtl;`;
        if (el.id && idx === 0 && !heading) rowCard.id = el.id;
        rowCard.innerHTML = item.outerHTML;
        result.push(rowCard);
      });
      return;
    }

    // 4. Tall <table> -> split across sheets while repeating <thead>
    if (tag === 'table' && rectHeight > maxPageBodyHeight * 0.68) {
      const tableChunks = splitTallTableIntoChunks(
        el as HTMLTableElement,
        doc,
        maxPageBodyHeight,
        forcePageBreakBefore
      );
      tableChunks.forEach((chunk) => result.push(chunk));
      return;
    }

    // 5. Tall <ul> / <ol> -> split across sheets cleanly
    if ((tag === 'ul' || tag === 'ol') && rectHeight > maxPageBodyHeight * 0.68) {
      const listChunks = splitTallListIntoChunks(
        el,
        doc,
        maxPageBodyHeight,
        forcePageBreakBefore
      );
      listChunks.forEach((chunk) => result.push(chunk));
      return;
    }

    // 6. Very tall generic container -> unpack children recursively
    if (
      rectHeight > maxPageBodyHeight * 0.85 &&
      !['blockquote', 'pre'].includes(tag) &&
      !el.classList.contains('scholarly-quote-export') &&
      el.children.length > 1
    ) {
      const children = Array.from(el.children) as HTMLElement[];
      children.forEach((child, idx) => {
        processElement(child, forcePageBreakBefore && idx === 0);
      });
      return;
    }

    // 7. Oversized single text block -> split into paragraphs cleanly
    if (
      rectHeight > maxPageBodyHeight * 0.92 &&
      ['p', 'blockquote', 'div'].includes(tag)
    ) {
      const rawText = el.innerText || el.textContent || '';
      const rawHtml = el.innerHTML || '';
      const brChunks = rawHtml
        .split(/<br\s*\/?>\s*<br\s*\/?>/i)
        .map((s) => s.trim())
        .filter(Boolean);
      const chunks =
        brChunks.length > 1
          ? brChunks
          : (rawText.match(/.{1,1100}(?:\s+|$)/g) || [rawText]).map((s) => s.trim()).filter(Boolean);

      if (chunks.length > 1) {
        const inlineStyle = el.getAttribute('style') || '';
        const className = el.className || '';
        chunks.forEach((chunkHtml, idx) => {
          const piece = doc.createElement(tag === 'blockquote' ? 'blockquote' : 'div');
          if (className) piece.className = className;
          piece.setAttribute('style', `${inlineStyle}; margin: 4px 0; direction: rtl;`);
          if (idx === 0 && el.id) piece.id = el.id;
          if (brChunks.length > 1) {
            piece.innerHTML = chunkHtml;
          } else {
            piece.textContent = chunkHtml;
          }
          if (idx === 0 && forcePageBreakBefore) {
            piece.setAttribute('data-page-break-before', 'true');
          }
          result.push(piece);
        });
        return;
      }
    }

    if (forcePageBreakBefore) {
      el.setAttribute('data-page-break-before', 'true');
    }
    result.push(el);
  }

  Array.from(rootContainer.children).forEach((child) => {
    processElement(child as HTMLElement, false);
  });

  return result;
}

/**
 * Generates and downloads an A4 multi-page PDF directly from print-ready HTML
 * without triggering any browser print dialog.
 */
export async function exportHtmlToPdf(
  html: string,
  filename: string,
  docTitle = 'جامع المسائل',
  options?: PdfExportOptions
): Promise<boolean> {
  const opts: Required<Omit<PdfExportOptions, 'onProgress'>> = {
    ...loadPdfExportPrefs(),
    ...DEFAULT_PDF_EXPORT_OPTIONS,
    ...(options || {}),
  };
  const onProgress = options?.onProgress;
  const safeName = sanitizePdfFilename(filename);
  const palette = getThemePalette(opts.theme);
  const marginCfg = getMarginConfig(opts.margins);
  const canvasScale = getCanvasScale(opts.quality);
  const pageDim = resolvePdfPageDimensions(opts.pageSize);
  const headerFooterReserve = opts.includeHeaderFooter ? 74 : 12;
  const maxPageBodyHeight =
    pageDim.heightPx - marginCfg.top - marginCfg.bottom - headerFooterReserve;

  onProgress?.({
    phase: 'layout',
    current: 0,
    total: 1,
    message: 'جاري تهيئة الصفحات وتوزيع الفقرات...',
  });

  // Critical fix for html2canvas + Tailwind Preflight img{display:block}:
  if (typeof document !== 'undefined' && !document.getElementById('aljami-html2canvas-metrics-fix')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'aljami-html2canvas-metrics-fix';
    styleEl.textContent = `
      body > div > img[width="1"][height="1"],
      img[width="1"][height="1"] {
        display: inline !important;
        vertical-align: baseline !important;
      }
    `;
    document.head.appendChild(styleEl);
  }

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-12000px';
  iframe.style.top = '0';
  iframe.style.width = `${pageDim.widthPx}px`;
  iframe.style.height = `${pageDim.heightPx}px`;
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentWindow?.document;
    if (!doc) {
      throw new Error('Could not initialize offscreen PDF layout document');
    }

    doc.open();
    doc.write(html);
    doc.close();

    // Strip all interactive reader chrome and scripts cleanly
    doc.documentElement.removeAttribute('data-reader-theme');
    doc
      .querySelectorAll(
        '.no-print, script, .reader-toolbar, .reader-sidebar, .reader-folder-filters, .block-copy-btn, #aljami-progress, #reader-fn-popover, #reader-lightbox'
      )
      .forEach((n) => n.remove());

    // Ensure all <details> toggles are open so full scholarly notes appear in PDF
    doc.querySelectorAll('details').forEach((d) => d.setAttribute('open', 'true'));

    // Replace interactive HTML checkboxes with static visual symbols so html2canvas renders crisply
    doc.querySelectorAll('.export-task-item input[type="checkbox"]').forEach((cb) => {
      const input = cb as HTMLInputElement;
      const box = doc.createElement('span');
      const isChecked = input.checked || input.hasAttribute('checked');
      box.textContent = isChecked ? '☑' : '☐';
      box.style.cssText = `display: inline-block; margin-left: 6px; font-size: 1.05em; color: ${isChecked ? palette.accent : palette.textMuted}; font-weight: bold; vertical-align: middle;`;
      input.replaceWith(box);
    });

    // Inject PDF theme override stylesheet inside iframe
    const pdfStyle = doc.createElement('style');
    pdfStyle.textContent = `
      :root, html, body {
        color-scheme: light !important;
        --bg-app: ${palette.paperBg} !important;
        --bg-paper: ${palette.paperBg} !important;
        --bg-card: ${palette.headerBg} !important;
        --bg-muted: ${palette.headerBg} !important;
        --text-main: ${palette.textMain} !important;
        --text-soft: ${palette.textSoft} !important;
        --text-muted: ${palette.textMuted} !important;
        --border-soft: ${palette.borderSoft} !important;
        --accent: ${palette.accent} !important;
        --accent-gold: ${palette.accent} !important;
        --accent-bg: ${palette.accentBg} !important;
        --accent-border: ${palette.accentBorder} !important;
        --quote-bg: ${palette.quoteBg} !important;
        --verse-bg: ${palette.verseBg} !important;
        --link-color: ${palette.accent} !important;
        --reader-font-size: ${opts.fontSizePt}pt !important;
        font-size: ${opts.fontSizePt}pt !important;
      }
      body { background: ${palette.paperBg} !important; color: ${palette.textMain} !important; }
      .reader-layout { display: block !important; max-width: 100% !important; padding: 0 !important; margin: 0 !important; }
      .paper-sheet { box-shadow: none !important; border: none !important; padding: 0 !important; margin: 0 !important; background: transparent !important; max-width: 100% !important; }
      .table-scroll-wrap { overflow: visible !important; }
      .pdf-toc-entry { display: flex !important; align-items: baseline !important; justify-content: space-between !important; gap: 8px !important; }
      .pdf-toc-dots { flex: 1; border-bottom: 1px dotted ${palette.borderSoft}; margin: 0 6px; min-width: 18px; }
      .pdf-toc-pg { font-size: 9.5pt; font-weight: 700; color: ${palette.accent}; white-space: nowrap; }
    `;
    doc.head.appendChild(pdfStyle);

    // Wait for fonts and images to settle
    await Promise.race([
      (async () => {
        if ((doc as any).fonts?.ready) {
          await (doc as any).fonts.ready;
        }
        const imgs = Array.from(doc.querySelectorAll('img'));
        await Promise.all(
          imgs.map(
            (img) =>
              new Promise<void>((resolve) => {
                if (img.complete) return resolve();
                img.onload = () => resolve();
                img.onerror = () => resolve();
              })
          )
        );
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, 1400)),
    ]);

    await new Promise((r) => setTimeout(r, 80));

    // Locate main content root (interactive paper-sheet wraps header/cover + stats + body)
    const contentRoot =
      (doc.querySelector('article.paper-sheet') as HTMLElement) ||
      (doc.querySelector('.content') as HTMLElement) ||
      (doc.querySelector('.container') as HTMLElement) ||
      doc.body;

    const innerWidth = pageDim.widthPx - marginCfg.x * 2;
    doc.body.style.margin = '0';
    doc.body.style.padding = '0';
    doc.body.style.width = `${pageDim.widthPx}px`;
    doc.body.style.background = palette.paperBg;
    contentRoot.style.maxWidth = `${innerWidth}px`;
    contentRoot.style.width = `${innerWidth}px`;
    contentRoot.style.margin = '0 auto';
    contentRoot.style.padding = '0';

    const atomicBlocks = collectAtomicPrintBlocks(
      contentRoot,
      doc,
      maxPageBodyHeight,
      palette,
      opts
    );

    const pagesStage = doc.createElement('div');
    pagesStage.id = 'aljami-pdf-pages-stage';
    pagesStage.style.cssText = `width: ${pageDim.widthPx}px; margin: 0; padding: 0; background: ${palette.paperBg}; direction: rtl;`;
    doc.body.innerHTML = '';
    doc.body.appendChild(pagesStage);

    const cleanDocTitle = (docTitle || 'جامع المسائل').trim();
    const formattedHeaderTitle =
      cleanDocTitle.length > 42 ? `${cleanDocTitle.slice(0, 42).trim()}…` : cleanDocTitle;

    interface SheetRecord {
      pageEl: HTMLElement;
      bodyEl: HTMLElement;
      topBarEl: HTMLElement;
      footerBarEl: HTMLElement;
      footerPageNumEl: HTMLElement;
      isCover: boolean;
    }

    const createBlankA4Page = (isCover = false): SheetRecord => {
      const pageEl = doc.createElement('div');
      pageEl.className = 'pdf-a4-sheet';
      pageEl.style.cssText = [
        `width: ${pageDim.widthPx}px`,
        `height: ${pageDim.heightPx}px`,
        `padding: ${marginCfg.top}px ${marginCfg.x}px ${marginCfg.bottom}px ${marginCfg.x}px`,
        'box-sizing: border-box',
        `background: ${palette.paperBg}`,
        `color: ${palette.textMain}`,
        'position: relative',
        'overflow: hidden',
        'display: flex',
        'flex-direction: column',
        'justify-content: space-between',
        'direction: rtl',
      ].join(';');

      const showChrome = opts.includeHeaderFooter && !isCover;

      const topBarEl = doc.createElement('div');
      topBarEl.style.cssText = showChrome
        ? `display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid ${palette.borderSoft}; padding-bottom: 7px; margin-bottom: 12px; font-size: 9pt; color: ${palette.accent}; font-weight: bold; flex-shrink: 0; direction: rtl;`
        : 'display: none;';
      const rightTitle = doc.createElement('span');
      rightTitle.style.cssText = 'line-height: 1.4; padding: 0 2px;';
      rightTitle.textContent = 'جامع المسائل — الخزانة العلمية والتوثيق المنهجي';
      const leftTitle = doc.createElement('span');
      leftTitle.style.cssText = `color: ${palette.textMuted}; font-weight: normal; line-height: 1.4; padding: 0 4px; direction: rtl; white-space: nowrap;`;
      leftTitle.textContent = formattedHeaderTitle;
      topBarEl.appendChild(rightTitle);
      topBarEl.appendChild(leftTitle);

      const bodyEl = doc.createElement('div');
      bodyEl.style.cssText = 'flex: 1; min-height: 0; overflow: hidden; padding: 0 3px; direction: rtl;';

      const footerBarEl = doc.createElement('div');
      footerBarEl.style.cssText = showChrome
        ? `display: flex; align-items: center; justify-content: center; border-top: 1px solid ${palette.borderSoft}; padding-top: 8px; margin-top: 10px; font-size: 9.5pt; color: ${palette.textMuted}; flex-shrink: 0;`
        : 'display: none;';
      const footerPageNumEl = doc.createElement('span');
      footerBarEl.appendChild(footerPageNumEl);

      pageEl.appendChild(topBarEl);
      pageEl.appendChild(bodyEl);
      pageEl.appendChild(footerBarEl);
      pagesStage.appendChild(pageEl);

      return { pageEl, bodyEl, topBarEl, footerBarEl, footerPageNumEl, isCover };
    };

    const pages: SheetRecord[] = [];
    let currentPage = createBlankA4Page(false);
    pages.push(currentPage);

    for (let bIdx = 0; bIdx < atomicBlocks.length; bIdx++) {
      const block = atomicBlocks[bIdx];
      const isCoverBlock = block.getAttribute('data-is-cover') === 'true';
      const wantsBreak =
        block.getAttribute('data-page-break-before') === 'true' ||
        (currentPage.isCover && currentPage.bodyEl.children.length > 0);

      if ((wantsBreak || isCoverBlock) && currentPage.bodyEl.children.length > 0) {
        currentPage = createBlankA4Page(isCoverBlock);
        pages.push(currentPage);
      } else if (isCoverBlock && currentPage.bodyEl.children.length === 0) {
        currentPage.isCover = true;
        currentPage.topBarEl.style.display = 'none';
        currentPage.footerBarEl.style.display = 'none';
      }

      if (isVisuallyEmptyBlock(block)) {
        // Avoid pushing empty paragraphs/spacers to the top of a new page or stacking empty gaps
        if (currentPage.bodyEl.children.length === 0) continue;
        const prev = currentPage.bodyEl.lastElementChild as HTMLElement | null;
        if (prev && isVisuallyEmptyBlock(prev)) continue;
      }

      currentPage.bodyEl.appendChild(block);

      // CRITICAL: Measure ACTUAL rendered DOM overflow (includes all margins, borders,
      // padding, line-heights, and Amiri font metrics) so nothing is EVER clipped mid-line!
      const availH = currentPage.bodyEl.clientHeight || maxPageBodyHeight;
      const usedH = currentPage.bodyEl.scrollHeight;
      const overflows = usedH > availH + 1;
      const remainingAfter = availH - usedH;

      // Heading / card-header keep-with-next protection
      const shouldPushHeadingToNextPage =
        isHeadingOrHeaderEl(block) &&
        remainingAfter < 110 &&
        currentPage.bodyEl.children.length > 1;

      if ((overflows || shouldPushHeadingToNextPage) && currentPage.bodyEl.children.length > 1) {
        currentPage.bodyEl.removeChild(block);
        // Pull any stranded keep-with-next header (heading / card head / toggle summary)
        // along with its first body block so headers never stay orphaned at page bottom.
        const trailingKeepHeader =
          currentPage.bodyEl.children.length > 1
            ? (currentPage.bodyEl.lastElementChild as HTMLElement | null)
            : null;
        const pullHeader =
          trailingKeepHeader &&
          !isCoverBlock &&
          isHeadingOrHeaderEl(trailingKeepHeader) &&
          !isHeadingOrHeaderEl(block);
        if (pullHeader && trailingKeepHeader) {
          currentPage.bodyEl.removeChild(trailingKeepHeader);
        }

        currentPage = createBlankA4Page(isCoverBlock);
        pages.push(currentPage);
        if (pullHeader && trailingKeepHeader) {
          currentPage.bodyEl.appendChild(trailingKeepHeader);
        }
        if (!isVisuallyEmptyBlock(block)) {
          currentPage.bodyEl.appendChild(block);
        }
      }

      // If this was a full cover block, force next content block onto a new page
      if (isCoverBlock && bIdx + 1 < atomicBlocks.length) {
        atomicBlocks[bIdx + 1].setAttribute('data-page-break-before', 'true');
      }
    }

    const totalPages = pages.length;
    const idToPageNum = new Map<string, number>();

    // Record exact 1-based page numbers for every anchored ID
    pages.forEach((p, idx) => {
      const pageNum = idx + 1;
      if (!p.isCover && opts.includeHeaderFooter) {
        p.footerPageNumEl.textContent = `صفحة ${formatPageNumber(pageNum, opts.numerals)} من ${formatPageNumber(totalPages, opts.numerals)}`;
      }
      p.bodyEl.querySelectorAll('[id]').forEach((el) => {
        if (el.id && !idToPageNum.has(el.id)) {
          idToPageNum.set(el.id, pageNum);
        }
      });
    });

    // Inject live dotted page numbers next to TOC / Roadmap internal links BEFORE rendering canvases
    pages.forEach((p) => {
      p.bodyEl
        .querySelectorAll('.toc a[href^="#"], .chapters-roadmap-box a[href^="#"]')
        .forEach((anchor) => {
          const href = anchor.getAttribute('href') || '';
          const targetId = href.replace(/^#/, '');
          const targetPage = idToPageNum.get(targetId);
          if (!targetPage) return;

          const parentLi = anchor.closest('li, div');
          if (parentLi && !parentLi.querySelector('.pdf-toc-pg')) {
            const labelHtml = anchor.innerHTML;
            anchor.innerHTML = '';
            anchor.classList.add('pdf-toc-entry');
            (anchor as HTMLElement).style.display = 'flex';
            (anchor as HTMLElement).style.alignItems = 'baseline';
            (anchor as HTMLElement).style.justifyContent = 'space-between';

            const labelSpan = doc.createElement('span');
            labelSpan.innerHTML = labelHtml;
            const dotsSpan = doc.createElement('span');
            dotsSpan.className = 'pdf-toc-dots';
            const pgSpan = doc.createElement('span');
            pgSpan.className = 'pdf-toc-pg';
            pgSpan.textContent = `ص ${formatPageNumber(targetPage, opts.numerals)}`;

            anchor.appendChild(labelSpan);
            anchor.appendChild(dotsSpan);
            anchor.appendChild(pgSpan);
          }
        });
    });

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: pageDim.format,
      compress: true,
    });

    pdf.setProperties({
      title: cleanDocTitle,
      creator: 'جامع المسائل',
      subject: 'إصدار توثيقي منسّق من جامع المسائل وحافظ الصحابة',
    });

    // Collect outline bookmarks (added safely if jsPDF outline API is present)
    const outlineBookmarks: Array<{ title: string; pageNumber: number }> = [];
    const seenBookmarkTitles = new Set<string>();
    pages.forEach((p, idx) => {
      p.bodyEl.querySelectorAll('h1, h2, .masala-entry-title').forEach((hd) => {
        const titleText = (hd.textContent || '').replace(/\s+/g, ' ').trim();
        if (titleText && !seenBookmarkTitles.has(titleText)) {
          seenBookmarkTitles.add(titleText);
          outlineBookmarks.push({ title: titleText.slice(0, 80), pageNumber: idx + 1 });
        }
      });
    });

    for (let i = 0; i < pages.length; i++) {
      onProgress?.({
        phase: 'render',
        current: i + 1,
        total: pages.length,
        message: `جاري تصدير صفحة ${i + 1} من ${pages.length}...`,
      });

      const sheet = pages[i].pageEl;
      const sheetRect = sheet.getBoundingClientRect();

      // Snapshot clickable link coordinates before html2canvas draw
      const clickableLinks: Array<{
        xMm: number;
        yMm: number;
        wMm: number;
        hMm: number;
        targetPage?: number;
        url?: string;
      }> = [];

      sheet.querySelectorAll('a[href]').forEach((a) => {
        const href = (a.getAttribute('href') || '').trim();
        if (!href || href.startsWith('javascript:')) return;
        const rect = a.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return;
        const xMm = (rect.left - sheetRect.left) * pageDim.pxToMm;
        const yMm = (rect.top - sheetRect.top) * pageDim.pxToMm;
        const wMm = rect.width * pageDim.pxToMm;
        const hMm = rect.height * pageDim.pxToMm;

        if (href.startsWith('#')) {
          const targetPage = idToPageNum.get(href.slice(1));
          if (targetPage) {
            clickableLinks.push({ xMm, yMm, wMm, hMm, targetPage });
          }
        } else if (/^https?:\/\//i.test(href)) {
          clickableLinks.push({ xMm, yMm, wMm, hMm, url: href });
        }
      });

      const canvas = await html2canvas(sheet, {
        scale: canvasScale,
        useCORS: true,
        allowTaint: true,
        backgroundColor: palette.paperBg,
        width: pageDim.widthPx,
        height: pageDim.heightPx,
        windowWidth: pageDim.widthPx,
        windowHeight: pageDim.heightPx,
        logging: false,
      });

      const imgData = canvas.toDataURL('image/jpeg', opts.quality === 'ultra' ? 0.96 : 0.93);
      if (i > 0) {
        pdf.addPage(pageDim.format, 'portrait');
      }
      pdf.addImage(imgData, 'JPEG', 0, 0, pageDim.widthMm, pageDim.heightMm, undefined, 'FAST');

      // Overlay clickable internal & external PDF link annotations
      clickableLinks.forEach((lnk) => {
        try {
          if (lnk.targetPage) {
            pdf.link(lnk.xMm, lnk.yMm, lnk.wMm, lnk.hMm, { pageNumber: lnk.targetPage });
          } else if (lnk.url) {
            pdf.link(lnk.xMm, lnk.yMm, lnk.wMm, lnk.hMm, { url: lnk.url });
          }
        } catch {
          // Non-fatal if any single link rect cannot be attached
        }
      });
    }

    onProgress?.({
      phase: 'finalize',
      current: pages.length,
      total: pages.length,
      message: 'جاري فهرسة الإشارات المرجعية وحفظ الملف...',
    });

    // Attach native PDF outline sidebar bookmarks
    try {
      const outline = (pdf as any).outline;
      if (outline && typeof outline.add === 'function' && outlineBookmarks.length > 0) {
        outlineBookmarks.forEach((bm) => {
          outline.add(null, bm.title, { pageNumber: bm.pageNumber });
        });
      }
    } catch {
      // Outline support varies safely
    }

    const pdfBlob = pdf.output('blob');
    return triggerPdfBlobDownload(pdfBlob, safeName);
  } catch (err) {
    console.error('Direct PDF generation error:', err);
    return false;
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}

/**
 * Directly generates and downloads a single Mas'ala as an A4 `.pdf` file.
 */
export async function exportMasalaToPdf(
  masala: Masala,
  fontFamily: string = 'Amiri',
  options?: PdfExportOptions & {
    includeToc?: boolean;
    includeFootnotes?: boolean;
    showBismillahHeader?: boolean;
    authorName?: string;
  }
): Promise<boolean> {
  const safeFilename = sanitizePdfFilename(masala.title || 'مسألة');
  const html = masalaToPrintableHtml(masala, fontFamily, {
    includeToc: options?.includeToc,
    includeFootnotes: options?.includeFootnotes,
    showBismillahHeader: options?.showBismillahHeader,
    authorName: options?.authorName,
  });
  return await exportHtmlToPdf(html, safeFilename, masala.title || 'جامع المسائل', {
    includeCoverPage: false,
    ...options,
  });
}

/**
 * Directly generates and downloads multiple Masā'il (or the entire compendium) as a `.pdf` file.
 */
export async function exportMultipleMasailToPdf(
  masail: Masala[],
  folders: Folder[],
  fontFamily: string = 'Amiri',
  customFilename?: string,
  options?: PdfExportOptions & {
    showBismillahHeader?: boolean;
    authorName?: string;
  }
): Promise<boolean> {
  const safeDate = getTodayIsoDate();
  const defaultName =
    masail.length === 1
      ? sanitizePdfFilename(masail[0].title || 'مسألة')
      : `جامع_المسائل_${masail.length}_مسألة_${safeDate}`;
  const filename = sanitizePdfFilename(customFilename || defaultName);

  if (masail.length === 1) {
    const singleHtml = masalaToPrintableHtml(masail[0], fontFamily, {
      showBismillahHeader: options?.showBismillahHeader,
      authorName: options?.authorName,
    });
    return await exportHtmlToPdf(singleHtml, filename, masail[0].title || 'جامع المسائل', {
      includeCoverPage: false,
      ...options,
    });
  }

  const compendiumHtml = allMasailToCompendiumHtml(masail, folders, fontFamily, {
    showBismillahHeader: options?.showBismillahHeader,
    authorName: options?.authorName,
  });
  return await exportHtmlToPdf(
    compendiumHtml,
    filename,
    `الموسوعة التوثيقية (${masail.length} مسألة)`,
    options
  );
}
