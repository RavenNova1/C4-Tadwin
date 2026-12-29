import {
  Document,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  BorderStyle,
  ShadingType,
  convertInchesToTwip,
  Packer,
  PageBreak,
  Bookmark,
  InternalHyperlink,
  Table,
  TableRow,
  TableCell,
  WidthType,
  Header,
  Footer,
  PageNumber,
  VerticalAlign,
} from 'docx';

type DocxBlockChild = Paragraph | Table;
import { Masala, Folder } from '../types';
import { getTodayIsoDate } from './dateChipHelpers';
import {
  ExportFootnote,
  ExportChapter,
  extractChapters,
  resolveToggleTitle,
} from './exporter';
import { extractToggleBodyNodes } from './toggleHelpers';
import { formatQuranVerseCitation } from './quranHelpers';
import { serializeProseMirrorNodeToText } from './editorHelpers';
import {
  canDescendTransclusion,
  makeTransclusionCycleKey,
  sliceSectionNodes,
} from './sectionTransclusionHelpers';
import {
  formatLocalMediaMetaText,
  getExportCommentInk,
  sortMediaCommentsForExport,
} from './exportMediaHelpers';
import { normalizeSubPaperItems } from './subPaperDeckHelpers';
import { getEdgeBookmarkContrast, normalizeEdgeBookmark } from './edgeBookmarkHelpers';
import {
  formatTimeRangeBadge,
  normalizeMediaTimestampNotes,
  parseCommentBlocks,
  parseInlineRichTokens,
} from './mediaCommentHelpers';
import { formatMediaTimestamp } from './timestampHelpers';

const DEFAULT_ARABIC_FONT = 'Amiri';

function normalizeColorHex(rawColor?: string, fallback = '111827'): string {
  if (!rawColor) return fallback;
  const cleaned = rawColor.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  return fallback;
}

function parseFontSizeToHalfPoints(rawSize?: string, defaultPt = 16): number {
  if (!rawSize) return defaultPt * 2;
  const num = parseFloat(String(rawSize));
  if (!Number.isFinite(num) || num <= 0) return defaultPt * 2;
  return Math.round(num * 2);
}

interface InlineRunOptions {
  fontFamily: string;
  defaultSizeHalfPt?: number;
  defaultColor?: string;
  forceBold?: boolean;
  forceItalic?: boolean;
  forceStrike?: boolean;
}

function extractInlineTextRuns(
  nodes: any[] | undefined,
  footnotesCollector: ExportFootnote[],
  opts: InlineRunOptions
): TextRun[] {
  if (!nodes || !Array.isArray(nodes) || nodes.length === 0) {
    return [];
  }

  const runs: TextRun[] = [];
  const baseSize = opts.defaultSizeHalfPt ?? 32; // 16pt
  const baseColor = opts.defaultColor ?? '111827';

  for (const node of nodes) {
    if (!node) continue;

    if (node.type === 'footnote') {
      const num = footnotesCollector.length + 1;
      const fnId = node.attrs?.id || `fn_${num}`;
      const note = node.attrs?.note || '';
      footnotesCollector.push({ id: fnId, number: num, note });
      runs.push(
        new TextRun({
          text: ` [${num}] `,
          font: opts.fontFamily,
          size: Math.max(20, baseSize - 6),
          bold: true,
          color: 'B45309',
          superScript: true,
          rightToLeft: true,
        })
      );
      continue;
    }

    if (node.type === 'linkMention') {
      const title = String(node.attrs?.title || node.attrs?.url || 'رابط');
      const url = String(node.attrs?.url || '');
      runs.push(
        new TextRun({
          text: url && url !== title ? ` 🔗 ${title} (${url}) ` : ` 🔗 ${title} `,
          font: opts.fontFamily,
          size: Math.max(22, baseSize - 2),
          bold: true,
          underline: {},
          color: '92400E',
          rightToLeft: true,
        })
      );
      continue;
    }

    if (node.type === 'masalaLink') {
      const title = String(node.attrs?.title || 'مسألة');
      runs.push(
        new TextRun({
          text: ` ${title} `,
          font: opts.fontFamily,
          size: baseSize,
          bold: true,
          underline: {},
          color: '0F766E',
          rightToLeft: true,
        })
      );
      continue;
    }

    if (node.type === 'mediaTimestamp') {
      const label = String(node.attrs?.label || '00:00');
      const mediaTitle = typeof node.attrs?.mediaTitle === 'string' ? node.attrs.mediaTitle.trim() : '';
      runs.push(
        new TextRun({
          text: mediaTitle ? ` [⏱ ${label} · ${mediaTitle}] ` : ` [⏱ ${label}] `,
          font: opts.fontFamily,
          size: Math.max(20, baseSize - 4),
          bold: true,
          color: '7A4416',
          shading: { fill: 'F5EBD6' },
          rightToLeft: false,
        })
      );
      continue;
    }

    if (node.type === 'dateChip') {
      const label = String(node.attrs?.label || node.attrs?.isoDate || '');
      runs.push(
        new TextRun({
          text: ` ${label} `,
          font: opts.fontFamily,
          size: Math.max(20, baseSize - 2),
          bold: true,
          color: '0F766E',
          rightToLeft: true,
        })
      );
      continue;
    }

    if (node.type === 'hardBreak') {
      runs.push(
        new TextRun({
          text: '',
          break: 1,
          font: opts.fontFamily,
          rightToLeft: true,
        })
      );
      continue;
    }

    if (typeof node.text === 'string') {
      let isBold = Boolean(opts.forceBold);
      let isSuperBold = false;
      let isItalic = Boolean(opts.forceItalic);
      let isStrike = Boolean(opts.forceStrike);
      let isUnderline = false;
      let isCode = false;
      let textColor = baseColor;
      let textSize = baseSize;
      let highlightFill: string | undefined;

      if (Array.isArray(node.marks)) {
        for (const mark of node.marks) {
          if (!mark) continue;
          if (mark.type === 'bold') isBold = true;
          if (mark.type === 'superBold') {
            isBold = true;
            isSuperBold = true;
          }
          if (mark.type === 'italic') isItalic = true;
          if (mark.type === 'strike') isStrike = true;
          if (mark.type === 'code') isCode = true;
          if (mark.type === 'underline' || mark.type === 'link') isUnderline = true;
          if (mark.type === 'link') textColor = '92400E';
          if (mark.type === 'highlight' && mark.attrs?.color) {
            highlightFill = normalizeColorHex(mark.attrs.color, 'F3E3BD');
          }
          if (mark.type === 'textStyle') {
            if (mark.attrs?.color) {
              textColor = normalizeColorHex(mark.attrs.color, textColor);
            }
            if (mark.attrs?.fontSize) {
              textSize = parseFontSizeToHalfPoints(mark.attrs.fontSize, baseSize / 2);
            }
          }
        }
      }

      const finalFill = highlightFill || (isCode ? 'F3ECE0' : isSuperBold ? 'FBF5E8' : undefined);
      runs.push(
        new TextRun({
          text: node.text,
          font: isCode ? 'Consolas' : opts.fontFamily,
          size: isCode ? Math.max(18, textSize - 4) : textSize,
          bold: isBold,
          italics: isItalic,
          strike: isStrike,
          underline: isUnderline ? {} : undefined,
          shading: finalFill ? { fill: finalFill } : undefined,
          color: isCode ? '7A4416' : textColor,
          rightToLeft: !isCode,
        })
      );
      continue;
    }

    if (Array.isArray(node.content)) {
      runs.push(...extractInlineTextRuns(node.content, footnotesCollector, opts));
    }
  }

  return runs;
}

interface DocxRenderState {
  footnotes: ExportFootnote[];
  chapterQueues: Map<string, string[]>;
  prefix: string;
  toggleCounter: number;
}

function consumeChapterBookmarkId(state: DocxRenderState, key: string): string | undefined {
  const queue = state.chapterQueues.get(key);
  if (queue && queue.length > 0) {
    const rawId = queue.shift()!;
    return `${state.prefix}${rawId}`;
  }
  return undefined;
}

interface BlockContext {
  fontFamily: string;
  indentRightTwip?: number;
  indentLeftTwip?: number;
  rightBorderColor?: string;
  rightBorderSize?: number;
  shadingFill?: string;
  listBulletPrefix?: string;
  listTaskChecked?: boolean;
  toggleDepth?: number;
  masailMap?: Map<string, Masala>;
  transclusionStack?: string[];
}

