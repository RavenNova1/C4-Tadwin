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
  kind: 'heading' | 'quote' | 'callout' | 'paragraph';
  text: string;
  tipTapNode?: any;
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
  if (Array.isArray(node.content)) {
    return node.content.map(collectNodeInlineText).join('');
  }
  return '';
}

export function extractSnapshotParagraphs(payload: {
  content?: any;
  plainText?: string;
}): SnapshotPreviewBlock[] {
  const blocks: SnapshotPreviewBlock[] = [];
  const doc = payload?.content;

  if (doc && typeof doc === 'object' && Array.isArray(doc.content)) {
    for (const node of doc.content) {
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
      } else if (node.type === 'toggle') {
        const title =
          typeof node.attrs?.title === 'string' && node.attrs.title.trim()
            ? node.attrs.title.trim()
            : '';
        const body = collectNodeInlineText(node).trim();
        const text = title && body && !body.startsWith(title) ? `${title}\n${body}` : body || title;
        if (text) blocks.push({ kind: 'heading', text, tipTapNode: node });
      } else if (node.type === 'quranVerse') {
        const verse = typeof node.attrs?.text === 'string' ? node.attrs.text.trim() : '';
        const surah = typeof node.attrs?.surahName === 'string' ? node.attrs.surahName.trim() : '';
        const txt = surah ? `﴿${verse}﴾ [${surah}]` : verse;
        if (txt) blocks.push({ kind: 'quote', text: txt, tipTapNode: node });
      } else {
        const text = collectNodeInlineText(node).trim();
        if (text) blocks.push({ kind: 'paragraph', text, tipTapNode: node });
      }
    }
  }

  if (blocks.length === 0 && typeof payload?.plainText === 'string' && payload.plainText.trim()) {
    for (const line of payload.plainText.replace(/\r\n/g, '\n').split('\n')) {
      const clean = line.trim();
      if (clean) blocks.push({ kind: 'paragraph', text: clean });
    }
  }

  return blocks;
}
