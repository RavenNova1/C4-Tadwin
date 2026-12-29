/**
 * Strict Shared Backend API Contract (Rust / Tauri Readiness)
 * ---------------------------------------------------------------------------
 * Single source of truth for all HTTP endpoints, path builders, and typed
 * Request / Response contracts between the React SPA (`src/services/*`) and
 * the local backend (`server.ts` today, or a native Rust/Tauri server/command
 * bridge in the future).
 *
 * All error responses across every endpoint adhere to `ApiErrorResponse`:
 *   { success: false, error: string }
 */

import type {
  AiChatMessage,
  AiDebugDetails,
  AiDiagnosticsReport,
  AiProviderType,
  AiSettings,
  AppSettings,
  AutoBackupItem,
  Folder,
  Masala,
  ShamelaSearchResult,
} from '../types';
import type { BackupReason, MasalaBackupSummary } from '../utils/backupSnapshotHelpers';
import type { BacklinksComputationResult } from '../utils/crossLinkHelpers';
import type { LinkPreviewMetadata } from '../utils/embedHelpers';

// ============================================================================
// Standard Envelopes
// ============================================================================

export interface ApiErrorResponse {
  success: false;
  error: string;
}

export interface ApiSuccessEnvelope {
  success: true;
}

// ============================================================================
// Endpoint Path Registry (1:1 Map for Express & Future Rust/Tauri Router)
// ============================================================================