function convertNodeToParagraphs(
  node: any,
  state: DocxRenderState,
  ctx: BlockContext
): DocxBlockChild[] {
  if (!node) return [];

  const paragraphs: DocxBlockChild[] = [];
  const rightIndent = ctx.indentRightTwip ?? 0;
  const leftIndent = ctx.indentLeftTwip ?? 0;
  const toggleDepth = ctx.toggleDepth ?? 0;

  const buildBoxBorders = (colorHex?: string, size = 24) =>
    colorHex
      ? {
          right: {
            style: BorderStyle.SINGLE,
            size,
            space: 12,
            color: colorHex,
          },
        }
      : undefined;

  const buildShading = (fillHex?: string) =>
    fillHex
      ? {
          type: ShadingType.CLEAR,
          color: 'auto',
          fill: fillHex,
        }
      : undefined;

  switch (node.type) {
    case 'heading': {
      const levelNum = Math.min(6, Math.max(1, Number(node.attrs?.level) || 2));
      const headingMap: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4,
        5: HeadingLevel.HEADING_5,
        6: HeadingLevel.HEADING_6,
      };
      const sizeMap: Record<number, number> = {
        1: 42, // 21pt
        2: 38, // 19pt
        3: 34, // 17pt
        4: 32,
        5: 30,
        6: 28,
      };
      const colorMap: Record<number, string> = {
        1: '78350F',
        2: '92400E',
        3: 'B45309',
        4: '1E293B',
        5: '334155',
        6: '475569',
      };

      const plainTitle = (node.content || []).map((c: any) => c.text || '').join('').trim();
      const bookmarkId = consumeChapterBookmarkId(state, plainTitle);

      const runs = extractInlineTextRuns(node.content, state.footnotes, {
        fontFamily: ctx.fontFamily,
        defaultSizeHalfPt: sizeMap[levelNum] || 36,
        defaultColor: colorMap[levelNum] || '78350F',
        forceBold: true,
      });

      const innerChildren =
        runs.length > 0
          ? runs
          : [new TextRun({ text: '', font: ctx.fontFamily, rightToLeft: true })];

      paragraphs.push(
        new Paragraph({
          heading: headingMap[levelNum] || HeadingLevel.HEADING_2,
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 320, after: 140, line: 360 },
          indent:
            rightIndent || leftIndent
              ? { right: rightIndent, left: leftIndent }
              : undefined,
          border:
            levelNum <= 2
              ? {
                  bottom: {
                    style: BorderStyle.SINGLE,
                    size: 8,
                    space: 6,
                    color: 'FDE68A',
                  },
                }
              : undefined,
          children: bookmarkId
            ? [
                new Bookmark({
                  id: bookmarkId,
                  children: innerChildren,
                }),
              ]
            : innerChildren,
        })
      );
      break;
    }

    case 'paragraph': {
      const plainTitle = (node.content || []).map((c: any) => c.text || '').join('').trim();
      const bookmarkId = consumeChapterBookmarkId(state, plainTitle);

      const runs = extractInlineTextRuns(node.content, state.footnotes, {
        fontFamily: ctx.fontFamily,
        defaultSizeHalfPt: 32, // 16pt scholarly body text
        defaultColor: ctx.listTaskChecked ? '6B7280' : '111827',
        forceStrike: Boolean(ctx.listTaskChecked),
      });

      const prefixRuns: TextRun[] = ctx.listBulletPrefix
        ? [
            new TextRun({
              text: ctx.listBulletPrefix,
              font: ctx.fontFamily,
              size: 32,
              bold: true,
              color: ctx.listTaskChecked ? '059669' : 'B45309',
              rightToLeft: true,
            }),
          ]
        : [];

      const alignAttr = node.attrs?.textAlign;
      const alignment =
        alignAttr === 'center'
          ? AlignmentType.CENTER
          : alignAttr === 'left'
            ? AlignmentType.LEFT
            : alignAttr === 'justify'
              ? AlignmentType.JUSTIFIED
              : AlignmentType.RIGHT;

      const allRuns =
        prefixRuns.length > 0 || runs.length > 0
          ? [...prefixRuns, ...runs]
          : [new TextRun({ text: '', font: ctx.fontFamily, size: 32, rightToLeft: true })];

      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment,
          spacing: { before: 80, after: 180, line: 390 },
          indent:
            rightIndent || leftIndent
              ? { right: rightIndent, left: leftIndent }
              : undefined,
          border: buildBoxBorders(ctx.rightBorderColor, ctx.rightBorderSize ?? 24),
          shading: buildShading(ctx.shadingFill),
          children: bookmarkId
            ? [
                new Bookmark({
                  id: bookmarkId,
                  children: allRuns,
                }),
              ]
            : allRuns,
        })
      );
      break;
    }

    case 'quranVerse': {
      const verseText = String(node.attrs?.text || '').trim();
      const citation = formatQuranVerseCitation(
        String(node.attrs?.surahName || ''),
        Number(node.attrs?.ayahStart || 1),
        Number(node.attrs?.ayahEnd || node.attrs?.ayahStart || 1)
      );
      const qIndent = rightIndent + convertInchesToTwip(0.24);
      const qLeftIndent = leftIndent + convertInchesToTwip(0.24);
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 180, after: 60, line: 420 },
          indent: { right: qIndent, left: qLeftIndent },
          border: buildBoxBorders('D97706', 12),
          shading: buildShading('FAF7F0'),
          children: [
            new TextRun({
              text: `﴿ ${verseText} ﴾`,
              font: ctx.fontFamily,
              size: 32, // 16pt
              color: '1C1917',
              rightToLeft: true,
            }),
          ],
        })
      );
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.LEFT,
          spacing: { before: 20, after: 200, line: 300 },
          indent: { right: qIndent, left: qLeftIndent },
          border: buildBoxBorders('D97706', 12),
          shading: buildShading('FAF7F0'),
          children: [
            new TextRun({
              text: citation,
              font: ctx.fontFamily,
              size: 22, // 11pt
              bold: true,
              color: '92400E',
              rightToLeft: true,
            }),
          ],
        })
      );
      break;
    }

    case 'scholarlyQuote':
    case 'blockquote': {
      const quoteIndent = rightIndent + convertInchesToTwip(0.32);
      const quoteLeftIndent = leftIndent + convertInchesToTwip(0.22);
      const childNodes = Array.isArray(node.content) ? node.content : [];

      // Quote Header Kicker
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 200, after: 60, line: 340 },
          indent: { right: quoteIndent, left: quoteLeftIndent },
          border: buildBoxBorders('B45309', 28),
          shading: buildShading('FEF3C7'),
          children: [
            new TextRun({
              text: '📜 نص مقتبس وموثّق:',
              font: ctx.fontFamily,
              size: 26, // 13pt
              bold: true,
              color: '78350F',
              rightToLeft: true,
            }),
          ],
        })
      );

      for (const child of childNodes) {
        paragraphs.push(
          ...convertNodeToParagraphs(child, state, {
            ...ctx,
            indentRightTwip: quoteIndent,
            indentLeftTwip: quoteLeftIndent,
            rightBorderColor: 'B45309',
            rightBorderSize: 28,
            shadingFill: 'FAF8F5',
          })
        );
      }

      if (node.attrs?.source) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 40, after: 220, line: 340 },
            indent: { right: quoteIndent, left: quoteLeftIndent },
            border: buildBoxBorders('B45309', 28),
            shading: buildShading('FAF8F5'),
            children: [
              new TextRun({
                text: `— المصدر والتوثيق: ${node.attrs.source}`,
                font: ctx.fontFamily,
                size: 26, // 13pt
                bold: true,
                italics: true,
                color: '78350F',
                rightToLeft: true,
              }),
            ],
          })
        );
      }
      break;
    }

    case 'callout': {
      const calloutType = node.attrs?.type || 'quote';
      const isBenefit = calloutType === 'benefit';
      const isAlert = calloutType === 'alert';
      const borderColor = isBenefit ? '047857' : isAlert ? 'DC2626' : '1D4ED8';
      const shadingColor = isBenefit ? 'ECFDF5' : isAlert ? 'FEF2F2' : 'EFF6FF';
      const label = isBenefit ? '💡 فائدة نفيسة' : isAlert ? '⚠️ تنبيه محقق' : '📖 نقل وتحقيق';

      const boxIndent = rightIndent + convertInchesToTwip(0.32);
      const boxLeftIndent = leftIndent + convertInchesToTwip(0.2);

      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 200, after: 80, line: 340 },
          indent: { right: boxIndent, left: boxLeftIndent },
          border: buildBoxBorders(borderColor, 28),
          shading: buildShading(shadingColor),
          children: [
            new TextRun({
              text: label,
              font: ctx.fontFamily,
              size: 30,
              bold: true,
              color: borderColor,
              rightToLeft: true,
            }),
          ],
        })
      );

      const children = Array.isArray(node.content) ? node.content : [];
      for (const child of children) {
        paragraphs.push(
          ...convertNodeToParagraphs(child, state, {
            ...ctx,
            indentRightTwip: boxIndent,
            indentLeftTwip: boxLeftIndent,
            rightBorderColor: borderColor,
            rightBorderSize: 28,
            shadingFill: shadingColor,
          })
        );
      }
      break;
    }

    case 'toggle':
    case 'toggleBlock': {
      state.toggleCounter++;
      const toggleTitle = resolveToggleTitle(node, state.toggleCounter);
      const bookmarkId = consumeChapterBookmarkId(state, toggleTitle);

      const headerIndent = rightIndent + convertInchesToTwip(toggleDepth * 0.22);
      const bodyIndent = headerIndent + convertInchesToTwip(0.28);
      const bodyLeftIndent = leftIndent + convertInchesToTwip(0.12);

      const titleChild = Array.isArray(node.content)
        ? node.content.find((c: any) => c && c.type === 'toggleTitle')
        : null;
      const richTitleRuns =
        titleChild && Array.isArray(titleChild.content) && titleChild.content.length > 0
          ? extractInlineTextRuns(titleChild.content, state.footnotes, {
              fontFamily: ctx.fontFamily,
              defaultSizeHalfPt: 34,
              defaultColor: '78350F',
              forceBold: false,
            })
          : [];

      const headerRuns: TextRun[] = [
        new TextRun({
          text: '▾ ',
          font: ctx.fontFamily,
          size: 34, // 17pt
          bold: true,
          color: 'B45309',
          rightToLeft: true,
        }),
        ...(richTitleRuns.length > 0
          ? richTitleRuns
          : [
              new TextRun({
                text: toggleTitle,
                font: ctx.fontFamily,
                size: 34, // 17pt
                bold: true,
                color: '78350F',
                rightToLeft: true,
              }),
            ]),
        new TextRun({
          text: '  [قائمة مطوية]',
          font: ctx.fontFamily,
          size: 22, // 11pt badge
          bold: true,
          color: '0369A1',
          rightToLeft: true,
        }),
      ];

      // Styled Toggle Header Banner (registered as HEADING_3 so Word's Navigation Pane & TOC include it!)
      paragraphs.push(
        new Paragraph({
          heading: toggleDepth === 0 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_4,
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 220, after: 80, line: 360 },
          indent:
            headerIndent || leftIndent
              ? { right: headerIndent, left: leftIndent }
              : undefined,
          border: {
            right: {
              style: BorderStyle.SINGLE,
              size: 32,
              space: 10,
              color: 'D97706',
            },
            top: {
              style: BorderStyle.SINGLE,
              size: 6,
              space: 4,
              color: 'FDE68A',
            },
            bottom: {
              style: BorderStyle.SINGLE,
              size: 8,
              space: 6,
              color: 'F59E0B',
            },
          },
          shading: buildShading('FEF3C7'),
          children: bookmarkId
            ? [
                new Bookmark({
                  id: bookmarkId,
                  children: headerRuns,
                }),
              ]
            : headerRuns,
        })
      );

      // Toggle Body Paragraphs with continuous amber right rail & soft parchment background
      const children = extractToggleBodyNodes(node);
      for (const child of children) {
        paragraphs.push(
          ...convertNodeToParagraphs(child, state, {
            ...ctx,
            indentRightTwip: bodyIndent,
            indentLeftTwip: bodyLeftIndent,
            rightBorderColor: 'F59E0B',
            rightBorderSize: 18,
            shadingFill: 'FFFDF9',
            toggleDepth: toggleDepth + 1,
          })
        );
      }
      break;
    }

        case 'bulletList':
        case 'orderedList':
        case 'taskList': {
          const isOrdered = node.type === 'orderedList';
          const isTask = node.type === 'taskList';
          const startNum = isOrdered ? Number(node.attrs?.start || 1) : 1;
          const items = Array.isArray(node.content) ? node.content : [];
          const listIndent = rightIndent + convertInchesToTwip(0.3);

          items.forEach((item: any, idx: number) => {
            const checked = Boolean(isTask && item?.attrs?.checked);
            const prefix = isTask
              ? checked
                ? '☑ '
                : '☐ '
              : isOrdered
                ? `${startNum + idx}. `
                : '• ';
            const itemChildren = Array.isArray(item?.content) ? item.content : [];
            itemChildren.forEach((child: any, childIdx: number) => {
              paragraphs.push(
                ...convertNodeToParagraphs(child, state, {
                  ...ctx,
                  indentRightTwip: listIndent,
                  listBulletPrefix: childIdx === 0 ? prefix : undefined,
                  listTaskChecked: checked,
                })
              );
            });
          });
          break;
        }

        case 'table': {
          const rows = Array.isArray(node.content) ? node.content : [];
          const tableRows: TableRow[] = [];

          rows.forEach((row: any, rowIdx: number) => {
            const cells = Array.isArray(row?.content) ? row.content : [];
            if (cells.length === 0) return;

            const isHeaderRow =
              rowIdx === 0 && cells.some((c: any) => c?.type === 'tableHeader');
            const fillHex = isHeaderRow
              ? 'F5EFE2'
              : rowIdx % 2 === 1
                ? 'FFFFFF'
                : 'FAF8F5';
            const colWidthPct = Math.max(10, Math.floor(100 / Math.max(1, cells.length)));

            const tableCells = cells.map((cell: any) => {
              const cellBlocks = Array.isArray(cell?.content) ? cell.content : [];
              const cellParagraphs: Paragraph[] = [];

              for (const block of cellBlocks) {
                const converted = convertNodeToParagraphs(block, state, {
                  fontFamily: ctx.fontFamily,
                }).filter((entry): entry is Paragraph => entry instanceof Paragraph);
                cellParagraphs.push(...converted);
              }

              if (cellParagraphs.length === 0) {
                const fallbackText = serializeProseMirrorNodeToText(cell)
                  .replace(/\n+/g, ' ')
                  .trim();
                cellParagraphs.push(
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.RIGHT,
                    spacing: { before: 40, after: 40, line: 340 },
                    children: [
                      new TextRun({
                        text: fallbackText,
                        bold: isHeaderRow,
                        color: isHeaderRow ? '78350F' : '1F2937',
                        font: ctx.fontFamily,
                        size: 22,
                        rightToLeft: true,
                      }),
                    ],
                  })
                );
              } else if (isHeaderRow) {
                // Re-render header text cleanly with bold scholarly brown tone
                const headerText = serializeProseMirrorNodeToText(cell)
                  .replace(/\n+/g, ' ')
                  .trim();
                cellParagraphs.splice(
                  0,
                  cellParagraphs.length,
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.RIGHT,
                    spacing: { before: 60, after: 60, line: 340 },
                    children: [
                      new TextRun({
                        text: headerText,
                        bold: true,
                        color: '78350F',
                        font: ctx.fontFamily,
                        size: 24,
                        rightToLeft: true,
                      }),
                    ],
                  })
                );
              }

              return new TableCell({
                width: { size: colWidthPct, type: WidthType.PERCENTAGE },
                verticalAlign: VerticalAlign.CENTER,
                shading: {
                  type: ShadingType.CLEAR,
                  color: 'auto',
                  fill: fillHex,
                },
                margins: {
                  top: 100,
                  bottom: 100,
                  right: 140,
                  left: 140,
                },
                borders: {
                  top: {
                    style: BorderStyle.SINGLE,
                    size: isHeaderRow ? 10 : 4,
                    color: isHeaderRow ? 'D97706' : 'E7E5E4',
                  },
                  bottom: {
                    style: BorderStyle.SINGLE,
                    size: isHeaderRow ? 12 : 4,
                    color: isHeaderRow ? 'D97706' : 'E7E5E4',
                  },
                  left: { style: BorderStyle.SINGLE, size: 4, color: 'E7E5E4' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: 'E7E5E4' },
                },
                children: cellParagraphs,
              });
            });

            tableRows.push(
              new TableRow({
                tableHeader: isHeaderRow,
                cantSplit: true,
                children: tableCells,
              })
            );
          });

          if (tableRows.length > 0) {
            paragraphs.push(
              new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                visuallyRightToLeft: true,
                rows: tableRows,
              })
            );
            paragraphs.push(
              new Paragraph({
                bidirectional: true,
                spacing: { before: 0, after: 140 },
                children: [new TextRun({ text: '', font: ctx.fontFamily, size: 16 })],
              })
            );
          }
          break;
        }

    case 'horizontalRule':
    case 'divider': {
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.CENTER,
          spacing: { before: 240, after: 240 },
          border: {
            bottom: {
              style: BorderStyle.SINGLE,
              size: 12,
              space: 6,
              color: 'CBD5E1',
            },
          },
          children: [new TextRun({ text: '', font: ctx.fontFamily })],
        })
      );
      break;
    }

    case 'image': {
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      if (caption) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.CENTER,
            spacing: { before: 80, after: 140 },
            shading: { fill: 'F5F5F4' },
            children: [
              new TextRun({
                text: `🖼 ${caption}`,
                italics: true,
                color: '57534E',
                font: ctx.fontFamily,
                size: 19,
              }),
            ],
          })
        );
      }
      break;
    }

    case 'audioBlock':
    case 'videoBlock': {
      const isAudio = node.type === 'audioBlock';
      const label = isAudio ? '🔊 ملف صوتي مرفق: ' : '🎬 مقطع فيديو مرفق: ';
      const title =
        node.attrs?.title || node.attrs?.filename || (isAudio ? 'تسجيل صوتي (MP3)' : 'فيديو محلي (MP4)');
      const source = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 140, after: source ? 40 : 140 },
          shading: { fill: 'FAF9F5' },
          children: [
            new TextRun({ text: label, bold: true, color: '78350F', font: ctx.fontFamily, size: 22 }),
            new TextRun({ text: String(title), color: '1F2937', font: ctx.fontFamily, size: 22 }),
          ],
        })
      );
      if (source) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 80 },
            shading: { fill: 'F5F5F4' },
            children: [
              new TextRun({ text: source, italics: true, color: '78716C', font: ctx.fontFamily, size: 19 }),
            ],
          })
        );
      }
      const { markers, abLabel } = formatLocalMediaMetaText(node.attrs);
      if (abLabel) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 40 },
            shading: buildShading('F3E5CA'),
            children: [
              new TextRun({ text: `🔁 ${abLabel}`, bold: true, color: '6B3A14', font: ctx.fontFamily, size: 20, rightToLeft: true }),
            ],
          })
        );
      }
      for (const mk of markers) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 40 },
            indent: { right: rightIndent + convertInchesToTwip(0.18) },
            children: [
              new TextRun({ text: `[${formatMediaTimestamp(mk.time)}] `, bold: true, color: '7A4416', font: 'Consolas', size: 19 }),
              new TextRun({ text: mk.label || '', color: '4A3929', font: ctx.fontFamily, size: 20, rightToLeft: true }),
            ],
          })
        );
      }
      break;
    }

    case 'externalFile': {
      const title = String(node.attrs?.displayName || node.attrs?.fileName || 'ملف خارجي');
      const page = node.attrs?.targetPage ? ` (ص ${node.attrs.targetPage})` : '';
      const pathStr = String(node.attrs?.filePath || '');
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 140, after: pathStr ? 40 : 140 },
          border: buildBoxBorders('BE123C', 24),
          shading: buildShading('FAF9F6'),
          children: [
            new TextRun({
              text: '📎 ملف مرتبط: ',
              bold: true,
              color: 'BE123C',
              font: ctx.fontFamily,
              size: 24,
              rightToLeft: true,
            }),
            new TextRun({
              text: `${title}${page}`,
              bold: true,
              color: '111827',
              font: ctx.fontFamily,
              size: 24,
              rightToLeft: true,
            }),
          ],
        })
      );
      if (pathStr) {
        paragraphs.push(
          new Paragraph({
            bidirectional: false,
            alignment: AlignmentType.LEFT,
            spacing: { before: 0, after: 140 },
            children: [
              new TextRun({
                text: pathStr,
                color: '6B7280',
                font: 'Consolas',
                size: 18,
              }),
            ],
          })
        );
      }
      break;
    }

    case 'embedBlock':
    case 'bookmarkBlock': {
      const isEmbed = node.type === 'embedBlock';
      const label = isEmbed ? '📺 تضمين: ' : '🔖 بطاقة مرجعية: ';
      const title = String(node.attrs?.title || node.attrs?.url || (isEmbed ? 'محتوى مضمّن' : 'بطاقة مرجعية'));
      const url = String(node.attrs?.url || '');
      const desc = typeof node.attrs?.description === 'string' ? node.attrs.description.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';

      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 140, after: desc || url || caption ? 40 : 140 },
          border: buildBoxBorders(isEmbed ? 'B45309' : '047857', 24),
          shading: buildShading('FAF9F5'),
          children: [
            new TextRun({
              text: label,
              bold: true,
              color: isEmbed ? '92400E' : '047857',
              font: ctx.fontFamily,
              size: 24,
              rightToLeft: true,
            }),
            new TextRun({
              text: title,
              bold: true,
              color: '111827',
              font: ctx.fontFamily,
              size: 24,
              rightToLeft: true,
            }),
          ],
        })
      );

      if (desc) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 40 },
            border: buildBoxBorders(isEmbed ? 'B45309' : '047857', 24),
            shading: buildShading('FAF9F5'),
            children: [
              new TextRun({
                text: desc,
                color: '4B5563',
                font: ctx.fontFamily,
                size: 21,
                rightToLeft: true,
              }),
            ],
          })
        );
      }

      if (url) {
        paragraphs.push(
          new Paragraph({
            bidirectional: false,
            alignment: AlignmentType.LEFT,
            spacing: { before: 0, after: caption ? 40 : 140 },
            border: buildBoxBorders(isEmbed ? 'B45309' : '047857', 24),
            shading: buildShading('FAF9F5'),
            children: [
              new TextRun({
                text: url,
                color: '6B7280',
                underline: {},
                font: 'Consolas',
                size: 18,
              }),
            ],
          })
        );
      }

      if (caption) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 100 },
            shading: buildShading('F5F5F4'),
            children: [
              new TextRun({
                text: caption,
                italics: true,
                color: '78716C',
                font: ctx.fontFamily,
                size: 19,
                rightToLeft: true,
              }),
            ],
          })
        );
      }

      // Rich timestamp comments (with 7 muted scholarly inks, quotes, bullets, nested toggles)
      const mediaNotes = sortMediaCommentsForExport(
        normalizeMediaTimestampNotes(node.attrs?.bookmarks)
      );
      if (mediaNotes.length > 0) {
        const inlineCommentRuns = (line: string, baseColor = '33271D'): TextRun[] =>
          parseInlineRichTokens(line).map((tok) =>
            new TextRun({
              text: tok.text,
              font: ctx.fontFamily,
              size: 21,
              bold: Boolean(tok.bold),
              italics: Boolean(tok.italic),
              shading: tok.highlight ? { fill: 'F0DEB2' } : undefined,
              color: tok.color ? normalizeColorHex(tok.color, baseColor) : baseColor,
              rightToLeft: true,
            })
          );

        const pushCommentBlocks = (blocks: ReturnType<typeof parseCommentBlocks>, indentExtra: number, accentHex: string, bgHex: string) => {
          for (const b of blocks) {
            if (b.type === 'paragraph') {
              paragraphs.push(
                new Paragraph({
                  bidirectional: true,
                  alignment: AlignmentType.RIGHT,
                  spacing: { before: 20, after: 40, line: 340 },
                  indent: { right: rightIndent + convertInchesToTwip(indentExtra), left: leftIndent + convertInchesToTwip(0.1) },
                  border: buildBoxBorders(accentHex, 18),
                  shading: buildShading(bgHex),
                  children: inlineCommentRuns(b.text),
                })
              );
            } else if (b.type === 'quote') {
              for (const ql of b.lines) {
                paragraphs.push(
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.RIGHT,
                    spacing: { before: 20, after: 30, line: 340 },
                    indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.16), left: leftIndent + convertInchesToTwip(0.1) },
                    border: buildBoxBorders('B98544', 16),
                    shading: buildShading('F4ECE0'),
                    children: inlineCommentRuns(ql, '524234'),
                  })
                );
              }
            } else if (b.type === 'bullets') {
              for (const item of b.items) {
                paragraphs.push(
                  new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.RIGHT,
                    spacing: { before: 10, after: 30, line: 340 },
                    indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.16), left: leftIndent + convertInchesToTwip(0.1) },
                    border: buildBoxBorders(accentHex, 18),
                    shading: buildShading(bgHex),
                    children: [
                      new TextRun({ text: '• ', bold: true, color: accentHex, font: ctx.fontFamily, size: 21, rightToLeft: true }),
                      ...inlineCommentRuns(item),
                    ],
                  })
                );
              }
            } else if (b.type === 'toggle') {
              paragraphs.push(
                new Paragraph({
                  bidirectional: true,
                  alignment: AlignmentType.RIGHT,
                  spacing: { before: 40, after: 20, line: 320 },
                  indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.08), left: leftIndent + convertInchesToTwip(0.1) },
                  border: buildBoxBorders(accentHex, 18),
                  shading: buildShading('F3EADF'),
                  children: [
                    new TextRun({ text: '▾ ', bold: true, color: accentHex, font: ctx.fontFamily, size: 21, rightToLeft: true }),
                    ...inlineCommentRuns(b.title, '3B2E22'),
                  ],
                })
              );
              pushCommentBlocks(b.blocks, indentExtra + 0.2, accentHex, bgHex);
            }
          }
        };

        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 80, after: 40 },
            indent: { right: rightIndent + convertInchesToTwip(0.12) },
            children: [
              new TextRun({
                text: `💬 التعليقات والفوائد الزمنية (${mediaNotes.length})`,
                bold: true,
                color: '6B4A2B',
                font: ctx.fontFamily,
                size: 22,
                rightToLeft: true,
              }),
            ],
          })
        );

        for (const mn of mediaNotes) {
          const ink = getExportCommentInk(mn.color);
          const accentHex = normalizeColorHex(ink.accent, 'B97724');
          const bgHex = normalizeColorHex(ink.bg, 'FDF9F0');
          const badgeBgHex = normalizeColorHex(ink.badgeBg, 'F6EBD3');
          const badgeTextHex = normalizeColorHex(ink.badgeText, '7B4911');
          const headerRuns: TextRun[] = [
            new TextRun({
              text: `[⏱ ${formatTimeRangeBadge(mn.time, mn.endTime)}]`,
              bold: true,
              color: badgeTextHex,
              shading: { fill: badgeBgHex },
              font: 'Consolas',
              size: 19,
              rightToLeft: false,
            }),
          ];
          if (mn.pinned) {
            headerRuns.push(
              new TextRun({ text: '  📌 مثبت', bold: true, color: '8A5013', font: ctx.fontFamily, size: 19, rightToLeft: true })
            );
          }
          const cEdgeBm = normalizeEdgeBookmark(mn.edgeBookmark);
          if (cEdgeBm) {
            headerRuns.push(
              new TextRun({
                text: `  🏷 ${cEdgeBm.label || 'علامة'} `,
                bold: true,
                color: normalizeColorHex(getEdgeBookmarkContrast(cEdgeBm.color), 'FFFBF4'),
                shading: { fill: normalizeColorHex(cEdgeBm.color, 'C94A4A') },
                font: ctx.fontFamily,
                size: 18,
                rightToLeft: true,
              })
            );
          }
          if (mn.title) {
            headerRuns.push(
              new TextRun({ text: `  ${mn.title}`, bold: true, color: '2E241B', font: ctx.fontFamily, size: 22, rightToLeft: true })
            );
          }
          if (mn.tags && mn.tags.length > 0) {
            headerRuns.push(
              new TextRun({
                text: `  ${mn.tags.map((t) => `#${t}`).join(' ')}`,
                color: '665441',
                font: ctx.fontFamily,
                size: 18,
                rightToLeft: true,
              })
            );
          }
          paragraphs.push(
            new Paragraph({
              bidirectional: true,
              alignment: AlignmentType.RIGHT,
              spacing: { before: 70, after: 30, line: 340 },
              indent: { right: rightIndent + convertInchesToTwip(0.18), left: leftIndent + convertInchesToTwip(0.1) },
              border: buildBoxBorders(accentHex, 22),
              shading: buildShading(bgHex),
              children: headerRuns,
            })
          );
          if (mn.doc && Array.isArray(mn.doc.content) && mn.doc.content.length > 0) {
            const docInlineRuns = (inlines: any[] | undefined, baseColor = '33271D'): TextRun[] => {
              if (!Array.isArray(inlines)) return [];
              const runs: TextRun[] = [];
              for (const inl of inlines) {
                if (!inl || typeof inl !== 'object') continue;
                if (inl.type === 'masalaLink') {
                  runs.push(
                    new TextRun({
                      text: ` [[${String(inl.attrs?.title || 'مسألة')}]] `,
                      bold: true,
                      color: '27513B',
                      shading: { fill: 'E5EFE7' },
                      font: ctx.fontFamily,
                      size: 20,
                      rightToLeft: true,
                    })
                  );
                } else if (inl.type === 'linkMention') {
                  runs.push(
                    new TextRun({
                      text: ` 🔗 ${String(inl.attrs?.title || inl.attrs?.url || 'رابط')} `,
                      bold: true,
                      color: '7A4416',
                      shading: { fill: 'F5EBD6' },
                      font: ctx.fontFamily,
                      size: 20,
                      rightToLeft: true,
                    })
                  );
                } else if (inl.type === 'dateChip') {
                  runs.push(
                    new TextRun({
                      text: ` ${String(inl.attrs?.label || inl.attrs?.isoDate || '')} `,
                      bold: true,
                      color: '574534',
                      shading: { fill: 'EFE7D8' },
                      font: ctx.fontFamily,
                      size: 19,
                      rightToLeft: true,
                    })
                  );
                } else if (inl.type === 'text') {
                  const marks = Array.isArray(inl.marks) ? inl.marks : [];
                  let bold = false;
                  let italics = false;
                  let strike = false;
                  let hlColor: string | undefined;
                  let txtColor = baseColor;
                  for (const mk of marks) {
                    if (!mk || typeof mk !== 'object') continue;
                    if (mk.type === 'bold' || mk.type === 'superBold') bold = true;
                    else if (mk.type === 'italic') italics = true;
                    else if (mk.type === 'strike') strike = true;
                    else if (mk.type === 'highlight') hlColor = normalizeColorHex(mk.attrs?.color, 'F0DEB2');
                    else if (mk.type === 'textStyle' && mk.attrs?.color) txtColor = normalizeColorHex(mk.attrs.color, baseColor);
                  }
                  runs.push(
                    new TextRun({
                      text: String(inl.text || ''),
                      font: ctx.fontFamily,
                      size: 21,
                      bold,
                      italics,
                      strike,
                      shading: hlColor ? { fill: hlColor } : undefined,
                      color: txtColor,
                      rightToLeft: true,
                    })
                  );
                } else if (inl.type === 'hardBreak') {
                  runs.push(new TextRun({ text: '', break: 1 }));
                }
              }
              return runs;
            };
            const pushDocNodes = (nodes: any[], indentExtra: number) => {
              for (const dn of nodes) {
                if (!dn || typeof dn !== 'object') continue;
                if (dn.type === 'toggle' || dn.type === 'toggleBlock') {
                  const tNode = Array.isArray(dn.content)
                    ? dn.content.find((c: any) => c?.type === 'toggleTitle')
                    : null;
                  const bNode = Array.isArray(dn.content)
                    ? dn.content.find((c: any) => c?.type === 'toggleBody')
                    : null;
                  const bodyKids = Array.isArray(bNode?.content)
                    ? bNode.content
                    : Array.isArray(dn.content)
                      ? dn.content.filter((c: any) => c?.type !== 'toggleTitle')
                      : [];
                  paragraphs.push(
                    new Paragraph({
                      bidirectional: true,
                      alignment: AlignmentType.RIGHT,
                      spacing: { before: 40, after: 20, line: 320 },
                      indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.08), left: leftIndent + convertInchesToTwip(0.1) },
                      border: buildBoxBorders(accentHex, 18),
                      shading: buildShading('F3EADF'),
                      children: [
                        new TextRun({ text: '▾ ', bold: true, color: accentHex, font: ctx.fontFamily, size: 21, rightToLeft: true }),
                        ...(tNode?.content?.length
                          ? docInlineRuns(tNode.content, '3B2E22')
                          : [new TextRun({ text: String(dn.attrs?.title || 'طية'), bold: true, color: '3B2E22', font: ctx.fontFamily, size: 21, rightToLeft: true })]),
                      ],
                    })
                  );
                  pushDocNodes(bodyKids, indentExtra + 0.2);
                } else if (dn.type === 'paragraph' || dn.type === 'heading') {
                  const runs = docInlineRuns(dn.content);
                  if (runs.length > 0) {
                    paragraphs.push(
                      new Paragraph({
                        bidirectional: true,
                        alignment: AlignmentType.RIGHT,
                        spacing: { before: 20, after: 40, line: 340 },
                        indent: { right: rightIndent + convertInchesToTwip(indentExtra), left: leftIndent + convertInchesToTwip(0.1) },
                        border: buildBoxBorders(accentHex, 18),
                        shading: buildShading(bgHex),
                        children: runs,
                      })
                    );
                  }
                } else if (dn.type === 'blockquote' || dn.type === 'scholarlyQuote' || dn.type === 'callout') {
                  for (const qChild of Array.isArray(dn.content) ? dn.content : []) {
                    if (qChild?.type === 'paragraph') {
                      paragraphs.push(
                        new Paragraph({
                          bidirectional: true,
                          alignment: AlignmentType.RIGHT,
                          spacing: { before: 20, after: 30, line: 340 },
                          indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.16), left: leftIndent + convertInchesToTwip(0.1) },
                          border: buildBoxBorders(dn.type === 'callout' ? '3E7458' : 'B98544', 16),
                          shading: buildShading(dn.type === 'callout' ? 'F2F6F1' : 'F4ECE0'),
                          children: docInlineRuns(qChild.content, '524234'),
                        })
                      );
                    }
                  }
                } else if (dn.type === 'bulletList' || dn.type === 'orderedList' || dn.type === 'taskList') {
                  let idx = 1;
                  for (const li of Array.isArray(dn.content) ? dn.content : []) {
                    const bullet =
                      dn.type === 'orderedList'
                        ? `${idx++}. `
                        : dn.type === 'taskList'
                          ? li?.attrs?.checked ? '☑ ' : '☐ '
                          : '• ';
                    const firstP = Array.isArray(li?.content)
                      ? li.content.find((c: any) => c?.type === 'paragraph')
                      : null;
                    if (firstP) {
                      paragraphs.push(
                        new Paragraph({
                          bidirectional: true,
                          alignment: AlignmentType.RIGHT,
                          spacing: { before: 10, after: 30, line: 340 },
                          indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.16), left: leftIndent + convertInchesToTwip(0.1) },
                          border: buildBoxBorders(accentHex, 18),
                          shading: buildShading(bgHex),
                          children: [
                            new TextRun({ text: bullet, bold: true, color: accentHex, font: ctx.fontFamily, size: 21, rightToLeft: true }),
                            ...docInlineRuns(firstP.content),
                          ],
                        })
                      );
                    }
                  }
                } else if (dn.type === 'quranVerse') {
                  paragraphs.push(
                    new Paragraph({
                      bidirectional: true,
                      alignment: AlignmentType.RIGHT,
                      spacing: { before: 30, after: 30, line: 360 },
                      indent: { right: rightIndent + convertInchesToTwip(indentExtra + 0.12), left: leftIndent + convertInchesToTwip(0.1) },
                      border: buildBoxBorders('DCC69E', 18),
                      shading: buildShading('FAF3E3'),
                      children: [
                        new TextRun({ text: `﴿ ${String(dn.attrs?.text || '')} ﴾`, font: ctx.fontFamily, size: 22, color: '2E241B', rightToLeft: true }),
                      ],
                    })
                  );
                } else if (Array.isArray(dn.content)) {
                  pushDocNodes(dn.content, indentExtra);
                }
              }
            };
            pushDocNodes(mn.doc.content, 0.24);
          } else if (mn.label.trim()) {
            pushCommentBlocks(parseCommentBlocks(mn.label), 0.24, accentHex, bgHex);
          }
        }
      }
      break;
    }

    case 'sectionTransclusion': {
      const mId = String(node.attrs?.masalaId || '');
      const mTitle = String(node.attrs?.masalaTitle || 'مسألة');
      const secTitle = String(node.attrs?.sectionTitle || '');
      const headerLabel = secTitle ? `📑 ${mTitle} › ${secTitle}` : `📑 ${mTitle}`;
      const indentRight = rightIndent + convertInchesToTwip(0.18);
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 140, after: 60 },
          indent: { right: indentRight, left: leftIndent },
          border: buildBoxBorders('0F766E', 24),
          shading: buildShading('F0FDFA'),
          children: [
            new TextRun({
              text: headerLabel,
              bold: true,
              color: '0F766E',
              font: ctx.fontFamily,
              size: 24,
              rightToLeft: true,
            }),
          ],
        })
      );

      const stack = ctx.transclusionStack || [];
      const targetDoc = mId ? ctx.masailMap?.get(mId) : undefined;
      if (targetDoc?.content && canDescendTransclusion(stack, mId, secTitle, 2)) {
        const sliced = sliceSectionNodes(targetDoc.content, secTitle);
        if (sliced.found && sliced.nodes.length > 0) {
          const nextStack = [...stack, makeTransclusionCycleKey(mId, secTitle)];
          for (const child of sliced.nodes) {
            paragraphs.push(
              ...convertNodeToParagraphs(child, state, {
                ...ctx,
                indentRightTwip: indentRight,
                rightBorderColor: '0F766E',
                rightBorderSize: 14,
                shadingFill: 'FAF9F6',
                transclusionStack: nextStack,
              })
            );
          }
        }
      }
      break;
    }

    case 'subPaperDeck': {
      const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const items = normalizeSubPaperItems(node.attrs?.items);
      const deckIndent = rightIndent + convertInchesToTwip(0.14);
      if (deckTitle) {
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 160, after: 80 },
            indent: { right: deckIndent, left: leftIndent },
            shading: buildShading('FAF4E8'),
            border: buildBoxBorders('8A4A1F', 18),
            children: [
              new TextRun({
                text: deckTitle,
                bold: true,
                color: '6F3E13',
                font: ctx.fontFamily,
                size: 24,
                rightToLeft: true,
              }),
            ],
          })
        );
      }
      for (const it of items) {
        const accentHex = (it.color || '#8A4A1F').replace('#', '').toUpperCase();
        const safeHex = /^[0-9A-F]{6}$/.test(accentHex) ? accentHex : '8A4A1F';
        paragraphs.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 110, after: 40 },
            indent: { right: deckIndent + convertInchesToTwip(0.08), left: leftIndent },
            border: buildBoxBorders(safeHex, 24),
            shading: buildShading('FFFDF8'),
            children: [
              new TextRun({
                text: it.title,
                bold: true,
                color: safeHex,
                font: ctx.fontFamily,
                size: 24,
                rightToLeft: true,
              }),
            ],
          })
        );
        if (Array.isArray(it.content?.content)) {
          for (const child of it.content.content) {
            paragraphs.push(
              ...convertNodeToParagraphs(child, state, {
                ...ctx,
                indentRightTwip: deckIndent + convertInchesToTwip(0.16),
                rightBorderColor: safeHex,
                rightBorderSize: 12,
                shadingFill: 'FFFDF8',
              })
            );
          }
        }
      }
      break;
    }

    default: {
      if (Array.isArray(node.content)) {
        for (const child of node.content) {
          paragraphs.push(...convertNodeToParagraphs(child, state, ctx));
        }
      }
      break;
    }
  }

  return paragraphs;
}

