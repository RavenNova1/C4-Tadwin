import crypto from 'crypto';
import {
  SqliteDatabaseLike,
  createVaultStatusError,
  openVaultDatabase,
  runInTransaction,
} from './connection';

export type VibeVaultFolderKind = 'files' | 'snippets';

export interface VibeVaultFolderRecord {
  id: string;
  name: string;
  kind: VibeVaultFolderKind;
  parentId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VibeVaultFileRecord {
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

export interface VibeVaultFileVersionRecord {
  id: string;
  fileId: string;
  versionNumber: number;
  content: string;
  note: string;
  model: string;
  createdAt: string;
}

export interface VibeVaultSnippetRecord {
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

export interface VibeVaultSnapshotPayload {
  folders: VibeVaultFolderRecord[];
  files: VibeVaultFileRecord[];
  versions: VibeVaultFileVersionRecord[];
  snippets: VibeVaultSnippetRecord[];
}

function createVibeVaultId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeVibeVaultKind(kind: unknown): VibeVaultFolderKind {
  if (kind === 'files' || kind === 'snippets') return kind;
  throw createVaultStatusError('Invalid VibeVault folder kind (must be files or snippets)', 400);
}

function sanitizeVibeVaultLanguage(lang: unknown): string {
  const raw = typeof lang === 'string' ? lang.trim().toLowerCase() : '';
  const cleaned = raw.replace(/[^a-z0-9_+-]/g, '').slice(0, 32);
  return cleaned || 'text';
}

function sanitizeVibeVaultTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of tags) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, 48);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 25) break;
  }
  return out;
}

