import { Masala, Folder, AppSettings, AutoBackupItem } from '../types';
import { BackupReason, MasalaBackupSummary } from '../utils/backupSnapshotHelpers';
import { BacklinksComputationResult } from '../utils/crossLinkHelpers';
import {
  API_ENDPOINTS,
  type CreateMasalaBackupResponse,
  type CreateVaultBackupResponse,
  type DeleteMasalaResponse,
  type GetMasalaBackupDetailResponse,
  type ImportVaultResponse,
  type LinkMentionResponse,
  type OpenFolderResponse,
  type RestoreAutoBackupResponse,
  type RunAutoBackupResponse,
  type SaveFoldersResponse,
  type SaveMasalaRequest,
  type SaveMasalaResponse,
  type SaveSettingsResponse,
  type UploadImageResponse,
  type UploadMediaResponse,
  type VaultMediaFileItem,
  type AttachmentsAuditResponse,
  type AttachmentImageItem,
  type DeleteAttachmentResponse,
  type ReplaceOptimizedAttachmentResponse,
  type DbCompressionStatsResponse,
  type OptimizeDbResponse,
  type VaultStatusResponse,
  type TrimMemoryResponse,
} from '../shared/apiContract';
import { isElectron } from './hostBridge';

export { isElectron };

async function safeReadJson<T = any>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الأرشيف'));
    reader.readAsDataURL(file);
  });
}