function buildChapterQueues(chapters: ExportChapter[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const ch of chapters) {
    const list = map.get(ch.title) || [];
    list.push(ch.id);
    map.set(ch.title, list);
  }
  return map;
}

function buildInteractiveTocParagraphs(
  chapters: ExportChapter[],
  fontFamily: string,
  prefix = ''
): Paragraph[] {
  if (!chapters || chapters.length === 0) return [];

  const togglesCount = chapters.filter((c) => c.kind === 'toggle').length;
  const headingsCount = chapters.length - togglesCount;
  const statsParts: string[] = [];
  if (headingsCount > 0) statsParts.push(`${headingsCount} مباحث وفصول`);
  if (togglesCount > 0) statsParts.push(`${togglesCount} قوائم مطوية`);

  const tocParagraphs: Paragraph[] = [
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.RIGHT,
      spacing: { before: 180, after: 100, line: 340 },
      indent: { right: convertInchesToTwip(0.15), left: convertInchesToTwip(0.15) },
      border: {
        right: {
          style: BorderStyle.SINGLE,
          size: 28,
          space: 10,
          color: 'B45309',
        },
        top: {
          style: BorderStyle.SINGLE,
          size: 8,
          space: 6,
          color: 'FDE68A',
        },
      },
      shading: {
        type: ShadingType.CLEAR,
        color: 'auto',
        fill: 'FEF3C7',
      },
      children: [
        new TextRun({
          text: `🧭 فهرس المسألة وخريطة المباحث والقوائم المطوية (${statsParts.join(' • ')})`,
          font: fontFamily,
          size: 28, // 14pt
          bold: true,
          color: '78350F',
          rightToLeft: true,
        }),
      ],
    }),
  ];

  chapters.forEach((ch, idx) => {
    const isToggle = ch.kind === 'toggle';
    const itemIndent = convertInchesToTwip(0.2 + Math.max(0, ch.level - 1) * 0.16);
    const anchorId = `${prefix}${ch.id}`;

    tocParagraphs.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.RIGHT,
        spacing: { before: 40, after: 70, line: 320 },
        indent: { right: itemIndent, left: convertInchesToTwip(0.15) },
        border: {
          right: {
            style: BorderStyle.SINGLE,
            size: 28,
            space: 10,
            color: 'B45309',
          },
          bottom:
            idx === chapters.length - 1
              ? {
                  style: BorderStyle.SINGLE,
                  size: 8,
                  space: 6,
                  color: 'FDE68A',
                }
              : undefined,
        },
        shading: {
          type: ShadingType.CLEAR,
          color: 'auto',
          fill: 'FFFDF9',
        },
        children: [
          new TextRun({
            text: `${idx + 1}. `,
            font: fontFamily,
            size: 24,
            bold: true,
            color: 'B45309',
            rightToLeft: true,
          }),
          new InternalHyperlink({
            anchor: anchorId,
            children: [
              new TextRun({
                text: `${isToggle ? '▾ ' : '• '}${ch.title}`,
                font: fontFamily,
                size: 26, // 13pt
                bold: true,
                underline: {},
                color: isToggle ? '0369A1' : '92400E',
                rightToLeft: true,
              }),
            ],
          }),
          ...(isToggle
            ? [
                new TextRun({
                  text: '  (قائمة مطوية)',
                  font: fontFamily,
                  size: 22,
                  color: '0284C7',
                  rightToLeft: true,
                }),
              ]
            : []),
        ],
      })
    );
  });

  // Spacer after TOC
  tocParagraphs.push(
    new Paragraph({
      spacing: { before: 60, after: 140 },
      children: [],
    })
  );

  return tocParagraphs;
}