export const API_ENDPOINTS = {
  health: '/api/health',
  linkPreview: (url: string) => `/api/link-preview?url=${encodeURIComponent(url)}`,

  // 1. Vault & Masail
  vault: {
    status: '/api/vault/status',
    masail: (summaryOnly?: boolean) =>
      summaryOnly ? '/api/vault/masail?summary=1' : '/api/vault/masail',
    masalaById: (id: string) => `/api/vault/masail/${encodeURIComponent(id)}`,
    deleteMasala: (id: string, permanent: boolean) =>
      `/api/vault/masail/${encodeURIComponent(id)}?permanent=${permanent}`,
    restoreMasala: (id: string) => `/api/vault/masail/${encodeURIComponent(id)}/restore`,
    search: (q: string) => `/api/vault/search?q=${encodeURIComponent(q)}`,
    createMasalaBackup: (id: string) => `/api/vault/masail/${encodeURIComponent(id)}/create-backup`,
    listMasalaBackups: (id: string) => `/api/vault/masail/${encodeURIComponent(id)}/backups`,
    masalaBackupDetail: (id: string, filename: string) =>
      `/api/vault/masail/${encodeURIComponent(id)}/backups/${encodeURIComponent(filename)}`,
    allSnapshots: '/api/vault/snapshots',
    restoreMasalaBackup: (id: string) =>
      `/api/vault/masail/${encodeURIComponent(id)}/restore-backup`,
    backlinks: (id: string) => `/api/vault/masail/${encodeURIComponent(id)}/backlinks`,
    linkMention: (targetId: string) => `/api/vault/masail/${encodeURIComponent(targetId)}/link-mention`,
    folders: '/api/vault/folders',
    settings: '/api/vault/settings',
    switchPath: '/api/vault/switch-path',
    uploadImage: '/api/vault/upload-image',
    uploadMedia: (filename: string) =>
      `/api/vault/upload-media?filename=${encodeURIComponent(filename)}`,
    uploadMediaChunk: (params: {
      uploadId: string;
      chunkIndex: number;
      totalChunks: number;
      filename: string;
    }) =>
      `/api/vault/upload-media-chunk?uploadId=${encodeURIComponent(params.uploadId)}&chunkIndex=${params.chunkIndex}&totalChunks=${params.totalChunks}&filename=${encodeURIComponent(params.filename)}`,
    mediaFiles: '/api/vault/media-files',
    attachmentsAudit: '/api/vault/attachments/audit',
    deleteAuditItem: '/api/vault/attachments/delete-item',
    attachmentsImages: '/api/vault/attachments/images',
    replaceOptimizedAttachment: '/api/vault/attachments/replace-optimized',
    deleteAttachment: (filename: string) =>
      `/api/vault/attachments/${encodeURIComponent(filename)}`,
    backup: '/api/vault/backup',
    exportFullJson: '/api/vault/export-full-json',
    downloadBackup: (filename: string) =>
      `/api/vault/download-backup/${encodeURIComponent(filename)}`,
    importJson: '/api/vault/import',
    importZip: '/api/vault/import-zip',
    importZipRaw: '/api/vault/import-zip-raw',
    openFolder: '/api/vault/open-folder',
    autoBackups: '/api/vault/auto-backups',
    runAutoBackup: '/api/vault/auto-backups/run',
    restoreAutoBackup: '/api/vault/auto-backups/restore',
    dbStats: '/api/vault/db-stats',
    optimizeDb: '/api/vault/optimize-db',
    trimMemory: '/api/vault/trim-memory',
  },

  // 2. Attachments & Universal Backup
  attachments: {
    byFilename: (filename: string) => `/api/attachments/${encodeURIComponent(filename)}`,
  },
  backup: {
    universal: '/api/backup/universal',
  },

  // 3. Quran Tadabbur & Tilawa (SQLite `quran_tadabbur` + `kv_store`)
  quran: {
    tadabburList: '/api/quran/tadabbur',
    tadabburBySurah: (surahNumber: number) => `/api/quran/tadabbur/${surahNumber}`,
    tadabburPagesBySurah: (surahNumber: number) => `/api/quran/tadabbur-pages/${surahNumber}`,
    tadabburPageImage: (pageNumber: number) => `/api/quran/tadabbur-page-image/${pageNumber}`,
  },
  tilawa: {
    data: '/api/tilawa/data',
    ffmpegStatus: '/api/tilawa/ffmpeg-status',
    reciters: '/api/tilawa/reciters',
    downloadAyahRange: '/api/tilawa/download-ayah-range',
    downloadYoutube: '/api/tilawa/download-youtube',
    cloudConfig: '/api/tilawa/cloud-config',
    cloudTest: '/api/tilawa/cloud-test',
    cloudList: '/api/tilawa/cloud-list',
    cloudUploadClip: '/api/tilawa/cloud-upload-clip',
    cloudUploadChain: '/api/tilawa/cloud-upload-chain',
    cloudDelete: '/api/tilawa/cloud-delete',
    compress: '/api/tilawa/compress',
    stitchOpus: '/api/tilawa/stitch-opus',
    previewAyahRange: '/api/tilawa/preview-ayah-range',
    waveformPeaks: '/api/tilawa/waveform-peaks',
    detectSilence: '/api/tilawa/detect-silence',
    previewProcessedAudio: '/api/tilawa/preview-processed-audio',
    processAudio: '/api/tilawa/process-audio',
    playerState: '/api/tilawa/player-state',
  },
  misc: {
    data: '/api/misc/data',
  },

  // 4. Sahabah & Tabiin Memorizer
  sahabah: {
    data: (section: 'sahabah' | 'tabiin' = 'sahabah') => `/api/sahabah/data?section=${section}`,
    trees: '/api/sahabah/trees',
  },

  // 5. Bookmarks & Reading Logs
  bookmarks: {
    data: '/api/bookmarks/data',
    config: '/api/bookmarks/config',
    browsePdf: '/api/bookmarks/browse-pdf',
    openPdf: '/api/bookmarks/open-pdf',
  },

  // 6. VibeVault (SQLite Folders, Files, Versions, Snippets & Config)
  vibeVault: {
    config: '/api/vibevault/config',
    stats: '/api/vibevault/stats',
    exportJson: '/api/vibevault/export-json',
    importJson: '/api/vibevault/import-json',
    unifiedPatch: '/api/vibevault/diff/unified-patch',
    folders: (kind?: VibeVaultFolderKind) =>
      kind ? `/api/vibevault/folders?kind=${encodeURIComponent(kind)}` : '/api/vibevault/folders',
    folderById: (id: string) => `/api/vibevault/folders/${encodeURIComponent(id)}`,
    files: '/api/vibevault/files',
    fileById: (id: string) => `/api/vibevault/files/${encodeURIComponent(id)}`,
    duplicateFile: (id: string) => `/api/vibevault/files/${encodeURIComponent(id)}/duplicate`,
    fileVersions: (fileId: string) => `/api/vibevault/files/${encodeURIComponent(fileId)}/versions`,
    versionById: (versionId: string) => `/api/vibevault/versions/${encodeURIComponent(versionId)}`,
    exportVersion: (versionId: string) =>
      `/api/vibevault/versions/${encodeURIComponent(versionId)}/export`,
    snippets: '/api/vibevault/snippets',
    snippetById: (id: string) => `/api/vibevault/snippets/${encodeURIComponent(id)}`,
    duplicateSnippet: (id: string) =>
      `/api/vibevault/snippets/${encodeURIComponent(id)}/duplicate`,
    exportSnippet: (id: string) => `/api/vibevault/snippets/${encodeURIComponent(id)}/export`,
  },

  // 7. Local AI & Shamela MCP Proxy
  ai: {
    models: (provider: AiProviderType, endpoint: string) => {
      const params = new URLSearchParams({ provider, endpoint });
      return `/api/ai/models?${params.toString()}`;
    },
    diagnostics: '/api/ai/diagnostics',
    chat: '/api/ai/chat',
    chatStream: '/api/ai/chat/stream',
    shamelaSearch: '/api/ai/shamela/search',
  },

  // 8. Standalone Hadith & Takhreej Engine (`hadith.db`)
  hadith: {
    status: '/api/hadith/status',
    setPath: '/api/hadith/set-path',
    browse: '/api/hadith/browse',
    search: (params: {
      q?: string;
      scope?: 'all' | 'matn';
      books?: number[];
      rawiId?: number | null;
      gradeFilter?: 'all' | 'strong_only' | 'has_weak';
      limit?: number;
      offset?: number;
    }) => {
      const sp = new URLSearchParams();
      if (params.q) sp.set('q', params.q);
      if (params.scope) sp.set('scope', params.scope);
      if (params.books && params.books.length > 0) sp.set('books', params.books.join(','));
      if (params.rawiId != null) sp.set('rawiId', String(params.rawiId));
      if (params.gradeFilter) sp.set('gradeFilter', params.gradeFilter);
      if (params.limit != null) sp.set('limit', String(params.limit));
      if (params.offset != null) sp.set('offset', String(params.offset));
      return `/api/hadith/search?${sp.toString()}`;
    },
    detail: (id: number) => `/api/hadith/detail/${id}`,
    tree: '/api/hadith/tree',
    searchNarrators: (params: {
      q?: string;
      tier?: number | null;
      limit?: number;
      offset?: number;
    }) => {
      const sp = new URLSearchParams();
      if (params.q) sp.set('q', params.q);
      if (params.tier != null) sp.set('tier', String(params.tier));
      if (params.limit != null) sp.set('limit', String(params.limit));
      if (params.offset != null) sp.set('offset', String(params.offset));
      return `/api/hadith/narrators/search?${sp.toString()}`;
    },
    narratorDetail: (id: number) => `/api/hadith/narrator/${id}`,
  },
} as const;

