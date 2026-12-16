import path from 'path';
import crypto from 'crypto';
import {
  applySnapshotDelta,
  computeSnapshotContentHash,
  encodeSnapshotDelta,
  isDeltaPayload,
} from './snapshotDelta';
import {
  BackupSnapshotMeta,
  MasalaBackupSummary,
  buildSnapshotFilename,
  isValidMasalaId,
  isValidSnapshotFilenameForMasala,
  normalizeBackupLabel,
  normalizeBackupReason,
  stripInternalBackupMeta,
} from '../../src/utils/backupSnapshotHelpers';
import {
  BacklinksComputationResult,
  computeBacklinksAndMentions,
  convertFirstUnlinkedMentionToMasalaLink,
  extractPlainTextFromDocJson,
  syncMasalaLinkTitlesInDoc,
} from '../../src/utils/crossLinkHelpers';
import {
  SqliteDatabaseLike,
  createVaultStatusError,
  ensureVaultSubdirs,
  openVaultDatabase,
  runInTransaction,
} from './connection';
import { getStoredFolders } from './kvModules';
import { extractBase64ImagesFromDoc } from '../media/attachments';

const CORE_MASALA_KEYS = new Set([
  'id',
  'title',
  'plainText',
  'content',
  'folderId',
  'tags',
  'isFavorite',
  'isArchived',
  'isDeleted',
  'deletedAt',
  'createdAt',
  'updatedAt',
  'lastEditedAt',
  'wordCount',
  'snippet',
  'isSummary',
  'preserveUpdatedAt',
]);

export function computeWordCount(plainText: string, explicitCount?: unknown): number {
  if (typeof explicitCount === 'number' && Number.isFinite(explicitCount) && explicitCount >= 0) {
    return Math.floor(explicitCount);
  }
  const trimmed = (plainText || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Projects a full Masala JSON document into a lightweight metadata index entry
 * (strips TipTap AST and truncates plainText to a short snippet).
 */
export function extractMasalaSummary(masala: any) {
  const rawText = typeof masala?.plainText === 'string' ? masala.plainText : '';
  const trimmed = rawText.trim();
  const wordCount =
    typeof masala?.wordCount === 'number'
      ? masala.wordCount
      : trimmed
        ? trimmed.split(/\s+/).filter(Boolean).length
        : 0;
  const cleaned = trimmed.replace(/\s+/g, ' ');
  let snippet = cleaned;
  if (cleaned.length > 180) {
    const sliced = cleaned.slice(0, 180);
    const lastSpace = sliced.lastIndexOf(' ');
    const cutoff = lastSpace > 108 ? lastSpace : 180;
    snippet = `${sliced.slice(0, cutoff).trim()}…`;
  }
  return {
    id: masala.id,
    title: masala.title || '',
    plainText: snippet,
    snippet,
    wordCount,
    isSummary: true,
    folderId: masala.folderId ?? null,
    ...(Array.isArray(masala.secondaryFolderIds) && masala.secondaryFolderIds.length > 0
      ? { secondaryFolderIds: masala.secondaryFolderIds }
      : {}),
    tags: Array.isArray(masala.tags) ? masala.tags : [],
    ...(masala.hasDraft ? { hasDraft: true } : {}),
    ...(typeof masala.draftWordCount === 'number' && masala.draftWordCount > 0
      ? { draftWordCount: masala.draftWordCount }
      : {}),
    ...(Array.isArray(masala.draftNotes) && masala.draftNotes.length > 0
      ? { draftNotes: masala.draftNotes }
      : {}),
    isFavorite: Boolean(masala.isFavorite),
    isArchived: Boolean(masala.isArchived),
    isDeleted: Boolean(masala.isDeleted),
    deletedAt: masala.deletedAt ?? null,
    createdAt: masala.createdAt,
    updatedAt: masala.updatedAt,
    ...(masala.lastEditedAt ? { lastEditedAt: masala.lastEditedAt } : {}),
  };
}

function serializeMasalaRow(masala: any) {
  const nowIso = new Date().toISOString();
  const id = String(masala.id);
  const title = typeof masala.title === 'string' ? masala.title : '';
  const plainText = typeof masala.plainText === 'string' ? masala.plainText : '';
  const contentJson =
    masala.content !== undefined && masala.content !== null ? JSON.stringify(masala.content) : null;
  const folderId = masala.folderId ? String(masala.folderId) : null;
  const tags = Array.isArray(masala.tags)
    ? masala.tags.map((t: unknown) => String(t)).filter(Boolean)
    : [];
  const tagsJson = JSON.stringify(tags);
  const tagsText = tags.join(' ');
  const isFavorite = masala.isFavorite ? 1 : 0;
  const isArchived = masala.isArchived ? 1 : 0;
  const isDeleted = masala.isDeleted ? 1 : 0;
  const deletedAt = masala.deletedAt ? String(masala.deletedAt) : null;
  const createdAt = masala.createdAt ? String(masala.createdAt) : nowIso;
  const updatedAt = masala.updatedAt ? String(masala.updatedAt) : createdAt;
  const lastEditedAt = masala.lastEditedAt ? String(masala.lastEditedAt) : null;
  const wordCount = computeWordCount(plainText, masala.wordCount);

  const extra: Record<string, any> = {};
  for (const [k, v] of Object.entries(masala)) {
    if (!CORE_MASALA_KEYS.has(k) && v !== undefined) {
      extra[k] = v;
    }
  }
  const extraJson = Object.keys(extra).length > 0 ? JSON.stringify(extra) : null;

  return {
    id,
    title,
    plain_text: plainText,
    content_json: contentJson,
    folder_id: folderId,
    tags_json: tagsJson,
    tags_text: tagsText,
    is_favorite: isFavorite,
    is_archived: isArchived,
    is_deleted: isDeleted,
    deleted_at: deletedAt,
    created_at: createdAt,
    updated_at: updatedAt,
    last_edited_at: lastEditedAt,
    word_count: wordCount,
    extra_json: extraJson,
  };
}

export function hydrateMasalaRow(row: any, includeContent = true): any {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json || '[]');
    if (Array.isArray(parsed)) tags = parsed;
  } catch {
    tags = [];
  }

  let extra: Record<string, any> = {};
  if (row.extra_json) {
    try {
      const parsed = JSON.parse(row.extra_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        extra = parsed;
      }
    } catch {
      extra = {};
    }
  }

  const base: any = {
    ...extra,
    id: row.id,
    title: row.title || '',
    plainText: row.plain_text || '',
    folderId: row.folder_id ?? null,
    tags,
    isFavorite: Boolean(row.is_favorite),
    isArchived: Boolean(row.is_archived),
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.last_edited_at ? { lastEditedAt: row.last_edited_at } : {}),
  };

  if (includeContent) {
    if (typeof row.content_json === 'string' && row.content_json.length > 0) {
      try {
        base.content = JSON.parse(row.content_json);
      } catch {
        base.content = row.content_json;
      }
    } else {
      base.content = undefined;
    }
    return base;
  }

  base.wordCount = typeof row.word_count === 'number' ? row.word_count : undefined;
  return extractMasalaSummary(base);
}