function buildMasalaParagraphs(
  masala: Masala,
  fontFamily: string,
  options?: {
    folderName?: string | null;
    indexNumber?: number;
    includePageBreakBefore?: boolean;
    masailMap?: Map<string, Masala>;
  }
): DocxBlockChild[] {
  const paragraphs: DocxBlockChild[] = [];
  const prefix = options?.indexNumber ? `m${options.indexNumber}_` : 'm1_';
  const chapters = extractChapters(masala.content);

  const state: DocxRenderState = {
    footnotes: [],
    chapterQueues: buildChapterQueues(chapters),
    prefix,
    toggleCounter: 0,
  };

  if (options?.includePageBreakBefore) {
    paragraphs.push(
      new Paragraph({
        children: [new PageBreak()],
      })
    );
  }

  // Top Header Kicker
  const kickerText = options?.indexNumber
    ? `جامع المسائل — المسألة رقم (${options.indexNumber})${options.folderName ? ` • باب: ${options.folderName}` : ''}`
    : `جامع المسائل — صحيفة توثيقية محررة${options?.folderName ? ` • باب: ${options.folderName}` : ''}`;

  const masalaBookmarkId = `masala_top_${options?.indexNumber || 1}`;

  paragraphs.push(
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.RIGHT,
      spacing: { before: 60, after: 80 },
      children: [
        new Bookmark({
          id: masalaBookmarkId,
          children: [
            new TextRun({
              text: kickerText,
              font: fontFamily,
              size: 24, // 12pt
              bold: true,
              color: 'B45309',
              rightToLeft: true,
            }),
          ],
        }),
      ],
    })
  );

  // Main Masala Title (24pt Bold = 48 half-points)
  paragraphs.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      bidirectional: true,
      alignment: AlignmentType.RIGHT,
      spacing: { before: 40, after: 160, line: 360 },
      children: [
        new TextRun({
          text: masala.title || 'مسألة بدون عنوان',
          font: fontFamily,
          size: 48, // 24pt
          bold: true,
          color: '0F172A',
          rightToLeft: true,
        }),
      ],
    })
  );

  // Metadata & Tags Line
  const dateStr = new Date(
    masala.updatedAt || masala.createdAt || Date.now()
  ).toLocaleDateString('ar-SA');
  const togglesCount = chapters.filter((c) => c.kind === 'toggle').length;
  const headingsCount = chapters.length - togglesCount;
  const structureSummary =
    chapters.length > 0
      ? `  |  الأقسام: ${headingsCount} مباحث و ${togglesCount} قوائم مطوية`
      : '';
  const tagsPart =
    masala.tags && masala.tags.length > 0
      ? `  |  الوسوم: ${masala.tags.map((t) => `#${t}`).join(' ، ')}`
      : '';

  paragraphs.push(
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.RIGHT,
      spacing: { before: 0, after: 240 },
      border: {
        bottom: {
          style: BorderStyle.DOUBLE,
          size: 14,
          space: 10,
          color: 'D97706',
        },
      },
      children: [
        new TextRun({
          text: `تاريخ التحرير: ${dateStr}${structureSummary}${tagsPart}`,
          font: fontFamily,
          size: 22, // 11pt
          color: '64748B',
          rightToLeft: true,
        }),
      ],
    })
  );

  // Interactive Table of Contents for Headings & Toggle Names
  if (chapters.length > 0) {
    paragraphs.push(...buildInteractiveTocParagraphs(chapters, fontFamily, prefix));
  }

  // Body Content
  if (masala.content && Array.isArray(masala.content.content)) {
    for (const block of masala.content.content) {
      paragraphs.push(
        ...convertNodeToParagraphs(block, state, {
          fontFamily,
          masailMap: options?.masailMap,
          transclusionStack: [makeTransclusionCycleKey(masala.id, '')],
        })
      );
    }
  } else if (masala.plainText) {
    const lines = masala.plainText.split(/\r?\n/);
    for (const line of lines) {
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 80, after: 160, line: 380 },
          children: [
            new TextRun({
              text: line,
              font: fontFamily,
              size: 32,
              color: '111827',
              rightToLeft: true,
            }),
          ],
        })
      );
    }
  }

  // Footnotes Section at the end of the Masala
  if (state.footnotes.length > 0) {
    paragraphs.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.RIGHT,
        spacing: { before: 360, after: 140 },
        border: {
          top: {
            style: BorderStyle.DASHED,
            size: 10,
            space: 8,
            color: 'CBD5E1',
          },
        },
        children: [
          new TextRun({
            text: `📑 الهوامش والحواشي العلمية (${state.footnotes.length})`,
            font: fontFamily,
            size: 30, // 15pt
            bold: true,
            color: '78350F',
            rightToLeft: true,
          }),
        ],
      })
    );

    for (const fn of state.footnotes) {
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 40, after: 100, line: 340 },
          indent: { right: convertInchesToTwip(0.2) },
          children: [
            new TextRun({
              text: `[${fn.number}] `,
              font: fontFamily,
              size: 26,
              bold: true,
              color: 'B45309',
              rightToLeft: true,
            }),
            new TextRun({
              text: fn.note || '(بدون توثيق)',
              font: fontFamily,
              size: 26,
              color: '334155',
              rightToLeft: true,
            }),
          ],
        })
      );
    }
  }

  return paragraphs;
}

