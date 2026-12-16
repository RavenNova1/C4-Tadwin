// Client-side API bridge for Unified Master Hub
// All endpoint paths and request/response contracts are defined in `src/shared/apiContract.ts`.

import {
  API_ENDPOINTS,
  type BookmarkData,
  type BookmarkItem,
  type FinishedBookItem,
  type FinishedBookSection,
  type HadithDetailResponse,
  type HadithSearchResponse,
  type HadithStatusResponse,
  type HadithTreeRequest,
  type HadithTreeResponse,
  type LinkPreviewResponse,
  type NarratorDetailResponse,
  type NarratorSummaryItem,
  type QuranTadabburRecord,
  type QuranTadabburSummary,
  type ReadingLog,
  type ReadingQueueItem,
  type ReadingQueueTier,
  type SahabahData,
  type SahabahGroup,
  type SahabahMember,
  type SahabahTree,
  type SahabahTreeEdge,
  type SahabahTreeNode,
  type SahabahTreeRelation,
  type SahabahTreeRole,
  type SahabahTreesData,
  type SaveQuranTadabburRequest,
} from '../shared/apiContract';

export type {
  BookmarkData,
  BookmarkItem,
  FinishedBookItem,
  FinishedBookSection,
  LinkPreviewResponse,
  QuranTadabburRecord,
  QuranTadabburSummary,
  ReadingLog,
  ReadingQueueItem,
  ReadingQueueTier,
  SahabahData,
  SahabahGroup,
  SahabahMember,
  SahabahTree,
  SahabahTreeEdge,
  SahabahTreeNode,
  SahabahTreeRelation,
  SahabahTreeRole,
  SahabahTreesData,
};