export function hydrateVibeVaultFolderRow(row: any): VibeVaultFolderRecord {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    kind: row.kind === 'snippets' ? 'snippets' : 'files',
    parentId: row.parent_id ? String(row.parent_id) : null,
    sortOrder: typeof row.sort_order === 'number' ? row.sort_order : 0,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

export function hydrateVibeVaultFileRow(row: any): VibeVaultFileRecord {
  const rec: VibeVaultFileRecord = {
    id: String(row.id),
    name: String(row.name || ''),
    language: String(row.language || 'text'),
    folderId: row.folder_id ? String(row.folder_id) : null,
    isPinned: Boolean(row.is_pinned),
    isArchived: Boolean(row.is_archived),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
  if (typeof row.version_count === 'number') rec.versionCount = row.version_count;
  if (typeof row.latest_version_number === 'number')
    rec.latestVersionNumber = row.latest_version_number;
  if (typeof row.latest_note === 'string') rec.latestNote = row.latest_note;
  if (typeof row.latest_model === 'string') rec.latestModel = row.latest_model;
  if (typeof row.latest_content === 'string') {
    rec.latestContentPreview = row.latest_content.slice(0, 240);
  }
  return rec;
}

export function hydrateVibeVaultVersionRow(row: any): VibeVaultFileVersionRecord {
  return {
    id: String(row.id),
    fileId: String(row.file_id),
    versionNumber: Number(row.version_number || 1),
    content: typeof row.content === 'string' ? row.content : '',
    note: typeof row.note === 'string' ? row.note : '',
    model: typeof row.model === 'string' ? row.model : '',
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

export function hydrateVibeVaultSnippetRow(row: any): VibeVaultSnippetRecord {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json || '[]');
    if (Array.isArray(parsed)) tags = parsed.map(String).filter(Boolean);
  } catch {
    tags = [];
  }
  return {
    id: String(row.id),
    title: String(row.title || ''),
    language: String(row.language || 'text'),
    code: typeof row.code === 'string' ? row.code : '',
    tags,
    note: typeof row.note === 'string' ? row.note : '',
    folderId: row.folder_id ? String(row.folder_id) : null,
    isPinned: Boolean(row.is_pinned),
    isArchived: Boolean(row.is_archived),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

export function listVibeVaultFoldersFromDb(
  vaultPath: string,
  kind?: VibeVaultFolderKind
): VibeVaultFolderRecord[] {
  const db = openVaultDatabase(vaultPath);
  const rows = kind
    ? (db
        .prepare(
          `SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
           FROM vibevault_folders
           WHERE kind = ?
           ORDER BY sort_order ASC, name COLLATE NOCASE ASC`
        )
        .all(normalizeVibeVaultKind(kind)) as any[])
    : (db
        .prepare(
          `SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
           FROM vibevault_folders
           ORDER BY kind ASC, sort_order ASC, name COLLATE NOCASE ASC`
        )
        .all() as any[]);
  return rows.map(hydrateVibeVaultFolderRow);
}

export function createVibeVaultFolderInDb(
  vaultPath: string,
  input: { name: string; kind: VibeVaultFolderKind; parentId?: string | null }
): VibeVaultFolderRecord {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '';
  if (!name) throw createVaultStatusError('Folder name is required', 400);
  const kind = normalizeVibeVaultKind(input.kind);
  const db = openVaultDatabase(vaultPath);

  let parentId: string | null = null;
  if (typeof input.parentId === 'string' && input.parentId.trim()) {
    const parentRow = db
      .prepare('SELECT id, kind FROM vibevault_folders WHERE id = ?')
      .get(input.parentId.trim()) as any;
    if (!parentRow || parentRow.kind !== kind) {
      throw createVaultStatusError('Parent folder not found for this section', 404);
    }
    parentId = String(parentRow.id);
  }

  const now = new Date().toISOString();
  const id = createVibeVaultId('vvf');
  const maxOrderRow = db
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS max_order
       FROM vibevault_folders
       WHERE kind = ? AND parent_id IS ?`
    )
    .get(kind, parentId) as any;
  const sortOrder = (Number(maxOrderRow?.max_order ?? -1) || 0) + 1;

  db.prepare(
    `INSERT INTO vibevault_folders (id, name, kind, parent_id, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, name, kind, parentId, sortOrder, now, now);

  return { id, name, kind, parentId, sortOrder, createdAt: now, updatedAt: now };
}

export function renameVibeVaultFolderInDb(
  vaultPath: string,
  id: string,
  input: { name?: string; parentId?: string | null }
): VibeVaultFolderRecord {
  const db = openVaultDatabase(vaultPath);
  const existing = db
    .prepare(
      `SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
       FROM vibevault_folders WHERE id = ?`
    )
    .get(id) as any;
  if (!existing) throw createVaultStatusError('Folder not found', 404);

  const nextName =
    typeof input.name === 'string' ? input.name.trim().slice(0, 120) : String(existing.name);
  if (!nextName) throw createVaultStatusError('Folder name cannot be empty', 400);

  let nextParentId: string | null = existing.parent_id ? String(existing.parent_id) : null;
  if (input.parentId !== undefined) {
    if (input.parentId === null || input.parentId === '') {
      nextParentId = null;
    } else if (typeof input.parentId === 'string') {
      if (input.parentId === id) {
        throw createVaultStatusError('Folder cannot be its own parent', 400);
      }
      const allFolders = db
        .prepare('SELECT id, parent_id, kind FROM vibevault_folders WHERE kind = ?')
        .all(existing.kind) as Array<{ id: string; parent_id: string | null; kind: string }>;
      const parentMap = new Map(allFolders.map((f) => [f.id, f.parent_id]));
      if (!parentMap.has(input.parentId)) {
        throw createVaultStatusError('Target parent folder not found', 404);
      }
      let cursor: string | null = input.parentId;
      let guard = 0;
      while (cursor && guard < 100) {
        if (cursor === id) {
          throw createVaultStatusError('Cannot move folder into one of its descendants', 400);
        }
        cursor = parentMap.get(cursor) ?? null;
        guard++;
      }
      nextParentId = input.parentId;
    }
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE vibevault_folders SET name = ?, parent_id = ?, updated_at = ? WHERE id = ?`).run(
    nextName,
    nextParentId,
    now,
    id
  );

  const updated = db
    .prepare(
      `SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
       FROM vibevault_folders WHERE id = ?`
    )
    .get(id);
  return hydrateVibeVaultFolderRow(updated);
}

export function deleteVibeVaultFolderInDb(
  vaultPath: string,
  id: string
): { deletedIds: string[] } {
  const db = openVaultDatabase(vaultPath);
  const existing = db
    .prepare('SELECT id, kind, parent_id FROM vibevault_folders WHERE id = ?')
    .get(id) as any;
  if (!existing) throw createVaultStatusError('Folder not found', 404);

  const allSameKind = db
    .prepare('SELECT id, parent_id FROM vibevault_folders WHERE kind = ?')
    .all(existing.kind) as Array<{ id: string; parent_id: string | null }>;

  const toDelete = new Set<string>([id]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of allSameKind) {
      if (f.parent_id && toDelete.has(f.parent_id) && !toDelete.has(f.id)) {
        toDelete.add(f.id);
        expanded = true;
      }
    }
  }

  const deletedIds = Array.from(toDelete);
  runInTransaction(db, () => {
    for (const fid of deletedIds) {
      if (existing.kind === 'files') {
        db.prepare('UPDATE vibevault_files SET folder_id = NULL WHERE folder_id = ?').run(fid);
      } else {
        db.prepare('UPDATE vibevault_snippets SET folder_id = NULL WHERE folder_id = ?').run(fid);
      }
      db.prepare('DELETE FROM vibevault_folders WHERE id = ?').run(fid);
    }
  });

  return { deletedIds };
}

export function listVibeVaultFilesFromDb(
  vaultPath: string,
  options?: { folderId?: string | null; includeArchived?: boolean; query?: string }
): VibeVaultFileRecord[] {
  const db = openVaultDatabase(vaultPath);
  const rows = db
    .prepare(
      `SELECT
         f.id, f.name, f.language, f.folder_id, f.is_pinned, f.is_archived, f.created_at, f.updated_at,
         (SELECT COUNT(*) FROM vibevault_file_versions v WHERE v.file_id = f.id) AS version_count,
         (SELECT v.version_number FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_version_number,
         (SELECT v.note FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_note,
         (SELECT v.model FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_model,
         (SELECT v.content FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_content
       FROM vibevault_files f
       ORDER BY f.is_pinned DESC, f.updated_at DESC`
    )
    .all() as any[];

  let files = rows.map(hydrateVibeVaultFileRow);
  if (!options?.includeArchived) {
    files = files.filter((f) => !f.isArchived);
  }
  if (options?.folderId !== undefined && options.folderId !== '') {
    if (options.folderId === '__unfiled__') {
      files = files.filter((f) => f.folderId === null);
    } else if (options.folderId !== null) {
      files = files.filter((f) => f.folderId === options.folderId);
    }
  }
  const q = typeof options?.query === 'string' ? options.query.trim().toLowerCase() : '';
  if (q) {
    files = files.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.language.toLowerCase().includes(q) ||
        (f.latestNote || '').toLowerCase().includes(q) ||
        (f.latestModel || '').toLowerCase().includes(q)
    );
  }
  return files;
}

export function createVibeVaultFileInDb(
  vaultPath: string,
  input: {
    name: string;
    language?: string;
    folderId?: string | null;
    content?: string;
    note?: string;
    model?: string;
  }
): { file: VibeVaultFileRecord; initialVersion: VibeVaultFileVersionRecord } {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 180) : '';
  if (!name) throw createVaultStatusError('File name is required', 400);

  const db = openVaultDatabase(vaultPath);
  const now = new Date().toISOString();
  const fileId = createVibeVaultId('vvfile');
  const versionId = createVibeVaultId('vvver');
  const language = sanitizeVibeVaultLanguage(input.language);
  const folderId =
    typeof input.folderId === 'string' && input.folderId.trim() ? input.folderId.trim() : null;
  const content = typeof input.content === 'string' ? input.content : '';
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 400) : 'Initial version';
  const model = typeof input.model === 'string' ? input.model.trim().slice(0, 80) : '';

  runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO vibevault_files (id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, ?, ?)`
    ).run(fileId, name, language, folderId, now, now);

    db.prepare(
      `INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)`
    ).run(versionId, fileId, content, note, model, now);
  });

  const file: VibeVaultFileRecord = {
    id: fileId,
    name,
    language,
    folderId,
    isPinned: false,
    isArchived: false,
    createdAt: now,
    updatedAt: now,
    versionCount: 1,
    latestVersionNumber: 1,
    latestNote: note,
    latestModel: model,
    latestContentPreview: content.slice(0, 240),
  };
  const initialVersion: VibeVaultFileVersionRecord = {
    id: versionId,
    fileId,
    versionNumber: 1,
    content,
    note,
    model,
    createdAt: now,
  };
  return { file, initialVersion };
}

export function updateVibeVaultFileInDb(
  vaultPath: string,
  id: string,
  patch: {
    name?: string;
    language?: string;
    folderId?: string | null;
    isPinned?: boolean;
    isArchived?: boolean;
  }
): VibeVaultFileRecord {
  const db = openVaultDatabase(vaultPath);
  const existing = db.prepare('SELECT * FROM vibevault_files WHERE id = ?').get(id) as any;
  if (!existing) throw createVaultStatusError('File not found', 404);

  const nextName =
    patch.name !== undefined ? String(patch.name).trim().slice(0, 180) : String(existing.name);
  if (!nextName) throw createVaultStatusError('File name cannot be empty', 400);

  const nextLanguage =
    patch.language !== undefined
      ? sanitizeVibeVaultLanguage(patch.language)
      : String(existing.language);
  const nextFolderId =
    patch.folderId !== undefined
      ? patch.folderId && String(patch.folderId).trim()
        ? String(patch.folderId).trim()
        : null
      : existing.folder_id
        ? String(existing.folder_id)
        : null;
  const nextPinned =
    patch.isPinned !== undefined ? (patch.isPinned ? 1 : 0) : Number(existing.is_pinned || 0);
  const nextArchived =
    patch.isArchived !== undefined ? (patch.isArchived ? 1 : 0) : Number(existing.is_archived || 0);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE vibevault_files
     SET name = ?, language = ?, folder_id = ?, is_pinned = ?, is_archived = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextName, nextLanguage, nextFolderId, nextPinned, nextArchived, now, id);

  const hydrated = listVibeVaultFilesFromDb(vaultPath, { includeArchived: true }).find(
    (f) => f.id === id
  );
  if (!hydrated) throw createVaultStatusError('File not found after update', 404);
  return hydrated;
}

export function duplicateVibeVaultFileInDb(
  vaultPath: string,
  id: string
): { file: VibeVaultFileRecord; versions: VibeVaultFileVersionRecord[] } {
  const db = openVaultDatabase(vaultPath);
  const source = db.prepare('SELECT * FROM vibevault_files WHERE id = ?').get(id) as any;
  if (!source) throw createVaultStatusError('File not found', 404);

  const sourceVersions = db
    .prepare(
      `SELECT id, file_id, version_number, content, note, model, created_at
       FROM vibevault_file_versions
       WHERE file_id = ?
       ORDER BY version_number ASC`
    )
    .all(id) as any[];

  const now = new Date().toISOString();
  const newFileId = createVibeVaultId('vvfile');
  const baseName = String(source.name || 'untitled');
  const dotIdx = baseName.lastIndexOf('.');
  const copyName =
    dotIdx > 0
      ? `${baseName.slice(0, dotIdx)}.copy${baseName.slice(dotIdx)}`
      : `${baseName} (copy)`;

  const newVersions: VibeVaultFileVersionRecord[] = [];
  runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO vibevault_files (id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, ?, ?)`
    ).run(newFileId, copyName, source.language, source.folder_id ?? null, now, now);

    const insertVer = db.prepare(
      `INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    if (sourceVersions.length === 0) {
      const vid = createVibeVaultId('vvver');
      insertVer.run(vid, newFileId, 1, '', 'Duplicated file', '', now);
      newVersions.push({
        id: vid,
        fileId: newFileId,
        versionNumber: 1,
        content: '',
        note: 'Duplicated file',
        model: '',
        createdAt: now,
      });
    } else {
      for (const v of sourceVersions) {
        const vid = createVibeVaultId('vvver');
        insertVer.run(
          vid,
          newFileId,
          Number(v.version_number || 1),
          String(v.content || ''),
          String(v.note || ''),
          String(v.model || ''),
          String(v.created_at || now)
        );
        newVersions.push({
          id: vid,
          fileId: newFileId,
          versionNumber: Number(v.version_number || 1),
          content: String(v.content || ''),
          note: String(v.note || ''),
          model: String(v.model || ''),
          createdAt: String(v.created_at || now),
        });
      }
    }
  });

  const file = listVibeVaultFilesFromDb(vaultPath, { includeArchived: true }).find(
    (f) => f.id === newFileId
  )!;
  return { file, versions: newVersions };
}

export function deleteVibeVaultFileInDb(vaultPath: string, id: string): boolean {
  const db = openVaultDatabase(vaultPath);
  const existing = db.prepare('SELECT id FROM vibevault_files WHERE id = ?').get(id);
  if (!existing) return false;
  runInTransaction(db, () => {
    db.prepare('DELETE FROM vibevault_file_versions WHERE file_id = ?').run(id);
    db.prepare('DELETE FROM vibevault_files WHERE id = ?').run(id);
  });
  return true;
}

export function listVibeVaultFileVersionsFromDb(
  vaultPath: string,
  fileId: string
): { file: VibeVaultFileRecord; versions: VibeVaultFileVersionRecord[] } {
  const db = openVaultDatabase(vaultPath);
  const fileRow = db.prepare('SELECT * FROM vibevault_files WHERE id = ?').get(fileId) as any;
  if (!fileRow) throw createVaultStatusError('File not found', 404);

  const rows = db
    .prepare(
      `SELECT id, file_id, version_number, content, note, model, created_at
       FROM vibevault_file_versions
       WHERE file_id = ?
       ORDER BY version_number DESC`
    )
    .all(fileId) as any[];
  const versions = rows.map(hydrateVibeVaultVersionRow);
  const file = hydrateVibeVaultFileRow({
    ...fileRow,
    version_count: versions.length,
    latest_version_number: versions[0]?.versionNumber,
    latest_note: versions[0]?.note,
    latest_model: versions[0]?.model,
    latest_content: versions[0]?.content,
  });
  return { file, versions };
}

export function addVibeVaultFileVersionInDb(
  vaultPath: string,
  fileId: string,
  input: { content: string; note?: string; model?: string }
): VibeVaultFileVersionRecord {
  const db = openVaultDatabase(vaultPath);
  const fileRow = db.prepare('SELECT id FROM vibevault_files WHERE id = ?').get(fileId);
  if (!fileRow) throw createVaultStatusError('File not found', 404);

  const content = typeof input.content === 'string' ? input.content : '';
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 400) : '';
  const model = typeof input.model === 'string' ? input.model.trim().slice(0, 80) : '';
  const now = new Date().toISOString();
  const id = createVibeVaultId('vvver');

  let nextVersionNumber = 1;
  runInTransaction(db, () => {
    const maxRow = db
      .prepare(
        'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM vibevault_file_versions WHERE file_id = ?'
      )
      .get(fileId) as any;
    nextVersionNumber = (Number(maxRow?.max_ver || 0) || 0) + 1;
    db.prepare(
      `INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, fileId, nextVersionNumber, content, note, model, now);
    db.prepare('UPDATE vibevault_files SET updated_at = ? WHERE id = ?').run(now, fileId);
  });

  return {
    id,
    fileId,
    versionNumber: nextVersionNumber,
    content,
    note,
    model,
    createdAt: now,
  };
}

export function updateVibeVaultVersionInDb(
  vaultPath: string,
  versionId: string,
  patch: { note?: string; model?: string }
): VibeVaultFileVersionRecord {
  const db = openVaultDatabase(vaultPath);
  const existing = db
    .prepare('SELECT * FROM vibevault_file_versions WHERE id = ?')
    .get(versionId) as any;
  if (!existing) throw createVaultStatusError('Version not found', 404);

  const nextNote =
    patch.note !== undefined ? String(patch.note).trim().slice(0, 400) : String(existing.note || '');
  const nextModel =
    patch.model !== undefined
      ? String(patch.model).trim().slice(0, 80)
      : String(existing.model || '');

  db.prepare('UPDATE vibevault_file_versions SET note = ?, model = ? WHERE id = ?').run(
    nextNote,
    nextModel,
    versionId
  );

  const updated = db.prepare('SELECT * FROM vibevault_file_versions WHERE id = ?').get(versionId);
  return hydrateVibeVaultVersionRow(updated);
}

export function deleteVibeVaultVersionInDb(
  vaultPath: string,
  versionId: string
): { deleted: boolean; fileId: string } {
  const db = openVaultDatabase(vaultPath);
  const existing = db
    .prepare('SELECT id, file_id FROM vibevault_file_versions WHERE id = ?')
    .get(versionId) as any;
  if (!existing) throw createVaultStatusError('Version not found', 404);

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM vibevault_file_versions WHERE file_id = ?')
    .get(existing.file_id) as any;
  if (Number(countRow?.cnt || 0) <= 1) {
    throw createVaultStatusError('Cannot delete the only remaining version of a file', 400);
  }

  db.prepare('DELETE FROM vibevault_file_versions WHERE id = ?').run(versionId);
  return { deleted: true, fileId: String(existing.file_id) };
}

export function getVibeVaultVersionWithFileFromDb(
  vaultPath: string,
  versionId: string
): { file: VibeVaultFileRecord; version: VibeVaultFileVersionRecord } | null {
  const db = openVaultDatabase(vaultPath);
  const vRow = db
    .prepare('SELECT * FROM vibevault_file_versions WHERE id = ?')
    .get(versionId) as any;
  if (!vRow) return null;
  const fRow = db.prepare('SELECT * FROM vibevault_files WHERE id = ?').get(vRow.file_id) as any;
  if (!fRow) return null;
  return {
    file: hydrateVibeVaultFileRow(fRow),
    version: hydrateVibeVaultVersionRow(vRow),
  };
}

export function listVibeVaultSnippetsFromDb(
  vaultPath: string,
  options?: {
    folderId?: string | null;
    language?: string;
    tag?: string;
    includeArchived?: boolean;
    query?: string;
  }
): VibeVaultSnippetRecord[] {
  const db = openVaultDatabase(vaultPath);
  const rows = db
    .prepare(
      `SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
       FROM vibevault_snippets
       ORDER BY is_pinned DESC, updated_at DESC`
    )
    .all() as any[];

  let snippets = rows.map(hydrateVibeVaultSnippetRow);
  if (!options?.includeArchived) {
    snippets = snippets.filter((s) => !s.isArchived);
  }
  if (options?.folderId !== undefined && options.folderId !== '') {
    if (options.folderId === '__unfiled__') {
      snippets = snippets.filter((s) => s.folderId === null);
    } else if (options.folderId !== null) {
      snippets = snippets.filter((s) => s.folderId === options.folderId);
    }
  }
  if (options?.language && options.language !== 'all') {
    const langLower = options.language.toLowerCase();
    snippets = snippets.filter((s) => s.language.toLowerCase() === langLower);
  }
  if (options?.tag && options.tag.trim()) {
    const tagLower = options.tag.trim().toLowerCase();
    snippets = snippets.filter((s) => s.tags.some((t) => t.toLowerCase() === tagLower));
  }
  const q = typeof options?.query === 'string' ? options.query.trim().toLowerCase() : '';
  if (q) {
    snippets = snippets.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q) ||
        s.language.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
    );
  }
  return snippets;
}

export function saveVibeVaultSnippetInDb(
  vaultPath: string,
  input: {
    id?: string;
    title: string;
    language?: string;
    code?: string;
    tags?: string[];
    note?: string;
    folderId?: string | null;
    isPinned?: boolean;
    isArchived?: boolean;
  }
): VibeVaultSnippetRecord {
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 180) : '';
  if (!title) throw createVaultStatusError('Snippet title is required', 400);

  const db = openVaultDatabase(vaultPath);
  const now = new Date().toISOString();
  const language = sanitizeVibeVaultLanguage(input.language);
  const code = typeof input.code === 'string' ? input.code : '';
  const tags = sanitizeVibeVaultTags(input.tags);
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 2000) : '';
  const folderId =
    typeof input.folderId === 'string' && input.folderId.trim() ? input.folderId.trim() : null;

  if (input.id && typeof input.id === 'string') {
    const existing = db
      .prepare('SELECT * FROM vibevault_snippets WHERE id = ?')
      .get(input.id) as any;
    if (existing) {
      const nextPinned =
        input.isPinned !== undefined ? (input.isPinned ? 1 : 0) : Number(existing.is_pinned || 0);
      const nextArchived =
        input.isArchived !== undefined
          ? input.isArchived
            ? 1
            : 0
          : Number(existing.is_archived || 0);
      db.prepare(
        `UPDATE vibevault_snippets
         SET title = ?, language = ?, code = ?, tags_json = ?, note = ?, folder_id = ?,
             is_pinned = ?, is_archived = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        title,
        language,
        code,
        JSON.stringify(tags),
        note,
        folderId,
        nextPinned,
        nextArchived,
        now,
        input.id
      );
      const updated = db.prepare('SELECT * FROM vibevault_snippets WHERE id = ?').get(input.id);
      return hydrateVibeVaultSnippetRow(updated);
    }
  }

  const id = createVibeVaultId('vvsnip');
  const isPinned = input.isPinned ? 1 : 0;
  const isArchived = input.isArchived ? 1 : 0;
  db.prepare(
    `INSERT INTO vibevault_snippets
       (id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    title,
    language,
    code,
    JSON.stringify(tags),
    note,
    folderId,
    isPinned,
    isArchived,
    now,
    now
  );

  const inserted = db.prepare('SELECT * FROM vibevault_snippets WHERE id = ?').get(id);
  return hydrateVibeVaultSnippetRow(inserted);
}

export function patchVibeVaultSnippetInDb(
  vaultPath: string,
  id: string,
  patch: {
    title?: string;
    language?: string;
    code?: string;
    tags?: string[];
    note?: string;
    folderId?: string | null;
    isPinned?: boolean;
    isArchived?: boolean;
  }
): VibeVaultSnippetRecord {
  const db = openVaultDatabase(vaultPath);
  const existing = db.prepare('SELECT * FROM vibevault_snippets WHERE id = ?').get(id) as any;
  if (!existing) throw createVaultStatusError('Snippet not found', 404);
  const hydrated = hydrateVibeVaultSnippetRow(existing);

  return saveVibeVaultSnippetInDb(vaultPath, {
    id,
    title: patch.title !== undefined ? patch.title : hydrated.title,
    language: patch.language !== undefined ? patch.language : hydrated.language,
    code: patch.code !== undefined ? patch.code : hydrated.code,
    tags: patch.tags !== undefined ? patch.tags : hydrated.tags,
    note: patch.note !== undefined ? patch.note : hydrated.note,
    folderId: patch.folderId !== undefined ? patch.folderId : hydrated.folderId,
    isPinned: patch.isPinned !== undefined ? patch.isPinned : hydrated.isPinned,
    isArchived: patch.isArchived !== undefined ? patch.isArchived : hydrated.isArchived,
  });
}

export function duplicateVibeVaultSnippetInDb(
  vaultPath: string,
  id: string
): VibeVaultSnippetRecord {
  const db = openVaultDatabase(vaultPath);
  const existing = db.prepare('SELECT * FROM vibevault_snippets WHERE id = ?').get(id) as any;
  if (!existing) throw createVaultStatusError('Snippet not found', 404);
  const hydrated = hydrateVibeVaultSnippetRow(existing);
  return saveVibeVaultSnippetInDb(vaultPath, {
    title: `${hydrated.title} (copy)`,
    language: hydrated.language,
    code: hydrated.code,
    tags: hydrated.tags,
    note: hydrated.note,
    folderId: hydrated.folderId,
    isPinned: false,
    isArchived: false,
  });
}

export function deleteVibeVaultSnippetInDb(vaultPath: string, id: string): boolean {
  const db = openVaultDatabase(vaultPath);
  const existing = db.prepare('SELECT id FROM vibevault_snippets WHERE id = ?').get(id);
  if (!existing) return false;
  db.prepare('DELETE FROM vibevault_snippets WHERE id = ?').run(id);
  return true;
}

export function getVibeVaultSnippetFromDb(
  vaultPath: string,
  id: string
): VibeVaultSnippetRecord | null {
  const db = openVaultDatabase(vaultPath);
  const row = db.prepare('SELECT * FROM vibevault_snippets WHERE id = ?').get(id);
  return row ? hydrateVibeVaultSnippetRow(row) : null;
}

export function exportVibeVaultSnapshotFromDb(vaultPath: string): VibeVaultSnapshotPayload {
  const db = openVaultDatabase(vaultPath);
  const folders = (
    db
      .prepare(
        `SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
         FROM vibevault_folders
         ORDER BY kind ASC, sort_order ASC, name COLLATE NOCASE ASC`
      )
      .all() as any[]
  ).map(hydrateVibeVaultFolderRow);

  const files = (
    db
      .prepare(
        `SELECT id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at
         FROM vibevault_files
         ORDER BY updated_at DESC`
      )
      .all() as any[]
  ).map(hydrateVibeVaultFileRow);

  const versions = (
    db
      .prepare(
        `SELECT id, file_id, version_number, content, note, model, created_at
         FROM vibevault_file_versions
         ORDER BY file_id ASC, version_number ASC`
      )
      .all() as any[]
  ).map(hydrateVibeVaultVersionRow);

  const snippets = (
    db
      .prepare(
        `SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
         FROM vibevault_snippets
         ORDER BY updated_at DESC`
      )
      .all() as any[]
  ).map(hydrateVibeVaultSnippetRow);

  return { folders, files, versions, snippets };
}

export function importVibeVaultSnapshotInOpenDb(
  db: SqliteDatabaseLike,
  payload: Partial<VibeVaultSnapshotPayload>,
  mode: 'merge' | 'replace'
): { folders: number; files: number; versions: number; snippets: number } {
  if (mode === 'replace') {
    db.exec(`
      DELETE FROM vibevault_file_versions;
      DELETE FROM vibevault_files;
      DELETE FROM vibevault_snippets;
      DELETE FROM vibevault_folders;
    `);
  }

  const now = new Date().toISOString();
  const folders = Array.isArray(payload.folders) ? payload.folders : [];
  const files = Array.isArray(payload.files) ? payload.files : [];
  const versions = Array.isArray(payload.versions) ? payload.versions : [];
  const snippets = Array.isArray(payload.snippets) ? payload.snippets : [];

  const insertFolder = db.prepare(
    `INSERT OR REPLACE INTO vibevault_folders
       (id, name, kind, parent_id, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let foldersSaved = 0;
  for (const f of folders) {
    if (!f || !f.id || !f.name) continue;
    const kind = f.kind === 'snippets' ? 'snippets' : 'files';
    insertFolder.run(
      String(f.id),
      String(f.name).slice(0, 120),
      kind,
      f.parentId ? String(f.parentId) : null,
      typeof f.sortOrder === 'number' ? f.sortOrder : 0,
      f.createdAt ? String(f.createdAt) : now,
      f.updatedAt ? String(f.updatedAt) : now
    );
    foldersSaved++;
  }

  const insertFile = db.prepare(
    `INSERT OR REPLACE INTO vibevault_files
       (id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const validFileIds = new Set<string>();
  let filesSaved = 0;
  for (const file of files) {
    if (!file || !file.id || !file.name) continue;
    const fid = String(file.id);
    insertFile.run(
      fid,
      String(file.name).slice(0, 180),
      sanitizeVibeVaultLanguage(file.language),
      file.folderId ? String(file.folderId) : null,
      file.isPinned ? 1 : 0,
      file.isArchived ? 1 : 0,
      file.createdAt ? String(file.createdAt) : now,
      file.updatedAt ? String(file.updatedAt) : now
    );
    validFileIds.add(fid);
    filesSaved++;
  }

  const insertVersion = db.prepare(
    `INSERT OR REPLACE INTO vibevault_file_versions
       (id, file_id, version_number, content, note, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let versionsSaved = 0;
  for (const v of versions) {
    if (!v || !v.id || !v.fileId) continue;
    const fid = String(v.fileId);
    if (!validFileIds.has(fid)) {
      const existsRow = db.prepare('SELECT id FROM vibevault_files WHERE id = ?').get(fid);
      if (!existsRow) continue;
    }
    insertVersion.run(
      String(v.id),
      fid,
      Math.max(1, Number(v.versionNumber || 1)),
      typeof v.content === 'string' ? v.content : '',
      typeof v.note === 'string' ? v.note.slice(0, 400) : '',
      typeof v.model === 'string' ? v.model.slice(0, 80) : '',
      v.createdAt ? String(v.createdAt) : now
    );
    versionsSaved++;
  }

  const insertSnippet = db.prepare(
    `INSERT OR REPLACE INTO vibevault_snippets
       (id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let snippetsSaved = 0;
  for (const s of snippets) {
    if (!s || !s.id || !s.title) continue;
    insertSnippet.run(
      String(s.id),
      String(s.title).slice(0, 180),
      sanitizeVibeVaultLanguage(s.language),
      typeof s.code === 'string' ? s.code : '',
      JSON.stringify(sanitizeVibeVaultTags(s.tags)),
      typeof s.note === 'string' ? s.note.slice(0, 2000) : '',
      s.folderId ? String(s.folderId) : null,
      s.isPinned ? 1 : 0,
      s.isArchived ? 1 : 0,
      s.createdAt ? String(s.createdAt) : now,
      s.updatedAt ? String(s.updatedAt) : now
    );
    snippetsSaved++;
  }

  return {
    folders: foldersSaved,
    files: filesSaved,
    versions: versionsSaved,
    snippets: snippetsSaved,
  };
}

export function importVibeVaultSnapshotToDb(
  vaultPath: string,
  payload: Partial<VibeVaultSnapshotPayload>,
  mode: 'merge' | 'replace'
): { folders: number; files: number; versions: number; snippets: number } {
  const db = openVaultDatabase(vaultPath);
  return runInTransaction(db, () => importVibeVaultSnapshotInOpenDb(db, payload, mode));
}
