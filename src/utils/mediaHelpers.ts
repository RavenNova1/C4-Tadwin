export type MediaKind = 'audio' | 'video';

export interface MediaMarker {
  id: string;
  time: number;
  label: string;
}

const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'opus', 'weba']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv']);

const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/opus',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  ogv: 'video/ogg',
  mkv: 'video/x-matroska',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

export function getFileExtension(filename: string): string {
  if (!filename || typeof filename !== 'string') return '';
  const base = filename.split(/[\\/]/).pop() || '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
  return base.slice(dotIdx + 1).toLowerCase();
}

export function classifyMediaFile(filename: string, mimeType?: string): MediaKind | null {
  const ext = getFileExtension(filename);
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';

  const mime = (mimeType || '').toLowerCase().trim();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';

  return null;
}

export function getMediaMimeType(filename: string, fallback?: string): string {
  const ext = getFileExtension(filename);
  if (ext && MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  if (fallback && fallback.trim()) return fallback.trim();
  return 'application/octet-stream';
}

export function buildSafeMediaFilename(
  kind: MediaKind,
  originalName: string,
  timestamp = Date.now(),
  hexHash = '00000000'
): string {
  const baseName = (originalName || '').split(/[\\/]/).pop() || '';
  const ext = getFileExtension(baseName) || (kind === 'audio' ? 'mp3' : 'mp4');
  const rawStem = baseName.replace(/\.[^.]+$/, '');
  const cleanedStem = rawStem
    .replace(/[^\u0600-\u06FFa-zA-Z0-9._ -]/g, '')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 64);

  const prefix = kind === 'audio' ? 'aud' : 'vid';
  const safeStem = cleanedStem || (kind === 'audio' ? 'audio' : 'video');
  const safeHash = (hexHash || '0000').replace(/[^a-fA-F0-9]/g, '').slice(0, 8) || '0000';
  return `${prefix}_${timestamp}_${safeHash}_${safeStem}.${ext}`;
}

export function getDisplayMediaTitle(filename: string, fallback = 'ملف وسائط'): string {
  if (!filename || typeof filename !== 'string') return fallback;
  const base = filename.split(/[\\/]/).pop() || filename;
  const withoutPrefix = base.replace(/^(?:aud|vid|img)_\d+_[a-f0-9]+_/i, '');
  const withoutExt = withoutPrefix.replace(/\.[^.]+$/, '');
  const readable = withoutExt.replace(/_/g, ' ').trim();
  return readable || fallback;
}

export function formatMediaFileSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/**
 * Converts Arabic-Indic and Eastern Arabic digits into ASCII digits for effortless Arabic time entry.
 */
function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[،,]/g, '.');
}

/**
 * Parses seconds ("42", "12.5"), MM:SS ("1:30", "02:05.5"), or HH:MM:SS ("1:04:20") into seconds.
 */
export function parseMediaTimeInput(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = normalizeDigits(raw).trim();
  if (!cleaned) return null;

  const parts = cleaned.split(':').map((p) => p.trim());
  if (parts.length === 1) {
    const val = Number(parts[0]);
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 10) / 10 : null;
  }
  if (parts.length === 2) {
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0) return null;
    return Math.round((mins * 60 + secs) * 10) / 10;
  }
  if (parts.length === 3) {
    const hrs = Number(parts[0]);
    const mins = Number(parts[1]);
    const secs = Number(parts[2]);
    if (
      !Number.isFinite(hrs) ||
      !Number.isFinite(mins) ||
      !Number.isFinite(secs) ||
      hrs < 0 ||
      mins < 0 ||
      secs < 0
    ) {
      return null;
    }
    return Math.round((hrs * 3600 + mins * 60 + secs) * 10) / 10;
  }
  return null;
}

/**
 * Formats a time in seconds cleanly into MM:SS or H:MM:SS (preserving .1s fractional precision only when non-integer).
 */