// ============================================================================
// Domain Contracts: Vault & Masail
// ============================================================================

export interface HealthResponse {
  status: 'ok';
  time: string;
}

export interface VaultStatusResponse {
  online: boolean;
  storageEngine: 'sqlite';
  dbFile: string;
  vaultPath: string;
  masailCount: number;
  foldersCount: number;
  attachmentsCount: number;
}

export interface TrimMemoryResponse {
  success: boolean;
  trimmedDatabases: number;
  gcTriggered: boolean;
}

export type SaveMasalaRequest = Partial<Masala> & { preserveUpdatedAt?: boolean };

export interface SaveMasalaResponse {
  success: boolean;
  masala: Masala;
}

export interface DeleteMasalaResponse {
  success: boolean;
  masala?: Masala;
}

export interface SaveFoldersResponse {
  success: boolean;
  folders: Folder[];
}

export interface SaveSettingsResponse {
  success: boolean;
  settings: AppSettings;
}

export interface UploadImageRequest {
  base64Data: string;
  filename?: string;
}

export interface UploadImageResponse {
  success: boolean;
  url: string;
  filename: string;
  fullPath?: string;
}

export interface VaultMediaFileItem {
  filename: string;
  title: string;
  url: string;
  kind: 'audio' | 'video';
  mimeType: string;
  size: number;
  modifiedAt: string;
}

