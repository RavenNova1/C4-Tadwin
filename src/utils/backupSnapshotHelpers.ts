import { formatTimeRangeBadge, normalizeMediaTimestampNotes } from './mediaCommentHelpers';
import { formatMediaTimestamp } from './timestampHelpers';
import { normalizeMediaMarkers } from './mediaHelpers';
import {
  extractCommentDocPlainText,
  sortMediaCommentsForExport,
  stripRichCommentMarkup,
} from './exportMediaHelpers';
import { normalizeSubPaperItems } from './subPaperDeckHelpers';

export type BackupReason = 'pre_ai_edit' | 'manual' | 'auto_guard' | 'pre_restore';

export interface BackupSnapshotMeta {
  reason: BackupReason;
  timestamp: string;
  masalaId: string;
  label?: string;
  originalTitle?: string;
  wordCount?: number;
  pinned?: boolean;
}

export interface MasalaBackupSummary {
  backupFilename: string;
  masalaId: string;
  timestamp: string;
  size: number;
  storedSize?: number;
  isDelta?: boolean;
  reason: BackupReason;
  label?: string;
  title?: string;
  masalaTitle?: string;
  wordCount?: number;
  pinned?: boolean;
}

export interface SnapshotDiffSegment {
  kind: 'same' | 'removed' | 'added';
  text: string;
}

export interface SnapshotDiffResult {
  segments: SnapshotDiffSegment[];
  removedCount: number;
  addedCount: number;
  sameCount: number;
}

export interface SnapshotPreviewBlock {
  kind: 'heading' | 'quote' | 'callout' | 'paragraph' | 'media' | 'draft';
  text: string;
  tipTapNode?: any;
  meta?: {
    badge?: string;
    url?: string;
    comments?: Array<{
      id: string;
      timeLabel: string;
      title?: string;
      body: string;
      pinned?: boolean;
      tags?: string[];
    }>;
  };
}

const SAFE_MASALA_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidMasalaId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_MASALA_ID_RE.test(id);
}

export function normalizeBackupReason(reason: unknown): BackupReason {
  if (reason === 'manual' || reason === 'auto_guard' || reason === 'pre_restore') {
    return reason;
  }
  return 'pre_ai_edit';
}

export function normalizeBackupLabel(label: unknown): string | undefined {
  if (typeof label !== 'string') return undefined;
  const trimmed = label.trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : undefined;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

/**
 * Generates a collision-resistant, lexicographically sortable snapshot filename:
 *   snap_[masalaId]_[YYYY-MM-DD]_[HH-mm-ss-SSS].json
 */
export function buildSnapshotFilename(masalaId: string, date: Date = new Date()): string {
  if (!isValidMasalaId(masalaId)) {
    throw new Error('معرّف المسألة غير صالح لإنشاء نسخة احتياطية');
  }
  const yyyy = date.getUTCFullYear();
  const mm = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const hh = pad2(date.getUTCHours());
  const min = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  const ms = pad3(date.getUTCMilliseconds());
  return `snap_${masalaId}_${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}-${ms}.json`;
}

/**
 * Validates that a snapshot filename is a pure basename (no path separators or traversal)
 * belonging strictly to the given masalaId.
 */
export function isValidSnapshotFilenameForMasala(
  filename: unknown,
  masalaId: string
): filename is string {
  if (typeof filename !== 'string' || !isValidMasalaId(masalaId)) return false;
  if (
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('..') ||
    filename.includes('\0')
  ) {
    return false;
  }
  const prefix = `snap_${masalaId}_`;
  if (!filename.startsWith(prefix) || !filename.endsWith('.json')) {
    return false;
  }
  const suffix = filename.slice(prefix.length, -'.json'.length);
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}(?:-[0-9]{1,4})?(?:_[a-zA-Z0-9]{1,8})?$/.test(
    suffix
  );
}

/**
 * Parses an ISO timestamp back from a snapshot filename when internal metadata is absent.
 */
