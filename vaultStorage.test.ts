import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import {
  ALJAMI_DB_FILENAME,
  PORTABLE_FLAG_FILENAME,
  WINDOWS_UNIFIED_VAULT_PATH,
  getDefaultVaultPath,
  resolveSafeVaultPath,
  detectPortableVaultRoot,
  resolveInitialVaultPath,
  getSeedVaultDir,
  ensureVaultSubdirs,
  seedUnifiedVaultIfFresh,
  extractMasalaSummary,
  extractBase64ImagesFromDoc,
  normalizeBackupEntryPath,
  openVaultDatabase,
  closeVaultDatabase,
  trimVaultMemory,
  trimAllVaultDatabasesMemory,
  getVaultDbPath,
  listMasailFromDb,
  getMasalaFromDb,
  saveMasalaToDb,
  deleteMasalaFromDb,
  restoreMasalaFromDb,
  searchMasailFromDb,
  getStoredFolders,
  saveStoredFolders,
  getStoredSettings,
  saveStoredSettings,
  getKvJson,
  setKvJson,
  createMasalaDiskBackup,
  listMasalaDiskBackups,
  restoreMasalaDiskBackup,
  buildCompleteVaultSnapshot,
  exportSqliteBackupFile,
  isSqliteBuffer,
  restoreOrMergeSqliteBuffer,
  getBacklinksForMasalaInDb,
  linkUnlinkedMentionInDb,
  ensureDailyAutoBackup,
  listAutoBackups,
  listQuranTadabburSummariesFromDb,
  getQuranTadabburFromDb,
  saveQuranTadabburToDb,
  exportAllQuranTadabburFromDb,
  importQuranTadabburToDb,
  restoreAutoBackup,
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
  listVibeVaultSnippetsFromDb,
  saveVibeVaultSnippetInDb,
  patchVibeVaultSnippetInDb,
  duplicateVibeVaultSnippetInDb,
  deleteVibeVaultSnippetInDb,
  exportVibeVaultSnapshotFromDb,
  importVibeVaultSnapshotToDb,
  atomicWriteJson,
  defaultSettings,
} from './vaultStorage';

const require = createRequire(import.meta.url);
const fs = require('fs-extra');

test('resolveSafeVaultPath prevents literal Windows drive folders on non-Windows OS', () => {
  const fallback = getDefaultVaultPath();
  if (process.platform !== 'win32') {
    assert.equal(resolveSafeVaultPath('C:\\Users\\example\\Desktop\\AlJami_Vault'), fallback);
    assert.equal(resolveSafeVaultPath('D:/Custom/Vault'), fallback);
    assert.equal(resolveSafeVaultPath('/tmp/custom_vault'), '/tmp/custom_vault');
    assert.equal(resolveSafeVaultPath(WINDOWS_UNIFIED_VAULT_PATH), WINDOWS_UNIFIED_VAULT_PATH);
  } else {
    assert.equal(resolveSafeVaultPath(WINDOWS_UNIFIED_VAULT_PATH), WINDOWS_UNIFIED_VAULT_PATH);
  }
  assert.equal(resolveSafeVaultPath(undefined), fallback);
  assert.equal(resolveSafeVaultPath('Desktop\\AlJami_Vault'), fallback);
  assert.equal(resolveSafeVaultPath('relative/vault'), fallback);
});

test('detectPortableVaultRoot and resolveInitialVaultPath follow portable-first priority order', async () => {
  const tempPortableDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-portable-'));
  const tempFlagDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-pflag-'));
  const tempEmptyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-empty-'));
  const tempCustomDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-custom-'));

  try {
    // 1. Directory with aljami.db triggers Portable Mode even when a persisted custom pointer exists
    await fs.writeFile(path.join(tempPortableDir, ALJAMI_DB_FILENAME), 'placeholder');
    assert.equal(detectPortableVaultRoot({ cwd: tempPortableDir, isElectron: false }), path.resolve(tempPortableDir));

    const resPortable = resolveInitialVaultPath({
      envVaultPath: null,
      cwd: tempPortableDir,
      isElectron: false,
      persistedPointer: tempCustomDir,
    });
    assert.equal(resPortable.source, 'portable');
    assert.equal(resPortable.vaultPath, path.resolve(tempPortableDir));

    // 2. Electron executable-adjacent portable.flag detection
    await fs.writeFile(path.join(tempFlagDir, PORTABLE_FLAG_FILENAME), '1');
    const fakeExecPath = path.join(tempFlagDir, 'AlJami.exe');
    const resElectron = resolveInitialVaultPath({
      envVaultPath: null,
      execPath: fakeExecPath,
      resourcesPath: path.join(tempFlagDir, 'resources'),
      cwd: tempEmptyDir,
      isElectron: true,
      persistedPointer: tempCustomDir,
    });
    assert.equal(resElectron.source, 'portable');
    assert.equal(resElectron.vaultPath, path.resolve(tempFlagDir));

    // 3. Falls back to persisted custom path when no portable markers exist
    const resPersisted = resolveInitialVaultPath({
      envVaultPath: null,
      cwd: tempEmptyDir,
      isElectron: false,
      persistedPointer: tempCustomDir,
    });
    assert.equal(resPersisted.source, 'persisted');
    assert.equal(resPersisted.vaultPath, tempCustomDir);

    // 4. Falls back to platform default when neither portable nor persisted pointer exists
    const resDefault = resolveInitialVaultPath({
      envVaultPath: null,
      cwd: tempEmptyDir,
      isElectron: false,
      persistedPointer: null,
    });
    assert.equal(resDefault.source, 'default');
    assert.equal(resDefault.vaultPath, getDefaultVaultPath());
  } finally {
    await fs.remove(tempPortableDir);
    await fs.remove(tempFlagDir);
    await fs.remove(tempEmptyDir);
    await fs.remove(tempCustomDir);
  }
});