function buildDocxHeaderFooter(headerTitle: string, fontFamily: string) {
  return {
    headers: {
      default: new Header({
        children: [
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            border: {
              bottom: {
                style: BorderStyle.SINGLE,
                size: 4,
                space: 4,
                color: 'E7E5E4',
              },
            },
            children: [
              new TextRun({
                text: headerTitle,
                font: fontFamily,
                size: 18,
                color: '78716C',
                rightToLeft: true,
              }),
            ],
          }),
        ],
      }),
    },
    footers: {
      default: new Footer({
        children: [
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.CENTER,
            border: {
              top: {
                style: BorderStyle.SINGLE,
                size: 4,
                space: 4,
                color: 'E7E5E4',
              },
            },
            children: [
              new TextRun({
                text: 'جامع المسائل  •  صفحة ',
                font: fontFamily,
                size: 18,
                color: '78716C',
                rightToLeft: true,
              }),
              new TextRun({
                children: [PageNumber.CURRENT],
                font: fontFamily,
                size: 18,
                bold: true,
                color: '92400E',
              }),
              new TextRun({
                text: ' من ',
                font: fontFamily,
                size: 18,
                color: '78716C',
                rightToLeft: true,
              }),
              new TextRun({
                children: [PageNumber.TOTAL_PAGES],
                font: fontFamily,
                size: 18,
                bold: true,
                color: '92400E',
              }),
            ],
          }),
        ],
      }),
    },
  };
}

