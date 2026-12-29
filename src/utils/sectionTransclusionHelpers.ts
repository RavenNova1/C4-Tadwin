import { normalizeArabicForLink } from './crossLinkHelpers';
import { formatTimeRangeBadge, normalizeMediaTimestampNotes } from './mediaCommentHelpers';
import { extractCommentDocPlainText, stripRichCommentMarkup } from './exportMediaHelpers';
import { normalizeMediaMarkers } from './mediaHelpers';
import { formatMediaTimestamp } from './timestampHelpers';

export interface DocumentSectionSummary {
  title: string;
  kind: 'heading' | 'toggle';
  level: number;
  previewText: string;
  index: number;
  toggleId?: string;
}

export interface SlicedSectionResult {
  found: boolean;
  kind: 'heading' | 'toggle' | 'document';
  sectionTitle: string;
  toggleId?: string;
  nodes: any[];
  plainText: string;
}

export function createToggleId(): string {
  return `tog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export const MAX_TRANSCLUSION_DEPTH = 3;

export function makeTransclusionCycleKey(masalaId: string, sectionTitle?: string): string {
  const normSec = normalizeArabicForLink(sectionTitle || '');
  return `${masalaId}::${normSec}`;
}

export function canDescendTransclusion(
  ancestorKeys: string[],
  targetMasalaId: string,
  sectionTitle?: string,
  maxDepth = MAX_TRANSCLUSION_DEPTH
): boolean {
  if (!targetMasalaId) return false;
  if (ancestorKeys.length >= maxDepth) return false;
  const key = makeTransclusionCycleKey(targetMasalaId, sectionTitle);
  return !ancestorKeys.includes(key);
}

function collectPlainTextQuick(node: any): string {
  if (!node) return '';
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'quranVerse') return String(node.attrs?.text || '');
  if (node.type === 'masalaLink') return String(node.attrs?.title || '');
  if (node.type === 'hardBreak') return ' ';
  if (Array.isArray(node.content)) {
    return node.content.map(collectPlainTextQuick).join(node.type === 'paragraph' ? ' ' : '');
  }
  return '';
}

function getToggleTitleText(toggleNode: any): string {
  const firstChild = Array.isArray(toggleNode?.content) ? toggleNode.content[0] : null;
  if (firstChild?.type === 'toggleTitle') {
    const t = collectPlainTextQuick(firstChild).trim();
    if (t) return t;
  }
  return String(toggleNode?.attrs?.title || '').trim();
}

function getToggleBodyNodes(toggleNode: any): any[] {
  const children = Array.isArray(toggleNode?.content) ? toggleNode.content : [];
  if (children.length === 0) return [];
  const bodyChild = children.find((c: any) => c?.type === 'toggleBody');
  if (bodyChild && Array.isArray(bodyChild.content)) {
    return bodyChild.content;
  }
  if (children[0]?.type === 'toggleTitle') {
    return children.slice(1);
  }
  return children;
}

/**
 * Extracts all navigable Headings (H1-H6) and Toggle blocks from a TipTap JSON document.
 */
export function extractDocumentSections(doc: any): DocumentSectionSummary[] {
  if (!doc || !Array.isArray(doc.content)) return [];
  const sections: DocumentSectionSummary[] = [];

  const visitList = (nodes: any[]) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node) continue;

      if (node.type === 'heading') {
        const title = collectPlainTextQuick(node).replace(/\s+/g, ' ').trim();
        if (title) {
          const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 2));
          let previewText = '';
          for (let j = i + 1; j < nodes.length; j += 1) {
            const sib = nodes[j];
            if (sib?.type === 'heading') break;
            const txt = collectPlainTextQuick(sib).replace(/\s+/g, ' ').trim();
            if (txt) {
              previewText = txt.slice(0, 90);
              break;
            }
          }
          sections.push({
            title,
            kind: 'heading',
            level,
            previewText,
            index: sections.length,
          });
        }
        continue;
      }

      if (node.type === 'toggle' || node.type === 'toggleBlock') {
        const title = getToggleTitleText(node);
        const body = getToggleBodyNodes(node);
        const toggleId =
          typeof node.attrs?.toggleId === 'string' && node.attrs.toggleId.trim()
            ? node.attrs.toggleId.trim()
            : undefined;
        if (title) {
          const previewText = body
            .map((b) => collectPlainTextQuick(b).replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' ')
            .slice(0, 140);
          sections.push({
            title,
            kind: 'toggle',
            level: 3,
            previewText,
            index: sections.length,
            ...(toggleId ? { toggleId } : {}),
          });
        }
        visitList(body);
      }
    }
  };

  visitList(doc.content);
  return sections;
}

function sliceHeadingRange(siblings: any[], startIdx: number): any[] {
  const startNode = siblings[startIdx];
  const baseLevel = Math.min(6, Math.max(1, Number(startNode?.attrs?.level) || 2));
  const collected: any[] = [startNode];
  for (let i = startIdx + 1; i < siblings.length; i += 1) {
    const cur = siblings[i];
    if (cur?.type === 'heading') {
      const nextLevel = Math.min(6, Math.max(1, Number(cur.attrs?.level) || 2));
      if (nextLevel <= baseLevel) break;
    }
    collected.push(cur);
  }
  return collected;
}

/**
 * Slices a specific heading (up to the next heading of equal or higher level) or toggle block.
 * Matches `targetToggleId` first (immune to renames/edits in either toggle), then falls back to
 * diacritic- & hamza-insensitive Arabic matching on `sectionTitle`.
 */
export function sliceSectionNodes(
  doc: any,
  sectionTitle: string,
  targetToggleId?: string
): SlicedSectionResult {
  if (!doc || !Array.isArray(doc.content) || doc.content.length === 0) {
    return {
      found: false,
      kind: 'document',
      sectionTitle,
      nodes: [],
      plainText: '',
    };
  }

  const cleanToggleId = (targetToggleId || '').trim();
  if (cleanToggleId) {
    const searchById = (nodes: any[]): { title: string; body: any[] } | null => {
      for (const node of nodes) {
        if (!node) continue;
        if (node.type === 'toggle' || node.type === 'toggleBlock') {
          const nid = typeof node.attrs?.toggleId === 'string' ? node.attrs.toggleId.trim() : '';
          const body = getToggleBodyNodes(node);
          if (nid === cleanToggleId) {
            return { title: getToggleTitleText(node), body };
          }
          const nested = searchById(body);
          if (nested) return nested;
        }
      }
      return null;
    };
    const idHit = searchById(doc.content);
    if (idHit) {
      return {
        found: true,
        kind: 'toggle',
        sectionTitle: idHit.title || sectionTitle,
        toggleId: cleanToggleId,
        nodes: idHit.body,
        plainText: idHit.body.map(collectPlainTextQuick).join('\n').trim(),
      };
    }
  }

  const targetNorm = normalizeArabicForLink(sectionTitle || '');
  if (!targetNorm) {
    const previewNodes = doc.content.slice(0, 12);
    return {
      found: true,
      kind: 'document',
      sectionTitle: '',
      nodes: previewNodes,
      plainText: previewNodes.map(collectPlainTextQuick).join('\n').trim(),
    };
  }

  const searchInList = (
    nodes: any[]
  ): { kind: 'heading' | 'toggle'; sliced: any[]; toggleId?: string; matchedTitle?: string } | null => {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node) continue;

      if (node.type === 'heading') {
        const title = collectPlainTextQuick(node).replace(/\s+/g, ' ').trim();
        if (normalizeArabicForLink(title) === targetNorm) {
          return { kind: 'heading', sliced: sliceHeadingRange(nodes, i), matchedTitle: title };
        }
      }

      if (node.type === 'toggle' || node.type === 'toggleBlock') {
        const tTitle = getToggleTitleText(node);
        const body = getToggleBodyNodes(node);
        if (normalizeArabicForLink(tTitle) === targetNorm) {
          const nid = typeof node.attrs?.toggleId === 'string' ? node.attrs.toggleId.trim() : undefined;
          return { kind: 'toggle', sliced: body, toggleId: nid || undefined, matchedTitle: tTitle };
        }
        const nested = searchInList(body);
        if (nested) return nested;
      }
    }
    return null;
  };

  const exactHit = searchInList(doc.content);
  if (exactHit) {
    return {
      found: true,
      kind: exactHit.kind,
      sectionTitle: exactHit.matchedTitle || sectionTitle,
      ...(exactHit.toggleId ? { toggleId: exactHit.toggleId } : {}),
      nodes: exactHit.sliced,
      plainText: exactHit.sliced.map(collectPlainTextQuick).join('\n').trim(),
    };
  }

  return {
    found: false,
    kind: 'heading',
    sectionTitle,
    nodes: [],
    plainText: '',
  };
}

export interface LinkableBlockItem {
  blockIndex: number;
  kind: 'heading' | 'toggle' | 'paragraph' | 'quote' | 'verse' | 'listItem' | 'mediaCard' | 'mediaComment';
  text: string;
  shortLabel: string;
  sectionContext?: string;
  level?: number;
  toggleId?: string;
  bodyPreview?: string;
  /** Accurate deep-link metadata for video/audio cards and their timestamp comments/markers */
  commentId?: string;
  mediaUrl?: string;
  mediaTitle?: string;
  timeLabel?: string;
  timeSeconds?: number;
  tags?: string[];
}

export interface BlockContextPreview {
  matchedLine: string;
  beforeLine?: string;
  afterLine?: string;
  sectionTitle?: string;
  kind: string;
}

export interface ExtractedDocumentFootnote {
  index: number;
  id: string;
  note: string;
}

function buildShortBlockLabel(text: string, maxChars = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars).trimEnd() + '…';
}

/**
 * Extracts all navigable lines/blocks (headings, toggles, paragraphs, quotes, Quran verses, list items)
 * in deterministic reading order with their active enclosing section heading context.
 */
export function extractLinkableBlocks(doc: any, maxBlocks = 200): LinkableBlockItem[] {
  if (!doc || !Array.isArray(doc.content)) return [];
  const items: LinkableBlockItem[] = [];
  let currentSection = '';

  const pushBlock = (
    kind: LinkableBlockItem['kind'],
    rawText: string,
    extra?: {
      level?: number;
      sectionContext?: string;
      toggleId?: string;
      bodyPreview?: string;
      commentId?: string;
      mediaUrl?: string;
      mediaTitle?: string;
      timeLabel?: string;
      timeSeconds?: number;
      tags?: string[];
    }
  ) => {
    if (items.length >= maxBlocks) return;
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text) return;
    items.push({
      blockIndex: items.length,
      kind,
      text,
      shortLabel: buildShortBlockLabel(
        extra?.timeLabel && kind === 'mediaComment' ? `${extra.timeLabel} · ${text}` : text,
        52
      ),
      sectionContext: extra?.sectionContext || currentSection || undefined,
      level: extra?.level,
      ...(extra?.toggleId ? { toggleId: extra.toggleId } : {}),
      ...(extra?.bodyPreview ? { bodyPreview: extra.bodyPreview } : {}),
      ...(extra?.commentId ? { commentId: extra.commentId } : {}),
      ...(extra?.mediaUrl ? { mediaUrl: extra.mediaUrl } : {}),
      ...(extra?.mediaTitle ? { mediaTitle: extra.mediaTitle } : {}),
      ...(extra?.timeLabel ? { timeLabel: extra.timeLabel } : {}),
      ...(typeof extra?.timeSeconds === 'number' ? { timeSeconds: extra.timeSeconds } : {}),
      ...(extra?.tags && extra.tags.length > 0 ? { tags: extra.tags } : {}),
    });
  };

  const visit = (nodes: any[]) => {
    for (const node of nodes) {
      if (!node || items.length >= maxBlocks) continue;
      if (node.type === 'heading') {
        const title = collectPlainTextQuick(node).replace(/\s+/g, ' ').trim();
        if (title) {
          currentSection = title;
          pushBlock('heading', title, {
            level: Math.min(6, Math.max(1, Number(node.attrs?.level) || 2)),
          });
        }
        continue;
      }
      if (node.type === 'toggle' || node.type === 'toggleBlock') {
        const title = getToggleTitleText(node);
        const body = getToggleBodyNodes(node);
        const toggleId =
          typeof node.attrs?.toggleId === 'string' && node.attrs.toggleId.trim()
            ? node.attrs.toggleId.trim()
            : undefined;
        const bodyPreview = body
          .map((b) => collectPlainTextQuick(b).replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 140);
        if (title) {
          pushBlock('toggle', title, {
            sectionContext: currentSection || undefined,
            toggleId,
            bodyPreview: bodyPreview || undefined,
          });
        }
        visit(body);
        continue;
      }
      if (node.type === 'quranVerse') {
        const verseTxt = String(node.attrs?.text || '').trim();
        const surahName = String(node.attrs?.surahName || '').trim();
        const label = surahName ? `﴿${verseTxt}﴾ (${surahName})` : verseTxt;
        pushBlock('verse', label);
        continue;
      }
      if (node.type === 'scholarlyQuote' || node.type === 'blockquote' || node.type === 'callout') {
        const txt = collectPlainTextQuick(node);
        const src = String(node.attrs?.source || '').trim();
        pushBlock('quote', src ? `${txt} — (${src})` : txt);
        continue;
      }
      if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') {
        const listChildren = Array.isArray(node.content) ? node.content : [];
        for (const li of listChildren) {
          if (items.length >= maxBlocks) break;
          pushBlock('listItem', collectPlainTextQuick(li));
        }
        continue;
      }
      if (node.type === 'externalFile') {
        const title = String(node.attrs?.displayName || node.attrs?.fileName || '').trim();
        const pagePart = node.attrs?.targetPage ? ` (ص ${node.attrs.targetPage})` : '';
        if (title) pushBlock('paragraph', `📎 ${title}${pagePart}`);
        continue;
      }
      if (node.type === 'bookmarkBlock' || node.type === 'embedBlock') {
        const mediaUrl = String(node.attrs?.url || '').trim();
        const mediaTitle = String(node.attrs?.title || node.attrs?.siteName || mediaUrl || 'فيديو / مرجع').trim();
        const desc = String(node.attrs?.description || '').trim();
        const caption = String(node.attrs?.caption || '').trim();
        const notes = normalizeMediaTimestampNotes(node.attrs?.bookmarks);
        const cardPreviewParts: string[] = [];
        if (desc) cardPreviewParts.push(desc);
        if (caption) cardPreviewParts.push(caption);
        if (notes.length > 0) cardPreviewParts.push(`${notes.length} تعليق زمني`);
        pushBlock('mediaCard', mediaTitle, {
          mediaUrl: mediaUrl || undefined,
          mediaTitle,
          bodyPreview: cardPreviewParts.join(' · ').slice(0, 150) || undefined,
        });
        for (const n of notes) {
          if (items.length >= maxBlocks) break;
          const timeLabel = formatTimeRangeBadge(n.time, n.endTime);
          const bodyPlain = (
            n.doc ? extractCommentDocPlainText(n.doc) : stripRichCommentMarkup(n.label)
          )
            .replace(/\s+/g, ' ')
            .trim();
          const titleClean = (n.title || '').trim();
          const primaryText = titleClean || bodyPlain || `تعليق عند ${timeLabel}`;
          const bodyPreview =
            titleClean && bodyPlain
              ? bodyPlain.slice(0, 160)
              : bodyPlain.length > 72
                ? bodyPlain.slice(0, 160)
                : undefined;
          pushBlock('mediaComment', primaryText, {
            sectionContext: mediaTitle,
            bodyPreview,
            commentId: n.id,
            mediaUrl: mediaUrl || undefined,
            mediaTitle,
            timeLabel,
            timeSeconds: n.time,
            tags: n.tags,
          });
        }
        continue;
      }
      if (node.type === 'videoBlock' || node.type === 'audioBlock') {
        const mediaUrl = String(node.attrs?.src || '').trim();
        const mediaTitle = String(
          node.attrs?.title || node.attrs?.filename || (node.type === 'audioBlock' ? 'ملف صوتي' : 'فيديو محلي')
        ).trim();
        const source = String(node.attrs?.source || '').trim();
        const markers = normalizeMediaMarkers(node.attrs?.markers);
        const cardParts: string[] = [];
        if (source) cardParts.push(source);
        if (markers.length > 0) cardParts.push(`${markers.length} علامة زمنية`);
        pushBlock('mediaCard', mediaTitle, {
          mediaUrl: mediaUrl || undefined,
          mediaTitle,
          bodyPreview: cardParts.join(' · ').slice(0, 150) || undefined,
        });
        for (const mk of markers) {
          if (items.length >= maxBlocks) break;
          const timeLabel = formatMediaTimestamp(mk.time);
          const label = String(mk.label || '').replace(/\s+/g, ' ').trim() || `علامة عند ${timeLabel}`;
          pushBlock('mediaComment', label, {
            sectionContext: mediaTitle,
            commentId: mk.id,
            mediaUrl: mediaUrl || undefined,
            mediaTitle,
            timeLabel,
            timeSeconds: mk.time,
          });
        }
        continue;
      }
      if (node.type === 'subPaperDeck' && Array.isArray(node.attrs?.items)) {
        const deckTitle = String(node.attrs?.title || '').trim();
        for (const it of node.attrs.items) {
          if (!it || typeof it !== 'object' || items.length >= maxBlocks) continue;
          const itTitle = String(it.title || '').trim();
          const itBody = it.content
            ? collectPlainTextQuick(it.content).replace(/\s+/g, ' ').trim()
            : '';
          if (itTitle || itBody) {
            pushBlock('paragraph', itTitle || itBody, {
              sectionContext: deckTitle || 'صفحات فرعية',
              bodyPreview: itTitle && itBody ? itBody.slice(0, 140) : undefined,
            });
          }
        }
        continue;
      }
      if (node.type === 'paragraph') {
        pushBlock('paragraph', collectPlainTextQuick(node));
        continue;
      }
      if (Array.isArray(node.content)) {
        visit(node.content);
      }
    }
  };

  visit(doc.content);
  return items;
}

/**
 * Resolves a line/block/section target inside a document AST and extracts a clean
 * surrounding context window (line before, highlighted target line, line after).
 */
export function extractBlockContextPreview(
  doc: any,
  opts: {
    targetKind?: string;
    targetLabel?: string;
    targetBlockIndex?: number;
    targetBlockText?: string;
    targetToggleId?: string;
    targetCommentId?: string;
  }
): BlockContextPreview | null {
  if (!doc || !Array.isArray(doc.content)) return null;
  const blocks = extractLinkableBlocks(doc, 300);
  if (blocks.length === 0) return null;

  const cleanCommentId = (opts.targetCommentId || '').trim();
  const cleanToggleId = (opts.targetToggleId || '').trim();
  const targetQuery = normalizeArabicForLink(opts.targetBlockText || opts.targetLabel || '');
  const idxHint =
    typeof opts.targetBlockIndex === 'number' && Number.isFinite(opts.targetBlockIndex)
      ? opts.targetBlockIndex
      : -1;

  let matchedIdx = -1;

  if (cleanCommentId) {
    matchedIdx = blocks.findIndex((b) => b.commentId === cleanCommentId);
  }

  if (matchedIdx === -1 && cleanToggleId) {
    matchedIdx = blocks.findIndex((b) => b.toggleId === cleanToggleId);
  }

  if (matchedIdx === -1 && idxHint >= 0 && idxHint < blocks.length && targetQuery) {
    const candidateNorm = normalizeArabicForLink(blocks[idxHint].text);
    if (candidateNorm === targetQuery || candidateNorm.includes(targetQuery) || targetQuery.includes(candidateNorm)) {
      matchedIdx = idxHint;
    }
  }

  if (matchedIdx === -1 && targetQuery) {
    matchedIdx = blocks.findIndex((b) => normalizeArabicForLink(b.text) === targetQuery);
  }
  if (matchedIdx === -1 && targetQuery) {
    matchedIdx = blocks.findIndex((b) => {
      const nt = normalizeArabicForLink(b.text);
      return nt.includes(targetQuery) || (nt.length >= 8 && targetQuery.includes(nt));
    });
  }
  if (matchedIdx === -1 && idxHint >= 0 && idxHint < blocks.length) {
    matchedIdx = idxHint;
  }

  if (matchedIdx === -1) return null;

  const hit = blocks[matchedIdx];
  return {
    matchedLine: hit.text,
    beforeLine: matchedIdx > 0 ? blocks[matchedIdx - 1].text : undefined,
    afterLine: hit.bodyPreview || (matchedIdx + 1 < blocks.length ? blocks[matchedIdx + 1].text : undefined),
    sectionTitle: hit.sectionContext,
    kind: hit.kind,
  };
}

export interface DocMatchFingerprints {
  toggleIds: Set<string>;
  normalizedTexts: Set<string>;
}

/**
 * Extracts normalized block/toggle fingerprints from a document so target Masail blocks/sections
 * that match the current document can be highlighted directly inside the citation picker.
 */
export function collectDocMatchFingerprints(doc: any): DocMatchFingerprints {
  const toggleIds = new Set<string>();
  const normalizedTexts = new Set<string>();
  if (!doc || !Array.isArray(doc.content)) {
    return { toggleIds, normalizedTexts };
  }
  const blocks = extractLinkableBlocks(doc, 300);
  for (const b of blocks) {
    if (b.toggleId) toggleIds.add(b.toggleId);
    const norm = normalizeArabicForLink(b.text);
    if (norm.length >= 4) normalizedTexts.add(norm);
  }
  return { toggleIds, normalizedTexts };
}

export interface CrossMasalaToggleMatch {
  masalaId: string;
  masalaTitle: string;
  toggleId?: string;
  toggleTitle: string;
  matchReason: 'toggle_id' | 'exact_content';
}

/**
 * Finds toggles in OTHER active Masail matching a given toggle either by shared `toggleId`
 * (survives edits & renames on either side) or by normalized title + body text equality.
 */
export function findCrossMasalaToggleMatches(params: {
  toggleId?: string;
  toggleTitle: string;
  toggleBodyText?: string;
  currentMasalaId: string;
  masail: Array<{ id: string; title: string; isDeleted?: boolean; isArchived?: boolean; content?: any }>;
  getDoc?: (masalaId: string) => any;
}): CrossMasalaToggleMatch[] {
  const { toggleId, toggleTitle, toggleBodyText = '', currentMasalaId, masail, getDoc } = params;
  const cleanId = (toggleId || '').trim();
  const normTitle = normalizeArabicForLink(toggleTitle || '');
  const normBody = normalizeArabicForLink(toggleBodyText || '');
  if (!cleanId && normTitle.length < 3) return [];

  const results: CrossMasalaToggleMatch[] = [];
  const seenMasail = new Set<string>();

  for (const m of masail) {
    if (!m || m.id === currentMasalaId || m.isDeleted || m.isArchived || seenMasail.has(m.id)) continue;
    const doc = m.content || getDoc?.(m.id);
    if (!doc || !Array.isArray(doc.content)) continue;

    const secs = extractDocumentSections(doc);
    let hit: { title: string; toggleId?: string; reason: 'toggle_id' | 'exact_content' } | null = null;

    if (cleanId) {
      const byId = secs.find((s) => s.kind === 'toggle' && s.toggleId === cleanId);
      if (byId) {
        hit = { title: byId.title, toggleId: byId.toggleId, reason: 'toggle_id' };
      }
    }

    if (!hit && normTitle.length >= 3) {
      const byTitle = secs.find((s) => {
        if (s.kind !== 'toggle') return false;
        if (normalizeArabicForLink(s.title) !== normTitle) return false;
        if (!normBody) return true;
        const otherBodyNorm = normalizeArabicForLink(s.previewText || '');
        if (!otherBodyNorm) return true;
        return otherBodyNorm.startsWith(normBody.slice(0, 40)) || normBody.startsWith(otherBodyNorm.slice(0, 40));
      });
      if (byTitle) {
        hit = { title: byTitle.title, toggleId: byTitle.toggleId, reason: 'exact_content' };
      }
    }

    if (hit) {
      seenMasail.add(m.id);
      results.push({
        masalaId: m.id,
        masalaTitle: m.title || 'مسألة',
        toggleId: hit.toggleId,
        toggleTitle: hit.title,
        matchReason: hit.reason,
      });
    }
  }

  return results;
}

/**
 * Extracts all scholarly footnotes in exact reading order for printed Book Mode rendering.
 */
export function extractDocumentFootnotes(doc: any): ExtractedDocumentFootnote[] {
  if (!doc || typeof doc !== 'object') return [];
  const footnotes: ExtractedDocumentFootnote[] = [];

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'footnote') {
      footnotes.push({
        index: footnotes.length + 1,
        id: String(node.attrs?.id || `fn_${footnotes.length + 1}`),
        note: String(node.attrs?.note || '').trim(),
      });
      return;
    }
    if (node.type === 'subPaperDeck' && Array.isArray(node.attrs?.items)) {
      for (const it of node.attrs.items) {
        if (it && typeof it === 'object' && it.content) {
          walk(it.content);
        }
      }
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  walk(doc);
  return footnotes;
}