test('getSeedVaultDir locates bundled seed_vault directory', () => {
  const seedDir = getSeedVaultDir();
  assert.ok(seedDir, 'Expected bundled seed_vault directory to be present');
  assert.equal(fs.pathExistsSync(path.join(seedDir, 'settings.json')), true);
  assert.equal(fs.pathExistsSync(path.join(seedDir, 'Folders', 'folder_tree.json')), true);
  assert.equal(fs.pathExistsSync(path.join(seedDir, 'Sahabah', 'sahabah_data.json')), true);
  assert.equal(fs.pathExistsSync(path.join(seedDir, 'Sahabah', 'tabiin_data.json')), true);
});

test('ensureVaultSubdirs creates only Attachments/ and never creates Athkar/ or legacy JSON dirs', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-subdirs-'));
  try {
    const resolved = await ensureVaultSubdirs(tempRoot);
    assert.equal(resolved, tempRoot);
    assert.equal(await fs.pathExists(path.join(tempRoot, 'Attachments')), true);
    for (const forbidden of ['Athkar', 'Masail', 'Folders', 'Sahabah', 'Bookmarks', 'Backups']) {
      assert.equal(
        await fs.pathExists(path.join(tempRoot, forbidden)),
        false,
        `Did not expect ${forbidden}/ to be pre-created`
      );
    }
  } finally {
    await fs.remove(tempRoot);
  }
});

test('seedUnifiedVaultIfFresh initializes WAL SQLite DB, seeds directly into aljami.db, and preserves user edits', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-seed-sqlite-'));
  try {
    await seedUnifiedVaultIfFresh(tempVault);

    // Single aljami.db file exists, no Athkar/ folder, no loose Masail/ folder
    assert.equal(await fs.pathExists(getVaultDbPath(tempVault)), true);
    assert.equal(await fs.pathExists(path.join(tempVault, 'Athkar')), false);
    assert.equal(await fs.pathExists(path.join(tempVault, 'Masail')), false);

    // Verify SQLite pragmas (WAL + foreign_keys)
    const db = openVaultDatabase(tempVault);
    const journalModeRow = db.prepare('PRAGMA journal_mode').get() as Record<string, any>;
    const fkRow = db.prepare('PRAGMA foreign_keys').get() as Record<string, any>;
    assert.equal(String(Object.values(journalModeRow)[0]).toLowerCase(), 'wal');
    assert.equal(Number(Object.values(fkRow)[0]), 1);

    // Verify seeded data inside SQLite matches seed_vault
    const seedDir = getSeedVaultDir();
    assert.ok(seedDir);
    const seedMasailCount = (await fs.readdir(path.join(seedDir, 'Masail'))).filter((f: string) =>
      f.endsWith('.json')
    ).length;
    const seedFolders = await fs.readJson(path.join(seedDir, 'Folders', 'folder_tree.json'));
    const seedSahabah = await fs.readJson(path.join(seedDir, 'Sahabah', 'sahabah_data.json'));
    const seedTabiin = await fs.readJson(path.join(seedDir, 'Sahabah', 'tabiin_data.json'));

    const masail = listMasailFromDb(tempVault, { summaryOnly: false });
    assert.equal(masail.length, seedMasailCount);

    const folders = getStoredFolders(tempVault);
    assert.equal(folders.length, seedFolders.length);

    const { exists, settings } = getStoredSettings(tempVault);
    assert.equal(exists, true);
    assert.equal(settings.fontFamily, 'Amiri');

    const sahabah = getKvJson<any>(tempVault, 'sahabah');
    assert.equal(sahabah.value.groups.length, seedSahabah.groups.length);

    const tabiin = getKvJson<any>(tempVault, 'tabiin');
    assert.equal(tabiin.value.groups.length, seedTabiin.groups.length);

    const bookmarks = getKvJson<any>(tempVault, 'bookmarks');
    assert.equal(typeof bookmarks.value.bookmarks, 'object');

    // Mutate user data and re-run seeding to ensure edits are never clobbered
    saveStoredSettings(tempVault, { fontSize: 25 });
    saveStoredFolders(tempVault, [...folders, { id: 'user-added', name: 'مجلد مخصص', order: 99, createdAt: new Date().toISOString() }]);
    setKvJson(tempVault, 'sahabah', { groups: [{ id: 'custom', name: 'اختبار' }], stats: {} });

    await seedUnifiedVaultIfFresh(tempVault);

    assert.equal(getStoredSettings(tempVault).settings.fontSize, 25);
    assert.equal(getStoredFolders(tempVault).length, folders.length + 1);
    assert.equal(getKvJson<any>(tempVault, 'sahabah').value.groups.length, 1);
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});

