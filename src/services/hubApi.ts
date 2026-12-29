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
  type ReadingShelfItem,
  type ReadingShelfSpineColor,
  type ReadingShelfUrgency,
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
  ReadingShelfItem,
  ReadingShelfSpineColor,
  ReadingShelfUrgency,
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
  async getQuranTadabburPages(surahNumber: number): Promise<{
    available: boolean;
    surahNumber: number;
    pageStart: number | null;
    pageEnd: number | null;
    pages: number[];
  }> {
    const res = await fetch(API_ENDPOINTS.quran.tadabburPagesBySurah(surahNumber));
    if (!res.ok) {
      return { available: false, surahNumber, pageStart: null, pageEnd: null, pages: [] };
    }
    return (await res.json()) as {
      available: boolean;
      surahNumber: number;
      pageStart: number | null;
      pageEnd: number | null;
      pages: number[];
    };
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
    ytDlpAvailable?: boolean;
    ytDlpPath?: string | null;
    audioDir: string;
    defaultBitrateKbps: number;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.ffmpegStatus);
    if (!res.ok) {
      return {
        available: false,
        path: null,
        ytDlpAvailable: false,
        ytDlpPath: null,
        audioDir: '',
        defaultBitrateKbps: 24,
      };
    }
    return (await res.json()) as {
      available: boolean;
      path: string | null;
      ytDlpAvailable?: boolean;
      ytDlpPath?: string | null;
      audioDir: string;
      defaultBitrateKbps: number;
    };
  },
  async getTilawaReciters(): Promise<{
    reciters: Array<{
      id: string;
      reciterName: string;
      label: string;
      styleBadge: string;
      supportsExactAyat: boolean;
    }>;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.reciters);
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data?.reciters)) {
      throw new Error('تعذر تحميل قائمة القراء المتاحة');
    }
    return data;
  },
  async downloadTilawaAyahRange(payload: {
    reciterId: string;
    surahNumber: number;
    ayahStart: number;
    ayahEnd: number;
    bitrateKbps?: number;
    trimStartSec?: number | null;
    trimEndSec?: number | null;
  }): Promise<{
    file: { path: string; name: string; extension: string; size: number };
    reciter: string;
    supportsExactAyat: boolean;
    bitrateKbps: number;
    compressedSize: number;
    durationSec?: number | null;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.downloadAyahRange, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.file) {
      throw new Error(data?.error || 'تعذر تنزيل تلاوة الآيات المحددة');
    }
    return data;
  },
  async downloadTilawaYoutube(payload: {
    url: string;
    surahNumber: number;
    ayahStart: number;
    ayahEnd: number;
    bitrateKbps?: number;
    trimStartSec?: number | null;
    trimEndSec?: number | null;
  }): Promise<{
    file: { path: string; name: string; extension: string; size: number };
    videoTitle?: string;
    bitrateKbps: number;
    compressedSize: number;
    durationSec?: number | null;
    appliedTrim?: boolean;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.downloadYoutube, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.file) {
      throw new Error(data?.error || 'تعذر تنزيل صوت الفيديو من يوتيوب');
    }
    return data;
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
  async getTilawaCloudConfig(): Promise<{
    serverUrl: string;
    apiToken: string;
    configured: boolean;
    ledger?: Record<
      string,
      {
        serverSha256: string;
        filePath: string;
        fileSize: number;
        trimStartSec?: number | null;
        trimEndSec?: number | null;
        uploadedAt?: string;
      }
    >;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudConfig);
    if (!res.ok) throw new Error('تعذر قراءة إعدادات المزامنة');
    return (await res.json()) as {
      serverUrl: string;
      apiToken: string;
      configured: boolean;
      ledger?: Record<
        string,
        {
          serverSha256: string;
          filePath: string;
          fileSize: number;
          trimStartSec?: number | null;
          trimEndSec?: number | null;
          uploadedAt?: string;
        }
      >;
    };
  },
  async saveTilawaCloudConfig(payload: { serverUrl: string; apiToken: string }): Promise<{
    ok: boolean;
    serverUrl: string;
    configured: boolean;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudConfig, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'تعذر حفظ إعدادات المزامنة');
    }
    return data;
  },
  async testTilawaCloudConnection(override?: { serverUrl?: string; apiToken?: string }): Promise<{
    ok: boolean;
    count: number;
    updatedAt?: string;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudTest, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(override || {}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'تعذر الاتصال بالسيرفر');
    }
    return data;
  },
  async listTilawaCloudItems(override?: { serverUrl?: string; apiToken?: string }): Promise<{
    ok: boolean;
    count: number;
    updatedAt?: string;
    items: Array<{
      id: string;
      kind: 'clip' | 'merged_chain';
      surahNumber: number;
      surahName: string;
      ayahStart: number;
      ayahEnd: number;
      isFullSurah?: boolean;
      reciter: string;
      title?: string;
      note?: string;
      trackIndex?: number;
      hifzStatus?: string;
      recitationStyle?: string;
      color?: string;
      durationSec?: number | null;
      sizeBytes: number;
      bitrateKbps?: number;
      extension: string;
      fileName: string;
      sha256: string;
      uploadedAt: string;
    }>;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudList, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(override || {}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data?.items)) {
      throw new Error(data?.error || 'تعذر جلب التلاوات من السيرفر');
    }
    return data;
  },
  async uploadTilawaClipToCloud(payload: {
    id: string;
    surahNumber: number;
    surahName: string;
    ayahStart: number;
    ayahEnd: number;
    reciter: string;
    title?: string;
    note?: string;
    trackIndex?: number;
    trackLabel?: string;
    trackPurpose?: string;
    trackColor?: string;
    hifzStatus?: string;
    recitationStyle?: string;
    color?: string;
    filePath: string;
    trimStartSec?: number | null;
    trimEndSec?: number | null;
    bitrateKbps?: number;
  }): Promise<{ ok: boolean; item: any }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudUploadClip, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'تعذر رفع المقطع للسيرفر');
    }
    return data;
  },
  async uploadTilawaChainToCloud(payload: {
    chainId?: string;
    name: string;
    surahNumber: number;
    surahName: string;
    ayahStart: number;
    ayahEnd: number;
    reciter: string;
    recitationStyle?: string;
    bitrateKbps?: number;
    segments: Array<{ filePath: string; trimStartSec?: number | null; trimEndSec?: number | null }>;
    segmentsSummary?: Array<{
      reciter: string;
      ayahStart: number;
      ayahEnd: number;
      surahName: string;
      repeat: number;
    }>;
  }): Promise<{ ok: boolean; item: any }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudUploadChain, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'تعذر دمج ورفع السلسلة للسيرفر');
    }
    return data;
  },
  async deleteTilawaCloudItem(id: string): Promise<{ ok: boolean; deleted: boolean }> {
    const res = await fetch(API_ENDPOINTS.tilawa.cloudDelete, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'تعذر حذف المقطع من السيرفر');
    }
    return data;
  },
  async setTilawaPlayerState(payload: {
    hasClip: boolean;
    isPlaying: boolean;
    hasNext: boolean;
    title: string;
  }): Promise<void> {
    await fetch(API_ENDPOINTS.tilawa.playerState, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  },
  async getTilawaWaveformPeaks(payload: {
    filePath: string;
    buckets?: number;
  }): Promise<{
    success: boolean;
    durationSec: number;
    buckets: number;
    peaks: number[];
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.waveformPeaks, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data?.peaks)) {
      throw new Error(data?.error || 'تعذر قراءة الموجة الصوتية للملف');
    }
    return data;
  },
  async detectTilawaSilence(payload: {
    filePath: string;
    noiseDb?: number;
    minDurationSec?: number;
    keepPauseSec?: number;
  }): Promise<{
    success: boolean;
    durationSec: number;
    noiseDb: number;
    minDurationSec: number;
    keepPauseSec: number;
    totalSilenceSec: number;
    estimatedSavedSec: number;
    segments: Array<{
      startSec: number;
      endSec: number;
      silenceDur: number;
      cutStartSec: number;
      cutEndSec: number;
      savedSec: number;
      kind: 'leading' | 'middle' | 'trailing';
    }>;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.detectSilence, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data?.segments)) {
      throw new Error(data?.error || 'تعذر فحص واكتشاف فترات الصمت');
    }
    return data;
  },
  async previewTilawaProcessedAudio(payload: {
    sourcePath: string;
    bitrateKbps?: number;
    cutRanges: Array<{ startSec: number; endSec: number }>;
    fadeEdgeMs?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    gainDb?: number;
    speed?: number;
    normalize?: boolean;
    denoise?: boolean;
  }): Promise<{
    blob: Blob;
    originalDurationSec: number;
    newDurationSec: number;
    savedSec: number;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.previewProcessedAudio, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error || 'تعذر تجهيز معاينة النتيجة النهائية');
    }
    const blob = await res.blob();
    return {
      blob,
      originalDurationSec: Number(res.headers.get('x-original-duration') || '0') || 0,
      newDurationSec: Number(res.headers.get('x-new-duration') || '0') || 0,
      savedSec: Number(res.headers.get('x-saved-sec') || '0') || 0,
    };
  },
  async processTilawaAudioEdits(payload: {
    sourcePath: string;
    clipId?: string;
    outputLabel?: string;
    bitrateKbps?: number;
    cutRanges: Array<{ startSec: number; endSec: number }>;
    fadeEdgeMs?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    gainDb?: number;
    speed?: number;
    normalize?: boolean;
    denoise?: boolean;
  }): Promise<{
    success: boolean;
    file: { path: string; name: string; extension: string; size: number };
    originalSize: number;
    compressedSize: number;
    originalDurationSec: number;
    newDurationSec: number;
    savedSec: number;
    keptSegmentsCount: number;
    removedRangesCount: number;
    bitrateKbps: number;
  }> {
    const res = await fetch(API_ENDPOINTS.tilawa.processAudio, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.file) {
      throw new Error(data?.error || 'تعذر تطبيق التعديلات الصوتية وحفظ الملف');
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