export function upsertMasalaInOpenDb(db: SqliteDatabaseLike, masala: any): void {
  const row = serializeMasalaRow(masala);
  const summaryJson = JSON.stringify(extractMasalaSummary(masala));
  db.prepare(
    `INSERT INTO masail (
       id, title, plain_text, content_json, folder_id, tags_json,
       is_favorite, is_archived, is_deleted, deleted_at,
       created_at, updated_at, last_edited_at, word_count, extra_json, summary_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       plain_text = excluded.plain_text,
       content_json = excluded.content_json,
       folder_id = excluded.folder_id,
       tags_json = excluded.tags_json,
       is_favorite = excluded.is_favorite,
       is_archived = excluded.is_archived,
       is_deleted = excluded.is_deleted,
       deleted_at = excluded.deleted_at,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       last_edited_at = excluded.last_edited_at,
       word_count = excluded.word_count,
       extra_json = excluded.extra_json,
       summary_json = excluded.summary_json`
  ).run(
    row.id,
    row.title,
    row.plain_text,
    row.content_json,
    row.folder_id,
    row.tags_json,
    row.is_favorite,
    row.is_archived,
    row.is_deleted,
    row.deleted_at,
    row.created_at,
    row.updated_at,
    row.last_edited_at,
    row.word_count,
    row.extra_json,
    summaryJson
  );

  const existingFts = db
    .prepare('SELECT title, plain_text, tags_text FROM masail_fts WHERE id = ?')
    .get(row.id) as { title?: string; plain_text?: string; tags_text?: string } | undefined;
  const ftsUnchanged =
    existingFts &&
    (existingFts.title || '') === (row.title || '') &&
    (existingFts.plain_text || '') === (row.plain_text || '') &&
    (existingFts.tags_text || '') === (row.tags_text || '');

  if (!ftsUnchanged) {
    db.prepare('DELETE FROM masail_fts WHERE id = ?').run(row.id);
    db.prepare(
      'INSERT INTO masail_fts (id, title, plain_text, tags_text) VALUES (?, ?, ?, ?)'
    ).run(row.id, row.title, row.plain_text, row.tags_text);
  }
}

export function rebuildFtsIndex(db: SqliteDatabaseLike): void {
  db.exec('DELETE FROM masail_fts');
  const rows = db.prepare('SELECT id, title, plain_text, tags_json FROM masail').all();
  const insertStmt = db.prepare(
    'INSERT INTO masail_fts (id, title, plain_text, tags_text) VALUES (?, ?, ?, ?)'
  );
  for (const row of rows) {
    let tagsText = '';
    try {
      const parsed = JSON.parse(row.tags_json || '[]');
      if (Array.isArray(parsed)) tagsText = parsed.join(' ');
    } catch {
      tagsText = '';
    }
    insertStmt.run(row.id, row.title || '', row.plain_text || '', tagsText);
  }
}