test('SQLite CRUD, preserveUpdatedAt/isSummary rules, FTS5 search, and soft/hard delete work accurately', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-crud-fts-'));
  try {
    await ensureVaultSubdirs(tempVault);
    openVaultDatabase(tempVault);

    const sample1x1 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // 1. Create Masala with inline base64 image -> should extract to Attachments/
    const created = await saveMasalaToDb(tempVault, {
      id: 'mas_test_1',
      title: 'مسألة الإيمان والعمل',
      plainText: 'قول السلف في تعريف الإيمان أنه قول وعمل يزيد بالطاعة',
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'قول السلف في تعريف الإيمان' }] },
          { type: 'image', attrs: { src: sample1x1 } },
        ],
      },
      tags: ['العقيدة', 'السلف'],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
    });

    assert.equal(created.id, 'mas_test_1');
    assert.ok(created.content.content[1].attrs.src.startsWith('/api/attachments/img_hash_'));
    const originalUpdatedAt = created.updatedAt;
    const originalLastEditedAt = created.lastEditedAt;

    // 2. Summary patch with preserveUpdatedAt must NOT wipe content/plainText or bump timestamps
    await new Promise((r) => setTimeout(r, 15));
    const patched = await saveMasalaToDb(tempVault, {
      id: 'mas_test_1',
      isFavorite: true,
      isSummary: true,
      preserveUpdatedAt: true,
      plainText: 'truncated snippet should be ignored',
    });

    assert.equal(patched.isFavorite, true);
    assert.equal(patched.plainText, 'قول السلف في تعريف الإيمان أنه قول وعمل يزيد بالطاعة');
    assert.equal(patched.updatedAt, originalUpdatedAt);
    assert.equal(patched.lastEditedAt, originalLastEditedAt);
    assert.ok(patched.content && patched.content.type === 'doc');

    // 3. Add an archived Masala
    await saveMasalaToDb(tempVault, {
      id: 'mas_archived_1',
      title: 'مسألة مؤرشفة في الطهارة',
      plainText: 'أحكام المياه والطهارة عند الفقهاء',
      content: { type: 'doc', content: [] },
      tags: ['الفقه'],
      isArchived: true,
    });

    // 4. FTS5 search tests (including Arabic definite article "ال" matching and special punctuation safety)
    const hitByPrefix = searchMasailFromDb(tempVault, 'إيمان');
    assert.equal(hitByPrefix.length, 1);
    assert.equal(hitByPrefix[0].id, 'mas_test_1');

    const hitByTag = searchMasailFromDb(tempVault, 'العقيدة');
    assert.equal(hitByTag.length, 1);
    assert.equal(hitByTag[0].id, 'mas_test_1');

    const archivedExcluded = searchMasailFromDb(tempVault, 'الطهارة', { includeArchived: false });
    assert.equal(archivedExcluded.length, 0);

    const archivedIncluded = searchMasailFromDb(tempVault, 'الطهارة', { includeArchived: true });
    assert.equal(archivedIncluded.length, 1);
    assert.equal(archivedIncluded[0].id, 'mas_archived_1');

    // Syntax injection / FTS5 operators must not throw
    const safeSpecial = searchMasailFromDb(tempVault, '"OR" (NOT*) : - + []');
    assert.ok(Array.isArray(safeSpecial));

    // 5. Soft delete -> excluded from search, restorable -> permanent delete removes from DB & FTS
    const softDel = deleteMasalaFromDb(tempVault, 'mas_test_1', false);
    assert.equal(softDel.found, true);
    assert.equal(softDel.masala.isDeleted, true);
    assert.equal(searchMasailFromDb(tempVault, 'إيمان').length, 0);

    const restored = restoreMasalaFromDb(tempVault, 'mas_test_1');
    assert.equal(restored.isDeleted, false);
    assert.equal(searchMasailFromDb(tempVault, 'إيمان').length, 1);

    const hardDel = deleteMasalaFromDb(tempVault, 'mas_test_1', true);
    assert.equal(hardDel.found, true);
    assert.equal(hardDel.permanent, true);
    assert.equal(getMasalaFromDb(tempVault, 'mas_test_1'), null);
    assert.equal(searchMasailFromDb(tempVault, 'إيمان').length, 0);
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});

test('SQLite snapshot lifecycle stores snapshots in aljami.db without creating loose snap_*.json files', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-snaps-'));
  try {
    await saveMasalaToDb(tempVault, {
      id: 'mas_snap_1',
      title: 'النسخة الأولى',
      plainText: 'محتوى قديم مهم جداً',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'محتوى قديم' }] }] },
      tags: ['توثيق'],
    });

    const snap1 = await createMasalaDiskBackup(tempVault, 'mas_snap_1', {
      reason: 'manual_snapshot',
      label: 'قبل التنقيح',
      now: new Date('2026-10-10T10:00:00.000Z'),
    });
    assert.ok(snap1.backupFilename.startsWith('snap_mas_snap_1_'));
    assert.equal(await fs.pathExists(path.join(tempVault, 'Backups')), false);

    // Overwrite Masala with a new edit
    await saveMasalaToDb(tempVault, {
      id: 'mas_snap_1',
      title: 'النسخة المعدلة',
      plainText: 'محتوى معدل جديد',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'محتوى معدل' }] }] },
      tags: ['توثيق'],
    });

    const snap2 = await createMasalaDiskBackup(tempVault, 'mas_snap_1', {
      reason: 'pre_ai_edit',
      now: new Date('2026-10-10T11:00:00.000Z'),
    });

    const listed = await listMasalaDiskBackups(tempVault, 'mas_snap_1');
    assert.equal(listed.length, 2);
    assert.equal(listed[0].backupFilename, snap2.backupFilename); // newest first
    assert.equal(listed[1].backupFilename, snap1.backupFilename);
    assert.equal(listed[1].label, 'قبل التنقيح');

    // Restore snap1 and verify both masail row and FTS5 index reflect restored version
    const restored = await restoreMasalaDiskBackup(tempVault, 'mas_snap_1', snap1.backupFilename);
    assert.equal(restored.title, 'النسخة الأولى');
    assert.equal(getMasalaFromDb(tempVault, 'mas_snap_1').plainText, 'محتوى قديم مهم جداً');
    assert.equal(searchMasailFromDb(tempVault, 'قديم').length, 1);
    assert.equal(searchMasailFromDb(tempVault, 'معدل').length, 0);
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});

