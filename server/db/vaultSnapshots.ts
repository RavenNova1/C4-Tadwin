import path from 'path';
import os from 'os';
import {
  normalizeBackupLabel,
  normalizeBackupReason,
  parseSnapshotTimestampFromFilename,
  stripInternalBackupMeta,
} from '../../src/utils/backupSnapshotHelpers';
import { DEFAULT_AI_SETTINGS, sanitizeAiSettings } from '../../src/utils/aiHelpers';
import {
  ALJAMI_DB_FILENAME,
  SQLITE_MAGIC_HEADER,
  SqliteDatabaseLike,
  closeVaultDatabase,
  createVaultStatusError,
  defaultSettings,
  ensureVaultSubdirs,
  fs,
  getSeedVaultDir,
  getVaultDbPath,
  openRawSqliteDatabase,
  openVaultDatabase,
  resolveSafeVaultPath,
  runInTransaction,
} from './connection';
import {
  getKvInOpenDb,
  getKvJson,
  getStoredFolders,
  getStoredSettings,
  setKvInOpenDb,
} from './kvModules';
import {
  hydrateMasalaRow,
  listMasailFromDb,
  rebuildFtsIndex,
  upsertMasalaInOpenDb,
} from './masail';
import {
  VibeVaultSnapshotPayload,
  exportVibeVaultSnapshotFromDb,
  hydrateVibeVaultFileRow,
  hydrateVibeVaultFolderRow,
  hydrateVibeVaultSnippetRow,
  hydrateVibeVaultVersionRow,
  importVibeVaultSnapshotInOpenDb,
} from './vibevault';
import {
  QuranTadabburRecord,
  exportAllQuranTadabburFromDb,
  hydrateQuranTadabburRow,
  importQuranTadabburInOpenDb,
} from './quranTadabbur';

export async function getVaultCounts(
  vaultPath: string
): Promise<{ masail: number; attachments: number; backups: number; snapshots: number }> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);

  const masailRow = db.prepare('SELECT COUNT(*) AS count FROM masail').get() as { count: number };
  const snapRow = db.prepare('SELECT COUNT(*) AS count FROM snapshots').get() as { count: number };

  const attachmentsDir = path.join(targetVault, 'Attachments');
  const backupsDir = path.join(targetVault, 'Backups');

  const attachmentsFiles = (await fs.pathExists(attachmentsDir))
    ? (await fs.readdir(attachmentsDir)).filter((f: string) => !f.startsWith('.'))
    : [];
  const backupsFiles = (await fs.pathExists(backupsDir))
    ? (await fs.readdir(backupsDir)).filter((f: string) => f.endsWith('.zip'))
    : [];

  return {
    masail: Number(masailRow?.count || 0),
    attachments: attachmentsFiles.length,
    backups: backupsFiles.length,
    snapshots: Number(snapRow?.count || 0),
  };
}

function parseMasalaIdFromSnapshotFilename(filename: string): string | null {
  const match = filename.match(/^snap_([a-zA-Z0-9_-]+?)_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}/);
  return match && match[1] ? match[1] : null;
}

/**
 * Detects legacy loose JSON files in `targetVault` and imports them non-destructively into `aljami.db`
 * inside a single atomic transaction. Legacy JSON files are NEVER deleted.
 */