export interface UnusedAttachmentItem {
  filename: string;
  relativePath?: string;
  source?: 'attachments' | 'tilawa';
  kind: 'image' | 'audio' | 'video' | 'other';
  mimeType: string;
  size: number;
  modifiedAt: string;
  url: string;
  inTrashOnly: boolean;
  inSnapshots: boolean;
}

export interface AttachmentsAuditResponse {
  success: boolean;
  totalCount: number;
  totalSize: number;
  usedCount: number;
  unusedCount: number;
  unusedSize: number;
  attachmentsUnusedCount?: number;
  tilawaUnusedCount?: number;
  unusedFiles: UnusedAttachmentItem[];
  error?: string;
}

export interface DeleteAttachmentResponse {
  success: boolean;
  filename?: string;
  freedBytes?: number;
  error?: string;
}

export interface AttachmentImageItem {
  filename: string;
  size: number;
  mimeType: string;
  url: string;
}

export interface ReplaceOptimizedAttachmentResponse {
  success: boolean;
  skipped?: boolean;
  oldFilename: string;
  newFilename: string;
  oldSize: number;
  newSize: number;
  savedBytes: number;
  updatedRows: number;
  error?: string;
}

export interface DbCompressionStatsResponse {
  success: boolean;
  algorithm: 'zstd';
  dbSizeBytes: number;
  walSizeBytes?: number;
  activeDataBytes?: number;
  freelistBytes: number;
  totalBlobs: number;
  compressedBlobs: number;
  rawJsonBytes: number;
  storedJsonBytes: number;
  savedBytes: number;
  savedPercent: number;
}

export interface OptimizeDbResponse {
  success: boolean;
  rowsCompressed: number;
  bytesSaved: number;
  dbSizeBefore: number;
  dbSizeAfter: number;
  stats: DbCompressionStatsResponse;
  error?: string;
}

export interface UploadMediaResponse {
  success: boolean;
  kind: 'audio' | 'video';
  url: string;
  filename: string;
  title: string;
  mimeType: string;
  size: number;
  fullPath?: string;
  done?: boolean;
  error?: string;
}

export interface ListMediaFilesResponse {
  files: VaultMediaFileItem[];
}

export interface CreateVaultBackupResponse {
  success: boolean;
  filename: string;
  bytes: number;
  downloadUrl?: string;
  fullPath?: string;
}

export interface CreateMasalaBackupRequest {
  reason?: BackupReason;
  label?: string;
}

export interface CreateMasalaBackupResponse {
  success: boolean;
  backupFilename: string;
  timestamp: string;
  size: number;
  reason: BackupReason;
  pinned?: boolean;
}

export interface GetMasalaBackupDetailResponse {
  success: boolean;
  summary: MasalaBackupSummary;
  masala: Masala;
}

export interface ListMasalaBackupsResponse {
  backups: MasalaBackupSummary[];
}

export interface RestoreMasalaBackupRequest {
  backupFilename: string;
}

export interface RestoreMasalaBackupResponse {
  success: boolean;
  masala: Masala;
}

export type GetBacklinksResponse = BacklinksComputationResult;

export interface LinkMentionRequest {
  sourceMasalaId: string;
}

export interface LinkMentionResponse {
  success: boolean;
  changed: boolean;
  sourceMasala?: Masala;
  error?: string;
}

export interface ListAutoBackupsResponse {
  backups: AutoBackupItem[];
}

export interface RunAutoBackupResponse {
  success: boolean;
  filename?: string;
  backups?: AutoBackupItem[];
  error?: string;
}

export interface RestoreAutoBackupRequest {
  filename: string;
}

export interface RestoreAutoBackupResponse {
  success: boolean;
  restoredFrom?: string;
  safetySnapshotFilename?: string;
  importedMasailCount?: number;
  error?: string;
}

export interface OpenFolderRequest {
  subPath?: string;
}

export interface OpenFolderResponse {
  success: boolean;
  path?: string;
  message?: string;
  target?: string;
}

export interface ImportVaultJsonRequest {
  data: unknown;
  mode?: 'merge' | 'replace';
}

export interface ImportVaultZipRequest {
  base64Data: string;
  mode?: 'merge' | 'replace';
}

export interface ImportVaultResponse {
  success: boolean;
  importedMasailCount?: number;
  importedFoldersCount?: number;
  message?: string;
  error?: string;
}