test('Automatic one-time non-destructive migration imports legacy JSON vault into aljami.db and preserves JSON files', async () => {
  const tempLegacyVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-migrate-'));
  try {
    // Set up a legacy loose-JSON vault structure
    await atomicWriteJson(path.join(tempLegacyVault, 'Masail', 'leg_1.json'), {
      id: 'leg_1',
      title: 'مسألة مهاجرة من JSON',
      plainText: 'هذا النص كان مخزناً في ملف JSON منفرد',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص مهاجر' }] }] },
      folderId: 'f_leg_1',
      tags: ['تراث', 'هجرة'],
      isFavorite: true,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    await atomicWriteJson(path.join(tempLegacyVault, 'Folders', 'folder_tree.json'), [
      { id: 'f_leg_1', name: 'مجلد قديم', order: 0, createdAt: '2026-01-01T00:00:00.000Z' },
    ]);
    await atomicWriteJson(path.join(tempLegacyVault, 'settings.json'), {
      fontFamily: 'Cairo',
      fontSize: 22,
      theme: 'sepia',
    });
    await atomicWriteJson(path.join(tempLegacyVault, 'Sahabah', 'sahabah_data.json'), {
      groups: [{ id: 'g1', name: 'العشرة المبشرون' }],
      stats: { total: 10 },
    });
    await atomicWriteJson(path.join(tempLegacyVault, 'Sahabah', 'tabiin_data.json'), {
      groups: [{ id: 't1', name: 'الفقهاء السبعة' }],
      stats: { total: 7 },
    });
    await atomicWriteJson(path.join(tempLegacyVault, 'Bookmarks', 'my_bookmarks.json'), {
      bookmarks: { b1: { title: 'كتاب التوحيد' } },
      logs: [{ action: 'read' }],
    });
    const snapFilename = 'snap_leg_1_2026-01-02T12-00-00.json';
    await atomicWriteJson(path.join(tempLegacyVault, 'Backups', snapFilename), {
      id: 'leg_1',
      title: 'مسألة مهاجرة (نسخة أقدم)',
      plainText: 'نسخة قديمة قبل التعديل',
      content: { type: 'doc', content: [] },
      _backupMeta: {
        reason: 'manual_snapshot',
        timestamp: '2026-01-02T12:00:00.000Z',
        masalaId: 'leg_1',
        label: 'لقطة تراثية',
      },
    });

    // Run initialization -> should trigger one-time migration
    await seedUnifiedVaultIfFresh(tempLegacyVault);

    // 1. Verify all data landed in aljami.db
    const migratedMasala = getMasalaFromDb(tempLegacyVault, 'leg_1');
    assert.ok(migratedMasala);
    assert.equal(migratedMasala.title, 'مسألة مهاجرة من JSON');
    assert.equal(migratedMasala.isFavorite, true);

    // Verify FTS5 index was populated during migration
    const searchHits = searchMasailFromDb(tempLegacyVault, 'مهاجرة');
    assert.equal(searchHits.length, 1);
    assert.equal(searchHits[0].id, 'leg_1');

    assert.equal(getStoredFolders(tempLegacyVault).length, 1);
    assert.equal(getStoredSettings(tempLegacyVault).settings.fontFamily, 'Cairo');
    assert.equal(getStoredSettings(tempLegacyVault).settings.fontSize, 22);
    assert.equal(getKvJson<any>(tempLegacyVault, 'sahabah').value.groups[0].name, 'العشرة المبشرون');
    assert.equal(getKvJson<any>(tempLegacyVault, 'tabiin').value.groups[0].name, 'الفقهاء السبعة');
    assert.equal(getKvJson<any>(tempLegacyVault, 'bookmarks').value.bookmarks.b1.title, 'كتاب التوحيد');

    const migratedSnaps = await listMasalaDiskBackups(tempLegacyVault, 'leg_1');
    assert.equal(migratedSnaps.length, 1);
    assert.equal(migratedSnaps[0].backupFilename, snapFilename);
    assert.equal(migratedSnaps[0].label, 'لقطة تراثية');

    const migrationFlag = getKvJson<any>(tempLegacyVault, 'meta_migrated_v1');
    assert.equal(migrationFlag.exists, true);

    // 2. Verify legacy JSON files were NOT deleted (non-destructive safety net)
    assert.equal(await fs.pathExists(path.join(tempLegacyVault, 'Masail', 'leg_1.json')), true);
    assert.equal(await fs.pathExists(path.join(tempLegacyVault, 'Folders', 'folder_tree.json')), true);
    assert.equal(await fs.pathExists(path.join(tempLegacyVault, 'settings.json')), true);
    assert.equal(await fs.pathExists(path.join(tempLegacyVault, 'Backups', snapFilename)), true);

    // 3. Edit in SQLite & re-run seedUnifiedVaultIfFresh -> migration must NOT re-run
    await saveMasalaToDb(tempLegacyVault, {
      ...migratedMasala,
      title: 'عنوان جديد بعد الهجرة',
    });
    await seedUnifiedVaultIfFresh(tempLegacyVault);
    assert.equal(getMasalaFromDb(tempLegacyVault, 'leg_1').title, 'عنوان جديد بعد الهجرة');
  } finally {
    closeVaultDatabase(tempLegacyVault);
    await fs.remove(tempLegacyVault);
  }
});

test('exportSqliteBackupFile and restoreOrMergeSqliteBuffer support clean .db backup, restore, merge, and reject invalid buffers', async () => {
  const sourceVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-dbsrc-'));
  const destVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-dbdst-'));
  const tempExportPath = path.join(os.tmpdir(), `aljami-export-${Date.now()}.db`);

  try {
    await saveMasalaToDb(sourceVault, {
      id: 'src_m1',
      title: 'مسألة من القاعدة الأصلية',
      plainText: 'بيانات للتصدير والاستعادة عبر SQLite',
      content: { type: 'doc', content: [] },
      tags: ['تصدير'],
    });
    saveStoredFolders(sourceVault, [{ id: 'f_src', name: 'باب المصدر', order: 0, createdAt: '2026-01-01T00:00:00.000Z' }]);

    await exportSqliteBackupFile(sourceVault, tempExportPath);
    const exportedBuf = await fs.readFile(tempExportPath);
    assert.equal(isSqliteBuffer(exportedBuf), true);

    // Snapshot builder reads directly from SQLite
    const snapshot = await buildCompleteVaultSnapshot(sourceVault, false);
    assert.equal(snapshot.storageEngine, 'sqlite');
    assert.equal(snapshot.masail.length, 1);
    assert.equal(snapshot.folders.length, 1);

    // Restore into destVault in replace mode
    const replaced = await restoreOrMergeSqliteBuffer(destVault, exportedBuf, 'replace');
    assert.equal(replaced.importedMasailCount, 1);
    assert.equal(replaced.importedFoldersCount, 1);
    assert.equal(getMasalaFromDb(destVault, 'src_m1').title, 'مسألة من القاعدة الأصلية');
    assert.equal(searchMasailFromDb(destVault, 'للتصدير').length, 1);

    // Add another Masala to destVault, then merge sourceVault -> both must exist
    await saveMasalaToDb(destVault, {
      id: 'dst_m2',
      title: 'مسألة محلية إضافية',
      plainText: 'تبقى بعد الدمج',
      content: { type: 'doc', content: [] },
      tags: [],
    });
    await restoreOrMergeSqliteBuffer(destVault, exportedBuf, 'merge');
    assert.equal(listMasailFromDb(destVault).length, 2);

    // Invalid binary buffer must be rejected
    assert.equal(isSqliteBuffer(Buffer.from('not a sqlite file')), false);
    await assert.rejects(
      () => restoreOrMergeSqliteBuffer(destVault, Buffer.from('not a sqlite file'), 'replace'),
      (err: any) => err && err.statusCode === 400
    );
  } finally {
    closeVaultDatabase(sourceVault);
    closeVaultDatabase(destVault);
    await fs.remove(sourceVault);
    await fs.remove(destVault);
    await fs.remove(tempExportPath).catch(() => {});
  }
});

test('normalizeBackupEntryPath recognizes aljami.db and blocks traversal or Backups/', () => {
  assert.equal(normalizeBackupEntryPath('aljami.db'), 'aljami.db');
  assert.equal(normalizeBackupEntryPath('AlJami_Vault/aljami.db'), 'aljami.db');
  assert.equal(normalizeBackupEntryPath('Attachments/photo.png'), 'Attachments/photo.png');
  assert.equal(normalizeBackupEntryPath('../aljami.db'), null);
  assert.equal(normalizeBackupEntryPath('Backups/old.zip'), null);
});

test('extractMasalaSummary returns lightweight index metadata without content AST', () => {
  const full = {
    id: 'm1',
    title: 'مسألة الفهرس',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص طويل' }] }] },
    plainText: Array.from({ length: 80 }, (_, i) => `كلمة${i}`).join(' '),
    folderId: 'f1',
    tags: ['أصول'],
    isFavorite: true,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
  };
  const summary = extractMasalaSummary(full) as any;
  assert.equal(summary.content, undefined);
  assert.equal(summary.isSummary, true);
  assert.equal(summary.wordCount, 80);
  assert.ok(summary.snippet.length <= 185);
});

test('extractBase64ImagesFromDoc extracts embedded data URIs into Attachments files deterministically', async () => {
  const tempAttach = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-attach-'));
  try {
    const sample1x1 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const doc = {
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: sample1x1 } },
        {
          type: 'toggle',
          attrs: { title: 'فرع' },
          content: [{ type: 'image', attrs: { src: sample1x1 } }],
        },
        { type: 'image', attrs: { src: '/api/attachments/existing.png' } },
      ],
    };
    const { content, extractedCount } = await extractBase64ImagesFromDoc(doc, tempAttach);
    assert.equal(extractedCount, 2);
    assert.ok(content.content[0].attrs.src.startsWith('/api/attachments/img_hash_'));
    assert.equal(content.content[0].attrs.src, content.content[1].content[0].attrs.src);
    assert.equal(content.content[2].attrs.src, '/api/attachments/existing.png');

    const files = await fs.readdir(tempAttach);
    assert.equal(files.length, 1); // deduplicated via content hash
  } finally {
    await fs.remove(tempAttach);
  }
});