export function formatMediaTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '';
  }
  const rounded = Math.round(seconds * 10) / 10;
  const totalWhole = Math.floor(rounded);
  const frac = Math.round((rounded - totalWhole) * 10);
  const hrs = Math.floor(totalWhole / 3600);
  const mins = Math.floor((totalWhole % 3600) / 60);
  const secs = totalWhole % 60;

  const secStr = String(secs).padStart(2, '0') + (frac > 0 ? `.${frac}` : '');
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${secStr}`;
  }
  return `${mins}:${secStr}`;
}

export function resolveSegmentLoopBounds(
  startSec: number | null | undefined,
  endSec: number | null | undefined,
  duration?: number | null
): { start: number; end: number; isValid: boolean } {
  const s = typeof startSec === 'number' && Number.isFinite(startSec) ? Math.max(0, startSec) : null;
  let e = typeof endSec === 'number' && Number.isFinite(endSec) ? Math.max(0, endSec) : null;

  if (s === null || e === null) {
    return { start: s ?? 0, end: e ?? 0, isValid: false };
  }
  if (duration && Number.isFinite(duration) && duration > 0) {
    e = Math.min(e, duration);
  }
  const isValid = e > s + 0.1;
  return { start: s, end: e, isValid };
}

export function shouldWrapSegmentLoop(
  currentTime: number,
  startSec: number | null | undefined,
  endSec: number | null | undefined,
  enabled: boolean,
  duration?: number | null
): boolean {
  if (!enabled || !Number.isFinite(currentTime)) return false;
  const bounds = resolveSegmentLoopBounds(startSec, endSec, duration);
  if (!bounds.isValid) return false;
  return currentTime >= bounds.end - 0.05 || currentTime < bounds.start - 0.25;
}

export function normalizeMediaMarkers(raw: unknown): MediaMarker[] {
  if (!Array.isArray(raw)) return [];
  const valid: MediaMarker[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const time = Number(rec.time);
    if (!Number.isFinite(time) || time < 0) continue;
    valid.push({
      id: typeof rec.id === 'string' && rec.id ? rec.id : `mk_${Math.round(time * 10)}_${valid.length}`,
      time: Math.round(time * 10) / 10,
      label: typeof rec.label === 'string' ? rec.label.trim() : '',
    });
  }
  valid.sort((a, b) => a.time - b.time);
  return valid;
}

export const MEDIA_PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export type ByteRangeParseResult =
  | { status: 'full' }
  | { status: 'partial'; start: number; end: number; chunkSize: number }
  | { status: 'unsatisfiable' };

/**
 * Parses an HTTP Range header (RFC 7233) for reliable 206 Partial Content streaming of MP4/MP3 files.
 */
export function parseByteRange(
  rangeHeader: string | undefined | null,
  fileSize: number
): ByteRangeParseResult {
  if (!rangeHeader || typeof rangeHeader !== 'string' || !Number.isFinite(fileSize) || fileSize <= 0) {
    return { status: 'full' };
  }
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return { status: 'full' };
  }

  // Handle the first byte-range-spec (browsers request single ranges for HTML5 media seeking)
  const firstSpec = trimmed.slice(6).split(',')[0].trim();
  const dashIdx = firstSpec.indexOf('-');
  if (dashIdx === -1) {
    return { status: 'unsatisfiable' };
  }

  const startStr = firstSpec.slice(0, dashIdx).trim();
  const endStr = firstSpec.slice(dashIdx + 1).trim();

  let start: number;
  let end: number;

  if (startStr === '' && endStr !== '') {
    // Suffix byte range: bytes=-500 (last 500 bytes)
    const suffixLen = Number(endStr);
    if (!Number.isInteger(suffixLen) || suffixLen <= 0) {
      return { status: 'unsatisfiable' };
    }
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else if (startStr !== '') {
    start = Number(startStr);
    end = endStr === '' ? fileSize - 1 : Number(endStr);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0) {
      return { status: 'unsatisfiable' };
    }
    if (start >= fileSize) {
      return { status: 'unsatisfiable' };
    }
    end = Math.min(end, fileSize - 1);
    if (end < start) {
      return { status: 'unsatisfiable' };
    }
  } else {
    return { status: 'unsatisfiable' };
  }

  return {
    status: 'partial',
    start,
    end,
    chunkSize: end - start + 1,
  };
}