async function detectAndLoadLegacyVaultData(targetVault: string) {
  const masailDir = path.join(targetVault, 'Masail');
  const foldersPath = path.join(targetVault, 'Folders', 'folder_tree.json');
  const settingsPath = path.join(targetVault, 'settings.json');
  const sahabahPath = path.join(targetVault, 'Sahabah', 'sahabah_data.json');
  const tabiinPath = path.join(targetVault, 'Sahabah', 'tabiin_data.json');
  const bookmarksPath = path.join(targetVault, 'Bookmarks', 'my_bookmarks.json');
  const backupsDir = path.join(targetVault, 'Backups');

  const masail: any[] = [];
  let hasLegacy = false;

  if (await fs.pathExists(masailDir)) {
    const files = (await fs.readdir(masailDir)).filter(
      (f: string) => f.endsWith('.json') && !f.includes('.tmp')
    );
    if (files.length > 0) hasLegacy = true;
    for (const file of files) {
      try {
        const doc = await fs.readJson(path.join(masailDir, file));
        if (doc && typeof doc === 'object') {
          const id = doc.id || file.replace(/\.json$/i, '');
          masail.push({ ...doc, id });
        }
      } catch {
        // Skip unreadable legacy file
      }
    }
  }

  let folders: any[] | null = null;
  if (await fs.pathExists(foldersPath)) {
    hasLegacy = true;
    try {
      const parsed = await fs.readJson(foldersPath);
      if (Array.isArray(parsed)) folders = parsed;
    } catch {
      folders = [];
    }
  }

  let settings: Record<string, any> | null = null;
  if (await fs.pathExists(settingsPath)) {
    hasLegacy = true;
    try {
      const parsed = await fs.readJson(settingsPath);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        settings = {
          ...defaultSettings,
          ...parsed,
          ai: sanitizeAiSettings(parsed.ai, DEFAULT_AI_SETTINGS),
        };
      }
    } catch {
      settings = null;
    }
  }

  let sahabah: any = null;
  if (await fs.pathExists(sahabahPath)) {
    hasLegacy = true;
    sahabah = await fs.readJson(sahabahPath).catch(() => null);
  }

  let tabiin: any = null;
  if (await fs.pathExists(tabiinPath)) {
    hasLegacy = true;
    tabiin = await fs.readJson(tabiinPath).catch(() => null);
  }

  let bookmarks: any = null;
  if (await fs.pathExists(bookmarksPath)) {
    hasLegacy = true;
    bookmarks = await fs.readJson(bookmarksPath).catch(() => null);
  }

  const snapshots: Array<{
    backup_filename: string;
    masala_id: string;
    timestamp: string;
    reason: string;
    label: string | null;
    title: string | null;
    word_count: number | null;
    size: number;
    payload_json: string;
  }> = [];

  if (await fs.pathExists(backupsDir)) {
    const entries = await fs.readdir(backupsDir);
    const snapFiles = entries.filter(
      (f: string) => f.startsWith('snap_') && f.endsWith('.json') && !f.includes('.tmp')
    );
    if (snapFiles.length > 0) hasLegacy = true;
    for (const filename of snapFiles) {
      try {
        const fullPath = path.join(backupsDir, filename);
        const stat = await fs.stat(fullPath);
        if (!stat.isFile()) continue;
        const rawStr = await fs.readFile(fullPath, 'utf-8');
        const parsed = JSON.parse(rawStr);
        const meta = parsed && typeof parsed._backupMeta === 'object' ? parsed._backupMeta : null;
        const masalaId =
          (typeof meta?.masalaId === 'string' && meta.masalaId) ||
          (typeof parsed?.id === 'string' && parsed.id) ||
          parseMasalaIdFromSnapshotFilename(filename);
        if (!masalaId) continue;

        const timestamp =
          (typeof meta?.timestamp === 'string' && meta.timestamp) ||
          parseSnapshotTimestampFromFilename(filename, masalaId) ||
          stat.mtime.toISOString();
        const reason = normalizeBackupReason(meta?.reason);
        const label = normalizeBackupLabel(meta?.label) || null;
        const title =
          (typeof meta?.originalTitle === 'string' && meta.originalTitle) ||
          (typeof parsed?.title === 'string' ? parsed.title : null);
        const wordCount =
          typeof meta?.wordCount === 'number'
            ? meta.wordCount
            : typeof parsed?.wordCount === 'number'
              ? parsed.wordCount
              : null;

        snapshots.push({
          backup_filename: filename,
          masala_id: masalaId,
          timestamp,
          reason,
          label,
          title,
          word_count: wordCount,
          size: stat.size,
          payload_json: JSON.stringify(stripInternalBackupMeta(parsed)),
        });
      } catch {
        // Ignore malformed legacy snapshot
      }
    }
  }

  return {
    hasLegacy,
    masail,
    folders,
    settings,
    sahabah,
    tabiin,
    bookmarks,
    snapshots,
  };
}

/**
 * Initializes `aljami.db` in `vaultPath`:
 * 1. If already migrated or seeded, exits immediately without clobbering user data.
 * 2. If legacy JSON files exist in `vaultPath`, imports them atomically into `aljami.db`
 *    without deleting any legacy JSON files.
 * 3. Otherwise (completely fresh vault), seeds directly from `seed_vault/` into `aljami.db`
 *    and copies `seed_vault/Attachments/*` into `Attachments/` (never creates `Athkar/`).
 */