test('atomicWriteJson writes formatted JSON atomically without leaving .tmp files behind', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-atomic-'));
  try {
    const targetFile = path.join(tempDir, 'nested', 'sample.json');
    await atomicWriteJson(targetFile, { title: 'مسألة', count: 3 });
    const parsed = await fs.readJson(targetFile);
    assert.deepEqual(parsed, { title: 'مسألة', count: 3 });
    const files = await fs.readdir(path.join(tempDir, 'nested'));
    assert.deepEqual(files, ['sample.json']);
  } finally {
    await fs.remove(tempDir);
  }
});

test('defaultSettings provides valid baseline typography and vault path configuration', () => {
  assert.equal(defaultSettings.fontFamily, 'Amiri');
  assert.equal(defaultSettings.vaultPath, WINDOWS_UNIFIED_VAULT_PATH);
  assert.equal(typeof defaultSettings.autoSaveDelay, 'number');
});

test('SQLite backlinks, 1-click unlinked mention conversion, and title rename auto-sync work cleanly', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-backlinks-'));
  try {
    await saveMasalaToDb(tempVault, {
      id: 'm_target',
      title: 'حكم المسح على الخفين',
      plainText: 'مبحث في شروط المسح على الخفين.',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'مبحث في شروط المسح على الخفين.' }] }],
      },
      tags: ['الطهارة'],
    });

    await saveMasalaToDb(tempVault, {
      id: 'm_source',
      title: 'أحكام الطهارة في السفر',
      plainText: 'سبق بيان حكم المسح على الخفين في باب الطهارة.',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'سبق بيان حكم المسح على الخفين في باب الطهارة.' }],
          },
        ],
      },
      tags: ['الطهارة'],
    });

    const initial = getBacklinksForMasalaInDb(tempVault, 'm_target');
    assert.ok(initial);
    assert.equal(initial.directBacklinks.length, 0);
    assert.equal(initial.unlinkedMentions.length, 1);
    assert.equal(initial.unlinkedMentions[0].masalaId, 'm_source');

    // 1-click convert unlinked mention into live masalaLink
    const linked = await linkUnlinkedMentionInDb(tempVault, 'm_source', 'm_target');
    assert.ok(linked);
    assert.equal(linked.changed, true);

    const afterLink = getBacklinksForMasalaInDb(tempVault, 'm_target');
    assert.ok(afterLink);
    assert.equal(afterLink.directBacklinks.length, 1);
    assert.equal(afterLink.directBacklinks[0].masalaId, 'm_source');
    assert.equal(afterLink.unlinkedMentions.length, 0);

    // Rename target masala and verify source's masalaLink title auto-syncs in SQLite
    await saveMasalaToDb(tempVault, {
      id: 'm_target',
      title: 'ضوابط المسح على الخفين',
      isSummary: true,
    });
    const updatedSource = getMasalaFromDb(tempVault, 'm_source');
    const linkNode = updatedSource.content.content[0].content.find((n: any) => n.type === 'masalaLink');
    assert.ok(linkNode);
    assert.equal(linkNode.attrs.title, 'ضوابط المسح على الخفين');
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});

