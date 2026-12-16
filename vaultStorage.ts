/**
 * Compatibility barrel re-exporting all SQLite storage and attachment helpers from
 * the domain-split modules under `server/db/*` and `server/media/attachments.ts`.
 *
 * Preserves 100% backward compatibility for existing imports and tests while keeping
 * backend domains cleanly separated for the Rust (Axum + rusqlite) port.
 */

export {
  ALJAMI_DB_FILENAME,
  PORTABLE_FLAG_FILENAME,
  WINDOWS_UNIFIED_VAULT_PATH,
  type SqliteStatementLike,
  type SqliteDatabaseLike,
  type PortableRootOptions,
  isWindowsDrivePath,
  getDefaultVaultPath,
  resolveSafeVaultPath,
  readPersistedVaultPathPointer,
  writePersistedVaultPathPointer,
  detectPortableVaultRoot,
  resolveInitialVaultPath,
  getSeedVaultDir,
  atomicWriteJson,
  defaultSettings,
  ensureVaultSubdirs,
  getVaultDbPath,
  openVaultDatabase,
  trimVaultMemory,
  trimAllVaultDatabasesMemory,
  closeVaultDatabase,
  closeAllVaultDatabases,
} from './server/db/connection';

export {
  getKvJson,
  setKvJson,
  getStoredFolders,
  saveStoredFolders,
  getStoredSettings,
  saveStoredSettings,
} from './server/db/kvModules';

export {
  extractMasalaSummary,
  listMasailFromDb,
  getMasalaFromDb,
  buildSafeFts5Query,
  searchMasailFromDb,
  saveMasalaToDb,
  upsertMasalaRawInDb,
  replaceAllMasailInDb,
  deleteMasalaFromDb,
  restoreMasalaFromDb,
  createMasalaDiskBackup,
  listMasalaDiskBackups,
  listAllVaultSnapshots,
  getMasalaDiskBackup,
  updateMasalaDiskBackupMeta,
  deleteMasalaDiskBackup,
  restoreMasalaDiskBackup,
  getBacklinksForMasalaInDb,
  linkUnlinkedMentionInDb,
} from './server/db/masail';

export { extractBase64ImagesFromDoc } from './server/media/attachments';

export {
  getVaultCounts,
  seedUnifiedVaultIfFresh,
  normalizeBackupEntryPath,
  parseSavedDataBundleText,
  buildCompleteVaultSnapshot,
  exportSqliteBackupFile,
  isSqliteBuffer,
  restoreOrMergeSqliteBuffer,
  AUTO_BACKUP_PREFIX,
  AUTO_BACKUP_MAX_RETAINED,
  type AutoBackupInfo,
  listAutoBackups,
  ensureDailyAutoBackup,
  restoreAutoBackup,
} from './server/db/vaultSnapshots';

export {
  type VibeVaultFolderKind,
  type VibeVaultFolderRecord,
  type VibeVaultFileRecord,
  type VibeVaultFileVersionRecord,
  type VibeVaultSnippetRecord,
  type VibeVaultSnapshotPayload,
  listVibeVaultFoldersFromDb,
  createVibeVaultFolderInDb,
  renameVibeVaultFolderInDb,
  deleteVibeVaultFolderInDb,
  listVibeVaultFilesFromDb,
  createVibeVaultFileInDb,
  updateVibeVaultFileInDb,
  duplicateVibeVaultFileInDb,
  deleteVibeVaultFileInDb,
  listVibeVaultFileVersionsFromDb,
  addVibeVaultFileVersionInDb,
  updateVibeVaultVersionInDb,
  deleteVibeVaultVersionInDb,
  getVibeVaultVersionWithFileFromDb,
  listVibeVaultSnippetsFromDb,
  saveVibeVaultSnippetInDb,
  patchVibeVaultSnippetInDb,
  duplicateVibeVaultSnippetInDb,
  deleteVibeVaultSnippetInDb,
  getVibeVaultSnippetFromDb,
  exportVibeVaultSnapshotFromDb,
  importVibeVaultSnapshotToDb,
} from './server/db/vibevault';

export {
  type QuranTadabburSummary,
  type QuranTadabburRecord,
  listQuranTadabburSummariesFromDb,
  getQuranTadabburFromDb,
  saveQuranTadabburToDb,
  exportAllQuranTadabburFromDb,
  importQuranTadabburInOpenDb,
  importQuranTadabburToDb,
} from './server/db/quranTadabbur';