export function parseSnapshotTimestampFromFilename(
  filename: string,
  masalaId: string
): string | null {
  if (!isValidSnapshotFilenameForMasala(filename, masalaId)) return null;
  const prefix = `snap_${masalaId}_`;
  const suffix = filename.slice(prefix.length, -'.json'.length);
  const m = suffix.match(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-(\d{1,3}))?/);
  if (!m) return null;
  const [, datePart, hh, mm, ss, ms = '000'] = m;
  const iso = `${datePart}T${hh}:${mm}:${ss}.${ms.padStart(3, '0')}Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Removes internal snapshot metadata wrapper fields before restoring a Masala document.
 */
export function stripInternalBackupMeta<T extends Record<string, any>>(doc: T): Omit<T, '_backupMeta'> {
  if (!doc || typeof doc !== 'object') return doc;
  const { _backupMeta: _ignored, ...rest } = doc;
  return rest;
}

export function formatBackupSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getBackupReasonLabel(reason: BackupReason): string {
  switch (reason) {
    case 'manual':
      return 'لقطة يدوية';
    case 'auto_guard':
      return 'حماية تلقائية';
    case 'pre_restore':
      return 'قبل الاستعادة';
    case 'pre_ai_edit':
    default:
      return 'قبل تعديل المساعد';
  }
}

export function formatWordDeltaArabic(
  snapshotWords?: number,
  currentWords?: number
): { label: string; tone: 'positive' | 'negative' | 'neutral' } | null {
  if (typeof snapshotWords !== 'number' || typeof currentWords !== 'number') return null;
  const diff = snapshotWords - currentWords;
  if (diff === 0) return { label: 'مطابق في عدد الكلمات', tone: 'neutral' };
  if (diff > 0) return { label: `+${diff} كلمة في اللقطة`, tone: 'positive' };
  return { label: `${diff} كلمة مقارنة بالحالي`, tone: 'negative' };
}

/**
 * Computes a clean line-level LCS diff between an archived snapshot and the current Masala text.
 * Lines present in `snapshotText` but missing from `currentText` are marked `'removed'`
 * (what may have been lost or altered since the snapshot).
 */
export function computeSnapshotLineDiff(
  snapshotText: string,
  currentText: string
): SnapshotDiffResult {
  const splitLines = (s: string) =>
    (s || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);

  const a = splitLines(snapshotText);
  const b = splitLines(currentText);

  if (a.length === 0 && b.length === 0) {
    return { segments: [], removedCount: 0, addedCount: 0, sameCount: 0 };
  }

  // Fallback for huge docs to stay instant without O(N*M) DP memory spikes
  if (a.length * b.length > 160_000) {
    const bSet = new Set(b);
    const aSet = new Set(a);
    const segments: SnapshotDiffSegment[] = [];
    let removedCount = 0;
    let addedCount = 0;
    let sameCount = 0;
    for (const line of a) {
      if (bSet.has(line)) {
        segments.push({ kind: 'same', text: line });
        sameCount++;
      } else {
        segments.push({ kind: 'removed', text: line });
        removedCount++;
      }
    }
    for (const line of b) {
      if (!aSet.has(line)) {
        segments.push({ kind: 'added', text: line });
        addedCount++;
      }
    }
    return { segments, removedCount, addedCount, sameCount };
  }

  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const segments: SnapshotDiffSegment[] = [];
  let i = 0;
  let j = 0;
  let removedCount = 0;
  let addedCount = 0;
  let sameCount = 0;

  while (i < n && j < m) {
    if (a[i] === b[j]) {
      segments.push({ kind: 'same', text: a[i] });
      sameCount++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      segments.push({ kind: 'removed', text: a[i] });
      removedCount++;
      i++;
    } else {
      segments.push({ kind: 'added', text: b[j] });
      addedCount++;
      j++;
    }
  }

  while (i < n) {
    segments.push({ kind: 'removed', text: a[i++] });
    removedCount++;
  }
  while (j < m) {
    segments.push({ kind: 'added', text: b[j++] });
    addedCount++;
  }

  return { segments, removedCount, addedCount, sameCount };
}

function collectNodeInlineText(node: any): string {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mediaTimestamp') {
    const lbl = node.attrs?.label || formatMediaTimestamp(Number(node.attrs?.seconds) || 0);
    const mt = typeof node.attrs?.mediaTitle === 'string' ? node.attrs.mediaTitle.trim() : '';
    return mt ? `[${lbl} · ${mt}]` : `[${lbl}]`;
  }
  if (node.type === 'linkMention') {
    return String(node.attrs?.title || node.attrs?.url || 'رابط');
  }
  if (node.type === 'masalaLink') {
    return `«${String(node.attrs?.title || 'مسألة')}»`;
  }
  if (node.type === 'dateChip') {
    return String(node.attrs?.label || node.attrs?.isoDate || '');
  }
  if (node.type === 'footnote') {
    const note = typeof node.attrs?.note === 'string' ? node.attrs.note.trim() : '';
    return note ? `[حاشية: ${note}]` : '[حاشية]';
  }
  if (node.type === 'quranVerse') {
    const verse = typeof node.attrs?.text === 'string' ? node.attrs.text.trim() : '';
    const surah = typeof node.attrs?.surahName === 'string' ? node.attrs.surahName.trim() : '';
    return surah ? `﴿${verse}﴾ [${surah}]` : verse ? `﴿${verse}﴾` : '';
  }
  if (node.type === 'subPaperDeck') {
    const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
    const items = normalizeSubPaperItems(node.attrs?.items);
    const parts: string[] = [];
    if (deckTitle) parts.push(deckTitle);
    for (const it of items) {
      const body = it.content ? collectNodeInlineText(it.content).trim() : '';
      parts.push(body ? `• ${it.title}: ${body}` : `• ${it.title}`);
    }
    return parts.join('\n');
  }
  if (Array.isArray(node.content)) {
    const sep = [
      'doc',
      'toggleBody',
      'scholarlyQuote',
      'callout',
      'blockquote',
      'bulletList',
      'orderedList',
      'taskList',
    ].includes(node.type)
      ? '\n'
      : '';
    return node.content.map(collectNodeInlineText).filter(Boolean).join(sep);
  }
  return '';
}

export function extractSnapshotParagraphs(payload: {
  content?: any;
  plainText?: string;
  draftContent?: any;
  draftPlainText?: string;
}): SnapshotPreviewBlock[] {
  const blocks: SnapshotPreviewBlock[] = [];
  const doc = payload?.content;

  const visitNodes = (nodes: any[]) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'heading') {
        const text = collectNodeInlineText(node).trim();
        if (text) blocks.push({ kind: 'heading', text, tipTapNode: node });
      } else if (node.type === 'scholarlyQuote') {
        const text = collectNodeInlineText(node).trim();
        const src = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
        const combined = src ? `${text}\n(${src})` : text;
        if (combined.trim()) blocks.push({ kind: 'quote', text: combined.trim(), tipTapNode: node });
      } else if (node.type === 'callout') {
        const text = collectNodeInlineText(node).trim();
        if (text) blocks.push({ kind: 'callout', text, tipTapNode: node });
      } else if (node.type === 'toggle' || node.type === 'toggleBlock') {
        const titleChild = Array.isArray(node.content)
          ? node.content.find((c: any) => c?.type === 'toggleTitle')
          : null;
        const bodyChild = Array.isArray(node.content)
          ? node.content.find((c: any) => c?.type === 'toggleBody')
          : null;
        const title =
          (titleChild ? collectNodeInlineText(titleChild).trim() : '') ||
          (typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '');
        const body = bodyChild
          ? collectNodeInlineText(bodyChild).trim()
          : collectNodeInlineText(node).trim();
        const text = title && body && !body.startsWith(title) ? `▾ ${title}\n${body}` : body || (title ? `▾ ${title}` : '');
        if (text) blocks.push({ kind: 'heading', text, tipTapNode: node });
      } else if (node.type === 'quranVerse') {
        const verse = typeof node.attrs?.text === 'string' ? node.attrs.text.trim() : '';
        const surah = typeof node.attrs?.surahName === 'string' ? node.attrs.surahName.trim() : '';
        const txt = surah ? `﴿${verse}﴾ [${surah}]` : verse;
        if (txt) blocks.push({ kind: 'quote', text: txt, tipTapNode: node });
      } else if (node.type === 'bookmarkBlock' || node.type === 'embedBlock') {
        const isEmbed = node.type === 'embedBlock';
        const url = typeof node.attrs?.url === 'string' ? node.attrs.url.trim() : '';
        const title = String(node.attrs?.title || url || (isEmbed ? 'فيديو مضمّن' : 'بطاقة مرجعية')).trim();
        const desc = typeof node.attrs?.description === 'string' ? node.attrs.description.trim() : '';
        const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
        const notes = sortMediaCommentsForExport(normalizeMediaTimestampNotes(node.attrs?.bookmarks));
        const lines = [title];
        if (desc) lines.push(desc);
        if (caption) lines.push(`(${caption})`);
        blocks.push({
          kind: 'media',
          text: lines.join('\n'),
          tipTapNode: node,
          meta: {
            badge: isEmbed ? '📺 فيديو مضمّن' : '🔖 بطاقة فيديو / مرجع',
            url: url || undefined,
            comments: notes.map((n) => ({
              id: n.id,
              timeLabel: formatTimeRangeBadge(n.time, n.endTime),
              title: n.edgeBookmark?.label
                ? `${n.title ? `${n.title} · ` : ''}🏷 ${n.edgeBookmark.label}`
                : n.title,
              body: n.doc ? extractCommentDocPlainText(n.doc) : stripRichCommentMarkup(n.label),
              pinned: n.pinned,
              tags: n.tags,
            })),
          },
        });
      } else if (node.type === 'audioBlock' || node.type === 'videoBlock') {
        const isAudio = node.type === 'audioBlock';
        const title = String(node.attrs?.title || node.attrs?.filename || (isAudio ? 'ملف صوتي' : 'فيديو محلي')).trim();
        const source = typeof node.attrs?.source === 'string' ? node.attrs.source.trim() : '';
        const markers = normalizeMediaMarkers(node.attrs?.markers);
        const ls = typeof node.attrs?.loopStart === 'number' && Number.isFinite(node.attrs.loopStart) ? node.attrs.loopStart : null;
        const le = typeof node.attrs?.loopEnd === 'number' && Number.isFinite(node.attrs.loopEnd) ? node.attrs.loopEnd : null;
        const abLine = ls !== null && le !== null && le > ls ? `A→B: ${formatMediaTimestamp(ls)} – ${formatMediaTimestamp(le)}` : '';
        const lines = [title];
        if (source) lines.push(source);
        if (abLine) lines.push(abLine);
        blocks.push({
          kind: 'media',
          text: lines.join('\n'),
          tipTapNode: node,
          meta: {
            badge: isAudio ? '🔊 صوت محلي' : '🎬 فيديو محلي',
            comments: markers.map((mk) => ({
              id: mk.id,
              timeLabel: formatMediaTimestamp(mk.time),
              body: mk.label || '',
            })),
          },
        });
      } else if (node.type === 'image') {
        const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
        const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt.trim() : '';
        blocks.push({
          kind: 'media',
          text: caption || alt || 'صورة توثيقية',
          tipTapNode: node,
          meta: { badge: '🖼 صورة توثيقية' },
        });
      } else if (node.type === 'externalFile') {
        const name = String(node.attrs?.displayName || node.attrs?.fileName || 'ملف مرتبط').trim();
        const page = node.attrs?.targetPage ? ` (ص ${node.attrs.targetPage})` : '';
        const note = typeof node.attrs?.note === 'string' ? node.attrs.note.trim() : '';
        blocks.push({
          kind: 'media',
          text: note ? `${name}${page}\n${note}` : `${name}${page}`,
          tipTapNode: node,
          meta: { badge: '📎 ملف مرتبط' },
        });
      } else if (node.type === 'sectionTransclusion') {
        const mTitle = String(node.attrs?.masalaTitle || 'مسألة');
        const sec = String(node.attrs?.sectionTitle || '');
        blocks.push({
          kind: 'quote',
          text: sec ? `${mTitle} › ${sec}` : mTitle,
          tipTapNode: node,
          meta: { badge: '📑 قسم مضمّن' },
        });
      } else if (node.type === 'subPaperDeck') {
        const deckTitle = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
        const bmLabel =
          typeof node.attrs?.edgeBookmark?.label === 'string'
            ? node.attrs.edgeBookmark.label.trim()
            : '';
        const items = normalizeSubPaperItems(node.attrs?.items);
        const lines: string[] = [];
        if (deckTitle) lines.push(deckTitle);
        for (const it of items) {
          const body = it.content ? collectNodeInlineText(it.content).trim() : '';
          lines.push(body ? `• ${it.title}:\n${body}` : `• ${it.title}`);
        }
        const badgeParts = [`🗂 صفحات فرعية (${items.length})`];
        if (bmLabel) badgeParts.push(`🏷 ${bmLabel}`);
        blocks.push({
          kind: 'callout',
          text: lines.join('\n\n') || 'بطاقات صفحات فرعية',
          tipTapNode: node,
          meta: { badge: badgeParts.join(' · ') },
        });
      } else if (node.type === 'table' && Array.isArray(node.content)) {
        const tableLines = node.content
          .map((row: any) =>
            (Array.isArray(row?.content) ? row.content : [])
              .map((cell: any) => collectNodeInlineText(cell).replace(/\s+/g, ' ').trim())
              .join(' | ')
          )
          .filter(Boolean);
        if (tableLines.length > 0) {
          blocks.push({ kind: 'paragraph', text: tableLines.join('\n'), tipTapNode: node });
        }
      } else {
        const text = collectNodeInlineText(node).trim();
        if (text) blocks.push({ kind: 'paragraph', text, tipTapNode: node });
      }
    }
  };

  if (doc && typeof doc === 'object' && Array.isArray(doc.content)) {
    visitNodes(doc.content);
  }

  if (blocks.length === 0 && typeof payload?.plainText === 'string' && payload.plainText.trim()) {
    for (const line of payload.plainText.replace(/\r\n/g, '\n').split('\n')) {
      const clean = line.trim();
      if (clean) blocks.push({ kind: 'paragraph', text: clean });
    }
  }

  // Include corresponding Masala Draft (المسودة) if present in the snapshot
  const draftTxt =
    (typeof payload?.draftPlainText === 'string' && payload.draftPlainText.trim()) ||
    (payload?.draftContent ? collectNodeInlineText(payload.draftContent).trim() : '');
  if (draftTxt) {
    blocks.push({
      kind: 'draft',
      text: draftTxt,
      meta: { badge: '📝 المسودة المحفوظة' },
    });
  }

  return blocks;
}