export function listMasailFromDb(
  vaultPath: string,
  options?: { summaryOnly?: boolean }
): any[] {
  const db = openVaultDatabase(vaultPath);
  const summaryOnly = Boolean(options?.summaryOnly);

  let items: any[];
  if (summaryOnly) {
    const fastRows = db.prepare('SELECT id, summary_json FROM masail').all() as Array<{
      id: string;
      summary_json: string | null;
    }>;
    items = [];
    const legacyIds: string[] = [];
    for (const r of fastRows) {
      if (r.summary_json) {
        try {
          const parsed = JSON.parse(r.summary_json);
          if (parsed && typeof parsed === 'object') {
            items.push(parsed);
            continue;
          }
        } catch {
          // fallback
        }
      }
      legacyIds.push(r.id);
    }
    if (legacyIds.length > 0) {
      const stmt = db.prepare(
        `SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
         FROM masail WHERE id = ?`
      );
      for (const lid of legacyIds) {
        const row = stmt.get(lid);
        if (row) items.push(hydrateMasalaRow(row, false));
      }
    }
  } else {
    const rows = db
      .prepare(
        `SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
         FROM masail`
      )
      .all();
    items = rows.map((r) => hydrateMasalaRow(r, true));
  }

  items.sort(
    (a: any, b: any) =>
      new Date(b.lastEditedAt || b.updatedAt || b.createdAt || 0).getTime() -
      new Date(a.lastEditedAt || a.updatedAt || a.createdAt || 0).getTime()
  );
  return items;
}

export function getMasalaFromDb(vaultPath: string, id: string): any | null {
  const db = openVaultDatabase(vaultPath);
  const row = db
    .prepare(
      `SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
              is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
       FROM masail WHERE id = ?`
    )
    .get(id);
  if (!row) return null;
  return hydrateMasalaRow(row, true);
}

/**
 * Builds a safe parameterized FTS5 MATCH query expression.
 * For Arabic words without the definite article "ال", includes an OR prefix match with "ال"
 * so searching "إيمان" matches both "إيمان" and "الإيمان" inside the FTS5 index.
 */
