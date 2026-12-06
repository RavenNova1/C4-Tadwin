import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import {
  buildSnapshotFilename,
  formatBackupSize,
  isValidMasalaId,
  isValidSnapshotFilenameForMasala,
  parseSnapshotTimestampFromFilename,
  stripInternalBackupMeta,
} from './backupSnapshotHelpers';
import {
  closeVaultDatabase,
  createMasalaDiskBackup,
  getMasalaFromDb,
  listMasalaDiskBackups,
  restoreMasalaDiskBackup,
  saveMasalaToDb,
} from '../../vaultStorage';

test('buildSnapshotFilename generates snap_[masalaId]_[date]_[time].json format', () => {
  const fixedDate = new Date('2026-04-15T09:05:03.042Z');
  const name = buildSnapshotFilename('mas_12345', fixedDate);
  assert.equal(name, 'snap_mas_12345_2026-04-15_09-05-03-042.json');
  assert.equal(isValidSnapshotFilenameForMasala(name, 'mas_12345'), true);
  assert.equal(isValidSnapshotFilenameForMasala(name, 'mas_99999'), false);
  assert.equal(parseSnapshotTimestampFromFilename(name, 'mas_12345'), '2026-04-15T09:05:03.042Z');
});

test('validation rejects path traversal, nested paths, and cross-masala snapshot names', () => {
  assert.equal(isValidMasalaId('mas_174000_abc'), true);
  assert.equal(isValidMasalaId('../etc/passwd'), false);
  assert.equal(isValidMasalaId('mas_1/evil'), false);
  assert.equal(isValidMasalaId(''), false);

  assert.equal(isValidSnapshotFilenameForMasala('../snap_mas_1_2026-01-01_00-00-00.json', 'mas_1'), false);
  assert.equal(isValidSnapshotFilenameForMasala('sub/snap_mas_1_2026-01-01_00-00-00.json', 'mas_1'), false);
  assert.equal(isValidSnapshotFilenameForMasala('snap_mas_2_2026-01-01_00-00-00.json', 'mas_1'), false);
  assert.equal(isValidSnapshotFilenameForMasala('snap_mas_1_../../secret.json', 'mas_1'), false);
  assert.equal(isValidSnapshotFilenameForMasala('snap_mas_1_2026-01-01_12-30-45.json', 'mas_1'), true);
});

test('stripInternalBackupMeta removes _backupMeta without mutating original object', () => {
  const snapshot = {
    id: 'mas_1',
    title: 'مسألة الأصل',
    _backupMeta: { reason: 'pre_ai_edit', timestamp: '2026-01-01T00:00:00.000Z' },
  };
  const clean = stripInternalBackupMeta(snapshot);
  assert.equal('_backupMeta' in clean, false);
  assert.equal(clean.title, 'مسألة الأصل');
  assert.equal('_backupMeta' in snapshot, true);
});

test('formatBackupSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatBackupSize(512), '512 B');
  assert.equal(formatBackupSize(2048), '2.0 KB');
  assert.equal(formatBackupSize(2 * 1024 * 1024), '2.00 MB');
});

test('disk snapshot lifecycle: create -> list newest-first -> mutate -> restore cleanly', async () => {
  const tmpVault = await fs.mkdtemp(path.join(os.tmpdir(), 'aljami-backup-test-'));
  try {
    const masalaId = 'mas_test_isnad_01';
    const originalDoc = {
      id: masalaId,
      title: 'حكم المسح على الخفين',
      plainText: 'النص الأصلي المحقق بإسناده الصحيح.',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'النص الأصلي المحقق بإسناده الصحيح.' }] }],
      },
      wordCount: 5,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    await saveMasalaToDb(tmpVault, originalDoc);

    // 1. Create pre_ai_edit snapshot
    const snap1 = await createMasalaDiskBackup(tmpVault, masalaId, {
      reason: 'pre_ai_edit',
      label: 'إعادة صياغة',
      now: new Date('2026-04-15T10:00:00.000Z'),
    });
    assert.equal(snap1.backupFilename, `snap_${masalaId}_2026-04-15_10-00-00-000.json`);
    assert.equal(snap1.reason, 'pre_ai_edit');
    assert.ok(snap1.size > 0);

    // 2. Mutate the stored Masala and create a manual snapshot
    const mutatedDoc = {
      ...originalDoc,
      title: 'حكم المسح على الخفين (معدل)',
      plainText: 'نص معدّل بعد تدخل الذكاء الاصطناعي.',
      wordCount: 6,
    };
    await saveMasalaToDb(tmpVault, mutatedDoc);

    const snap2 = await createMasalaDiskBackup(tmpVault, masalaId, {
      reason: 'manual',
      now: new Date('2026-04-15T10:05:00.000Z'),
    });

    // 3. List snapshots -> newest first, only matching this masala
    await saveMasalaToDb(tmpVault, { id: 'mas_other', title: 'Other', plainText: 'Other', content: { type: 'doc', content: [] } });
    await createMasalaDiskBackup(tmpVault, 'mas_other', {
      reason: 'manual',
      now: new Date('2026-04-15T11:00:00.000Z'),
    });
    const list = await listMasalaDiskBackups(tmpVault, masalaId);
    assert.equal(list.length, 2);
    assert.equal(list[0].backupFilename, snap2.backupFilename);
    assert.equal(list[0].reason, 'manual');
    assert.equal(list[1].backupFilename, snap1.backupFilename);
    assert.equal(list[1].reason, 'pre_ai_edit');
    assert.equal(list[1].label, 'إعادة صياغة');
    assert.equal(list[1].title, 'حكم المسح على الخفين');

    // 4. Reject traversal or cross-masala restore attempts
    await assert.rejects(
      () => restoreMasalaDiskBackup(tmpVault, masalaId, '../Masail/mas_test_isnad_01.json'),
      (err: any) => err.statusCode === 400
    );
    await assert.rejects(
      () => restoreMasalaDiskBackup(tmpVault, masalaId, 'snap_mas_other_2026-04-15_11-00-00-000.json'),
      (err: any) => err.statusCode === 400
    );

    // 5. Restore snap1 -> SQLite record matches original text and has no _backupMeta
    const restored = await restoreMasalaDiskBackup(tmpVault, masalaId, snap1.backupFilename);
    assert.equal(restored.title, 'حكم المسح على الخفين');
    assert.equal(restored.plainText, 'النص الأصلي المحقق بإسناده الصحيح.');
    assert.equal('_backupMeta' in restored, false);

    const inDbAfterRestore = getMasalaFromDb(tmpVault, masalaId);
    assert.equal(inDbAfterRestore.plainText, 'النص الأصلي المحقق بإسناده الصحيح.');
    assert.equal('_backupMeta' in inDbAfterRestore, false);
  } finally {
    closeVaultDatabase(tmpVault);
    await fs.remove(tmpVault);
  }
});