export function buildMasalaDocxDocument(
  masala: Masala,
  fontFamily: string = DEFAULT_ARABIC_FONT
): Document {
  const effectiveFont = fontFamily || DEFAULT_ARABIC_FONT;
  const children = buildMasalaParagraphs(masala, effectiveFont);
  const { headers, footers } = buildDocxHeaderFooter(
    masala.title || 'مسألة علمية',
    effectiveFont
  );

  return new Document({
    creator: 'جامع المسائل وحافظ الصحابة',
    title: masala.title || 'مسألة علمية',
    description: 'صحيفة علمية محررة مصدرة من تطبيق جامع المسائل',
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: convertInchesToTwip(0.85),
              right: convertInchesToTwip(0.9),
              bottom: convertInchesToTwip(0.85),
              left: convertInchesToTwip(0.9),
            },
          },
        },
        headers,
        footers,
        children,
      },
    ],
  });
}

export function buildMultipleMasailDocxDocument(
  masail: Masala[],
  folders: Folder[],
  fontFamily: string = DEFAULT_ARABIC_FONT
): Document {
  const effectiveFont = fontFamily || DEFAULT_ARABIC_FONT;
  const activeMasail = masail.filter((m) => !m.isDeleted && !m.isArchived);
  const folderMap = new Map<string, string>();
  folders.forEach((f) => folderMap.set(f.id, f.name));
  const masailMap = new Map<string, Masala>();
  activeMasail.forEach((m) => masailMap.set(m.id, m));

  const children: DocxBlockChild[] = [];

  if (activeMasail.length === 1) {
    const only = activeMasail[0];
    const folderName = only.folderId ? folderMap.get(only.folderId) : null;
    children.push(...buildMasalaParagraphs(only, effectiveFont, { folderName, masailMap }));
  } else {
    // Cover Header & Interactive Master Table of Contents when exporting 2+ Masail
    children.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 200, after: 120 },
        children: [
          new TextRun({
            text: 'جامع المسائل',
            font: effectiveFont,
            size: 56, // 28pt
            bold: true,
            color: '78350F',
            rightToLeft: true,
          }),
        ],
      }),
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 120 },
        children: [
          new TextRun({
            text: `الموسوعة التوثيقية المحررة (${activeMasail.length} مسألة)`,
            font: effectiveFont,
            size: 32, // 16pt
            bold: true,
            color: '334155',
            rightToLeft: true,
          }),
        ],
      }),
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 360 },
        border: {
          bottom: {
            style: BorderStyle.DOUBLE,
            size: 18,
            space: 12,
            color: 'B45309',
          },
        },
        children: [
          new TextRun({
            text: `تاريخ التصدير: ${new Date().toLocaleDateString('ar-SA')}`,
            font: effectiveFont,
            size: 24,
            color: '64748B',
            rightToLeft: true,
          }),
        ],
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        bidirectional: true,
        alignment: AlignmentType.RIGHT,
        spacing: { before: 200, after: 160 },
        children: [
          new TextRun({
            text: '🧭 الفهرس العام للمسائل والمباحث والقوائم المطوية:',
            font: effectiveFont,
            size: 36,
            bold: true,
            color: '0F172A',
            rightToLeft: true,
          }),
        ],
      })
    );

    activeMasail.forEach((m, idx) => {
      const fName = m.folderId ? folderMap.get(m.folderId) : 'عام';
      const masalaBookmarkId = `masala_top_${idx + 1}`;
      const chapters = extractChapters(m.content);
      const prefix = `m${idx + 1}_`;

      children.push(
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.RIGHT,
          spacing: { before: 80, after: 60 },
          indent: { right: convertInchesToTwip(0.15) },
          children: [
            new TextRun({
              text: `${idx + 1}. `,
              font: effectiveFont,
              size: 28,
              bold: true,
              color: 'B45309',
              rightToLeft: true,
            }),
            new InternalHyperlink({
              anchor: masalaBookmarkId,
              children: [
                new TextRun({
                  text: m.title || 'مسألة بدون عنوان',
                  font: effectiveFont,
                  size: 30,
                  bold: true,
                  underline: {},
                  color: '1E3A8A',
                  rightToLeft: true,
                }),
              ],
            }),
            new TextRun({
              text: `  (${fName || 'عام'})`,
              font: effectiveFont,
              size: 24,
              color: '64748B',
              rightToLeft: true,
            }),
          ],
        })
      );

      // Sub-items for chapters & toggles inside each Masala
      chapters.forEach((ch) => {
        const isToggle = ch.kind === 'toggle';
        children.push(
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.RIGHT,
            spacing: { before: 20, after: 40 },
            indent: { right: convertInchesToTwip(0.45) },
            children: [
              new InternalHyperlink({
                anchor: `${prefix}${ch.id}`,
                children: [
                  new TextRun({
                    text: `${isToggle ? '▾ [قائمة مطوية] ' : '• '}${ch.title}`,
                    font: effectiveFont,
                    size: 24,
                    underline: {},
                    color: isToggle ? '0369A1' : '92400E',
                    rightToLeft: true,
                  }),
                ],
              }),
            ],
          })
        );
      });
    });

    activeMasail.forEach((m, idx) => {
      const folderName = m.folderId ? folderMap.get(m.folderId) : null;
      children.push(
        ...buildMasalaParagraphs(m, effectiveFont, {
          folderName,
          indexNumber: idx + 1,
          includePageBreakBefore: true,
          masailMap,
        })
      );
    });
  }

  const docTitle =
    activeMasail.length === 1
      ? activeMasail[0].title || 'مسألة علمية'
      : `جامع المسائل (${activeMasail.length} مسألة)`;
  const { headers, footers } = buildDocxHeaderFooter(docTitle, effectiveFont);

  return new Document({
    creator: 'جامع المسائل وحافظ الصحابة',
    title: docTitle,
    description: 'مستند وورد مصدر من تطبيق جامع المسائل',
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: convertInchesToTwip(0.85),
              right: convertInchesToTwip(0.9),
              bottom: convertInchesToTwip(0.85),
              left: convertInchesToTwip(0.9),
            },
          },
        },
        headers,
        footers,
        children,
      },
    ],
  });
}