export function buildSafeFts5Query(rawQuery: string): string | null {
  const cleaned = (rawQuery || '').replace(/["*^():+\-{}[\]~\\]/g, ' ').trim();
  if (!cleaned) return null;

  const tokens = cleaned.split(/\s+/).filter(Boolean).slice(0, 12);
  if (tokens.length === 0) return null;

  return tokens
    .map((token) => {
      const escaped = token.replace(/"/g, '""');
      const isArabicToken = /^[\u0600-\u06FF]+$/.test(token);
      if (isArabicToken && !token.startsWith('ال') && token.length >= 2) {
        return `("${escaped}"* OR "ال${escaped}"*)`;
      }
      return `"${escaped}"*`;
    })
    .join(' ');
}

export function searchMasailFromDb(
  vaultPath: string,
  query: string,
  options?: { includeArchived?: boolean }
): any[] {
  const db = openVaultDatabase(vaultPath);
  const q = (query || '').trim();
  const includeArchived = Boolean(options?.includeArchived);

  if (!q) {
    const rows = includeArchived
      ? db
          .prepare(
            `SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail WHERE is_deleted = 0`
          )
          .all()
      : db
          .prepare(
            `SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail WHERE is_deleted = 0 AND is_archived = 0`
          )
          .all();

    const items = rows.map((r) => hydrateMasalaRow(r, false));
    items.sort(
      (a: any, b: any) =>
        new Date(b.updatedAt || b.createdAt || 0).getTime() -
        new Date(a.updatedAt || a.createdAt || 0).getTime()
    );
    return items;
  }

  const ftsQuery = buildSafeFts5Query(q);
  let rows: any[] = [];

  if (ftsQuery) {
    try {
      const sql = includeArchived
        ? `SELECT m.id, m.title, m.plain_text, m.folder_id, m.tags_json, m.is_favorite, m.is_archived,
                  m.is_deleted, m.deleted_at, m.created_at, m.updated_at, m.last_edited_at, m.word_count, m.extra_json
           FROM masail_fts f
           JOIN masail m ON m.id = f.id
           WHERE masail_fts MATCH ? AND m.is_deleted = 0`
        : `SELECT m.id, m.title, m.plain_text, m.folder_id, m.tags_json, m.is_favorite, m.is_archived,
                  m.is_deleted, m.deleted_at, m.created_at, m.updated_at, m.last_edited_at, m.word_count, m.extra_json
           FROM masail_fts f
           JOIN masail m ON m.id = f.id
           WHERE masail_fts MATCH ? AND m.is_deleted = 0 AND m.is_archived = 0`;
      rows = db.prepare(sql).all(ftsQuery);
    } catch {
      rows = [];
    }
  }

  // Fallback to parameterized LIKE for mid-word substrings or punctuation queries
  if (rows.length === 0) {
    const likePattern = `%${q.toLowerCase()}%`;
    const sql = includeArchived
      ? `SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
         FROM masail
         WHERE is_deleted = 0
           AND (LOWER(title) LIKE ? OR LOWER(plain_text) LIKE ? OR LOWER(tags_json) LIKE ?)`
      : `SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
         FROM masail
         WHERE is_deleted = 0 AND is_archived = 0
           AND (LOWER(title) LIKE ? OR LOWER(plain_text) LIKE ? OR LOWER(tags_json) LIKE ?)`;
    rows = db.prepare(sql).all(likePattern, likePattern, likePattern);
  }

  const items = rows.map((r) => hydrateMasalaRow(r, false));
  items.sort(
    (a: any, b: any) =>
      new Date(b.updatedAt || b.createdAt || 0).getTime() -
      new Date(a.updatedAt || a.createdAt || 0).getTime()
  );
  return items;
}

/**
 * Saves/updates a Masala inside SQLite while preserving `isSummary`, `preserveUpdatedAt`,
 * `lastEditedAt`, and inline base64 image extraction into `Attachments/`.
 */
export async function saveMasalaToDb(vaultPath: string, incoming: any): Promise<any> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);

  const payload = incoming && typeof incoming === 'object' ? incoming : {};
  const id = payload.id || `mas_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  let masala: any = { ...payload, id };
  const isSummaryPatch = Boolean(masala.isSummary) || masala.content === undefined;
  const preserveUpdatedAt = Boolean(masala.preserveUpdatedAt);
  delete masala.isSummary;
  delete masala.preserveUpdatedAt;
  delete masala.wordCount;
  delete masala.snippet;

  const existingBefore = getMasalaFromDb(targetVault, id);
  let existingUpdatedAt: string | undefined;
  let existingLastEditedAt: string | undefined;

  if (existingBefore) {
    existingUpdatedAt = existingBefore.updatedAt || existingBefore.createdAt;
    existingLastEditedAt = existingBefore.lastEditedAt;
    if (isSummaryPatch) {
      if (payload.isSummary) {
        delete masala.plainText;
        delete masala.content;
      }
      masala = { ...existingBefore, ...masala };
    }
  }

  if (preserveUpdatedAt && (existingUpdatedAt || masala.updatedAt)) {
    masala.updatedAt = existingUpdatedAt || masala.updatedAt;
    if (existingLastEditedAt) {
      masala.lastEditedAt = existingLastEditedAt;
    }
  } else {
    const nowIso = new Date().toISOString();
    masala.updatedAt = nowIso;
    masala.lastEditedAt = nowIso;
  }

  if (!masala.createdAt) {
    masala.createdAt = masala.updatedAt;
  }

  if (masala.content) {
    const attachmentsDir = path.join(targetVault, 'Attachments');
    const { content: cleanedContent } = await extractBase64ImagesFromDoc(
      masala.content,
      attachmentsDir
    );
    masala.content = cleanedContent;
  }

  const titleRenamed = Boolean(
    existingBefore &&
      typeof existingBefore.title === 'string' &&
      typeof masala.title === 'string' &&
      existingBefore.title.trim() !== masala.title.trim() &&
      masala.title.trim().length > 0
  );

  runInTransaction(db, () => {
    upsertMasalaInOpenDb(db, masala);

    if (titleRenamed) {
      const referencingRows = db
        .prepare(
          `SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                  is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
           FROM masail
           WHERE id != ? AND content_json LIKE '%masalaLink%' AND content_json LIKE ?`
        )
        .all(id, `%${id}%`);

      for (const row of referencingRows) {
        const refMasala = hydrateMasalaRow(row, true);
        if (!refMasala.content) continue;
        const synced = syncMasalaLinkTitlesInDoc(refMasala.content, id, masala.title);
        if (synced.changed) {
          refMasala.content = synced.doc;
          refMasala.plainText = extractPlainTextFromDocJson(synced.doc);
          upsertMasalaInOpenDb(db, refMasala);
        }
      }
    }
  });

  return masala;
}

export function upsertMasalaRawInDb(vaultPath: string, masala: any): any {
  const db = openVaultDatabase(vaultPath);
  runInTransaction(db, () => {
    upsertMasalaInOpenDb(db, masala);
  });
  return masala;
}

export function replaceAllMasailInDb(vaultPath: string): void {
  const db = openVaultDatabase(vaultPath);
  runInTransaction(db, () => {
    db.exec('DELETE FROM masail; DELETE FROM masail_fts;');
  });
}

export function deleteMasalaFromDb(
  vaultPath: string,
  id: string,
  permanent: boolean
): { found: boolean; permanent: boolean; masala?: any } {
  const db = openVaultDatabase(vaultPath);
  const existing = getMasalaFromDb(vaultPath, id);
  if (!existing) {
    return { found: false, permanent };
  }

  if (permanent) {
    runInTransaction(db, () => {
      db.prepare('DELETE FROM masail WHERE id = ?').run(id);
      db.prepare('DELETE FROM masail_fts WHERE id = ?').run(id);
    });
    return { found: true, permanent: true };
  }

  const updated = {
    ...existing,
    isDeleted: true,
    deletedAt: new Date().toISOString(),
  };
  runInTransaction(db, () => {
    upsertMasalaInOpenDb(db, updated);
  });
  return { found: true, permanent: false, masala: updated };
}

export function restoreMasalaFromDb(vaultPath: string, id: string): any | null {
  const db = openVaultDatabase(vaultPath);
  const existing = getMasalaFromDb(vaultPath, id);
  if (!existing) return null;

  const updated = {
    ...existing,
    isDeleted: false,
    deletedAt: null,
  };
  runInTransaction(db, () => {
    upsertMasalaInOpenDb(db, updated);
  });
  return updated;
}

/**
 * Creates a SQLite-persisted snapshot of an existing Masala inside `aljami.db` (`snapshots` table)
 * instead of creating hundreds of loose `Backups/snap_*.json` files.
 */
function decodeSnapshotRowValue(
  db: SqliteDatabaseLike,
  masalaId: string,
  backupFilename: string,
  depth = 0
): any | null {
  if (depth > 4) {
    throw createVaultStatusError('تجاوز عمق سلسلة الفروقات المسموح به', 500);
  }
  const row = db
    .prepare('SELECT base_filename, payload_json FROM snapshots WHERE backup_filename = ? AND masala_id = ?')
    .get(backupFilename, masalaId);
  if (!row || typeof row.payload_json !== 'string') return null;

  let parsed: any;
  try {
    parsed = JSON.parse(row.payload_json);
  } catch {
    throw createVaultStatusError('بيانات اللقطة تالفة ولا يمكن قراءتها', 500);
  }

  if (isDeltaPayload(parsed)) {
    const baseFname = row.base_filename || parsed.base;
    if (!baseFname) throw createVaultStatusError('اللقطة المرجعية الأساسية مفقودة', 500);
    const baseDoc = decodeSnapshotRowValue(db, masalaId, baseFname, depth + 1);
    if (!baseDoc) throw createVaultStatusError('اللقطة المرجعية الأساسية مفقودة', 500);
    const rebuilt = applySnapshotDelta(baseDoc, parsed);
    if (!rebuilt) throw createVaultStatusError('تعذر إعادة بناء اللقطة من الفروقات', 500);
    return rebuilt;
  }

  return parsed;
}

function deleteSnapshotRowSafe(db: SqliteDatabaseLike, masalaId: string, targetFilename: string): void {
  const children = db
    .prepare('SELECT backup_filename FROM snapshots WHERE masala_id = ? AND base_filename = ? ORDER BY timestamp ASC')
    .all(masalaId, targetFilename) as Array<{ backup_filename: string }>;

  if (children.length > 0) {
    const rebuiltChildren: Array<{ fname: string; doc: any }> = [];
    for (const c of children) {
      const fullDoc = decodeSnapshotRowValue(db, masalaId, c.backup_filename, 0);
      if (fullDoc) rebuiltChildren.push({ fname: c.backup_filename, doc: fullDoc });
    }
    if (rebuiltChildren.length > 0) {
      const newBase = rebuiltChildren[0];
      const newBaseStr = JSON.stringify(newBase.doc);
      const newBaseStored = Buffer.byteLength(newBaseStr, 'utf-8');
      db.prepare(
        'UPDATE snapshots SET base_filename = NULL, stored_size = ?, payload_json = ? WHERE backup_filename = ? AND masala_id = ?'
      ).run(newBaseStored, newBaseStr, newBase.fname, masalaId);

      for (const child of rebuiltChildren.slice(1)) {
        const delta = encodeSnapshotDelta(newBase.doc, child.doc, newBase.fname);
        if (delta) {
          const deltaStr = JSON.stringify(delta);
          const deltaStored = Buffer.byteLength(deltaStr, 'utf-8');
          db.prepare(
            'UPDATE snapshots SET base_filename = ?, stored_size = ?, payload_json = ? WHERE backup_filename = ? AND masala_id = ?'
          ).run(newBase.fname, deltaStored, deltaStr, child.fname, masalaId);
        } else {
          const fullStr = JSON.stringify(child.doc);
          const fullStored = Buffer.byteLength(fullStr, 'utf-8');
          db.prepare(
            'UPDATE snapshots SET base_filename = NULL, stored_size = ?, payload_json = ? WHERE backup_filename = ? AND masala_id = ?'
          ).run(fullStored, fullStr, child.fname, masalaId);
        }
      }
    }
  }

  db.prepare('DELETE FROM snapshots WHERE backup_filename = ? AND masala_id = ?').run(
    targetFilename,
    masalaId
  );
}

/**
 * Creates a SQLite-persisted snapshot of an existing Masala inside `aljami.db` (`snapshots` table)
 * using Git-style single-hop deltas against the newest Keyframe whenever smaller.
 */
export async function createMasalaDiskBackup(
  vaultPath: string,
  masalaId: string,
  options?: { reason?: unknown; label?: unknown; pinned?: boolean; now?: Date }
): Promise<MasalaBackupSummary> {
  if (!isValidMasalaId(masalaId)) {
    throw createVaultStatusError('معرّف المسألة غير صالح لإنشاء نسخة احتياطية', 400);
  }

  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const masalaDoc = getMasalaFromDb(targetVault, masalaId);
  if (!masalaDoc) {
    throw createVaultStatusError('المسألة غير موجودة لإنشاء نسخة احتياطية لها', 404);
  }

  const cleanDoc = stripInternalBackupMeta(masalaDoc);
  const reason = normalizeBackupReason(options?.reason);
  const contentHash = computeSnapshotContentHash(cleanDoc);

  if (reason === 'auto_guard') {
    const latest = db
      .prepare(
        `SELECT backup_filename, timestamp, size, COALESCE(stored_size, 0) AS stored_size, content_hash
         FROM snapshots WHERE masala_id = ?
         ORDER BY timestamp DESC, backup_filename DESC LIMIT 1`
      )
      .get(masalaId);
    if (latest && latest.content_hash && latest.content_hash === contentHash) {
      return {
        backupFilename: latest.backup_filename,
        masalaId,
        timestamp: latest.timestamp,
        size: Number(latest.size || 0),
        storedSize: Number(latest.stored_size || 0),
        reason: 'auto_guard',
      };
    }
  }

  const now =
    options?.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const timestamp = now.toISOString();
  const label = normalizeBackupLabel(options?.label);
  const pinned = Boolean(options?.pinned);

  let backupFilename = buildSnapshotFilename(masalaId, now);
  const collision = db
    .prepare('SELECT 1 FROM snapshots WHERE backup_filename = ?')
    .get(backupFilename);
  if (collision) {
    const suffix = crypto.randomBytes(2).toString('hex');
    backupFilename = backupFilename.replace(/\.json$/, `_${suffix}.json`);
  }

  const wordCount = computeWordCount(
    typeof cleanDoc.plainText === 'string' ? cleanDoc.plainText : '',
    cleanDoc.wordCount
  );

  const meta: BackupSnapshotMeta = {
    reason,
    timestamp,
    masalaId,
    ...(pinned ? { pinned: true } : {}),
    ...(label ? { label } : {}),
    originalTitle: typeof cleanDoc.title === 'string' ? cleanDoc.title : undefined,
    wordCount,
  };

  const fullDoc = {
    ...cleanDoc,
    _backupMeta: meta,
  };
  const payloadJson = JSON.stringify(fullDoc);
  const logicalSize = Buffer.byteLength(payloadJson, 'utf-8');

  let chosenBase: string | null = null;
  let chosenPayload = payloadJson;
  let chosenStored = logicalSize;

  const keyframe = db
    .prepare(
      `SELECT k.backup_filename
       FROM snapshots k
       WHERE k.masala_id = ?
         AND k.base_filename IS NULL
         AND (SELECT COUNT(*) FROM snapshots c WHERE c.base_filename = k.backup_filename) < 15
       ORDER BY k.timestamp DESC, k.backup_filename DESC
       LIMIT 1`
    )
    .get(masalaId) as { backup_filename: string } | undefined;

  if (keyframe?.backup_filename) {
    const baseDoc = decodeSnapshotRowValue(db, masalaId, keyframe.backup_filename, 0);
    if (baseDoc) {
      const deltaObj = encodeSnapshotDelta(baseDoc, fullDoc, keyframe.backup_filename);
      if (deltaObj) {
        const deltaStr = JSON.stringify(deltaObj);
        const deltaBytes = Buffer.byteLength(deltaStr, 'utf-8');
        if (deltaBytes < logicalSize) {
          chosenBase = keyframe.backup_filename;
          chosenPayload = deltaStr;
          chosenStored = deltaBytes;
        }
      }
    }
  }

  db.prepare(
    `INSERT INTO snapshots (
       backup_filename, masala_id, timestamp, reason, label, title, word_count, size, stored_size, pinned, base_filename, content_hash, payload_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    backupFilename,
    masalaId,
    timestamp,
    reason,
    label ?? null,
    meta.originalTitle ?? null,
    wordCount,
    logicalSize,
    chosenStored,
    pinned ? 1 : 0,
    chosenBase,
    contentHash,
    chosenPayload
  );

  if (reason === 'auto_guard') {
    const stale = db
      .prepare(
        `SELECT backup_filename FROM snapshots
         WHERE masala_id = ?
           AND reason = 'auto_guard'
           AND COALESCE(pinned, 0) = 0
           AND backup_filename NOT IN (
             SELECT backup_filename FROM snapshots
             WHERE masala_id = ? AND reason = 'auto_guard' AND COALESCE(pinned, 0) = 0
             ORDER BY timestamp DESC, backup_filename DESC
             LIMIT 12
           )`
      )
      .all(masalaId, masalaId) as Array<{ backup_filename: string }>;
    for (const row of stale) {
      deleteSnapshotRowSafe(db, masalaId, row.backup_filename);
    }
  }

  return {
    backupFilename,
    masalaId,
    timestamp,
    size: logicalSize,
    storedSize: chosenStored,
    isDelta: Boolean(chosenBase),
    reason,
    pinned,
    ...(label ? { label } : {}),
    title: meta.originalTitle,
    wordCount,
  };
}

/**
 * Lists all snapshots for a specific Masala from `aljami.db` (`snapshots` table), pinned then newest first.
 */
export async function listMasalaDiskBackups(
  vaultPath: string,
  masalaId: string
): Promise<MasalaBackupSummary[]> {
  if (!isValidMasalaId(masalaId)) {
    throw createVaultStatusError('معرّف المسألة غير صالح لقراءة النسخ الاحتياطية', 400);
  }

  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);

  const rows = db
    .prepare(
      `SELECT backup_filename, masala_id, timestamp, reason, label, title, word_count, size, COALESCE(stored_size, 0) AS stored_size, base_filename, COALESCE(pinned, 0) AS pinned
       FROM snapshots
       WHERE masala_id = ?
       ORDER BY COALESCE(pinned, 0) DESC, timestamp DESC, backup_filename DESC`
    )
    .all(masalaId);

  return rows.map((row) => ({
    backupFilename: row.backup_filename,
    masalaId: row.masala_id,
    timestamp: row.timestamp,
    size: Number(row.size || 0),
    ...(Number(row.stored_size || 0) > 0 ? { storedSize: Number(row.stored_size) } : {}),
    isDelta: Boolean(row.base_filename),
    reason: normalizeBackupReason(row.reason),
    pinned: Boolean(row.pinned),
    ...(row.label ? { label: row.label } : {}),
    ...(row.title ? { title: row.title } : {}),
    ...(typeof row.word_count === 'number' ? { wordCount: row.word_count } : {}),
  }));
}

