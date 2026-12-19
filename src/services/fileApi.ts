import type { ExternalFileMeta } from '../utils/externalFileHelpers';

export type { ExternalFileMeta };

export interface WorkbenchLibraryFileItem {
  id: string;
  filePath: string;
  fileName: string;
  displayName: string;
  extension: string;
  fileSize: number;
  exists: boolean;
  isPdf: boolean;
  pdfPageCount?: number | null;
  targetPage?: number | null;
  note?: string;
  isStandalone?: boolean;
  bookmarks: Array<{ id: string; page?: number; label: string; note?: string }>;
  masail: Array<{ id: string; title: string; targetPage?: number | null }>;
}

export const fileApi = {
  async getLibrary(): Promise<WorkbenchLibraryFileItem[]> {
    const res = await fetch('/api/files/library');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر تحميل مكتبة الملفات');
    return Array.isArray(data.files) ? data.files : [];
  },

  async addStandaloneLibraryFiles(files: ExternalFileMeta[]): Promise<void> {
    const res = await fetch('/api/files/library/standalone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر حفظ الملفات في الطاولة');
  },

  async removeStandaloneLibraryFile(filePath: string): Promise<void> {
    const res = await fetch('/api/files/library/standalone/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر إزالة الملف');
  },
  async browse(options?: {
    title?: string;
    multiple?: boolean;
    filterPreset?: 'all' | 'pdf' | 'docs' | 'media';
    initialFileName?: string;
  }): Promise<{ cancelled: boolean; files: ExternalFileMeta[] }> {
    const res = await fetch('/api/files/browse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options || {}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر فتح نافذة اختيار الملف');
    return {
      cancelled: Boolean(data.cancelled),
      files: Array.isArray(data.files) ? data.files : [],
    };
  },

  async inspect(path: string): Promise<ExternalFileMeta> {
    const res = await fetch('/api/files/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = await res.json();
    if (!res.ok || !data.file) {
      throw new Error(data.error || 'تعذر فحص الملف');
    }
    return data.file;
  },

  async resolveDropped(payload: {
    fileName: string;
    fileSize: number;
    lastModifiedMs?: number;
  }): Promise<{ resolved: boolean; file?: ExternalFileMeta }> {
    const res = await fetch('/api/files/resolve-dropped', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) return { resolved: false };
    return {
      resolved: Boolean(data.resolved),
      file: data.file,
    };
  },

  async openExternal(path: string, page?: number | null): Promise<void> {
    const res = await fetch('/api/files/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, page: page ?? undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'تعذر فتح الملف');
    }
  },

  async openExternalUrl(url: string): Promise<void> {
    const trimmed = (url || '').trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed)) return;
    try {
      const res = await fetch('/api/files/open-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      if (res.ok) return;
    } catch {
      // fallback below
    }
    window.open(trimmed, '_blank', 'noopener,noreferrer');
  },

  async revealInExplorer(path: string): Promise<void> {
    const res = await fetch('/api/files/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'تعذر إظهار الملف في المجلد');
    }
  },
};