export const vaultService = {
  async getStatus(): Promise<VaultStatusResponse> {
    const res = await fetch(API_ENDPOINTS.vault.status);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as VaultStatusResponse;
  },

  async listMasail(options?: { summary?: boolean }): Promise<Masala[]> {
    const res = await fetch(API_ENDPOINTS.vault.masail(options?.summary));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data) ? (data as Masala[]) : [];
  },

  async getMasala(id: string): Promise<Masala> {
    const res = await fetch(API_ENDPOINTS.vault.masalaById(id));
    if (!res.ok) throw new Error('المسألة غير موجودة');
    return (await res.json()) as Masala;
  },

  async searchMasail(query: string): Promise<Masala[]> {
    const q = (query || '').trim();
    if (!q) return [];
    const res = await fetch(API_ENDPOINTS.vault.search(q));
    if (!res.ok) return [];
    const rows = (await res.json()) as Masala[];
    const elapsedHeader = res.headers.get('X-Search-Elapsed-Ms');
    if (elapsedHeader && typeof window !== 'undefined') {
      (window as any).__aljamiLastSearchMs = elapsedHeader;
    }
    return rows;
  },

  async saveMasala(masala: SaveMasalaRequest): Promise<SaveMasalaResponse> {
    const res = await fetch(API_ENDPOINTS.vault.masail(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(masala),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.success !== true) {
      throw new Error(data?.error || `فشل حفظ المسألة (HTTP ${res.status})`);
    }
    return data as SaveMasalaResponse;
  },

  async deleteMasala(id: string, permanent: boolean = false): Promise<DeleteMasalaResponse> {
    const res = await fetch(API_ENDPOINTS.vault.deleteMasala(id, permanent), {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return { success: false } as unknown as DeleteMasalaResponse;
    return data as DeleteMasalaResponse;
  },

  async restoreMasala(id: string): Promise<SaveMasalaResponse> {
    const res = await fetch(API_ENDPOINTS.vault.restoreMasala(id), {
      method: 'POST',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as SaveMasalaResponse;
    }
    return data as SaveMasalaResponse;
  },

  async listFolders(): Promise<Folder[]> {
    const res = await fetch(API_ENDPOINTS.vault.folders);
    if (!res.ok) return [];
    const data = await res.json().catch(() => []);
    return Array.isArray(data) ? (data as Folder[]) : [];
  },

  async saveFolders(folders: Folder[]): Promise<SaveFoldersResponse> {
    const res = await fetch(API_ENDPOINTS.vault.folders, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(folders),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data || data.success !== true) {
      throw new Error(data?.error || `فشل حفظ المجلدات (HTTP ${res.status})`);
    }
    return data as SaveFoldersResponse;
  },

  async getSettings(): Promise<AppSettings> {
    const { settings } = await this.getSettingsWithMeta();
    return settings;
  },

  async getSettingsWithMeta(): Promise<{ settings: AppSettings; hasPersistedSettings: boolean }> {
    const res = await fetch(API_ENDPOINTS.vault.settings, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const hasPersistedSettings = res.headers.get('X-Settings-Persisted') === '1';
    const settings = (await res.json()) as AppSettings;
    return { settings, hasPersistedSettings };
  },

  async saveSettings(
    settings: AppSettings,
    options?: { keepalive?: boolean }
  ): Promise<SaveSettingsResponse> {
    const res = await fetch(API_ENDPOINTS.vault.settings, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
      keepalive: options?.keepalive ?? true,
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data || data.success !== true) {
      throw new Error(data?.error || `فشل حفظ الإعدادات (HTTP ${res.status})`);
    }
    return data as SaveSettingsResponse;
  },

  flushSettingsKeepalive(settings: AppSettings): void {
    try {
      const payload = JSON.stringify(settings);
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon(API_ENDPOINTS.vault.settings, blob)) {
          return;
        }
      }
      void fetch(API_ENDPOINTS.vault.settings, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      });
    } catch {
      // Ignore unload flush errors
    }
  },

  async saveClipboardImage(base64Data: string, filename?: string): Promise<UploadImageResponse> {
    const { optimizeImagePayloadToWebp } = await import('../utils/imageOptimizer');
    const optimized = await optimizeImagePayloadToWebp(base64Data, filename);
    const res = await fetch(API_ENDPOINTS.vault.uploadImage, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Data: optimized.base64Data,
        filename: optimized.filename,
      }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as UploadImageResponse;
    }
    return data as UploadImageResponse;
  },

  async uploadMediaFile(
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<UploadMediaResponse> {
    const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks safely bypass 32 MB proxy limits for large videos
    const safeJson = async (res: Response) => {
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        return { error: res.ok ? 'استجابة غير متوقعة من الخادم' : `فشل رفع الملف (HTTP ${res.status})` };
      }
    };

    if (file.size <= CHUNK_SIZE) {
      onProgress?.(20);
      const res = await fetch(API_ENDPOINTS.vault.uploadMedia(file.name), {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
        },
        body: file,
      });
      const data = await safeJson(res);
      if (!res.ok) {
        return {
          success: false,
          kind: 'audio',
          url: '',
          filename: '',
          title: '',
          mimeType: '',
          size: 0,
          error: data?.error || 'تعذر حفظ ملف الوسائط محلياً',
        };
      }
      onProgress?.(100);
      return data as UploadMediaResponse;
    }

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const uploadId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    let finalData: UploadMediaResponse | null = null;

    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunk = file.slice(start, end);
      const res = await fetch(
        API_ENDPOINTS.vault.uploadMediaChunk({
          uploadId,
          chunkIndex: idx,
          totalChunks,
          filename: file.name,
        }),
        {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
          },
          body: chunk,
        }
      );
      const data = await safeJson(res);
      if (!res.ok || !data?.success) {
        return {
          success: false,
          kind: 'video',
          url: '',
          filename: '',
          title: '',
          mimeType: '',
          size: 0,
          error: data?.error || 'تعذر إكمال رفع ملف الفيديو',
        };
      }
      onProgress?.(Math.min(99, Math.round(((idx + 1) / totalChunks) * 100)));
      if (data.done) {
        finalData = data as UploadMediaResponse;
      }
    }

    onProgress?.(100);
    if (!finalData) {
      return {
        success: false,
        kind: 'video',
        url: '',
        filename: '',
        title: '',
        mimeType: '',
        size: 0,
        error: 'تعذر إكمال حفظ الملف بعد رفع الأجزاء',
      };
    }
    return finalData;
  },

  async listVaultMediaFiles(): Promise<VaultMediaFileItem[]> {
    const res = await fetch(API_ENDPOINTS.vault.mediaFiles);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.files) ? (data.files as VaultMediaFileItem[]) : [];
  },

  async auditAttachments(): Promise<AttachmentsAuditResponse> {
    const res = await fetch(API_ENDPOINTS.vault.attachmentsAudit, { cache: 'no-store' });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      throw new Error(data?.error || `تعذر فحص المرفقات (HTTP ${res.status})`);
    }
    return data as AttachmentsAuditResponse;
  },

  async listImageAttachments(): Promise<AttachmentImageItem[]> {
    const res = await fetch(API_ENDPOINTS.vault.attachmentsImages, { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await safeReadJson<any>(res);
    return Array.isArray(data?.images) ? (data.images as AttachmentImageItem[]) : [];
  },

  async replaceOptimizedAttachment(
    oldFilename: string,
    base64Data: string
  ): Promise<ReplaceOptimizedAttachmentResponse> {
    const res = await fetch(API_ENDPOINTS.vault.replaceOptimizedAttachment, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldFilename, base64Data }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as ReplaceOptimizedAttachmentResponse;
    }
    return data as ReplaceOptimizedAttachmentResponse;
  },

  async deleteAttachment(filename: string): Promise<DeleteAttachmentResponse> {
    const res = await fetch(API_ENDPOINTS.vault.deleteAttachment(filename), {
      method: 'DELETE',
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as DeleteAttachmentResponse;
    }
    return data as DeleteAttachmentResponse;
  },

  async deleteAuditItem(
    source: 'attachments' | 'tilawa',
    relativePath: string
  ): Promise<DeleteAttachmentResponse> {
    const res = await fetch(API_ENDPOINTS.vault.deleteAuditItem, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, relativePath }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as DeleteAttachmentResponse;
    }
    return data as DeleteAttachmentResponse;
  },

  async getDbStats(): Promise<DbCompressionStatsResponse> {
    const res = await fetch(API_ENDPOINTS.vault.dbStats, { cache: 'no-store' });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      throw new Error(data?.error || `تعذر قراءة إحصائيات القاعدة (HTTP ${res.status})`);
    }
    return data as DbCompressionStatsResponse;
  },

  async optimizeDb(): Promise<OptimizeDbResponse> {
    const res = await fetch(API_ENDPOINTS.vault.optimizeDb, {
      method: 'POST',
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as OptimizeDbResponse;
    }
    return data as OptimizeDbResponse;
  },

  async createBackup(): Promise<CreateVaultBackupResponse> {
    const res = await fetch(API_ENDPOINTS.vault.backup, {
      method: 'POST',
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as CreateVaultBackupResponse;
    }
    return data as CreateVaultBackupResponse;
  },

  async createMasalaBackup(
    masalaId: string,
    reason: BackupReason = 'pre_ai_edit',
    label?: string,
    pinned: boolean = false
  ): Promise<CreateMasalaBackupResponse> {
    const res = await fetch(API_ENDPOINTS.vault.createMasalaBackup(masalaId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, ...(label ? { label } : {}), ...(pinned ? { pinned: true } : {}) }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data || data.success !== true) {
      throw new Error(data?.error || `فشل إنشاء النسخة الاحتياطية على القرص (HTTP ${res.status})`);
    }
    return data as CreateMasalaBackupResponse;
  },

  async listMasalaBackups(masalaId: string): Promise<MasalaBackupSummary[]> {
    const res = await fetch(API_ENDPOINTS.vault.listMasalaBackups(masalaId), { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await safeReadJson<any>(res);
    return Array.isArray(data?.backups) ? (data.backups as MasalaBackupSummary[]) : [];
  },

  async listAllVaultSnapshots(): Promise<MasalaBackupSummary[]> {
    const res = await fetch(API_ENDPOINTS.vault.allSnapshots, { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await safeReadJson<any>(res);
    return Array.isArray(data?.snapshots) ? (data.snapshots as MasalaBackupSummary[]) : [];
  },

  async getMasalaBackupDetail(
    masalaId: string,
    backupFilename: string
  ): Promise<GetMasalaBackupDetailResponse> {
    const res = await fetch(API_ENDPOINTS.vault.masalaBackupDetail(masalaId, backupFilename), {
      cache: 'no-store',
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data?.masala) {
      throw new Error(data?.error || 'تعذّر تحميل تفاصيل اللقطة');
    }
    return data as GetMasalaBackupDetailResponse;
  },

  async updateMasalaBackupMeta(
    masalaId: string,
    backupFilename: string,
    patch: { label?: string | null; pinned?: boolean }
  ): Promise<void> {
    const res = await fetch(API_ENDPOINTS.vault.masalaBackupDetail(masalaId, backupFilename), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'تعذّر تحديث اللقطة');
    }
  },

  async deleteMasalaBackup(masalaId: string, backupFilename: string): Promise<void> {
    const res = await fetch(API_ENDPOINTS.vault.masalaBackupDetail(masalaId, backupFilename), {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'تعذّر حذف اللقطة');
    }
  },

  async restoreMasalaBackup(masalaId: string, backupFilename: string): Promise<Masala> {
    const res = await fetch(API_ENDPOINTS.vault.restoreMasalaBackup(masalaId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backupFilename }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data?.masala) {
      throw new Error(data?.error || 'فشل استعادة النسخة الاحتياطية');
    }
    return data.masala as Masala;
  },

  async getBacklinks(masalaId: string): Promise<BacklinksComputationResult | null> {
    const res = await fetch(API_ENDPOINTS.vault.backlinks(masalaId));
    if (!res.ok) return null;
    return await safeReadJson<BacklinksComputationResult>(res);
  },

  async linkUnlinkedMention(
    targetMasalaId: string,
    sourceMasalaId: string
  ): Promise<LinkMentionResponse> {
    const res = await fetch(API_ENDPOINTS.vault.linkMention(targetMasalaId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceMasalaId }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, changed: false, error: data?.error || 'فشل تحويل الإشارة إلى رابط' };
    }
    return data as LinkMentionResponse;
  },

  async listAutoBackups(): Promise<AutoBackupItem[]> {
    const res = await fetch(API_ENDPOINTS.vault.autoBackups);
    if (!res.ok) return [];
    const data = await safeReadJson<any>(res);
    return Array.isArray(data?.backups) ? (data.backups as AutoBackupItem[]) : [];
  },

  async runAutoBackupNow(): Promise<RunAutoBackupResponse> {
    const res = await fetch(API_ENDPOINTS.vault.runAutoBackup, { method: 'POST' });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || 'فشل إنشاء النسخة الاحتياطية التلقائية' };
    }
    return data as RunAutoBackupResponse;
  },

  async restoreAutoBackup(filename: string): Promise<RestoreAutoBackupResponse> {
    const res = await fetch(API_ENDPOINTS.vault.restoreAutoBackup, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || 'فشل استعادة النسخة الاحتياطية التلقائية' };
    }
    return data as RestoreAutoBackupResponse;
  },

  async openFolder(subPath: string = ''): Promise<OpenFolderResponse> {
    const res = await fetch(API_ENDPOINTS.vault.openFolder, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subPath }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as unknown as OpenFolderResponse;
    }
    return data as OpenFolderResponse;
  },

  async importBackup(data: unknown, mode: 'merge' | 'replace' = 'merge'): Promise<ImportVaultResponse> {
    const res = await fetch(API_ENDPOINTS.vault.importJson, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, mode }),
    });
    const parsed = await safeReadJson<any>(res);
    if (!res.ok || !parsed || parsed.success !== true) {
      return {
        success: false,
        error: parsed?.error || `فشل الاستيراد (HTTP ${res.status})`,
      } as ImportVaultResponse;
    }
    return parsed as ImportVaultResponse;
  },

  async importZipBackup(
    base64Data: string,
    mode: 'merge' | 'replace' = 'merge'
  ): Promise<ImportVaultResponse> {
    const res = await fetch(API_ENDPOINTS.vault.importZip, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Data, mode }),
    });
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data || data.success !== true) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as ImportVaultResponse;
    }
    return data as ImportVaultResponse;
  },

  async importZipFile(
    file: File,
    mode: 'merge' | 'replace' = 'merge'
  ): Promise<ImportVaultResponse> {
    const res = await fetch(`${API_ENDPOINTS.vault.importZipRaw}?mode=${encodeURIComponent(mode)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    // Express/web server exposes only base64 /api/vault/import-zip; fall back cleanly on route-level 404.
    if (res.status === 404) {
      const errBody = await safeReadJson<any>(res.clone());
      const isRouteMissing =
        !errBody ||
        typeof errBody.error === 'string' && /not found|endpoint/i.test(errBody.error);
      if (isRouteMissing) {
        if (file.name.toLowerCase().endsWith('.zst')) {
          return {
            success: false,
            error: 'فك ضغط ملفات .zst مدعوم في تطبيق سطح المكتب فقط — يرجى استيراد ملف .zip أو .db أو .json في وضع المتصفح.',
          } as ImportVaultResponse;
        }
        const b64 = await fileToBase64(file);
        return this.importZipBackup(b64, mode);
      }
    }
    const data = await safeReadJson<any>(res);
    if (!res.ok || !data || data.success !== true) {
      return { success: false, error: data?.error || `HTTP ${res.status}` } as ImportVaultResponse;
    }
    return data as ImportVaultResponse;
  },

  async trimBackendMemory(): Promise<TrimMemoryResponse> {
    try {
      const res = await fetch(API_ENDPOINTS.vault.trimMemory, {
        method: 'POST',
        keepalive: true,
      });
      if (!res.ok) {
        return { success: false, trimmedDatabases: 0, gcTriggered: false };
      }
      return (await res.json()) as TrimMemoryResponse;
    } catch {
      return { success: false, trimmedDatabases: 0, gcTriggered: false };
    }
  },
};