export const hubApi = {
  // 1. Sahabah & Tabiin
  async getSahabah(section: 'sahabah' | 'tabiin' = 'sahabah'): Promise<SahabahData> {
    const res = await fetch(API_ENDPOINTS.sahabah.data(section));
    if (!res.ok) throw new Error('Failed to load Sahabah data');
    return (await res.json()) as SahabahData;
  },
  async saveSahabah(data: SahabahData, section: 'sahabah' | 'tabiin' = 'sahabah'): Promise<void> {
    const res = await fetch(API_ENDPOINTS.sahabah.data(section), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('تعذر حفظ بيانات الصحابة والتابعين');
  },
  async getSahabahTrees(): Promise<SahabahTreesData> {
    const res = await fetch(API_ENDPOINTS.sahabah.trees, { cache: 'no-store' });
    if (!res.ok) throw new Error('تعذر تحميل شجرات الأنساب');
    return (await res.json()) as SahabahTreesData;
  },
  async saveSahabahTrees(data: SahabahTreesData): Promise<void> {
    const res = await fetch(API_ENDPOINTS.sahabah.trees, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('تعذر حفظ شجرات الأنساب');
  },

  // 2. Bookmarks & Reading Logs
  async getBookmarks(): Promise<BookmarkData> {
    const res = await fetch(API_ENDPOINTS.bookmarks.data);
    if (!res.ok) throw new Error('Failed to load Bookmarks');
    return (await res.json()) as BookmarkData;
  },
  async saveBookmarks(data: BookmarkData): Promise<void> {
    const res = await fetch(API_ENDPOINTS.bookmarks.data, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('تعذر حفظ بيانات المكتبة');
  },
  async getBookmarkConfig(): Promise<Record<string, unknown>> {
    const res = await fetch(API_ENDPOINTS.bookmarks.config);
    if (!res.ok) return {};
    return (await res.json()) as Record<string, unknown>;
  },
  async saveBookmarkConfig(cfg: Record<string, unknown>): Promise<void> {
    const res = await fetch(API_ENDPOINTS.bookmarks.config, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    });
    if (!res.ok) throw new Error('تعذر حفظ إعدادات المكتبة');
  },
  async browseBookmarkPdf(): Promise<{ cancelled: boolean; path: string | null }> {
    const res = await fetch(API_ENDPOINTS.bookmarks.browsePdf, { method: 'POST' });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || 'تعذر فتح نافذة اختيار ملف PDF');
    return {
      cancelled: Boolean(data?.cancelled),
      path: typeof data?.path === 'string' && data.path ? data.path : null,
    };
  },
  async openBookmarkPdf(filePath: string): Promise<void> {
    const res = await fetch(API_ENDPOINTS.bookmarks.openPdf, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.error || 'تعذر فتح ملف PDF');
    }
  },

  // 3. Quran Tadabbur (SQLite `quran_tadabbur` inside `aljami.db`)
  async getQuranTadabburList(): Promise<QuranTadabburSummary[]> {
    const res = await fetch(API_ENDPOINTS.quran.tadabburList);
    if (!res.ok) throw new Error('تعذر تحميل فهرس التدبر القرآني');
    const data = await res.json();
    return Array.isArray(data?.items) ? (data.items as QuranTadabburSummary[]) : [];
  },
  async getQuranTadabbur(surahNumber: number): Promise<QuranTadabburRecord> {
    const res = await fetch(API_ENDPOINTS.quran.tadabburBySurah(surahNumber));
    if (!res.ok) throw new Error('تعذر تحميل تدبر السورة');
    return (await res.json()) as QuranTadabburRecord;
  },
  async saveQuranTadabbur(
    surahNumber: number,
    payload: SaveQuranTadabburRequest
  ): Promise<QuranTadabburRecord> {
    const res = await fetch(API_ENDPOINTS.quran.tadabburBySurah(surahNumber), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('تعذر حفظ تدبر السورة');
    const data = await res.json();
    return data.item as QuranTadabburRecord;
  },

  // 3b. Tilawa — Custom Quran Recitation Timeline & Stitch Store (`aljami.db` kv_store + external Opus audio)
  async getTilawaData(): Promise<Record<string, unknown>> {
    const res = await fetch(API_ENDPOINTS.tilawa.data);
    if (!res.ok) throw new Error('تعذر تحميل بيانات تلاوة');
    return (await res.json()) as Record<string, unknown>;
  },
  async saveTilawaData(data: unknown): Promise<void> {
    const res = await fetch(API_ENDPOINTS.tilawa.data, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('تعذر حفظ بيانات تلاوة');
  },
  async getTilawaFfmpegStatus(): Promise<{
    available: boolean;
    path: string | null;
    audioDir: string;
    defaultBitrateKbps: number;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.ffmpegStatus);
    if (!res.ok) {
      return { available: false, path: null, audioDir: '', defaultBitrateKbps: 16 };
    }
    return (await res.json()) as {
      available: boolean;
      path: string | null;
      audioDir: string;
      defaultBitrateKbps: number;
    };
  },
  async compressTilawaClip(payload: {
    sourcePath: string;
    bitrateKbps?: number;
    trimStartSec?: number | null;
    trimEndSec?: number | null;
    clipId?: string;
  }): Promise<{
    file: { path: string; name: string; extension: string; size: number };
    originalSize: number;
    compressedSize: number;
    bitrateKbps: number;
    appliedTrim: boolean;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.compress, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.file) {
      throw new Error(data?.error || 'تعذر ضغط المقطع إلى Opus');
    }
    return data;
  },
  async stitchTilawaClipsToOpus(payload: {
    name?: string;
    bitrateKbps?: number;
    segments: Array<{ filePath: string; trimStartSec?: number | null; trimEndSec?: number | null }>;
  }): Promise<{
    file: { path: string; name: string; extension: string; size: number };
    compressedSize: number;
    bitrateKbps: number;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.stitchOpus, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.file) {
      throw new Error(data?.error || 'تعذر دمج المقاطع في ملف Opus');
    }
    return data;
  },

  // 3c. Misc Hub (Calendar + Countdowns + Quick Scratchpad stored compressed in `aljami.db` kv_store)
  async getMiscData(): Promise<Record<string, unknown>> {
    const res = await fetch(API_ENDPOINTS.misc.data);
    if (!res.ok) throw new Error('تعذر تحميل بيانات المنوعات');
    return (await res.json()) as Record<string, unknown>;
  },
  async saveMiscData(data: unknown): Promise<void> {
    const res = await fetch(API_ENDPOINTS.misc.data, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('تعذر حفظ بيانات المنوعات');
  },

  // 4. Link Preview Metadata (used by EmbedNodes)
  async getLinkPreview(url: string): Promise<LinkPreviewResponse | null> {
    if (!url) return null;
    try {
      const res = await fetch(API_ENDPOINTS.linkPreview(url));
      if (!res.ok) return null;
      return (await res.json()) as LinkPreviewResponse;
    } catch {
      return null;
    }
  },

  // 5. Standalone Hadith & Takhreej Engine (`hadith.db`)
  hadith: {
    async getStatus(): Promise<HadithStatusResponse> {
      const res = await fetch(API_ENDPOINTS.hadith.status, { cache: 'no-store' });
      if (!res.ok) {
        return {
          available: false,
          dbPath: null,
          defaultSuggestedPath: '',
          fileSizeBytes: 0,
          books: [],
          stats: null,
        };
      }
      return (await res.json()) as HadithStatusResponse;
    },
    async setPath(filePath: string): Promise<HadithStatusResponse> {
      const res = await fetch(API_ENDPOINTS.hadith.setPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath }),
      });
      const data = await res.json();
      if (!res.ok || data?.success === false) {
        throw new Error(data?.error || 'تعذر فتح قاعدة بيانات الحديث من هذا المسار');
      }
      return data.status as HadithStatusResponse;
    },
    async browseFile(): Promise<{ cancelled: boolean; path: string | null }> {
      const res = await fetch(API_ENDPOINTS.hadith.browse, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data?.success === false) {
        throw new Error(data?.error || 'تعذر فتح نافذة اختيار الملف');
      }
      return { cancelled: Boolean(data.cancelled), path: data.path || null };
    },
    async search(params: {
      q?: string;
      scope?: 'all' | 'matn';
      books?: number[];
      rawiId?: number | null;
      gradeFilter?: 'all' | 'strong_only' | 'has_weak';
      limit?: number;
      offset?: number;
    }): Promise<HadithSearchResponse> {
      const res = await fetch(API_ENDPOINTS.hadith.search(params), { cache: 'no-store' });
      if (!res.ok) throw new Error('تعذر تنفيذ البحث في الأحاديث');
      return (await res.json()) as HadithSearchResponse;
    },
    async getDetail(id: number): Promise<HadithDetailResponse> {
      const res = await fetch(API_ENDPOINTS.hadith.detail(id), { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'تعذر تحميل تفاصيل الحديث');
      return data as HadithDetailResponse;
    },
    async searchNarrators(params: {
      q?: string;
      tier?: number | null;
      limit?: number;
      offset?: number;
    }): Promise<{ elapsedMs: number; totalMatched?: number; items: NarratorSummaryItem[] }> {
      const res = await fetch(API_ENDPOINTS.hadith.searchNarrators(params), { cache: 'no-store' });
      if (!res.ok) throw new Error('تعذر البحث في الرواة');
      return (await res.json()) as {
        elapsedMs: number;
        totalMatched?: number;
        items: NarratorSummaryItem[];
      };
    },
    async getNarratorDetail(id: number): Promise<NarratorDetailResponse> {
      const res = await fetch(API_ENDPOINTS.hadith.narratorDetail(id), { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'تعذر تحميل ترجمة الراوي');
      return data as NarratorDetailResponse;
    },
    async buildTree(payload: HadithTreeRequest): Promise<HadithTreeResponse> {
      const res = await fetch(API_ENDPOINTS.hadith.tree, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'تعذر بناء شجرة الأسانيد');
      return data as HadithTreeResponse;
    },
  },
};
