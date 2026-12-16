import type express from 'express';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import type { ServerRouteContext } from './context';
import {
  ALJAMI_DB_FILENAME,
  WINDOWS_UNIFIED_VAULT_PATH,
  resolveSafeVaultPath,
  defaultSettings,
  writePersistedVaultPathPointer,
  closeVaultDatabase,
  trimAllVaultDatabasesMemory,
} from '../db/connection';
import { extractBase64ImagesFromDoc } from '../media/attachments';
import {
  getKvJson,
  setKvJson,
  getStoredSettings,
  saveStoredSettings,
  getStoredFolders,
  saveStoredFolders,
} from '../db/kvModules';
import {
  listMasailFromDb,
  searchMasailFromDb,
  getMasalaFromDb,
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
} from '../db/masail';
import {
  getVaultCounts,
  seedUnifiedVaultIfFresh,
  normalizeBackupEntryPath,
  parseSavedDataBundleText,
  buildCompleteVaultSnapshot,
  exportSqliteBackupFile,
  isSqliteBuffer,
  restoreOrMergeSqliteBuffer,
  ensureDailyAutoBackup,
  listAutoBackups,
  restoreAutoBackup,
} from '../db/vaultSnapshots';
import { importVibeVaultSnapshotToDb } from '../db/vibevault';
import { importQuranTadabburToDb } from '../db/quranTadabbur';
import { DEFAULT_AI_SETTINGS, sanitizeAiSettings } from '../../src/utils/aiHelpers';

