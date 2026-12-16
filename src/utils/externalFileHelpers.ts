export type ExternalFileCategory =
  | 'pdf'
  | 'word'
  | 'presentation'
  | 'spreadsheet'
  | 'ebook'
  | 'text'
  | 'audio'
  | 'video'
  | 'image'
  | 'archive'
  | 'code'
  | 'other';

export type FileCardTheme = 'auto' | 'crimson' | 'parchment' | 'emerald' | 'sapphire' | 'slate';
export type FileCardLayout = 'rich' | 'compact' | 'pill';
export type FileOpenMode = 'default' | 'in-app' | 'external';

export interface ExternalFileBookmark {
  id: string;
  page?: number;
  label: string;
  note?: string;
}

export interface ExternalFileMeta {
  exists: boolean;
  isFile: boolean;
  path: string;
  name: string;
  extension: string;
  parentDir: string;
  size: number;
  modifiedAt: string;
  isPdf: boolean;
  pdfPageCount?: number | null;
}

export interface ExternalFileCategoryStyle {
  category: ExternalFileCategory;
  arabicLabel: string;
  badgeText: string;
  defaultTheme: Exclude<FileCardTheme, 'auto'>;
}

export function extractFileExtension(fileNameOrPath: string): string {
  const clean = (fileNameOrPath || '').trim().split(/[\\/]/).pop() || '';
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot >= clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

export function getFileDisplayName(fileNameOrPath: string, customName?: string): string {
  const trimmedCustom = (customName || '').trim();
  if (trimmedCustom) return trimmedCustom;
  const base = (fileNameOrPath || '').trim().split(/[\\/]/).pop() || '';
  if (!base) return 'ملف خارجي';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export function extractParentDirectory(filePath: string): string {
  const clean = (filePath || '').trim();
  if (!clean) return '';
  const sepIdx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
  return sepIdx > 0 ? clean.slice(0, sepIdx) : '';
}

export function classifyExternalFile(fileNameOrPath: string): ExternalFileCategoryStyle {
  const ext = extractFileExtension(fileNameOrPath);
  if (ext === 'pdf') {
    return {
      category: 'pdf',
      arabicLabel: 'كتاب / مستند PDF',
      badgeText: 'PDF',
      defaultTheme: 'crimson',
    };
  }
  if (ext === 'doc' || ext === 'docx' || ext === 'rtf' || ext === 'odt') {
    return {
      category: 'word',
      arabicLabel: 'مستند نصي Word',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'sapphire',
    };
  }
  if (ext === 'ppt' || ext === 'pptx' || ext === 'odp') {
    return {
      category: 'presentation',
      arabicLabel: 'عرض تقديمي',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'parchment',
    };
  }
  if (ext === 'xls' || ext === 'xlsx' || ext === 'csv' || ext === 'ods') {
    return {
      category: 'spreadsheet',
      arabicLabel: 'جدول بيانات',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'emerald',
    };
  }
  if (ext === 'epub' || ext === 'mobi' || ext === 'azw3' || ext === 'bok' || ext === 'djvu') {
    return {
      category: 'ebook',
      arabicLabel: 'كتاب إلكتروني',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'parchment',
    };
  }
  if (ext === 'txt' || ext === 'md' || ext === 'markdown') {
    return {
      category: 'text',
      arabicLabel: 'ملف نصي',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'slate',
    };
  }
  if (['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'opus', 'weba'].includes(ext)) {
    return {
      category: 'audio',
      arabicLabel: 'مقطع صوتي',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'emerald',
    };
  }
  if (['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'].includes(ext)) {
    return {
      category: 'video',
      arabicLabel: 'مقطع مرئي',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'sapphire',
    };
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'].includes(ext)) {
    return {
      category: 'image',
      arabicLabel: 'صورة خارجية',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'parchment',
    };
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
    return {
      category: 'archive',
      arabicLabel: 'أرشيف مضغوط',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'slate',
    };
  }
  if (['js', 'ts', 'tsx', 'py', 'rs', 'json', 'html', 'css', 'xml'].includes(ext)) {
    return {
      category: 'code',
      arabicLabel: 'ملف تقني',
      badgeText: ext.toUpperCase(),
      defaultTheme: 'slate',
    };
  }
  return {
    category: 'other',
    arabicLabel: 'ملف خارجي',
    badgeText: ext ? ext.toUpperCase() : 'FILE',
    defaultTheme: 'slate',
  };
}

export function formatFileSizeArabic(bytes?: number | null): string {
  const n = typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (n === 0) return '';
  if (n < 1024) return `${n} بايت`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} ك.ب`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} ج.ب`;
}

export function parsePdfPageInput(raw: string, maxPages?: number | null): number | null {
  const cleaned = String(raw || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[^\d]/g, '')
    .trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num < 1) return null;
  if (typeof maxPages === 'number' && maxPages > 0 && num > maxPages) {
    return maxPages;
  }
  return num;
}

export function normalizeExternalFileBookmarks(raw: unknown): ExternalFileBookmark[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  }
  const out: ExternalFileBookmark[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const pageNum =
      typeof obj.page === 'number' && Number.isInteger(obj.page) && obj.page >= 1
        ? obj.page
        : undefined;
    if (!label && !pageNum) continue;
    out.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `fmb_${out.length + 1}`,
      page: pageNum,
      label: label || (pageNum ? `صفحة ${pageNum}` : 'موضع محفوظ'),
      note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : undefined,
    });
  }
  return out;
}

export interface PdfStreamUrlOptions {
  page?: number | null;
  zoom?: 'page-width' | 'page-fit' | number | null;
  hideToolbar?: boolean;
}

export function buildPdfStreamUrl(
  filePath: string,
  pageOrOptions?: number | null | PdfStreamUrlOptions
): string {
  const clean = (filePath || '').trim();
  if (!clean) return '';
  const base = `/api/files/stream?path=${encodeURIComponent(clean)}`;

  const opts: PdfStreamUrlOptions =
    typeof pageOrOptions === 'object' && pageOrOptions !== null
      ? pageOrOptions
      : { page: pageOrOptions };

  const fragments: string[] = [];
  if (typeof opts.page === 'number' && Number.isInteger(opts.page) && opts.page >= 1) {
    fragments.push(`page=${opts.page}`);
  }
  if (opts.zoom === 'page-width') {
    fragments.push('view=FitH');
  } else if (opts.zoom === 'page-fit') {
    fragments.push('view=Fit');
  } else if (typeof opts.zoom === 'number' && Number.isFinite(opts.zoom) && opts.zoom > 0) {
    fragments.push(`zoom=${Math.round(opts.zoom)}`);
  }
  if (opts.hideToolbar === true) {
    fragments.push('toolbar=0&navpanes=0');
  } else if (opts.hideToolbar === false) {
    fragments.push('toolbar=1');
  }

  return fragments.length > 0 ? `${base}#${fragments.join('&')}` : base;
}

export function formatPdfCitationText(displayName: string, page?: number | null): string {
  const title = (displayName || '').trim() || 'الكتاب';
  if (typeof page === 'number' && Number.isInteger(page) && page >= 1) {
    return `«${title}» (ص ${page})`;
  }
  return `«${title}»`;
}