export async function seedUnifiedVaultIfFresh(vaultPath: string): Promise<void> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);

  const alreadyMigrated = getKvInOpenDb(db, 'meta_migrated_v1');
  const alreadySeeded = getKvInOpenDb(db, 'meta_seeded_v1');
  if (alreadyMigrated.exists || alreadySeeded.exists) {
    return;
  }

  const existingCount = db.prepare('SELECT COUNT(*) AS count FROM masail').get() as {
    count: number;
  };
  const existingSettings = getKvInOpenDb(db, 'settings');
  if (Number(existingCount?.count || 0) > 0 || existingSettings.exists) {
    setKvInOpenDb(db, 'meta_seeded_v1', {
      seededAt: new Date().toISOString(),
      source: 'existing_db',
    });
    return;
  }

  // Step 1: Check for legacy JSON files in targetVault for automatic non-destructive migration
  const legacy = await detectAndLoadLegacyVaultData(targetVault);
  const seedDir = getSeedVaultDir();

  if (legacy.hasLegacy) {
    const fallbackSettings = legacy.settings ?? { ...defaultSettings };
    const fallbackFolders = legacy.folders ?? [];
    const fallbackSahabah = legacy.sahabah ?? { groups: [], stats: {} };
    const fallbackTabiin = legacy.tabiin ?? { groups: [], stats: {} };
    const fallbackBookmarks = legacy.bookmarks ?? { bookmarks: {}, logs: [] };

    runInTransaction(db, () => {
      for (const doc of legacy.masail) {
        upsertMasalaInOpenDb(db, doc);
      }
      setKvInOpenDb(db, 'folders', fallbackFolders);
      setKvInOpenDb(db, 'settings', fallbackSettings);
      setKvInOpenDb(db, 'sahabah', fallbackSahabah);
      setKvInOpenDb(db, 'tabiin', fallbackTabiin);
      setKvInOpenDb(db, 'bookmarks', fallbackBookmarks);

      const insertSnap = db.prepare(
        `INSERT OR REPLACE INTO snapshots (
           backup_filename, masala_id, timestamp, reason, label, title, word_count, size, payload_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const snap of legacy.snapshots) {
        insertSnap.run(
          snap.backup_filename,
          snap.masala_id,
          snap.timestamp,
          snap.reason,
          snap.label,
          snap.title,
          snap.word_count,
          snap.size,
          snap.payload_json
        );
      }

      const nowIso = new Date().toISOString();
      setKvInOpenDb(db, 'meta_migrated_v1', {
        migratedAt: nowIso,
        masailCount: legacy.masail.length,
        snapshotsCount: legacy.snapshots.length,
        legacyFilesPreserved: true,
      });
      setKvInOpenDb(db, 'meta_seeded_v1', {
        seededAt: nowIso,
        source: 'legacy_migration',
      });
    });

    return;
  }

  // Step 2: Completely fresh vault -> read seed_vault/ and write directly into aljami.db
  let seededSettings: Record<string, any> = { ...defaultSettings };
  if (seedDir && (await fs.pathExists(path.join(seedDir, 'settings.json')))) {
    try {
      const rawSeedSettings = await fs.readJson(path.join(seedDir, 'settings.json'));
      const hasLegacyUserPath =
        typeof rawSeedSettings.vaultPath === 'string' &&
        /^[A-Za-z]:\\Users\\[^\\]+\\Desktop\\AlJami_Vault$/i.test(rawSeedSettings.vaultPath);
      seededSettings = {
        ...defaultSettings,
        ...rawSeedSettings,
        vaultPath:
          !rawSeedSettings.vaultPath || hasLegacyUserPath
            ? defaultSettings.vaultPath
            : rawSeedSettings.vaultPath,
        ai: sanitizeAiSettings(rawSeedSettings.ai, DEFAULT_AI_SETTINGS),
      };
    } catch {
      seededSettings = { ...defaultSettings };
    }
  }

  let seededFolders: any[] = [];
  if (seedDir && (await fs.pathExists(path.join(seedDir, 'Folders', 'folder_tree.json')))) {
    seededFolders = await fs
      .readJson(path.join(seedDir, 'Folders', 'folder_tree.json'))
      .catch(() => []);
  }

  const seededMasail: any[] = [];
  const seedMasailDir = seedDir ? path.join(seedDir, 'Masail') : '';
  if (seedMasailDir && (await fs.pathExists(seedMasailDir))) {
    const seedFiles = (await fs.readdir(seedMasailDir)).filter(
      (f: string) => f.endsWith('.json') && !f.includes('.tmp')
    );
    for (const file of seedFiles) {
      try {
        const doc = await fs.readJson(path.join(seedMasailDir, file));
        if (doc && typeof doc === 'object') {
          seededMasail.push({ ...doc, id: doc.id || file.replace(/\.json$/i, '') });
        }
      } catch {
        // Ignore unreadable seed masala
      }
    }
  }

  let seededSahabah: any = { groups: [], stats: {} };
  if (seedDir && (await fs.pathExists(path.join(seedDir, 'Sahabah', 'sahabah_data.json')))) {
    seededSahabah = await fs
      .readJson(path.join(seedDir, 'Sahabah', 'sahabah_data.json'))
      .catch(() => ({ groups: [], stats: {} }));
  }

  let seededTabiin: any = { groups: [], stats: {} };
  if (seedDir && (await fs.pathExists(path.join(seedDir, 'Sahabah', 'tabiin_data.json')))) {
    seededTabiin = await fs
      .readJson(path.join(seedDir, 'Sahabah', 'tabiin_data.json'))
      .catch(() => ({ groups: [], stats: {} }));
  }

  let seededBookmarks: any = { bookmarks: {}, logs: [] };
  if (seedDir && (await fs.pathExists(path.join(seedDir, 'Bookmarks', 'my_bookmarks.json')))) {
    seededBookmarks = await fs
      .readJson(path.join(seedDir, 'Bookmarks', 'my_bookmarks.json'))
      .catch(() => ({ bookmarks: {}, logs: [] }));
  }

  runInTransaction(db, () => {
    for (const doc of seededMasail) {
      upsertMasalaInOpenDb(db, doc);
    }
    setKvInOpenDb(db, 'settings', seededSettings);
    setKvInOpenDb(db, 'folders', Array.isArray(seededFolders) ? seededFolders : []);
    setKvInOpenDb(db, 'sahabah', seededSahabah);
    setKvInOpenDb(db, 'tabiin', seededTabiin);
    setKvInOpenDb(db, 'bookmarks', seededBookmarks);
    setKvInOpenDb(db, 'meta_seeded_v1', {
      seededAt: new Date().toISOString(),
      source: 'seed_vault',
      masailCount: seededMasail.length,
    });
  });

  // Copy bundled binary attachments (images) from seed_vault/Attachments/ -> Attachments/
  const seedAttachDir = seedDir ? path.join(seedDir, 'Attachments') : '';
  if (seedAttachDir && (await fs.pathExists(seedAttachDir))) {
    const targetAttachDir = path.join(targetVault, 'Attachments');
    await fs.ensureDir(targetAttachDir);
    const attFiles = await fs.readdir(seedAttachDir);
    for (const af of attFiles) {
      if (af.startsWith('.')) continue;
      const src = path.join(seedAttachDir, af);
      const dest = path.join(targetAttachDir, af);
      try {
        const stat = await fs.stat(src);
        if (stat.isFile() && !(await fs.pathExists(dest))) {
          await fs.copy(src, dest, { overwrite: false });
        }
      } catch {
        // Ignore individual seed attachment errors
      }
    }
  }
}

/**
 * Normalizes any ZIP entry path (from /api/backup/universal, /api/vault/backup, or a manually
 * zipped AlJami_Vault folder on Windows/Linux) into a canonical relative vault path.
 */
export function normalizeBackupEntryPath(rawEntryName: string): string | null {
  if (!rawEntryName || typeof rawEntryName !== 'string') return null;
  const normalized = rawEntryName.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (
    !normalized ||
    normalized.includes('__MACOSX') ||
    normalized.endsWith('.DS_Store') ||
    normalized.includes('..')
  ) {
    return null;
  }

  if (/(^|\/)Backups\//i.test(normalized)) {
    return null;
  }

  if (/(?:^|\/)aljami\.db$/i.test(normalized)) {
    return ALJAMI_DB_FILENAME;
  }

  const masailMatch = normalized.match(/(?:^|\/)Masail\/([^/]+\.json)$/i);
  if (masailMatch && !masailMatch[1].includes('.tmp')) {
    return `Masail/${masailMatch[1]}`;
  }

  if (/(?:^|\/)Folders\/folder_tree\.json$/i.test(normalized)) {
    return 'Folders/folder_tree.json';
  }

  const attachmentMatch = normalized.match(/(?:^|\/)Attachments\/([^/]+)$/i);
  if (attachmentMatch && attachmentMatch[1] && !attachmentMatch[1].startsWith('.')) {
    return `Attachments/${attachmentMatch[1]}`;
  }

  if (/(?:^|\/)Sahabah\/sahabah_data\.json$/i.test(normalized)) {
    return 'Sahabah/sahabah_data.json';
  }

  if (/(?:^|\/)Sahabah\/tabiin_data\.json$/i.test(normalized)) {
    return 'Sahabah/tabiin_data.json';
  }

  if (/(?:^|\/)(?:Bookmarks|BookMark)\/my_bookmarks\.json$/i.test(normalized)) {
    return 'Bookmarks/my_bookmarks.json';
  }

  if (/(?:^|\/)settings\.json$/i.test(normalized)) {
    return 'settings.json';
  }

  if (/(?:^|\/)AL_JAMI_FULL_BACKUP\.json$/i.test(normalized)) {
    return 'AL_JAMI_FULL_BACKUP.json';
  }

  return null;
}

/**
 * Parses an AL_JAMI_ALL_SAVED_DATA_BUNDLE.txt multi-file text bundle into a structured vault payload.
 */
export function parseSavedDataBundleText(rawText: string): {
  isBundle: boolean;
  masail: any[];
  folders: any[];
  settings: any | null;
  sahabah: any | null;
  tabiin: any | null;
  bookmarks: any | null;
} | null {
  if (
    !rawText ||
    typeof rawText !== 'string' ||
    !rawText.includes('FILE:') ||
    !rawText.includes('TARGET_PATH:')
  ) {
    return null;
  }

  const headerRegex =
    /={40,}\r?\nFILE:\s*([^\r\n]+)\r?\nTARGET_PATH:\s*([^\r\n]+)\r?\n={40,}\r?\n+/g;
  const matches = [...rawText.matchAll(headerRegex)];
  if (matches.length === 0) return null;

  const masail: any[] = [];
  let folders: any[] = [];
  let settings: any | null = null;
  let sahabah: any | null = null;
  let tabiin: any | null = null;
  let bookmarks: any | null = null;

  for (let i = 0; i < matches.length; i++) {
    const relFile = matches[i][1].trim().replace(/\\/g, '/');
    const startIdx = matches[i].index! + matches[i][0].length;
    const endIdx = i + 1 < matches.length ? matches[i + 1].index! : rawText.length;
    const contentStr = rawText.slice(startIdx, endIdx).trim();
    if (!contentStr) continue;

    try {
      const parsed = JSON.parse(contentStr);
      const canonical = normalizeBackupEntryPath(relFile) || relFile;
      if (canonical.startsWith('Masail/') && canonical.endsWith('.json')) {
        masail.push(parsed);
      } else if (canonical === 'Folders/folder_tree.json' && Array.isArray(parsed)) {
        folders = parsed;
      } else if (canonical === 'settings.json' && typeof parsed === 'object') {
        settings = parsed;
      } else if (canonical === 'Sahabah/sahabah_data.json') {
        sahabah = parsed;
      } else if (canonical === 'Sahabah/tabiin_data.json') {
        tabiin = parsed;
      } else if (canonical === 'Bookmarks/my_bookmarks.json') {
        bookmarks = parsed;
      }
    } catch {
      // Ignore malformed section
    }
  }

  return {
    isBundle: true,
    masail,
    folders,
    settings,
    sahabah,
    tabiin,
    bookmarks,
  };
}

/**
 * Reads the entire vault state from `aljami.db` + `Attachments/` into a portable cross-PC snapshot object.
 */
export async function buildCompleteVaultSnapshot(
  vaultPath: string,
  includeAttachmentsBase64 = true
): Promise<any> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const attachmentsDir = path.join(targetVault, 'Attachments');

  const masail = listMasailFromDb(targetVault, { summaryOnly: false });
  masail.sort(
    (a, b) =>
      new Date(b.updatedAt || b.createdAt || 0).getTime() -
      new Date(a.updatedAt || a.createdAt || 0).getTime()
  );

  const folders = getStoredFolders(targetVault);
  const { settings } = getStoredSettings(targetVault);
  const sahabahRes = getKvJson(targetVault, 'sahabah');
  const tabiinRes = getKvJson(targetVault, 'tabiin');
  const bookmarksRes = getKvJson(targetVault, 'bookmarks');

  const sahabah =
    sahabahRes.exists && sahabahRes.value ? sahabahRes.value : { groups: [], stats: {} };
  const tabiin = tabiinRes.exists && tabiinRes.value ? tabiinRes.value : { groups: [], stats: {} };
  const bookmarks =
    bookmarksRes.exists && bookmarksRes.value ? bookmarksRes.value : { bookmarks: {}, logs: [] };

  const attachments: Record<string, string> = {};
  if (includeAttachmentsBase64 && (await fs.pathExists(attachmentsDir))) {
    const attFiles = await fs.readdir(attachmentsDir);
    for (const af of attFiles) {
      if (af.startsWith('.')) continue;
      const fullAtt = path.join(attachmentsDir, af);
      try {
        const stat = await fs.stat(fullAtt);
        if (stat.isFile() && stat.size <= 15 * 1024 * 1024) {
          const buf = await fs.readFile(fullAtt);
          attachments[af] = buf.toString('base64');
        }
      } catch {
        // ignore unreadable attachment
      }
    }
  }

  const vibeVault = exportVibeVaultSnapshotFromDb(targetVault);
  const quranTadabbur = exportAllQuranTadabburFromDb(targetVault);

  return {
    exportedAt: new Date().toISOString(),
    version: '3.0',
    storageEngine: 'sqlite',
    app: 'جامع المسائل وحافظ الصحابة',
    stats: {
      totalMasail: masail.length,
      activeMasail: masail.filter((m) => !m.isDeleted).length,
      trashedMasail: masail.filter((m) => Boolean(m.isDeleted)).length,
      foldersCount: Array.isArray(folders) ? folders.length : 0,
      attachmentsCount: Object.keys(attachments).length,
      hasSahabah: Array.isArray(sahabah?.groups) && sahabah.groups.length > 0,
      hasTabiin: Array.isArray(tabiin?.groups) && tabiin.groups.length > 0,
      hasBookmarks: Boolean(bookmarks?.bookmarks && Object.keys(bookmarks.bookmarks).length > 0),
      vibeVaultFilesCount: vibeVault.files.length,
      vibeVaultSnippetsCount: vibeVault.snippets.length,
      quranTadabburCount: quranTadabbur.filter((q) => q.wordCount > 0).length,
    },
    settings,
    folders,
    masail,
    sahabah,
    tabiin,
    bookmarks,
    vibeVault,
    quranTadabbur,
    attachments,
  };
}

/**
 * Creates a clean, standalone, crash-safe snapshot copy of `aljami.db` (flushing WAL) for ZIP export.
 */
export async function exportSqliteBackupFile(
  vaultPath: string,
  destFilePath: string
): Promise<void> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  await fs.ensureDir(path.dirname(destFilePath));
  if (await fs.pathExists(destFilePath)) {
    await fs.remove(destFilePath);
  }

  try {
    db.prepare('VACUUM INTO ?').run(destFilePath);
  } catch {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // Ignore checkpoint error
    }
    await fs.copy(getVaultDbPath(targetVault), destFilePath, { overwrite: true });
  }
}

export function isSqliteBuffer(buffer: Buffer): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < SQLITE_MAGIC_HEADER.length) {
    return false;
  }
  return buffer.subarray(0, SQLITE_MAGIC_HEADER.length).equals(SQLITE_MAGIC_HEADER);
}

/**
 * Validates and restores (or merges) an uploaded SQLite `aljami.db` buffer safely.
 */
export async function restoreOrMergeSqliteBuffer(
  vaultPath: string,
  dbBuffer: Buffer,
  mode: 'merge' | 'replace'
): Promise<{
  importedMasailCount: number;
  importedFoldersCount: number;
  restoredSahabah: boolean;
  restoredBookmarks: boolean;
}> {
  if (!isSqliteBuffer(dbBuffer)) {
    throw createVaultStatusError('ملف قاعدة البيانات غير صالح (ليس ملف SQLite سليم)', 400);
  }

  const targetVault = await ensureVaultSubdirs(vaultPath);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-db-restore-'));
  const tempDbPath = path.join(tempDir, ALJAMI_DB_FILENAME);

  try {
    await fs.writeFile(tempDbPath, dbBuffer);

    let probeDb: SqliteDatabaseLike | null = null;
    let sourceMasail: any[] = [];
    let sourceFolders: any[] | null = null;
    let sourceSettings: Record<string, any> | null = null;
    let sourceSahabah: any = null;
    let sourceTabiin: any = null;
    let sourceBookmarks: any = null;
    let sourceSnapshots: any[] = [];
    let sourceVibeVault: VibeVaultSnapshotPayload | null = null;
    let sourceQuranTadabbur: QuranTadabburRecord[] = [];

    try {
      probeDb = openRawSqliteDatabase(tempDbPath, { readOnly: true });
      const integrityRow = probeDb.prepare('PRAGMA integrity_check').get() as Record<string, any>;
      const integrityVal = integrityRow ? Object.values(integrityRow)[0] : null;
      if (integrityVal !== 'ok') {
        throw createVaultStatusError('فشل فحص سلامة ملف قاعدة البيانات المستورد', 400);
      }

      const tables = probeDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const tableSet = new Set(tables.map((t) => t.name));
      if (!tableSet.has('masail') && !tableSet.has('kv_store')) {
        throw createVaultStatusError(
          'ملف قاعدة البيانات لا يحتوي على جداول جامع المسائل المطلوبة',
          400
        );
      }

      if (tableSet.has('masail')) {
        const cols = probeDb.prepare('PRAGMA table_info(masail)').all() as Array<{ name: string }>;
        const hasExtra = cols.some((c) => c.name === 'extra_json');
        const rows = probeDb
          .prepare(
            `SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count${
                      hasExtra ? ', extra_json' : ''
                    }
             FROM masail`
          )
          .all();
        sourceMasail = rows.map((r) => hydrateMasalaRow(r, true));
      }

      if (tableSet.has('kv_store')) {
        const foldersKv = getKvInOpenDb<any[]>(probeDb, 'folders');
        if (foldersKv.exists && Array.isArray(foldersKv.value)) sourceFolders = foldersKv.value;
        const settingsKv = getKvInOpenDb<Record<string, any>>(probeDb, 'settings');
        if (settingsKv.exists && settingsKv.value) sourceSettings = settingsKv.value;
        const sahabahKv = getKvInOpenDb(probeDb, 'sahabah');
        if (sahabahKv.exists && sahabahKv.value) sourceSahabah = sahabahKv.value;
        const tabiinKv = getKvInOpenDb(probeDb, 'tabiin');
        if (tabiinKv.exists && tabiinKv.value) sourceTabiin = tabiinKv.value;
        const bookmarksKv = getKvInOpenDb(probeDb, 'bookmarks');
        if (bookmarksKv.exists && bookmarksKv.value) sourceBookmarks = bookmarksKv.value;
      }

      if (tableSet.has('snapshots')) {
        sourceSnapshots = probeDb
          .prepare(
            `SELECT backup_filename, masala_id, timestamp, reason, label, title, word_count, size, payload_json
             FROM snapshots`
          )
          .all();
      }

      if (
        tableSet.has('vibevault_folders') ||
        tableSet.has('vibevault_files') ||
        tableSet.has('vibevault_file_versions') ||
        tableSet.has('vibevault_snippets')
      ) {
        sourceVibeVault = {
          folders: tableSet.has('vibevault_folders')
            ? (
                probeDb
                  .prepare(
                    `SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
                     FROM vibevault_folders`
                  )
                  .all() as any[]
              ).map(hydrateVibeVaultFolderRow)
            : [],
          files: tableSet.has('vibevault_files')
            ? (
                probeDb
                  .prepare(
                    `SELECT id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at
                     FROM vibevault_files`
                  )
                  .all() as any[]
              ).map(hydrateVibeVaultFileRow)
            : [],
          versions: tableSet.has('vibevault_file_versions')
            ? (
                probeDb
                  .prepare(
                    `SELECT id, file_id, version_number, content, note, model, created_at
                     FROM vibevault_file_versions`
                  )
                  .all() as any[]
              ).map(hydrateVibeVaultVersionRow)
            : [],
          snippets: tableSet.has('vibevault_snippets')
            ? (
                probeDb
                  .prepare(
                    `SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
                     FROM vibevault_snippets`
                  )
                  .all() as any[]
              ).map(hydrateVibeVaultSnippetRow)
            : [],
        };
      }

      if (tableSet.has('quran_tadabbur')) {
        const qRows = probeDb
          .prepare(
            `SELECT surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at
             FROM quran_tadabbur`
          )
          .all() as any[];
        sourceQuranTadabbur = qRows.map(hydrateQuranTadabburRow);
      }
    } finally {
      if (probeDb) {
        try {
          probeDb.close();
        } catch {
          // Ignore close errors
        }
      }
    }

    if (mode === 'replace') {
      closeVaultDatabase(targetVault);
      const liveDbPath = getVaultDbPath(targetVault);
      await fs.remove(`${liveDbPath}-wal`).catch(() => {});
      await fs.remove(`${liveDbPath}-shm`).catch(() => {});
      await fs.copy(tempDbPath, liveDbPath, { overwrite: true });

      const reopened = openVaultDatabase(targetVault);
      runInTransaction(reopened, () => {
        rebuildFtsIndex(reopened);
        const existingSettings = getKvInOpenDb<Record<string, any>>(reopened, 'settings');
        const nextSettings = {
          ...defaultSettings,
          ...(existingSettings.value || {}),
          vaultPath: targetVault,
          ai: sanitizeAiSettings(existingSettings.value?.ai, DEFAULT_AI_SETTINGS),
        };
        setKvInOpenDb(reopened, 'settings', nextSettings);
        setKvInOpenDb(reopened, 'meta_seeded_v1', {
          seededAt: new Date().toISOString(),
          source: 'db_restore',
        });
      });

      return {
        importedMasailCount: sourceMasail.length,
        importedFoldersCount: sourceFolders ? sourceFolders.length : 0,
        restoredSahabah: Boolean(sourceSahabah),
        restoredBookmarks: Boolean(sourceBookmarks),
      };
    }

    // Merge mode: blend source tables into active DB atomically
    const db = openVaultDatabase(targetVault);
    let mergedFoldersCount = 0;

    runInTransaction(db, () => {
      for (const m of sourceMasail) {
        upsertMasalaInOpenDb(db, m);
      }

      if (sourceFolders && sourceFolders.length > 0) {
        const currentFolders = getKvInOpenDb<any[]>(db, 'folders');
        const map = new Map<string, any>();
        (Array.isArray(currentFolders.value) ? currentFolders.value : []).forEach((f) => {
          if (f && f.id) map.set(f.id, f);
        });
        sourceFolders.forEach((f) => {
          if (f && f.id) map.set(f.id, f);
        });
        const merged = Array.from(map.values());
        setKvInOpenDb(db, 'folders', merged);
        mergedFoldersCount = merged.length;
      }

      if (sourceSettings) {
        const currentSettings = getKvInOpenDb<Record<string, any>>(db, 'settings');
        setKvInOpenDb(db, 'settings', {
          ...defaultSettings,
          ...(currentSettings.value || {}),
          ...sourceSettings,
          vaultPath: targetVault,
          ai: sanitizeAiSettings(
            {
              ...DEFAULT_AI_SETTINGS,
              ...(currentSettings.value?.ai || {}),
              ...(sourceSettings.ai || {}),
            },
            DEFAULT_AI_SETTINGS
          ),
        });
      }

      if (sourceSahabah && Array.isArray(sourceSahabah.groups)) {
        setKvInOpenDb(db, 'sahabah', sourceSahabah);
      }
      if (sourceTabiin && Array.isArray(sourceTabiin.groups)) {
        setKvInOpenDb(db, 'tabiin', sourceTabiin);
      }
      if (sourceBookmarks && typeof sourceBookmarks === 'object') {
        setKvInOpenDb(db, 'bookmarks', sourceBookmarks);
      }

      if (sourceSnapshots.length > 0) {
        const insertSnap = db.prepare(
          `INSERT OR REPLACE INTO snapshots (
             backup_filename, masala_id, timestamp, reason, label, title, word_count, size, payload_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const snap of sourceSnapshots) {
          insertSnap.run(
            snap.backup_filename,
            snap.masala_id,
            snap.timestamp,
            snap.reason,
            snap.label ?? null,
            snap.title ?? null,
            snap.word_count ?? null,
            snap.size ?? 0,
            snap.payload_json
          );
        }
      }

      if (sourceVibeVault) {
        importVibeVaultSnapshotInOpenDb(db, sourceVibeVault, 'merge');
      }

      if (sourceQuranTadabbur.length > 0) {
        importQuranTadabburInOpenDb(db, sourceQuranTadabbur, 'merge');
      }

      setKvInOpenDb(db, 'meta_seeded_v1', {
        seededAt: new Date().toISOString(),
        source: 'db_merge',
      });
    });

    return {
      importedMasailCount: sourceMasail.length,
      importedFoldersCount: mergedFoldersCount,
      restoredSahabah: Boolean(sourceSahabah),
      restoredBookmarks: Boolean(sourceBookmarks),
    };
  } finally {
    await fs.remove(tempDir).catch(() => {});
  }
}