export async function listAllVaultSnapshots(
  vaultPath: string,
  limit = 200
): Promise<MasalaBackupSummary[]> {
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const cap = Math.max(1, Math.min(400, limit));

  const rows = db
    .prepare(
      `SELECT s.backup_filename, s.masala_id, s.timestamp, s.reason, s.label, s.title, s.word_count, s.size, COALESCE(s.stored_size, 0) AS stored_size, s.base_filename, COALESCE(s.pinned, 0) AS pinned, m.title AS live_title
       FROM snapshots s
       LEFT JOIN masail m ON m.id = s.masala_id
       ORDER BY COALESCE(s.pinned, 0) DESC, s.timestamp DESC, s.backup_filename DESC
       LIMIT ?`
    )
    .all(cap);

  return rows.map((row) => ({
    backupFilename: row.backup_filename,
    masalaId: row.masala_id,
    timestamp: row.timestamp,
    size: Number(row.size || 0),
    ...(Number(row.stored_size || 0) > 0 ? { storedSize: Number(row.stored_size) } : {}),
    isDelta: Boolean(row.base_filename),
    reason: normalizeBackupReason(row.reason),
    pinned: Boolean(row.pinned),
    ...(row.label ? { label: row.label } : {}),
    ...(row.title ? { title: row.title } : {}),
    ...(row.live_title || row.title ? { masalaTitle: row.live_title || row.title } : {}),
    ...(typeof row.word_count === 'number' ? { wordCount: row.word_count } : {}),
  }));
}