export async function masalaToDocxBlob(
  masala: Masala,
  fontFamily: string = DEFAULT_ARABIC_FONT
): Promise<Blob> {
  const doc = buildMasalaDocxDocument(masala, fontFamily);
  return Packer.toBlob(doc);
}

export async function masailToDocxBlob(
  masail: Masala[],
  folders: Folder[],
  fontFamily: string = DEFAULT_ARABIC_FONT
): Promise<Blob> {
  const doc = buildMultipleMasailDocxDocument(masail, folders, fontFamily);
  return Packer.toBlob(doc);
}

function triggerBlobDownload(blob: Blob, filename: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const safeName = filename.endsWith('.docx') ? filename : `${filename}.docx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    if (document.body.contains(a)) {
      document.body.removeChild(a);
    }
    URL.revokeObjectURL(url);
  }, 2000);
  return true;
}

export async function exportMasalaToDocx(
  masala: Masala,
  fontFamily: string = DEFAULT_ARABIC_FONT
): Promise<boolean> {
  const safeFilename = (masala.title || 'مسألة')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .slice(0, 60);
  const blob = await masalaToDocxBlob(masala, fontFamily);
  return triggerBlobDownload(blob, `${safeFilename}.docx`);
}

export async function exportMultipleMasailToDocx(
  masail: Masala[],
  folders: Folder[],
  fontFamily: string = DEFAULT_ARABIC_FONT,
  customFilename?: string
): Promise<boolean> {
  const active = masail.filter((m) => !m.isDeleted && !m.isArchived);
  if (active.length === 0) return false;
  const safeDate = getTodayIsoDate();
  const defaultName =
    active.length === 1
      ? (active[0].title || 'مسألة').replace(/[/\\?%*:|"<>]/g, '_')
          .slice(0, 60)
      : `جامع_المسائل_${active.length}_مسألة_${safeDate}`;
  const blob = await masailToDocxBlob(active, folders, fontFamily);
  return triggerBlobDownload(blob, `${customFilename || defaultName}.docx`);
}