// ============================================================================
// Domain Contracts: Quran Tadabbur
// ============================================================================

export interface QuranTadabburSummary {
  surahNumber: number;
  surahName: string;
  wordCount: number;
  updatedAt: string;
  lastEditedAt: string;
  hasNotes: boolean;
}

export interface QuranTadabburRecord extends QuranTadabburSummary {
  plainText: string;
  content: unknown;
}

export interface ListQuranTadabburResponse {
  items: QuranTadabburSummary[];
}

export interface SaveQuranTadabburRequest {
  surahName: string;
  content: unknown;
  plainText: string;
}

export interface SaveQuranTadabburResponse {
  success: boolean;
  item: QuranTadabburRecord;
}

// ============================================================================
// Domain Contracts: Sahabah & Bookmarks
// ============================================================================

export interface BookmarkItem {
  category: string;
  page: string;
  juz: string;
  total?: string;
  number?: string;
  other?: string;
  link?: string;
  localPdfPath?: string;
  note?: string;
  pinned?: boolean;
  completed?: boolean;
  archived?: boolean;
  last_updated?: string;
  type?: 'item' | 'folder';
  items?: Record<string, BookmarkItem>;
}

export interface ReadingLog {
  id?: string;
  title: string;
  date: string;
  time: string;
  pages: string;
  note?: string;
}

export type ReadingQueueTier = 'urgent' | 'soon' | 'later' | 'someday';

export interface ReadingQueueItem {
  id: string;
  title: string;
  author?: string;
  category: string;
  tier: ReadingQueueTier;
  order: number;
  totalPages?: string;
  link?: string;
  localPdfPath?: string;
  note?: string;
  addedAt: string;
  updatedAt: string;
}

export type FinishedBookSection = 'books' | 'under_ten' | 'excerpts' | 'listened';

export interface FinishedBookItem {
  id: string;
  title: string;
  author: string;
  section: FinishedBookSection;
  mediaFormat?: 'playlist' | 'audiobook';
  link?: string;
  note?: string;
  finishedAt?: string;
}

export type ReadingShelfUrgency = 'now' | 'week' | 'month' | 'soon';
export type ReadingShelfSpineColor =
  | 'crimson'
  | 'walnut'
  | 'indigo'
  | 'emerald'
  | 'saffron'
  | 'plum'
  | 'slate'
  | 'terracotta';

export interface ReadingShelfItem {
  id: string;
  title: string;
  author?: string;
  category: string;
  spineColor: ReadingShelfSpineColor;
  urgency: ReadingShelfUrgency;
  pinned?: boolean;
  order: number;
  localPdfPath?: string;
  pdfPageCount?: number;
  totalPages?: string;
  link?: string;
  note?: string;
  addedAt: string;
  updatedAt: string;
}

export interface BookmarkData {
  bookmarks: Record<string, BookmarkItem>;
  logs: ReadingLog[];
  readingQueue?: ReadingQueueItem[];
  readingShelf?: ReadingShelfItem[];
  finishedBooks?: FinishedBookItem[];
  manualOrder?: Record<string, string[]>;
}

export interface SahabahMember {
  display: string;
  answers: string[];
  isFemale?: boolean;
  type?: 'divider';
}

export interface SahabahGroup {
  id: string;
  name: string;
  members: SahabahMember[];
}

export interface SahabahData {
  groups: SahabahGroup[];
  stats: Record<string, unknown>;
}

export type SahabahTreeRole = 'sahabi' | 'sahabiyah' | 'tabii' | 'other';
export type SahabahTreeRelation = 'parent_child' | 'spouse' | 'sibling' | 'custom';

export interface SahabahTreeNode {
  id: string;
  name: string;
  aliases?: string[];
  role: SahabahTreeRole;
  note?: string;
  x: number;
  y: number;
}

export interface SahabahTreeEdge {
  id: string;
  fromId: string;
  toId: string;
  relation: SahabahTreeRelation;
  label?: string;
}

export interface SahabahTreeStats {
  quizzesCompleted: number;
  bestScore: number;
  totalAnswered: number;
  correctAnswers: number;
  lastTestedAt?: string;
}

export interface SahabahTree {
  id: string;
  title: string;
  description?: string;
  nodes: SahabahTreeNode[];
  edges: SahabahTreeEdge[];
  stats?: SahabahTreeStats;
  createdAt: string;
  updatedAt: string;
}