export async function getMasalaDiskBackup(
  vaultPath: string,
  masalaId: string,
  backupFilename: string
): Promise<{ summary: MasalaBackupSummary; masala: any }> {
  if (!isValidMasalaId(masalaId) || !isValidSnapshotFilenameForMasala(backupFilename, masalaId)) {
    throw createVaultStatusError('معرّف اللقطة أو المسألة غير صالح', 400);
  }
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const row = db
    .prepare(
      `SELECT backup_filename, masala_id, timestamp, reason, label, title, word_count, size, COALESCE(stored_size, 0) AS stored_size, base_filename, COALESCE(pinned, 0) AS pinned
       FROM snapshots
       WHERE backup_filename = ? AND masala_id = ?`
    )
    .get(backupFilename, masalaId);
  if (!row) {
    throw createVaultStatusError('اللقطة المطلوبة غير موجودة', 404);
  }
  const parsed = decodeSnapshotRowValue(db, masalaId, backupFilename, 0);
  if (!parsed) {
    throw createVaultStatusError('اللقطة المطلوبة غير موجودة', 404);
  }
  const clean = { ...stripInternalBackupMeta(parsed), id: masalaId };
  return {
    summary: {
      backupFilename: row.backup_filename,
      masalaId: row.masala_id,
      timestamp: row.timestamp,
      size: Number(row.size || 0),
      ...(Number(row.stored_size || 0) > 0 ? { storedSize: Number(row.stored_size) } : {}),
      isDelta: Boolean(row.base_filename),
      reason: normalizeBackupReason(row.reason),
      pinned: Boolean(row.pinned),
      ...(row.label ? { label: row.label } : {}),
      ...(row.title ? { title: row.title } : {}),
      ...(typeof row.word_count === 'number' ? { wordCount: row.word_count } : {}),
    },
    masala: clean,
  };
}