test('Automatic rolling .db backups stay DB-only, retain max 5 files, and restore with safety snapshot', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-autobackup-'));
  try {
    await ensureVaultSubdirs(tempVault);
    // Drop a dummy large binary file in Attachments/ to confirm DB-only backups never include Attachments
    await fs.writeFile(path.join(tempVault, 'Attachments', 'audio_demo.mp3'), Buffer.alloc(1024 * 128, 7));

    await saveMasalaToDb(tempVault, {
      id: 'm_v1',
      title: 'نسخة اليوم الأول',
      plainText: 'محتوى اليوم الأول',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'محتوى اليوم الأول' }] }] },
    });

    // Create 6 rolling daily backups -> oldest should be pruned leaving 5
    const days = [
      '2026-11-01T08:00:00Z',
      '2026-11-02T08:00:00Z',
      '2026-11-03T08:00:00Z',
      '2026-11-04T08:00:00Z',
      '2026-11-05T08:00:00Z',
      '2026-11-06T08:00:00Z',
    ];
    for (const iso of days) {
      const res = await ensureDailyAutoBackup(tempVault, { now: new Date(iso) });
      assert.equal(res.created, true);
    }

    // Calling again on same day without force should skip
    const skipped = await ensureDailyAutoBackup(tempVault, { now: new Date('2026-11-06T15:00:00Z') });
    assert.equal(skipped.created, false);

    const listed = await listAutoBackups(tempVault);
    assert.equal(listed.length, 5);
    assert.equal(listed[0].filename, 'aljami_auto_2026-11-06.db');
    assert.equal(listed[4].filename, 'aljami_auto_2026-11-02.db');
    // Confirm DB-only size (well below the 128KB audio file)
    assert.ok(listed[0].size > 0 && listed[0].size < 128 * 1024);

    // Mutate DB after backup, then restore from 2026-11-06
    await saveMasalaToDb(tempVault, {
      id: 'm_v1',
      title: 'نسخة معدلة لاحقا',
      plainText: 'تم التعديل',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'تم التعديل' }] }] },
    });
    assert.equal(getMasalaFromDb(tempVault, 'm_v1').title, 'نسخة معدلة لاحقا');

    const restored = await restoreAutoBackup(tempVault, 'aljami_auto_2026-11-06.db');
    assert.ok(restored.safetySnapshotFilename.startsWith('aljami_pre_restore_'));
    assert.equal(await fs.pathExists(path.join(tempVault, 'Backups', restored.safetySnapshotFilename)), true);
    assert.equal(getMasalaFromDb(tempVault, 'm_v1').title, 'نسخة اليوم الأول');

    // Path traversal filename must be rejected
    await assert.rejects(() => restoreAutoBackup(tempVault, '../aljami.db'));
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});