// -------------------------------------------------------------
// Automatic Rolling SQLite-Only Backups (No Attachments Media)
// -------------------------------------------------------------
export const AUTO_BACKUP_PREFIX = 'aljami_auto_';
export const AUTO_BACKUP_MAX_RETAINED = 5;
const AUTO_BACKUP_FILENAME_REGEX = /^aljami_auto_(\d{4}-\d{2}-\d{2})(?:_(\d{6}))?\.db$/;

export interface AutoBackupInfo {
  filename: string;
  date: string;
  size: number;
  createdAt: string;
}

function formatDateYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTimeHms(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}${mm}${ss}`;
}

export async function listAutoBackups(vaultPath: string): Promise<AutoBackupInfo[]> {
  const targetVault = resolveSafeVaultPath(vaultPath);
  const backupsDir = path.join(targetVault, 'Backups');
  if (!(await fs.pathExists(backupsDir))) {
    return [];
  }

  const entries = await fs.readdir(backupsDir);
  const items: AutoBackupInfo[] = [];

  for (const name of entries) {
    const match = AUTO_BACKUP_FILENAME_REGEX.exec(name);
    if (!match) continue;
    const fullPath = path.join(backupsDir, name);
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) continue;
      items.push({
        filename: name,
        date: match[1],
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch {
      // Skip inaccessible entry
    }
  }

  items.sort((a, b) => {
    const byName = b.filename.localeCompare(a.filename);
    if (byName !== 0) return byName;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return items;
}

async function pruneOldAutoBackups(backupsDir: string, maxRetained: number): Promise<string[]> {
  if (!(await fs.pathExists(backupsDir))) return [];
  const entries = (await fs.readdir(backupsDir))
    .filter((name: string) => AUTO_BACKUP_FILENAME_REGEX.test(name))
    .sort((a: string, b: string) => b.localeCompare(a));

  const removed: string[] = [];
  if (entries.length <= maxRetained) return removed;

  for (const stale of entries.slice(maxRetained)) {
    const stalePath = path.resolve(backupsDir, stale);
    const resolvedDir = path.resolve(backupsDir);
    if (!stalePath.startsWith(resolvedDir + path.sep)) continue;
    await fs.remove(stalePath).catch(() => {});
    removed.push(stale);
  }
  return removed;
}

export async function ensureDailyAutoBackup(
  vaultPath: string,
  options?: { force?: boolean; now?: Date; maxRetained?: number }
): Promise<{
  created: boolean;
  filename: string;
  pruned: string[];
  backups: AutoBackupInfo[];
}> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const checkRow = db.prepare('PRAGMA quick_check(1)').get() as Record<string, any> | undefined;
  const checkResult = checkRow ? String(Object.values(checkRow)[0] || '').toLowerCase() : '';
  if (checkResult !== 'ok') {
    throw createVaultStatusError('فشل فحص سلامة قاعدة البيانات قبل النسخ الاحتياطي التلقائي', 500);
  }

  const now =
    options?.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  let configuredMax = AUTO_BACKUP_MAX_RETAINED;
  if (options?.maxRetained === undefined) {
    const savedSettings = getKvJson(targetVault, 'settings');
    const rawMax = savedSettings?.value?.maxAutoBackups;
    if (typeof rawMax === 'number' && Number.isFinite(rawMax)) {
      configuredMax = Math.round(rawMax);
    }
  }
  const maxRetained = Math.max(
    1,
    Math.min(30, options?.maxRetained ?? configuredMax ?? AUTO_BACKUP_MAX_RETAINED)
  );
  const backupsDir = path.join(targetVault, 'Backups');
  await fs.ensureDir(backupsDir);

  const ymd = formatDateYmd(now);
  const dailyFilename = `${AUTO_BACKUP_PREFIX}${ymd}.db`;
  const dailyPath = path.join(backupsDir, dailyFilename);

  const alreadyHasDaily = await fs.pathExists(dailyPath);
  if (!options?.force && alreadyHasDaily) {
    const pruned = await pruneOldAutoBackups(backupsDir, maxRetained);
    const backups = await listAutoBackups(targetVault);
    return { created: false, filename: dailyFilename, pruned, backups };
  }

  let filename = dailyFilename;
  let destPath = dailyPath;
  if (alreadyHasDaily && options?.force) {
    filename = `${AUTO_BACKUP_PREFIX}${ymd}_${formatTimeHms(now)}.db`;
    destPath = path.join(backupsDir, filename);
  }

  await exportSqliteBackupFile(targetVault, destPath);
  const pruned = await pruneOldAutoBackups(backupsDir, maxRetained);
  const backups = await listAutoBackups(targetVault);

  return {
    created: true,
    filename,
    pruned,
    backups,
  };
}

export async function restoreAutoBackup(
  vaultPath: string,
  filename: string
): Promise<{
  importedMasailCount: number;
  importedFoldersCount: number;
  restoredSahabah: boolean;
  restoredBookmarks: boolean;
  safetySnapshotFilename: string;
  restoredFrom: string;
}> {
  if (typeof filename !== 'string' || !AUTO_BACKUP_FILENAME_REGEX.test(filename)) {
    throw createVaultStatusError('اسم ملف النسخة التلقائية غير صالح', 400);
  }

  const targetVault = await ensureVaultSubdirs(vaultPath);
  const backupsDir = path.resolve(targetVault, 'Backups');
  const resolvedTarget = path.resolve(backupsDir, filename);
  if (!resolvedTarget.startsWith(backupsDir + path.sep)) {
    throw createVaultStatusError('مسار ملف النسخة التلقائية غير مسموح به', 403);
  }

  if (!(await fs.pathExists(resolvedTarget))) {
    throw createVaultStatusError('ملف النسخة الاحتياطية التلقائية غير موجود', 404);
  }

  const dbBuffer = await fs.readFile(resolvedTarget);
  if (!isSqliteBuffer(dbBuffer)) {
    throw createVaultStatusError('ملف النسخة التلقائية تالف أو ليس قاعدة بيانات SQLite صالحة', 400);
  }

  // Always create a safety snapshot of the current live DB before replacing it
  const now = new Date();
  const safetySnapshotFilename = `aljami_pre_restore_${formatDateYmd(now)}_${formatTimeHms(now)}.db`;
  const safetyPath = path.join(backupsDir, safetySnapshotFilename);
  await exportSqliteBackupFile(targetVault, safetyPath);

  const summary = await restoreOrMergeSqliteBuffer(targetVault, dbBuffer, 'replace');
  return {
    ...summary,
    safetySnapshotFilename,
    restoredFrom: filename,
  };
}
