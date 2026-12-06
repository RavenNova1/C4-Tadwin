export type BackupReason = 'pre_ai_edit' | 'manual';

export interface BackupSnapshotMeta {
  reason: BackupReason;
  timestamp: string;
  masalaId: string;
  label?: string;
  originalTitle?: string;
  wordCount?: number;
}

export interface MasalaBackupSummary {
  backupFilename: string;
  masalaId: string;
  timestamp: string;
  size: number;
  reason: BackupReason;
  label?: string;
  title?: string;
  wordCount?: number;
}

const SAFE_MASALA_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidMasalaId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_MASALA_ID_RE.test(id);
}

export function normalizeBackupReason(reason: unknown): BackupReason {
  return reason === 'manual' ? 'manual' : 'pre_ai_edit';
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
export function isValidSnapshotFilenameForMasala(filename: unknown, masalaId: string): filename is string {
  if (typeof filename !== 'string' || !isValidMasalaId(masalaId)) return false;
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..') || filename.includes('\0')) {
    return false;
  }
  const prefix = `snap_${masalaId}_`;
  if (!filename.startsWith(prefix) || !filename.endsWith('.json')) {
    return false;
  }
  const suffix = filename.slice(prefix.length, -'.json'.length);
  // Accept standard YYYY-MM-DD_HH-mm-ss(-SSS)? or safe alphanumeric/dash/underscore timestamp suffixes
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}(?:-[0-9]{1,4})?(?:_[a-zA-Z0-9]{1,8})?$/.test(
    suffix
  );
}

/**
 * Parses an ISO timestamp back from a snapshot filename when internal metadata is absent.
 */
export function parseSnapshotTimestampFromFilename(filename: string, masalaId: string): string | null {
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
 * Removes internal snapshot metadata wrapper fields before restoring a Masala document to Masail/.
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
  return reason === 'manual' ? 'نسخة يدوية' : 'قبل تعديل الذكاء الاصطناعي';
}