export async function updateMasalaDiskBackupMeta(
  vaultPath: string,
  masalaId: string,
  backupFilename: string,
  patch: { label?: string | null; pinned?: boolean }
): Promise<void> {
  if (!isValidMasalaId(masalaId) || !isValidSnapshotFilenameForMasala(backupFilename, masalaId)) {
    throw createVaultStatusError('معرّف اللقطة غير صالح', 400);
  }
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const existing = db
    .prepare('SELECT 1 FROM snapshots WHERE backup_filename = ? AND masala_id = ?')
    .get(backupFilename, masalaId);
  if (!existing) {
    throw createVaultStatusError('اللقطة المطلوبة غير موجودة', 404);
  }
  if (patch.label !== undefined) {
    const clean = patch.label === null ? null : normalizeBackupLabel(patch.label) ?? null;
    db.prepare('UPDATE snapshots SET label = ? WHERE backup_filename = ? AND masala_id = ?').run(
      clean,
      backupFilename,
      masalaId
    );
  }
  if (typeof patch.pinned === 'boolean') {
    db.prepare('UPDATE snapshots SET pinned = ? WHERE backup_filename = ? AND masala_id = ?').run(
      patch.pinned ? 1 : 0,
      backupFilename,
      masalaId
    );
  }
}

export async function deleteMasalaDiskBackup(
  vaultPath: string,
  masalaId: string,
  backupFilename: string
): Promise<void> {
  if (!isValidMasalaId(masalaId) || !isValidSnapshotFilenameForMasala(backupFilename, masalaId)) {
    throw createVaultStatusError('معرّف اللقطة غير صالح', 400);
  }
  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const row = db
    .prepare('SELECT COALESCE(pinned, 0) AS pinned FROM snapshots WHERE backup_filename = ? AND masala_id = ?')
    .get(backupFilename, masalaId);
  if (!row) {
    throw createVaultStatusError('اللقطة المطلوبة غير موجودة', 404);
  }
  if (Number(row.pinned) !== 0) {
    throw createVaultStatusError('لا يمكن حذف لقطة مثبّتة قبل فك تثبيتها', 400);
  }
  deleteSnapshotRowSafe(db, masalaId, backupFilename);
}