export function registerVaultRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath, ensureVaultDirs, fs, createZipArchive, AdmZip, markTrimmed } = ctx;

  // Serialized write queue for settings updates so rapid UI toggles/sliders apply cleanly in order
  let settingsWriteQueue: Promise<any> = Promise.resolve();

  // 1. Vault Status & Metadata
  app.get('/api/vault/status', async (_req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const activeVaultPath = getVaultPath();
      const counts = await getVaultCounts(activeVaultPath);

      res.json({
        status: 'ok',
        vaultPath: activeVaultPath,
        targetDesktopPath: `${WINDOWS_UNIFIED_VAULT_PATH}\\`,
        storageEngine: 'sqlite',
        dbFilename: ALJAMI_DB_FILENAME,
        counts: {
          masail: counts.masail,
          attachments: counts.attachments,
          backups: counts.backups,
        },
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 2. List Masā'il (supports ?summary=1 for low-RAM lightweight metadata index)
  app.get('/api/vault/masail', async (req, res) => {
    try {
      const summaryOnly = req.query.summary === '1';
      const items = listMasailFromDb(getVaultPath(), { summaryOnly });
      res.json(items);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 2b. Instant FTS5 full-text search across all Masā'il
  app.get('/api/vault/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const includeArchived = req.query.includeArchived === '1';
      const matches = searchMasailFromDb(getVaultPath(), q, { includeArchived });
      res.json(matches);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 3. Get single Mas'ala (auto-extracts any legacy inline base64 images to Attachments on load)
  app.get('/api/vault/masail/:id', async (req, res) => {
    try {
      const activeVaultPath = getVaultPath();
      const data = getMasalaFromDb(activeVaultPath, req.params.id);
      if (!data) {
        return res.status(404).json({ error: 'المسألة غير موجودة' });
      }
      if (data.content) {
        const attachmentsDir = path.join(activeVaultPath, 'Attachments');
        const { content: cleanedContent, extractedCount } = await extractBase64ImagesFromDoc(
          data.content,
          attachmentsDir
        );
        if (extractedCount > 0) {
          data.content = cleanedContent;
          upsertMasalaRawInDb(activeVaultPath, data);
        }
      }
      res.json(data);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 4. Save/Update Mas'ala atomically in SQLite (extracting any inline base64 images to Attachments/)
  app.post('/api/vault/masail', async (req, res) => {
    try {
      const masala = await saveMasalaToDb(getVaultPath(), req.body || {});
      res.json({ success: true, masala });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 5. Delete or move to trash
  app.delete('/api/vault/masail/:id', async (req, res) => {
    try {
      const permanent = req.query.permanent === 'true';
      const result = deleteMasalaFromDb(getVaultPath(), req.params.id, permanent);

      if (!result.found) {
        return res.status(404).json({ error: 'المسألة غير موجودة' });
      }

      if (result.permanent) {
        return res.json({ success: true, message: 'تم الحذف نهائياً' });
      }
      return res.json({ success: true, masala: result.masala });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 6. Restore from trash
  app.post('/api/vault/masail/:id/restore', async (req, res) => {
    try {
      const masala = restoreMasalaFromDb(getVaultPath(), req.params.id);
      if (!masala) {
        return res.status(404).json({ error: 'المسألة غير موجودة' });
      }
      res.json({ success: true, masala });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 6B. Create automatic or manual snapshot in aljami.db (`snapshots`)
  app.post('/api/vault/masail/:id/create-backup', async (req, res) => {
    try {
      const masalaId = req.params.id;
      const { reason, label, pinned } = req.body || {};
      const snapshot = await createMasalaDiskBackup(getVaultPath(), masalaId, {
        reason,
        label,
        pinned: Boolean(pinned),
      });
      res.json({
        success: true,
        backupFilename: snapshot.backupFilename,
        timestamp: snapshot.timestamp,
        size: snapshot.size,
        reason: snapshot.reason,
        pinned: Boolean(snapshot.pinned),
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل إنشاء النسخة الاحتياطية' });
    }
  });

  // 6C. List persisted snapshots for a specific Masala
  app.get('/api/vault/masail/:id/backups', async (req, res) => {
    try {
      const masalaId = req.params.id;
      const backups = await listMasalaDiskBackups(getVaultPath(), masalaId);
      res.json({
        success: true,
        masalaId,
        backups,
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل قراءة سجل النسخ الاحتياطية' });
    }
  });

  // 6C-2. List all snapshots across the vault
  app.get('/api/vault/snapshots', async (_req, res) => {
    try {
      const snapshots = await listAllVaultSnapshots(getVaultPath(), 200);
      res.json({ success: true, snapshots });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل قراءة خزنة اللقطات' });
    }
  });

  // 6C-3. Read full snapshot payload for preview/diff
  app.get('/api/vault/masail/:id/backups/:filename', async (req, res) => {
    try {
      const result = await getMasalaDiskBackup(getVaultPath(), req.params.id, req.params.filename);
      res.json({ success: true, ...result });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل قراءة اللقطة' });
    }
  });

  // 6C-4. Rename label or pin/unpin a snapshot
  app.patch('/api/vault/masail/:id/backups/:filename', async (req, res) => {
    try {
      const { label, pinned } = req.body || {};
      await updateMasalaDiskBackupMeta(getVaultPath(), req.params.id, req.params.filename, {
        ...(label !== undefined ? { label } : {}),
        ...(typeof pinned === 'boolean' ? { pinned } : {}),
      });
      res.json({ success: true, backupFilename: req.params.filename });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل تحديث اللقطة' });
    }
  });

  // 6C-5. Delete an unpinned snapshot
  app.delete('/api/vault/masail/:id/backups/:filename', async (req, res) => {
    try {
      await deleteMasalaDiskBackup(getVaultPath(), req.params.id, req.params.filename);
      res.json({ success: true, backupFilename: req.params.filename });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل حذف اللقطة' });
    }
  });

  // Global Draft Scratchpad KV
  app.get('/api/vault/draft-scratchpad', (_req, res) => {
    try {
      const val = getKvJson(getVaultPath(), 'global_draft_scratchpad');
      res.json(val || { doc: null, plainText: '' });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'فشل قراءة المسودة العامة' });
    }
  });

  app.post('/api/vault/draft-scratchpad', (req, res) => {
    try {
      setKvJson(getVaultPath(), 'global_draft_scratchpad', req.body || { doc: null, plainText: '' });
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'فشل حفظ المسودة العامة' });
    }
  });

  // 6D. Atomically restore a Masala from a snapshot in AlJami_Vault/Backups/
  app.post('/api/vault/masail/:id/restore-backup', async (req, res) => {
    try {
      const masalaId = req.params.id;
      const { backupFilename } = req.body || {};
      if (typeof backupFilename !== 'string' || !backupFilename.trim()) {
        return res.status(400).json({ error: 'يرجى تحديد اسم ملف النسخة الاحتياطية' });
      }
      const masala = await restoreMasalaDiskBackup(getVaultPath(), masalaId, backupFilename.trim());
      res.json({
        success: true,
        masala,
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل استعادة النسخة الاحتياطية' });
    }
  });

  // Cross-Linking Backlinks & Unlinked Mentions Endpoints
  app.get('/api/vault/masail/:id/backlinks', (req, res) => {
    try {
      const id = req.params.id;
      const result = getBacklinksForMasalaInDb(getVaultPath(), id);
      if (!result) {
        return res.status(404).json({ error: 'المسألة غير موجودة' });
      }
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'فشل تحليل الروابط الخلفية' });
    }
  });

  app.post('/api/vault/masail/:id/link-mention', async (req, res) => {
    try {
      const targetMasalaId = req.params.id;
      const sourceMasalaId =
        typeof req.body?.sourceMasalaId === 'string' ? req.body.sourceMasalaId.trim() : '';
      if (!sourceMasalaId) {
        return res.status(400).json({ error: 'معرّف المسألة المصدر مطلوب لربط الإشارة' });
      }
      const outcome = await linkUnlinkedMentionInDb(getVaultPath(), sourceMasalaId, targetMasalaId);
      if (!outcome) {
        return res.status(404).json({ error: 'المسألة المصدر أو الهدف غير متاحة أو مؤرشفة' });
      }
      res.json({
        success: true,
        changed: outcome.changed,
        sourceMasala: outcome.sourceMasala,
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل تحويل الإشارة إلى رابط' });
    }
  });

  // 7. Get Folders tree
  app.get('/api/vault/folders', async (_req, res) => {
    try {
      const folders = getStoredFolders(getVaultPath());
      res.json(folders);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 8. Save Folders tree atomically in SQLite
  app.post('/api/vault/folders', async (req, res) => {
    try {
      const folders = saveStoredFolders(getVaultPath(), req.body);
      res.json({ success: true, folders });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 9. Get Settings (no-store + deep-merged with defaults so settings always survive close/reopen)
  app.get('/api/vault/settings', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const { exists, settings } = getStoredSettings(getVaultPath());
      res.setHeader('X-Settings-Persisted', exists ? '1' : '0');
      res.json(settings);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 10. Update Settings atomically & sequentially (never hijacks activeVaultPath mid-typing)
  app.post('/api/vault/settings', async (req, res) => {
    const incoming = req.body && typeof req.body === 'object' ? req.body : {};

    const task = settingsWriteQueue.then(async () => {
      return saveStoredSettings(getVaultPath(), incoming);
    });

    // Keep queue chain alive even if an individual write fails
    settingsWriteQueue = task.catch(() => undefined);

    try {
      const saved = await task;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, settings: saved });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 10b. Explicit Dynamic Directory Switcher (adapts to any folder on demand & remembers it across restarts)
  app.post('/api/vault/switch-path', async (req, res) => {
    try {
      const { newPath } = req.body;
      if (!newPath) {
        return res.status(400).json({ error: 'Path is required' });
      }
      const previousPath = getVaultPath();
      const safe = resolveSafeVaultPath(newPath);
      if (path.resolve(previousPath) !== path.resolve(safe)) {
        closeVaultDatabase(previousPath);
      }
      await ensureVaultDirs(safe);
      const activeVaultPath = getVaultPath();
      await seedUnifiedVaultIfFresh(activeVaultPath);
      await writePersistedVaultPathPointer(activeVaultPath);
      res.json({ success: true, vaultPath: activeVaultPath });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 13. Create Instant Backup (packages aljami.db + Attachments/ + AL_JAMI_FULL_BACKUP.json into Backups/backup_[date].zip)
  app.post('/api/vault/backup', async (_req, res) => {
    const tempDbCopy = path.join(
      os.tmpdir(),
      `aljami_backup_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.db`
    );
    try {
      const activeVaultPath = getVaultPath();
      const backupsDir = path.join(activeVaultPath, 'Backups');
      await fs.ensureDir(backupsDir);

      const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
      const zipName = `backup_${dateStr}.zip`;
      const zipPath = path.join(backupsDir, zipName);

      await exportSqliteBackupFile(activeVaultPath, tempDbCopy);
      const snapshot = await buildCompleteVaultSnapshot(activeVaultPath, false);

      const output = fs.createWriteStream(zipPath);
      const archive = createZipArchive({ zlib: { level: 5 } });

      output.on('close', () => {
        fs.remove(tempDbCopy).catch(() => {});
        res.json({
          success: true,
          filename: zipName,
          bytes: archive.pointer(),
          downloadUrl: `/api/vault/download-backup/${zipName}`,
          vaultPath: activeVaultPath,
          fullPath: `${activeVaultPath}\\Backups\\${zipName}`,
        });
      });

      output.on('error', (err: any) => {
        fs.remove(tempDbCopy).catch(() => {});
        if (!res.headersSent) {
          res.status(500).json({ error: err?.message || 'فشل إنشاء النسخة الاحتياطية' });
        }
      });

      archive.on('error', (err: any) => {
        fs.remove(tempDbCopy).catch(() => {});
        if (!res.headersSent) {
          res.status(500).json({ error: err?.message || 'فشل ضغط النسخة الاحتياطية' });
        }
      });

      archive.pipe(output);

      if (await fs.pathExists(tempDbCopy)) {
        archive.file(tempDbCopy, { name: ALJAMI_DB_FILENAME });
      }

      const attachmentsDir = path.join(activeVaultPath, 'Attachments');
      if (await fs.pathExists(attachmentsDir)) {
        archive.directory(attachmentsDir, 'Attachments');
      }

      // Also include a single-file portable JSON snapshot inside the ZIP
      archive.append(JSON.stringify(snapshot, null, 2), { name: 'AL_JAMI_FULL_BACKUP.json' });

      await archive.finalize();
    } catch (error: any) {
      await fs.remove(tempDbCopy).catch(() => {});
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      }
    }
  });

  // 13b. Export Full Portable JSON Snapshot
  app.get('/api/vault/export-full-json', async (_req, res) => {
    try {
      const snapshot = await buildCompleteVaultSnapshot(getVaultPath(), true);
      const safeDate = new Date().toISOString().slice(0, 10);
      const filename = `AL_JAMI_FULL_BACKUP_${safeDate}.json`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(JSON.stringify(snapshot, null, 2));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 14. Download backup zip (path-confined inside Backups/)
  app.get('/api/vault/download-backup/:filename', (req, res) => {
    const safeName = path.basename(String(req.params.filename || ''));
    if (!safeName || safeName === '.' || safeName === '..') {
      return res.status(400).json({ success: false, error: 'Invalid backup filename' });
    }
    const backupsBase = path.resolve(getVaultPath(), 'Backups');
    const filePath = path.resolve(backupsBase, safeName);
    if (!filePath.startsWith(backupsBase + path.sep)) {
      return res.status(400).json({ success: false, error: 'Invalid backup path' });
    }
    res.download(filePath, safeName, (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ success: false, error: 'Backup archive not found' });
      }
    });
  });

  // Helper to apply full or merged vault payload directly into aljami.db + Attachments/
  async function applyVaultImportPayload(payload: any, mode: 'merge' | 'replace') {
    await ensureVaultDirs(getVaultPath());
    const activeVaultPath = getVaultPath();
    const attachmentsDir = path.join(activeVaultPath, 'Attachments');

    // Support direct SQLite base64 payloads sent to /api/vault/import
    if (payload && typeof payload === 'object' && typeof payload.dbBase64 === 'string') {
      const matches = payload.dbBase64.match(/^data:([^;]+);base64,(.+)$/);
      const dbBuf = Buffer.from(matches ? matches[2] : payload.dbBase64, 'base64');
      const dbStats = await restoreOrMergeSqliteBuffer(activeVaultPath, dbBuf, mode);
      return {
        savedMasailCount: dbStats.importedMasailCount,
        savedFoldersCount: dbStats.importedFoldersCount,
        attachmentsRestored: 0,
        restoredSahabah: dbStats.restoredSahabah,
        restoredBookmarks: dbStats.restoredBookmarks,
      };
    }

    // If payload is a raw text bundle (AL_JAMI_ALL_SAVED_DATA_BUNDLE.txt), parse it first
    let resolved = payload;
    if (typeof payload === 'string') {
      const parsedBundle = parseSavedDataBundleText(payload);
      if (parsedBundle) {
        resolved = parsedBundle;
      } else {
        resolved = JSON.parse(payload);
      }
    } else if (payload && typeof payload.rawBundleText === 'string') {
      const parsedBundle = parseSavedDataBundleText(payload.rawBundleText);
      if (parsedBundle) {
        resolved = parsedBundle;
      }
    }

    let importedMasail: any[] = [];
    let importedFolders: any[] = [];
    let importedSettings: any = null;
    let importedSahabah: any = null;
    let importedTabiin: any = null;
    let importedBookmarks: any = null;
    let importedVibeVault: any = null;
    let importedQuranTadabbur: any[] | null = null;
    let importedAttachments: Record<string, string> = {};

    if (Array.isArray(resolved)) {
      importedMasail = resolved;
    } else if (resolved && typeof resolved === 'object') {
      if (Array.isArray(resolved.masail)) {
        importedMasail = resolved.masail;
      } else if (resolved.id && (resolved.content || resolved.title)) {
        importedMasail = [resolved];
      }
      if (Array.isArray(resolved.folders)) {
        importedFolders = resolved.folders;
      }
      if (resolved.settings && typeof resolved.settings === 'object') {
        importedSettings = resolved.settings;
      }
      if (resolved.sahabah && typeof resolved.sahabah === 'object') {
        importedSahabah = resolved.sahabah;
      }
      if (resolved.tabiin && typeof resolved.tabiin === 'object') {
        importedTabiin = resolved.tabiin;
      }
      if (resolved.bookmarks && typeof resolved.bookmarks === 'object') {
        importedBookmarks = resolved.bookmarks;
      }
      if (resolved.vibeVault && typeof resolved.vibeVault === 'object') {
        importedVibeVault = resolved.vibeVault;
      }
      if (Array.isArray(resolved.quranTadabbur)) {
        importedQuranTadabbur = resolved.quranTadabbur;
      }
      if (resolved.attachments && typeof resolved.attachments === 'object') {
        importedAttachments = resolved.attachments;
      }
    }

    // 1. Replace mode: clear existing Masail rows so the vault matches the backup 1:1
    if (mode === 'replace') {
      replaceAllMasailInDb(activeVaultPath);
    }

    // 2. Restore Attachments if included as base64 map (confined strictly to Attachments/)
    let attachmentsRestored = 0;
    const resolvedAttachmentsDir = path.resolve(attachmentsDir);
    for (const [attName, b64] of Object.entries(importedAttachments)) {
      if (!attName || typeof b64 !== 'string') continue;
      const safeAttName = path.basename(attName);
      if (!safeAttName || safeAttName === '.' || safeAttName === '..') continue;
      const destAtt = path.resolve(resolvedAttachmentsDir, safeAttName);
      if (!destAtt.startsWith(resolvedAttachmentsDir + path.sep)) continue;
      try {
        await fs.ensureDir(resolvedAttachmentsDir);
        await fs.writeFile(destAtt, Buffer.from(b64, 'base64'));
        attachmentsRestored++;
      } catch {
        // ignore invalid attachment
      }
    }

    // 3. Save Masail into SQLite (extracting any inline base64 images to Attachments/)
    let savedMasailCount = 0;
    for (const item of importedMasail) {
      if (!item) continue;
      const id = item.id || `mas_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      let content = item.content;
      if (content) {
        const extracted = await extractBase64ImagesFromDoc(content, attachmentsDir);
        content = extracted.content;
        attachmentsRestored += extracted.extractedCount;
      }
      const masala = {
        ...item,
        id,
        content,
        updatedAt: item.updatedAt || new Date().toISOString(),
        createdAt: item.createdAt || new Date().toISOString(),
      };
      upsertMasalaRawInDb(activeVaultPath, masala);
      savedMasailCount++;
    }

    // 4. Save / Merge Folders in SQLite kv_store
    let savedFoldersCount = 0;
    if (importedFolders.length > 0) {
      if (mode === 'replace') {
        saveStoredFolders(activeVaultPath, importedFolders);
        savedFoldersCount = importedFolders.length;
      } else {
        const existingFolders = getStoredFolders(activeVaultPath);
        const folderMap = new Map<string, any>();
        (existingFolders || []).forEach((f) => folderMap.set(f.id, f));
        importedFolders.forEach((f) => folderMap.set(f.id, f));
        const mergedFolders = Array.from(folderMap.values());
        saveStoredFolders(activeVaultPath, mergedFolders);
        savedFoldersCount = mergedFolders.length;
      }
    }

    // 5. Save Settings (retaining target PC's activeVaultPath)
    if (importedSettings) {
      if (mode === 'replace') {
        setKvJson(activeVaultPath, 'settings', {
          ...defaultSettings,
          ...importedSettings,
          vaultPath: activeVaultPath,
          ai: sanitizeAiSettings(importedSettings.ai, DEFAULT_AI_SETTINGS),
        });
      } else {
        saveStoredSettings(activeVaultPath, {
          ...importedSettings,
          vaultPath: activeVaultPath,
        });
      }
    }

    // 6. Save Sahabah, Tabiin, Bookmarks, VibeVault, and Quran Tadabbur into aljami.db if present in backup
    if (importedSahabah && Array.isArray(importedSahabah.groups)) {
      setKvJson(activeVaultPath, 'sahabah', importedSahabah);
    }
    if (importedTabiin && Array.isArray(importedTabiin.groups)) {
      setKvJson(activeVaultPath, 'tabiin', importedTabiin);
    }
    if (importedBookmarks && typeof importedBookmarks === 'object') {
      setKvJson(activeVaultPath, 'bookmarks', importedBookmarks);
    }
    if (importedVibeVault && typeof importedVibeVault === 'object') {
      importVibeVaultSnapshotToDb(activeVaultPath, importedVibeVault, mode);
    }
    if (Array.isArray(importedQuranTadabbur)) {
      importQuranTadabburToDb(activeVaultPath, importedQuranTadabbur, mode);
    }

    setKvJson(activeVaultPath, 'meta_seeded_v1', {
      seededAt: new Date().toISOString(),
      source: 'import',
    });

    return {
      savedMasailCount,
      savedFoldersCount,
      attachmentsRestored,
      restoredSahabah: Boolean(importedSahabah),
      restoredBookmarks: Boolean(importedBookmarks),
    };
  }

  // 14b. Import JSON Backup / Masail data / Saved Data Bundle / .db base64
  app.post('/api/vault/import', async (req, res) => {
    try {
      const { data, mode = 'merge' } = req.body;
      if (!data) {
        return res.status(400).json({ error: 'لم يتم إرسال بيانات للاستيراد' });
      }

      const stats = await applyVaultImportPayload(data, mode === 'replace' ? 'replace' : 'merge');

      res.json({
        success: true,
        mode,
        importedMasailCount: stats.savedMasailCount,
        importedFoldersCount: stats.savedFoldersCount,
        attachmentsRestored: stats.attachmentsRestored,
        message: `تم بنجاح استيراد ${stats.savedMasailCount} مسألة${
          stats.savedFoldersCount > 0 ? ` و ${stats.savedFoldersCount} مجلد` : ''
        }${stats.restoredSahabah ? ' + بيانات الصحابة والتابعين' : ''}${
          stats.restoredBookmarks ? ' + المكتبة والفواصل' : ''
        }`,
      });
    } catch (error: any) {
      console.error('Import Error:', error);
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error.message || 'فشل الاستيراد' });
    }
  });

  // 14c. Import ZIP Backup Archive OR Direct SQLite `.db` Restore
  app.post('/api/vault/import-zip', async (req, res) => {
    try {
      const { base64Data, mode = 'merge' } = req.body;
      if (!base64Data) {
        return res.status(400).json({ error: 'لم يتم إرسال ملف الأرشيف المضغوط' });
      }

      const resolvedMode: 'merge' | 'replace' = mode === 'replace' ? 'replace' : 'merge';
      const matches = base64Data.match(/^data:([^;]+);base64,(.+)$/);
      const buffer = Buffer.from(matches ? matches[2] : base64Data, 'base64');

      await ensureVaultDirs(getVaultPath());
      const activeVaultPath = getVaultPath();

      // Direct `.db` SQLite database file upload
      if (isSqliteBuffer(buffer)) {
        const dbStats = await restoreOrMergeSqliteBuffer(activeVaultPath, buffer, resolvedMode);
        return res.json({
          success: true,
          mode: resolvedMode,
          importedMasailCount: dbStats.importedMasailCount,
          importedFoldersCount: dbStats.importedFoldersCount,
          attachmentsRestored: 0,
          message: `تم استرجاع قاعدة البيانات SQLite بنجاح (${dbStats.importedMasailCount} مسألة${
            dbStats.importedFoldersCount > 0 ? `، ${dbStats.importedFoldersCount} مجلد` : ''
          }${dbStats.restoredSahabah ? ' + بيانات الصحابة' : ''}${
            dbStats.restoredBookmarks ? ' + الفواصل' : ''
          })`,
        });
      }

      const zip = new AdmZip(buffer);
      const zipEntries = zip.getEntries();
      const attachmentsDir = path.resolve(activeVaultPath, 'Attachments');
      await fs.ensureDir(attachmentsDir);

      let masailExtracted = 0;
      let foldersExtracted = 0;
      let attachmentsExtracted = 0;
      let sahabahExtracted = false;
      let bookmarksExtracted = false;
      let sqliteEntry: any = null;
      let fullBackupJsonEntry: any = null;

      // First pass: extract Attachments/ safely & detect aljami.db / AL_JAMI_FULL_BACKUP.json
      for (const entry of zipEntries) {
        if (entry.isDirectory) continue;
        const canonical = normalizeBackupEntryPath(entry.entryName);
        if (!canonical) continue;

        if (canonical === ALJAMI_DB_FILENAME) {
          sqliteEntry = entry;
        } else if (canonical === 'AL_JAMI_FULL_BACKUP.json') {
          fullBackupJsonEntry = entry;
        } else if (canonical.startsWith('Attachments/')) {
          const safeAttName = path.basename(canonical.slice('Attachments/'.length));
          if (!safeAttName || safeAttName === '.' || safeAttName === '..') continue;
          const dest = path.resolve(attachmentsDir, safeAttName);
          if (!dest.startsWith(attachmentsDir + path.sep)) continue;
          await fs.writeFile(dest, entry.getData());
          attachmentsExtracted++;
        }
      }

      // If the ZIP carries a portable `aljami.db`, restore/merge it directly
      if (sqliteEntry) {
        const dbStats = await restoreOrMergeSqliteBuffer(
          activeVaultPath,
          sqliteEntry.getData(),
          resolvedMode
        );
        masailExtracted = dbStats.importedMasailCount;
        foldersExtracted = dbStats.importedFoldersCount;
        sahabahExtracted = dbStats.restoredSahabah;
        bookmarksExtracted = dbStats.restoredBookmarks;
      } else {
        // Legacy ZIP format (Masail/*.json, Folders/folder_tree.json, settings.json, etc.) -> load into SQLite
        if (resolvedMode === 'replace') {
          replaceAllMasailInDb(activeVaultPath);
        }

        for (const entry of zipEntries) {
          if (entry.isDirectory) continue;
          const canonical = normalizeBackupEntryPath(entry.entryName);
          if (!canonical || canonical === 'AL_JAMI_FULL_BACKUP.json' || canonical.startsWith('Attachments/')) {
            continue;
          }

          if (canonical.startsWith('Masail/') && canonical.endsWith('.json')) {
            try {
              const parsedMasala = JSON.parse(entry.getData().toString('utf8'));
              if (parsedMasala && typeof parsedMasala === 'object') {
                const id =
                  parsedMasala.id ||
                  path.basename(canonical).replace(/\.json$/i, '') ||
                  `mas_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
                if (parsedMasala.content) {
                  const extracted = await extractBase64ImagesFromDoc(parsedMasala.content, attachmentsDir);
                  parsedMasala.content = extracted.content;
                  attachmentsExtracted += extracted.extractedCount;
                }
                upsertMasalaRawInDb(activeVaultPath, {
                  ...parsedMasala,
                  id,
                  createdAt: parsedMasala.createdAt || new Date().toISOString(),
                  updatedAt: parsedMasala.updatedAt || parsedMasala.createdAt || new Date().toISOString(),
                });
                masailExtracted++;
              }
            } catch {
              // Skip malformed legacy masala JSON
            }
          } else if (canonical === 'Folders/folder_tree.json') {
            try {
              const incomingFolders = JSON.parse(entry.getData().toString('utf8'));
              if (Array.isArray(incomingFolders)) {
                if (resolvedMode === 'replace') {
                  saveStoredFolders(activeVaultPath, incomingFolders);
                  foldersExtracted = incomingFolders.length;
                } else {
                  const currentFolders = getStoredFolders(activeVaultPath);
                  const map = new Map<string, any>();
                  currentFolders.forEach((f: any) => map.set(f.id, f));
                  incomingFolders.forEach((f: any) => map.set(f.id, f));
                  const merged = Array.from(map.values());
                  saveStoredFolders(activeVaultPath, merged);
                  foldersExtracted = merged.length;
                }
              }
            } catch {
              // Ignore malformed folders JSON
            }
          } else if (canonical === 'Sahabah/sahabah_data.json') {
            try {
              const parsed = JSON.parse(entry.getData().toString('utf8'));
              setKvJson(activeVaultPath, 'sahabah', parsed);
              sahabahExtracted = true;
            } catch {
              // Ignore malformed file
            }
          } else if (canonical === 'Sahabah/tabiin_data.json') {
            try {
              const parsed = JSON.parse(entry.getData().toString('utf8'));
              setKvJson(activeVaultPath, 'tabiin', parsed);
              sahabahExtracted = true;
            } catch {
              // Ignore malformed file
            }
          } else if (canonical === 'Bookmarks/my_bookmarks.json') {
            try {
              const parsed = JSON.parse(entry.getData().toString('utf8'));
              setKvJson(activeVaultPath, 'bookmarks', parsed);
              bookmarksExtracted = true;
            } catch {
              // Ignore malformed file
            }
          } else if (canonical === 'settings.json') {
            try {
              const incoming = JSON.parse(entry.getData().toString('utf8'));
              if (resolvedMode === 'replace') {
                setKvJson(activeVaultPath, 'settings', {
                  ...defaultSettings,
                  ...incoming,
                  vaultPath: activeVaultPath,
                  ai: sanitizeAiSettings(incoming?.ai, DEFAULT_AI_SETTINGS),
                });
              } else {
                saveStoredSettings(activeVaultPath, {
                  ...incoming,
                  vaultPath: activeVaultPath,
                });
              }
            } catch {
              // Ignore malformed settings
            }
          }
        }

        // Fallback: if the ZIP only contained AL_JAMI_FULL_BACKUP.json and no individual Masail/ files
        if (masailExtracted === 0 && fullBackupJsonEntry) {
          const snapshot = JSON.parse(fullBackupJsonEntry.getData().toString('utf8'));
          const stats = await applyVaultImportPayload(snapshot, resolvedMode);
          masailExtracted = stats.savedMasailCount;
          foldersExtracted = stats.savedFoldersCount;
          attachmentsExtracted += stats.attachmentsRestored;
          sahabahExtracted = stats.restoredSahabah;
          bookmarksExtracted = stats.restoredBookmarks;
        }

        setKvJson(activeVaultPath, 'meta_seeded_v1', {
          seededAt: new Date().toISOString(),
          source: 'zip_import',
        });
      }

      res.json({
        success: true,
        mode: resolvedMode,
        importedMasailCount: masailExtracted,
        importedFoldersCount: foldersExtracted,
        attachmentsRestored: attachmentsExtracted,
        message: `تم استرجاع النسخة الاحتياطية بنجاح (${masailExtracted} مسألة${
          foldersExtracted > 0 ? `، ${foldersExtracted} مجلد` : ''
        }${attachmentsExtracted > 0 ? `، ${attachmentsExtracted} مرفق` : ''}${
          sahabahExtracted ? ' + بيانات الصحابة' : ''
        }${bookmarksExtracted ? ' + الفواصل' : ''})`,
      });
    } catch (error: any) {
      console.error('Import ZIP Error:', error);
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error.message || 'فشل استرجاع الأرشيف المضغوط' });
    }
  });

  // 15. Open Vault Directory info
  app.post('/api/vault/open-folder', (_req, res) => {
    const activeVaultPath = getVaultPath();
    res.json({
      success: true,
      path: activeVaultPath,
      message: `المجلد الهدف هو: ${activeVaultPath}`,
    });
  });

  // Automatic Rolling SQLite-Only Backups Endpoints
  app.get('/api/vault/auto-backups', async (_req, res) => {
    try {
      const backups = await listAutoBackups(getVaultPath());
      res.json({ backups });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'فشل جلب قائمة النسخ الاحتياطية التلقائية' });
    }
  });

  app.post('/api/vault/auto-backups/run', async (_req, res) => {
    try {
      const result = await ensureDailyAutoBackup(getVaultPath(), { force: true });
      res.json({
        success: true,
        created: result.created,
        filename: result.filename,
        pruned: result.pruned,
        backups: result.backups,
      });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'فشل إنشاء النسخة الاحتياطية التلقائية لقاعدة البيانات' });
    }
  });

  app.post('/api/vault/auto-backups/restore', async (req, res) => {
    try {
      const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      if (!filename) {
        return res.status(400).json({ error: 'اسم ملف النسخة التلقائية مطلوب للاستعادة' });
      }
      const result = await restoreAutoBackup(getVaultPath(), filename);
      res.json({
        success: true,
        ...result,
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      res.status(status).json({ error: error?.message || 'فشل استعادة النسخة الاحتياطية التلقائية' });
    }
  });

  // Universal Master Backup API (packages aljami.db + Attachments/ + AL_JAMI_FULL_BACKUP.json)
  app.get('/api/backup/universal', async (_req, res) => {
    const tempDbCopy = path.join(
      os.tmpdir(),
      `aljami_universal_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.db`
    );
    try {
      const activeVaultPath = getVaultPath();
      const archive = createZipArchive({ zlib: { level: 5 } });
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const zipName = `al-jami-universal-backup-${timestamp}.zip`;

      await exportSqliteBackupFile(activeVaultPath, tempDbCopy);
      const snapshot = await buildCompleteVaultSnapshot(activeVaultPath, false);

      res.attachment(zipName);
      res.on('close', () => {
        fs.remove(tempDbCopy).catch(() => {});
      });
      archive.on('error', (err: any) => {
        fs.remove(tempDbCopy).catch(() => {});
        if (!res.headersSent) {
          res.status(500).json({ error: err?.message || 'فشل إنشاء الأرشيف الشامل' });
        }
      });
      archive.pipe(res);

      if (await fs.pathExists(tempDbCopy)) {
        archive.file(tempDbCopy, { name: ALJAMI_DB_FILENAME });
      }

      const attachmentsDir = path.join(activeVaultPath, 'Attachments');
      if (await fs.pathExists(attachmentsDir)) {
        archive.directory(attachmentsDir, 'Attachments');
      }

      // Include complete portable JSON snapshot inside the universal ZIP as well
      archive.append(JSON.stringify(snapshot, null, 2), { name: 'AL_JAMI_FULL_BACKUP.json' });

      await archive.finalize();
    } catch (err: any) {
      await fs.remove(tempDbCopy).catch(() => {});
      console.error('Universal backup error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    }
  });

  // Idle memory trim: flushes SQLite WAL passively, shrinks page cache, and triggers GC if exposed
  app.post('/api/vault/trim-memory', (_req, res) => {
    try {
      const trimmedDatabases = trimAllVaultDatabasesMemory();
      let gcTriggered = false;
      if (typeof (global as any).gc === 'function') {
        try {
          (global as any).gc();
          gcTriggered = true;
        } catch {
          // Ignore GC invocation errors
        }
      }
      markTrimmed();
      res.json({ success: true, trimmedDatabases, gcTriggered });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'تعذر تحرير ذاكرة الخادم' });
    }
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });
}