test('VibeVault SQLite CRUD supports nested folders, file versions, snippets, snapshot export/import, and DB merge', async () => {
  const vaultA = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-vv-a-'));
  const vaultB = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-vv-b-'));
  const exportedDbPath = path.join(os.tmpdir(), `aljami-vv-export-${Date.now()}.db`);

  try {
    // 1. Nested folders (files + snippets) and cycle guard
    const rootFolder = createVibeVaultFolderInDb(vaultA, { name: 'Core', kind: 'files' });
    const childFolder = createVibeVaultFolderInDb(vaultA, {
      name: 'Hooks',
      kind: 'files',
      parentId: rootFolder.id,
    });
    assert.equal(listVibeVaultFoldersFromDb(vaultA, 'files').length, 2);

    assert.throws(
      () => renameVibeVaultFolderInDb(vaultA, rootFolder.id, { parentId: childFolder.id }),
      (err: any) => err?.statusCode === 400
    );

    const renamedChild = renameVibeVaultFolderInDb(vaultA, childFolder.id, { name: 'React Hooks' });
    assert.equal(renamedChild.name, 'React Hooks');

    // 2. Files + version timeline + duplicate + pin/archive
    const { file, initialVersion } = createVibeVaultFileInDb(vaultA, {
      name: 'useDebounce.ts',
      language: 'typescript',
      folderId: childFolder.id,
      content: 'export function useDebounce(v: string) { return v; }',
      note: 'Initial scaffold',
      model: 'Claude 3.7',
    });
    assert.equal(initialVersion.versionNumber, 1);

    const v2 = addVibeVaultFileVersionInDb(vaultA, file.id, {
      content: 'export function useDebounce<T>(v: T, ms = 300) { return v; }',
      note: 'Added generics + delay',
      model: 'Gemini 2.5 Pro',
    });
    assert.equal(v2.versionNumber, 2);

    const updatedV2 = updateVibeVaultVersionInDb(vaultA, v2.id, {
      note: 'Added generic type + default 300ms',
      model: 'Gemini 2.5 Pro',
    });
    assert.equal(updatedV2.note, 'Added generic type + default 300ms');

    const history = listVibeVaultFileVersionsFromDb(vaultA, file.id);
    assert.equal(history.versions.length, 2);
    assert.equal(history.versions[0].versionNumber, 2);

    const pinned = updateVibeVaultFileInDb(vaultA, file.id, { isPinned: true });
    assert.equal(pinned.isPinned, true);

    const dup = duplicateVibeVaultFileInDb(vaultA, file.id);
    assert.equal(dup.versions.length, 2);
    assert.match(dup.file.name, /\.copy\.ts$/);

    // Cannot delete the only version; can delete when >1 versions exist
    const delV1 = deleteVibeVaultVersionInDb(vaultA, initialVersion.id);
    assert.equal(delV1.deleted, true);
    assert.throws(
      () => deleteVibeVaultVersionInDb(vaultA, v2.id),
      (err: any) => err?.statusCode === 400
    );

    // 3. Snippets CRUD + filtering + duplicate
    const snipFolder = createVibeVaultFolderInDb(vaultA, { name: 'SQL', kind: 'snippets' });
    const snip = saveVibeVaultSnippetInDb(vaultA, {
      title: 'WAL Pragma Setup',
      language: 'sql',
      code: 'PRAGMA journal_mode = WAL;\nPRAGMA synchronous = NORMAL;',
      tags: ['sqlite', 'perf'],
      note: 'Fast crash-safe pragmas',
      folderId: snipFolder.id,
      isPinned: true,
    });
    assert.equal(snip.tags.length, 2);
    assert.equal(listVibeVaultSnippetsFromDb(vaultA, { tag: 'sqlite' }).length, 1);
    assert.equal(listVibeVaultSnippetsFromDb(vaultA, { language: 'sql', query: 'WAL' }).length, 1);

    const patchedSnip = patchVibeVaultSnippetInDb(vaultA, snip.id, {
      tags: ['sqlite', 'wal', 'perf'],
    });
    assert.equal(patchedSnip.tags.length, 3);

    const dupSnip = duplicateVibeVaultSnippetInDb(vaultA, snip.id);
    assert.equal(dupSnip.title, 'WAL Pragma Setup (copy)');
    assert.equal(deleteVibeVaultSnippetInDb(vaultA, dupSnip.id), true);

    // 4. Full vault snapshot includes vibeVault & restores cleanly into vaultB
    const snapshot = await buildCompleteVaultSnapshot(vaultA, false);
    assert.equal(snapshot.vibeVault.files.length, 2);
    assert.equal(snapshot.vibeVault.snippets.length, 1);
    assert.equal(snapshot.stats.vibeVaultFilesCount, 2);
    assert.equal(snapshot.stats.vibeVaultSnippetsCount, 1);

    const importedStats = importVibeVaultSnapshotToDb(vaultB, snapshot.vibeVault, 'replace');
    assert.equal(importedStats.files, 2);
    assert.equal(importedStats.snippets, 1);
    assert.equal(listVibeVaultSnippetsFromDb(vaultB).length, 1);

    // 5. SQLite backup + merge preserves VibeVault records
    const localSnipB = saveVibeVaultSnippetInDb(vaultB, {
      title: 'Local Vault B Snippet',
      language: 'bash',
      code: 'echo ok',
      tags: ['shell'],
    });
    await exportSqliteBackupFile(vaultA, exportedDbPath);
    const buf = await fs.readFile(exportedDbPath);
    await restoreOrMergeSqliteBuffer(vaultB, buf, 'merge');
    const mergedSnips = listVibeVaultSnippetsFromDb(vaultB);
    assert.equal(mergedSnips.some((s) => s.id === localSnipB.id), true);
    assert.equal(mergedSnips.some((s) => s.id === snip.id), true);

    // 6. Deleting folder unfiles items cleanly & deleting file removes versions
    deleteVibeVaultFolderInDb(vaultA, rootFolder.id);
    assert.equal(listVibeVaultFoldersFromDb(vaultA, 'files').length, 0);
    const remainingFiles = listVibeVaultFilesFromDb(vaultA, { includeArchived: true });
    assert.equal(remainingFiles.every((f) => f.folderId === null), true);
    assert.equal(deleteVibeVaultFileInDb(vaultA, dup.file.id), true);
    const vvSnapAfter = exportVibeVaultSnapshotFromDb(vaultA);
    assert.equal(vvSnapAfter.files.length, 1);
  } finally {
    closeVaultDatabase(vaultA);
    closeVaultDatabase(vaultB);
    await fs.remove(vaultA);
    await fs.remove(vaultB);
    await fs.remove(exportedDbPath).catch(() => {});
  }
});