/**
 * Atomically restores a Masala document from a validated snapshot in `aljami.db` (`snapshots` table).
 * Automatically creates a pre-restore safety snapshot of the live Masala first.
 */
export async function restoreMasalaDiskBackup(
  vaultPath: string,
  masalaId: string,
  backupFilename: string
): Promise<any> {
  if (!isValidMasalaId(masalaId)) {
    throw createVaultStatusError('معرّف المسألة غير صالح لاستعادة النسخة الاحتياطية', 400);
  }
  if (!isValidSnapshotFilenameForMasala(backupFilename, masalaId)) {
    throw createVaultStatusError('اسم ملف النسخة الاحتياطية غير صالح أو لا يخص هذه المسألة', 400);
  }

  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);

  const snapshot = decodeSnapshotRowValue(db, masalaId, backupFilename, 0);
  if (!snapshot) {
    throw createVaultStatusError('ملف النسخة الاحتياطية المطلوب غير موجود', 404);
  }

  try {
    await createMasalaDiskBackup(targetVault, masalaId, {
      reason: 'pre_restore',
      label: 'حفظ تلقائي قبل الاستعادة',
    });
  } catch {
    // Non-fatal if live Masala is absent
  }

  const restored = {
    ...stripInternalBackupMeta(snapshot),
    id: masalaId,
  };

  runInTransaction(db, () => {
    upsertMasalaInOpenDb(db, restored);
  });

  return restored;
}

// -------------------------------------------------------------
// Cross-Linking Backlinks & Unlinked Mentions (SQLite Direct)
// -------------------------------------------------------------
export function getBacklinksForMasalaInDb(
  vaultPath: string,
  masalaId: string
): BacklinksComputationResult | null {
  const target = getMasalaFromDb(vaultPath, masalaId);
  if (!target) return null;

  const allActiveMasail = listMasailFromDb(vaultPath, { summaryOnly: false }).filter(
    (m) => !m.isDeleted && !m.isArchived
  );
  const folders = getStoredFolders(vaultPath);
  return computeBacklinksAndMentions(target, allActiveMasail, folders);
}

export async function linkUnlinkedMentionInDb(
  vaultPath: string,
  sourceMasalaId: string,
  targetMasalaId: string
): Promise<{ changed: boolean; sourceMasala: any } | null> {
  if (!isValidMasalaId(sourceMasalaId) || !isValidMasalaId(targetMasalaId)) {
    throw createVaultStatusError('معرّف المسألة غير صالح لربط الإشارة', 400);
  }
  if (sourceMasalaId === targetMasalaId) {
    throw createVaultStatusError('لا يمكن ربط المسألة بنفسها', 400);
  }

  const targetVault = await ensureVaultSubdirs(vaultPath);
  const db = openVaultDatabase(targetVault);
  const source = getMasalaFromDb(targetVault, sourceMasalaId);
  const target = getMasalaFromDb(targetVault, targetMasalaId);

  if (
    !source ||
    !target ||
    source.isDeleted ||
    source.isArchived ||
    target.isDeleted ||
    target.isArchived
  ) {
    return null;
  }

  const baseDoc =
    source.content && typeof source.content === 'object'
      ? source.content
      : {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: source.plainText ? [{ type: 'text', text: source.plainText }] : [],
            },
          ],
        };

  const converted = convertFirstUnlinkedMentionToMasalaLink(baseDoc, target.id, target.title || '');
  if (!converted.changed) {
    return { changed: false, sourceMasala: source };
  }

  const nowIso = new Date().toISOString();
  const updatedSource = {
    ...source,
    content: converted.doc,
    plainText: extractPlainTextFromDocJson(converted.doc),
    updatedAt: nowIso,
    lastEditedAt: nowIso,
  };

  runInTransaction(db, () => {
    upsertMasalaInOpenDb(db, updatedSource);
  });

  return { changed: true, sourceMasala: updatedSource };
}