export interface SahabahTreesData {
  activeTreeId?: string;
  trees: SahabahTree[];
  stats?: Record<string, unknown>;
}

// ============================================================================
// Domain Contracts: VibeVault
// ============================================================================

export type VibeVaultFolderKind = 'files' | 'snippets';

export interface VibeVaultFolder {
  id: string;
  name: string;
  kind: VibeVaultFolderKind;
  parentId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VibeVaultFile {
  id: string;
  name: string;
  language: string;
  folderId: string | null;
  isPinned: boolean;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  versionCount?: number;
  latestVersionNumber?: number;
  latestNote?: string;
  latestModel?: string;
  latestContentPreview?: string;
}

export interface VibeVaultFileVersion {
  id: string;
  fileId: string;
  versionNumber: number;
  content: string;
  note: string;
  model: string;
  createdAt: string;
}

export interface VibeVaultSnippet {
  id: string;
  title: string;
  language: string;
  code: string;
  tags: string[];
  note: string;
  folderId: string | null;
  isPinned: boolean;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VibeVaultStatsResponse {
  foldersCount: number;
  filesCount: number;
  activeFilesCount: number;
  versionsCount: number;
  snippetsCount: number;
  activeSnippetsCount: number;
  activeVaultPath: string;
  dbFile: string;
}

export interface VibeVaultImportResponse {
  success: boolean;
  mode: string;
  summary: Record<string, number>;
}

// ============================================================================
// Domain Contracts: AI Research Assistant & Link Preview
// ============================================================================

export interface MasalaChatContext {
  id: string;
  title: string;
  plainText: string;
  tags?: string[];
  selectedText?: string;
}

export interface AiChatRequest {
  messages: Array<Pick<AiChatMessage, 'role' | 'content'>>;
  currentMasalaContext: MasalaChatContext;
  aiConfig?: Partial<AiSettings>;
  shamelaKeywords?: string;
  includeShamelaSearch?: boolean;
}

export interface AiChatResponse {
  success: boolean;
  reply?: string;
  model?: string;
  provider?: AiProviderType;
  latencyMs?: number;
  sources?: ShamelaSearchResult[];
  error?: string;
  actionHint?: string;
  category?: string;
  debugDetails?: AiDebugDetails;
}

export interface AiModelsResponse {
  success: boolean;
  models: string[];
  provider?: AiProviderType;
  endpoint?: string;
  latencyMs?: number;
  error?: string;
  actionHint?: string;
  debugDetails?: AiDebugDetails;
}

export interface ShamelaSearchRequest {
  keywords: string;
  bookQueries?: string[];
  authorQueries?: string[];
  shamelaMcpEndpoint?: string;
}

export interface ShamelaSearchResponse {
  success: boolean;
  results: ShamelaSearchResult[];
  latencyMs?: number;
  error?: string;
  actionHint?: string;
  debugDetails?: AiDebugDetails;
}

export type AiDiagnosticsResponse = AiDiagnosticsReport;
export type LinkPreviewResponse = LinkPreviewMetadata;

// ============================================================================
// Domain Contracts: Standalone Hadith, Isnad & Takhreej (`hadith.db`)
// ============================================================================

export interface HadithBookInfo {
  id: number;
  name: string;
  shortName: string;
  hadithCount: number;
}

export interface HadithDbStats {
  hadithCount: number;
  narratorCount: number;
  chapterCount: number;
  takhreejCount: number;
  rawTextBytes: number;
  compressedPayloadBytes: number;
  compressedNarratorBytes: number;
  ftsDetail: string;
}

export interface HadithStatusResponse {
  available: boolean;
  dbPath: string | null;
  defaultSuggestedPath: string;
  fileSizeBytes: number;
  books: HadithBookInfo[];
  stats: HadithDbStats | null;
}

export interface HadithSearchItem {
  id: number;
  bookId: number;
  bookName: string;
  bookShortName: string;
  chapterTitle: string;
  hadithTxt: string;
  matn: string;
  snippet: string;
  takhreejGroupId: number | null;
  takhreejCount: number;
  chainCount: number;
  worstTier: number;
  worstTierLabel: string;
}

export interface HadithSearchResponse {
  available: boolean;
  elapsedMs: number;
  totalMatched: number;
  items: HadithSearchItem[];
}

export interface HadithNarratorConnection {
  status: 'connected' | 'gap_time' | 'unknown';
  timeOverlap: string | null;
  timeOk: boolean | null;
  commonPlaces: string[];
}

export interface HadithNarratorNode {
  id: number;
  name: string;
  shuhrah: string;
  kunyah: string;
  tabaqah: string;
  tier: number;
  tierLabel: string;
  gradeIbnHajar: string;
  gradeThahabi: string;
  gradeFallback: string;
  dateBirth: string;
  dateDeath: string;
  birthNum: number | null;
  deathNum: number | null;
  places: string[];
  connectionToNext: HadithNarratorConnection | null;
}

export interface HadithChain {
  chainIndex: number;
  nodes: HadithNarratorNode[];
}

export interface HadithTakhreejItem {
  id: number;
  isCurrent: boolean;
  bookId: number;
  bookName: string;
  bookShortName: string;
  chapterTitle: string;
  hadithTxt: string;
  matn: string;
  chainCount: number;
  worstTier: number;
  worstTierLabel: string;
}

export interface HadithDetailResponse {
  elapsedMs: number;
  id: number;
  bookId: number;
  bookName: string;
  bookShortName: string;
  chapterTitle: string;
  hadithTxt: string;
  matn: string;
  takhreejGroupId: number | null;
  worstTier: number;
  worstTierLabel: string;
  chains: HadithChain[];
  takhreej: HadithTakhreejItem[];
}

export interface NarratorSummaryItem {
  id: number;
  name: string;
  shuhrah: string;
  kunyah: string;
  tabaqah: string;
  tier: number;
  tierLabel: string;
  gradeIbnHajar: string;
  gradeThahabi: string;
  gradeFallback: string;
  dateDeath: string;
  hadithCount: number;
}

export interface NarratorRelationChip {
  id: number;
  name: string;
  fullName: string;
  tier: number;
  tierLabel: string;
  count: number;
}

export interface NarratorDetailResponse {
  elapsedMs: number;
  id: number;
  name: string;
  shuhrah: string;
  laqab: string;
  kunyah: string;
  nasab: string;
  placeIqama: string;
  selatKaraba: string;
  aqeedah: string;
  dateBirth: string;
  dateDeath: string;
  placeBirth: string;
  placeDeath: string;
  placeTravel: string;
  dateTravel: string;
  tabaqah: string;
  gradeIbnHajar: string;
  gradeThahabi: string;
  gradeFallback: string;
  places: string[];
  birthNum: number | null;
  deathNum: number | null;
  tier: number;
  tierLabel: string;
  hadithCount: number;
  teachers: NarratorRelationChip[];
  students: NarratorRelationChip[];
}

export interface HadithTreeRequest {
  mode: 'takhreej' | 'search';
  hadithId?: number | null;
  q?: string;
  scope?: 'all' | 'matn';
  books?: number[];
  rawiId?: number | null;
  gradeFilter?: 'all' | 'strong_only' | 'has_weak';
  maxHadiths?: number;
}

export interface HadithTreeNode {
  id: number;
  shortName: string;
  fullName: string;
  tier: number;
  tierLabel: string;
  gradeText: string;
  tabaqah: string;
  dateDeath: string;
  birthNum: number | null;
  deathNum: number | null;
  layer: number;
  hadithCount: number;
  inDegree: number;
  outDegree: number;
  isCommonLink: boolean;
}

export interface HadithTreeEdge {
  source: number;
  target: number;
  weight: number;
  hadithIds: number[];
  takhreejIds: number[];
  connection: HadithNarratorConnection;
}

export interface HadithTreeHadithSummary {
  id: number;
  bookId: number;
  bookName: string;
  bookShortName: string;
  chapterTitle: string;
  snippet: string;
  takhreejGroupId: number | null;
}

export interface HadithTreeResponse {
  elapsedMs: number;
  mode: 'takhreej' | 'search';
  takhreejGroupId: number | null;
  hadithCount: number;
  chainCount: number;
  nodeCount: number;
  edgeCount: number;
  nodes: HadithTreeNode[];
  edges: HadithTreeEdge[];
  hadithsById: Record<string, HadithTreeHadithSummary>;
}