test('SQLite quran_tadabbur table supports CRUD, word count, snapshot export, and SQLite merge/replace restore', async () => {
  const vaultA = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-quran-a-'));
  const vaultB = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-quran-b-'));
  const exportedDbPath = path.join(os.tmpdir(), `aljami-quran-bak-${Date.now()}.db`);

  try {
    await ensureVaultSubdirs(vaultA);
    await ensureVaultSubdirs(vaultB);

    // 1. Save & Read Tadabbur notes for Surah Al-Fatihah (1) and Al-Baqarah (2)
    const saved1 = saveQuranTadabburToDb(vaultA, 1, {
      surahName: 'الفاتحة',
      plainText: 'تأملات في سورة الفاتحة أم الكتاب والسبع المثاني',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'تأملات في سورة الفاتحة أم الكتاب والسبع المثاني' }],
          },
        ],
      },
    });
    assert.equal(saved1.surahNumber, 1);
    assert.equal(saved1.surahName, 'الفاتحة');
    assert.equal(saved1.hasNotes, true);
    assert.ok(saved1.wordCount >= 7);

    saveQuranTadabburToDb(vaultA, 2, {
      surahName: 'البقرة',
      plainText: 'آية الكرسي أعظم آية في كتاب الله',
      content: {
        type: 'doc',
        content: [
          {
            type: 'quranVerse',
            attrs: {
              surah: 2,
              surahName: 'البقرة',
              ayahStart: 255,
              ayahEnd: 255,
              text: 'الله لا إله إلا هو الحي القيوم',
              withTashkeel: false,
            },
          },
        ],
      },
    });

    const fetched = getQuranTadabburFromDb(vaultA, 2);
    assert.ok(fetched);
    assert.equal(fetched.surahName, 'البقرة');
    assert.equal(fetched.content?.content?.[0]?.type, 'quranVerse');

    const summaries = listQuranTadabburSummariesFromDb(vaultA);
    assert.equal(summaries.length, 2);
    assert.equal(summaries[0].surahNumber, 1);
    assert.equal(summaries[1].surahNumber, 2);

    // Bounds validation rejects invalid surah numbers
    assert.throws(() => saveQuranTadabburToDb(vaultA, 0, { surahName: 'x', plainText: 'x' }));
    assert.throws(() => getQuranTadabburFromDb(vaultA, 115));

    // 2. Full Vault Snapshot includes quranTadabbur & restores cleanly via JSON import
    const snapshot = await buildCompleteVaultSnapshot(vaultA, false);
    assert.equal(Array.isArray(snapshot.quranTadabbur), true);
    assert.equal(snapshot.quranTadabbur.length, 2);
    assert.equal(snapshot.stats.quranTadabburCount, 2);

    const importedCount = importQuranTadabburToDb(vaultB, snapshot.quranTadabbur, 'replace');
    assert.equal(importedCount, 2);
    assert.equal(exportAllQuranTadabburFromDb(vaultB).length, 2);

    // 3. SQLite backup + merge preserves both Vault A & Vault B Tadabbur rows
    saveQuranTadabburToDb(vaultB, 112, {
      surahName: 'الإخلاص',
      plainText: 'توحيد الله الخالص ونفي الولد والكفؤ',
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    await exportSqliteBackupFile(vaultA, exportedDbPath);
    const dbBuf = await fs.readFile(exportedDbPath);
    await restoreOrMergeSqliteBuffer(vaultB, dbBuf, 'merge');
    const mergedSummaries = listQuranTadabburSummariesFromDb(vaultB);
    assert.equal(mergedSummaries.some((s) => s.surahNumber === 1), true);
    assert.equal(mergedSummaries.some((s) => s.surahNumber === 2), true);
    assert.equal(mergedSummaries.some((s) => s.surahNumber === 112), true);
  } finally {
    closeVaultDatabase(vaultA);
    closeVaultDatabase(vaultB);
    await fs.remove(vaultA);
    await fs.remove(vaultB);
    await fs.remove(exportedDbPath).catch(() => {});
  }
});

test('SQLite low-RAM PRAGMAs and trimVaultMemory shrink cache & checkpoint WAL without losing reads/writes', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-trim-mem-'));
  try {
    await ensureVaultSubdirs(tempVault);
    const db = openVaultDatabase(tempVault);

    // Verify disciplined low-RAM PRAGMA settings
    const cacheRow = db.prepare('PRAGMA cache_size').get();
    const mmapRow = db.prepare('PRAGMA mmap_size').get();
    assert.equal(Number(cacheRow?.cache_size), -2000);
    assert.equal(Number(mmapRow?.mmap_size), 0);

    await saveMasalaToDb(tempVault, {
      id: 'm_trim_1',
      title: 'مسألة اختبار تحرير الذاكرة',
      plainText: 'محتوى تجريبي محفوظ قبل ضغط ذاكرة SQLite',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'محتوى تجريبي محفوظ قبل ضغط ذاكرة SQLite' }] }],
      },
    });

    assert.equal(trimVaultMemory(tempVault), true);
    assert.ok(trimAllVaultDatabasesMemory() >= 1);

    // Confirm DB remains completely responsive and lossless after shrink_memory + passive checkpoint
    const fetched = getMasalaFromDb(tempVault, 'm_trim_1');
    assert.ok(fetched);
    assert.equal(fetched.title, 'مسألة اختبار تحرير الذاكرة');
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});

test('saveMasalaToDb persists full content update when isSummary is false even alongside archive transition', async () => {
  const tempVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-archive-save-'));
  try {
    await ensureVaultSubdirs(tempVault);
    openVaultDatabase(tempVault);

    await saveMasalaToDb(tempVault, {
      id: 'm_arch_race',
      title: 'مسألة الأرشفة السريعة',
      plainText: 'النص الأصلي قبل التعديل',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'النص الأصلي قبل التعديل' }] }],
      },
      isArchived: false,
    });

    // Archive metadata save
    await saveMasalaToDb(tempVault, {
      id: 'm_arch_race',
      isArchived: true,
      isSummary: true,
      preserveUpdatedAt: true,
    });

    // Late debounced/flushed content save arrives with isSummary: false (resolved via resolveMasalaSavePayload)
    const saved = await saveMasalaToDb(tempVault, {
      id: 'm_arch_race',
      title: 'مسألة الأرشفة السريعة',
      isArchived: true,
      isSummary: false,
      plainText: 'التعديل الأخير قبل الأرشفة يجب ألا يضيع',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'التعديل الأخير قبل الأرشفة يجب ألا يضيع' }],
          },
        ],
      },
    });

    assert.equal(saved.isArchived, true);
    assert.equal(saved.plainText, 'التعديل الأخير قبل الأرشفة يجب ألا يضيع');
    const reread = getMasalaFromDb(tempVault, 'm_arch_race');
    assert.equal(reread.plainText, 'التعديل الأخير قبل الأرشفة يجب ألا يضيع');
    assert.equal(reread.content.content[0].content[0].text, 'التعديل الأخير قبل الأرشفة يجب ألا يضيع');
  } finally {
    closeVaultDatabase(tempVault);
    await fs.remove(tempVault);
  }
});
