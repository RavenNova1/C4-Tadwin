import path from 'path';
import os from 'os';
import { createRequire } from 'module';
import { DEFAULT_AI_SETTINGS } from '../../src/utils/aiHelpers';

const req =
  typeof require !== 'undefined'
    ? require
    : createRequire(
        typeof process !== 'undefined' && process.cwd
          ? 'file:///' + process.cwd().replace(/\\/g, '/') + '/'
          : 'file:///'
      );
const rawFs = req('fs-extra');
export const fs = rawFs?.default && typeof rawFs.ensureDir !== 'function' ? rawFs.default : rawFs;

export const ALJAMI_DB_FILENAME = 'aljami.db';
export const PORTABLE_FLAG_FILENAME = 'portable.flag';
export const WINDOWS_UNIFIED_VAULT_PATH = path.join(os.homedir(), 'Desktop', 'AlJami_Vault');

export const SQLITE_MAGIC_HEADER = Buffer.from('SQLite format 3\0', 'ascii');
const VAULT_POINTER_FILENAME = '.aljami-active-vault-path';

export interface SqliteStatementLike {
  run: (...params: any[]) => any;
  get: (...params: any[]) => any;
  all: (...params: any[]) => any[];
}

export interface SqliteDatabaseLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
  close: () => void;
}

const dbConnections = new Map<string, SqliteDatabaseLike>();

export function createVaultStatusError(
  message: string,
  statusCode: number
): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

export function openRawSqliteDatabase(
  dbPath: string,
  options?: { readOnly?: boolean }
): SqliteDatabaseLike {
  const readOnly = Boolean(options?.readOnly);

  // 1. Prefer built-in Node.js SQLite (`node:sqlite`, Node 22.5+ / Electron 35+) — zero native rebuilds
  try {
    const builtinName = 'node:sqlite';
    const sqliteMod = req(builtinName);
    if (sqliteMod && typeof sqliteMod.DatabaseSync === 'function') {
      const db = readOnly
        ? new sqliteMod.DatabaseSync(dbPath, { readOnly: true })
        : new sqliteMod.DatabaseSync(dbPath);
      return db as SqliteDatabaseLike;
    }
  } catch (err: any) {
    // Fall through to better-sqlite3 if node:sqlite is unavailable in this runtime
    if (err && err.code !== 'MODULE_NOT_FOUND' && err.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') {
      // If node:sqlite exists but failed opening the file itself, rethrow
      throw err;
    }
  }

  // 2. Fallback to better-sqlite3 when running on older Node/Electron runtimes
  try {
    const fallbackName = 'better-sqlite3';
    const BetterSqlite3 = req(fallbackName);
    const Ctor = BetterSqlite3?.default || BetterSqlite3;
    if (typeof Ctor === 'function') {
      return new Ctor(dbPath, readOnly ? { readonly: true } : undefined) as SqliteDatabaseLike;
    }
  } catch {
    // Fall through to clear error
  }

  throw new Error('No SQLite driver available (expected built-in node:sqlite or better-sqlite3)');
}

export function runInTransaction<T>(db: SqliteDatabaseLike, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already aborted
    }
    throw err;
  }
}

export function isWindowsDrivePath(targetPath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(targetPath);
}

export function getDefaultVaultPath(): string {
  return process.platform === 'win32'
    ? WINDOWS_UNIFIED_VAULT_PATH
    : path.join(os.tmpdir(), 'AlJami_Vault');
}

export function resolveSafeVaultPath(requestedPath?: string): string {
  const fallback = getDefaultVaultPath();
  if (!requestedPath || typeof requestedPath !== 'string') return fallback;
  const trimmed = requestedPath.trim();
  if (!trimmed) return fallback;
  if (process.platform !== 'win32' && isWindowsDrivePath(trimmed)) {
    return fallback;
  }
  // Reject relative placeholder paths like "Desktop\AlJami_Vault" so settings saves never hijack the vault directory
  const isAbs =
    path.isAbsolute(trimmed) || (process.platform === 'win32' && isWindowsDrivePath(trimmed));
  if (!isAbs) {
    return fallback;
  }
  return trimmed;
}

export function readPersistedVaultPathPointer(): string | null {
  try {
    const pointerPath = path.join(os.homedir(), VAULT_POINTER_FILENAME);
    if (!fs.pathExistsSync(pointerPath)) return null;
    const raw = String(fs.readFileSync(pointerPath, 'utf-8') || '').trim();
    if (!raw) return null;
    const safe = resolveSafeVaultPath(raw);
    return safe === raw ? safe : null;
  } catch {
    return null;
  }
}

export async function writePersistedVaultPathPointer(vaultPath: string): Promise<void> {
  try {
    const safe = resolveSafeVaultPath(vaultPath);
    if (safe !== vaultPath.trim()) return;
    const pointerPath = path.join(os.homedir(), VAULT_POINTER_FILENAME);
    await fs.writeFile(pointerPath, safe, 'utf-8');
  } catch {
    // Non-fatal if home directory is read-only
  }
}

export interface PortableRootOptions {
  execPath?: string;
  resourcesPath?: string;
  cwd?: string;
  isElectron?: boolean;
}

/**
 * Checks executable-adjacent / app root directories for Portable Mode markers:
 * `aljami.db` (alone or alongside `Attachments/`) or `portable.flag`.
 */
export function detectPortableVaultRoot(options?: PortableRootOptions): string | null {
  const isElectron =
    typeof options?.isElectron === 'boolean'
      ? options.isElectron
      : Boolean((process as any).versions?.electron);

  const rawCandidates: string[] = [];
  if (isElectron) {
    const execPath = options?.execPath ?? process.execPath;
    if (execPath) {
      rawCandidates.push(path.dirname(execPath));
    }
    const resourcesPath = options?.resourcesPath ?? (process as any).resourcesPath;
    if (typeof resourcesPath === 'string' && resourcesPath.trim()) {
      rawCandidates.push(path.resolve(resourcesPath, '..'));
    }
  }

  const cwd = options?.cwd ?? process.cwd();
  if (cwd) {
    rawCandidates.push(cwd);
  }

  const seen = new Set<string>();
  for (const candidate of rawCandidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);

    try {
      const dbFile = path.join(resolved, ALJAMI_DB_FILENAME);
      const portableFlag = path.join(resolved, PORTABLE_FLAG_FILENAME);
      if (fs.pathExistsSync(dbFile) || fs.pathExistsSync(portableFlag)) {
        return resolved;
      }
    } catch {
      // Ignore unreadable candidate directories
    }
  }

  return null;
}

export function isBuildOrSystemDir(dirPath: string): boolean {
  const norm = path.resolve(dirPath).replace(/\\/g, '/').toLowerCase();
  return (
    /\/target\/(?:[^/]+\/)?(?:debug|release|deps|examples)(?:\/|$)/.test(norm) ||
    norm.includes('/windows/') ||
    norm.endsWith('/windows') ||
    norm.includes('/program files/') ||
    norm.endsWith('/program files') ||
    norm.includes('/program files (x86)/') ||
    norm.endsWith('/program files (x86)') ||
    norm.includes('/appdata/local/programs/') ||
    norm.includes('.app/contents/macos')
  );
}

export function detectStandaloneExecDir(options?: PortableRootOptions): string | null {
  const isElectron =
    typeof options?.isElectron === 'boolean'
      ? options.isElectron
      : Boolean((process as any).versions?.electron);
  if (!isElectron) return null;

  const execPath = options?.execPath ?? process.execPath;
  if (!execPath) return null;
  const dir = path.dirname(path.resolve(execPath));
  if (isBuildOrSystemDir(dir)) return null;

  const probe = path.join(dir, `.aljami-write-probe-${process.pid}`);
  try {
    fs.writeFileSync(probe, '', { flag: 'wx' });
    fs.removeSync(probe);
    return dir;
  } catch {
    return null;
  }
}

/**
 * Resolves the active vault path at startup using strict priority order:
 * 1. Explicit `VAULT_PATH` env override (if provided)
 * 2. Portable Mode (executable/app root containing `aljami.db` or `portable.flag`)
 * 3. Persisted custom path (`.aljami-active-vault-path` in home dir)
 * 4. Standalone writable executable directory (creates `aljami.db` beside the exe)
 * 5. Platform default (`Desktop/AlJami_Vault` on Windows, `tmpdir/AlJami_Vault` on POSIX)
 */
export function resolveInitialVaultPath(
  options?: PortableRootOptions & {
    envVaultPath?: string | null;
    persistedPointer?: string | null;
  }
): { vaultPath: string; source: 'env' | 'portable' | 'persisted' | 'default' } {
  const envRaw =
    options && 'envVaultPath' in options ? options.envVaultPath : process.env.VAULT_PATH;
  if (typeof envRaw === 'string' && envRaw.trim()) {
    const safeEnv = resolveSafeVaultPath(envRaw.trim());
    if (safeEnv === envRaw.trim()) {
      return { vaultPath: safeEnv, source: 'env' };
    }
  }

  const portableRoot = detectPortableVaultRoot(options);
  if (portableRoot) {
    return { vaultPath: portableRoot, source: 'portable' };
  }

  const pointer =
    options && 'persistedPointer' in options
      ? options.persistedPointer
      : readPersistedVaultPathPointer();
  if (typeof pointer === 'string' && pointer.trim()) {
    const safePointer = resolveSafeVaultPath(pointer.trim());
    if (safePointer === pointer.trim()) {
      return { vaultPath: safePointer, source: 'persisted' };
    }
  }

  const standaloneExeDir = detectStandaloneExecDir(options);
  if (standaloneExeDir) {
    return { vaultPath: standaloneExeDir, source: 'portable' };
  }

  return { vaultPath: getDefaultVaultPath(), source: 'default' };
}

export function getSeedVaultDir(): string | null {
  const currentDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
  const candidates = [
    path.join(process.cwd(), 'seed_vault'),
    path.join(currentDir, 'seed_vault'),
    path.join(currentDir, '..', 'seed_vault'),
    path.join(currentDir, '..', '..', 'seed_vault'),
    typeof (process as any).resourcesPath === 'string'
      ? path.join((process as any).resourcesPath, 'app', 'seed_vault')
      : '',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.pathExistsSync(dir)) {
      return dir;
    }
  }
  return null;
}

export async function atomicWriteJson(filePath: string, data: any): Promise<void> {
  await fs.ensureDir(path.dirname(filePath));
  const tempPath = `${filePath}.tmp.${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const content = JSON.stringify(data, null, 2);
  await fs.writeFile(tempPath, content, 'utf-8');
  await fs.rename(tempPath, filePath);
}

export const defaultSettings = {
  theme: 'light',
  fontFamily: 'Amiri',
  fontSize: 20,
  lineHeight: 1.8,
  readingWidth: 'wide',
  uiDensity: 'comfortable',
  autoSaveDelay: 1000,
  vaultPath: WINDOWS_UNIFIED_VAULT_PATH,
  lowRamMode: false,
  defaultMediaSpeed: 1,
  mediaSkipSeconds: 5,
  mediaDefaultLoop: false,
  defaultVideoWidth: 'full',
  defaultImageWidth: 'full',
  showMediaSourceBar: true,
  autoExpandMediaAdvancedTray: false,
  enableFootnoteHoverPreview: true,
  showWordCount: true,
  showReadingTimeEstimate: false,
  showLineMoveArrows: true,
  enableSpellcheck: false,
  defaultReadingViewMode: 'document',
  newToggleDefaultOpen: true,
  confirmBeforeDelete: true,
  showGraphTab: true,
  showQuranTab: true,
  showSahabahTab: true,
  showBookmarksTab: true,
  showHeaderBackupButtons: true,
  showHeaderSpotlightButton: true,
  showVibeVaultTab: true,
  mainTabOrder: ['jami3', 'quran', 'sahabah', 'bookmarks', 'vibevault'],
  exportIncludeToc: true,
  exportIncludeFootnotes: true,
  ai: { ...DEFAULT_AI_SETTINGS },
};

/**
 * Ensures the vault root and binary `Attachments/` directory exist.
 * Does NOT pre-create legacy JSON folders or the unused `Athkar/` directory.
 * `Backups/` is created lazily only when a user manually exports a `.zip` backup.
 */
export async function ensureVaultSubdirs(vaultPath: string): Promise<string> {
  let target = resolveSafeVaultPath(vaultPath);
  try {
    await fs.ensureDir(target);
    await fs.ensureDir(path.join(target, 'Attachments'));
    return target;
  } catch {
    const fallback = getDefaultVaultPath();
    if (target !== fallback) {
      console.warn(
        `Vault path ${target} could not be created directly, falling back to ${fallback}`
      );
      target = fallback;
      await fs.ensureDir(target);
      await fs.ensureDir(path.join(target, 'Attachments'));
    }
    return target;
  }
}

export function getVaultDbPath(vaultPath: string): string {
  return path.join(path.resolve(vaultPath), ALJAMI_DB_FILENAME);
}

function initializeSchema(db: SqliteDatabaseLike): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -2000;
    PRAGMA mmap_size = 0;
    PRAGMA temp_store = MEMORY;
    PRAGMA wal_autocheckpoint = 400;

    CREATE TABLE IF NOT EXISTS masail (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      plain_text TEXT NOT NULL DEFAULT '',
      content_json TEXT,
      folder_id TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_edited_at TEXT,
      word_count INTEGER NOT NULL DEFAULT 0,
      extra_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_masail_deleted_archived ON masail (is_deleted, is_archived);
    CREATE INDEX IF NOT EXISTS idx_masail_folder ON masail (folder_id);
    CREATE INDEX IF NOT EXISTS idx_masail_updated ON masail (updated_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS masail_fts USING fts5(
      id,
      title,
      plain_text,
      tags_text,
      tokenize = 'unicode61'
    );

    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      backup_filename TEXT PRIMARY KEY,
      masala_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      reason TEXT NOT NULL,
      label TEXT,
      title TEXT,
      word_count INTEGER,
      size INTEGER NOT NULL DEFAULT 0,
      stored_size INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      base_filename TEXT,
      content_hash TEXT,
      payload_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_snapshots_masala_ts ON snapshots (masala_id, timestamp DESC);

    CREATE TABLE IF NOT EXISTS vibevault_folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('files', 'snippets')),
      parent_id TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_vv_folders_kind_parent ON vibevault_folders (kind, parent_id, sort_order);

    CREATE TABLE IF NOT EXISTS vibevault_files (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'typescript',
      folder_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_vv_files_folder ON vibevault_files (folder_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS vibevault_file_versions (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (file_id) REFERENCES vibevault_files(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_vv_versions_file ON vibevault_file_versions (file_id, version_number DESC);

    CREATE TABLE IF NOT EXISTS vibevault_snippets (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'typescript',
      code TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      note TEXT NOT NULL DEFAULT '',
      folder_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_vv_snippets_folder ON vibevault_snippets (folder_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS quran_tadabbur (
      surah_number INTEGER PRIMARY KEY,
      surah_name TEXT NOT NULL DEFAULT '',
      plain_text TEXT NOT NULL DEFAULT '',
      content_json TEXT,
      word_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      last_edited_at TEXT
    );
  `);

  // Ensure extra_json exists if opening an externally created aljami.db without it
  const cols = db.prepare('PRAGMA table_info(masail)').all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('extra_json')) {
    db.exec('ALTER TABLE masail ADD COLUMN extra_json TEXT');
  }
  if (!colNames.has('summary_json')) {
    db.exec('ALTER TABLE masail ADD COLUMN summary_json TEXT');
  }

  const snapCols = db.prepare('PRAGMA table_info(snapshots)').all() as Array<{ name: string }>;
  const snapColNames = new Set(snapCols.map((c) => c.name));
  if (!snapColNames.has('pinned')) {
    db.exec('ALTER TABLE snapshots ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!snapColNames.has('base_filename')) {
    db.exec('ALTER TABLE snapshots ADD COLUMN base_filename TEXT');
  }
  if (!snapColNames.has('content_hash')) {
    db.exec('ALTER TABLE snapshots ADD COLUMN content_hash TEXT');
  }
  if (!snapColNames.has('stored_size')) {
    db.exec('ALTER TABLE snapshots ADD COLUMN stored_size INTEGER NOT NULL DEFAULT 0');
  }
}

export function openVaultDatabase(vaultPath: string): SqliteDatabaseLike {
  const safePath = path.resolve(resolveSafeVaultPath(vaultPath));
  const existing = dbConnections.get(safePath);
  if (existing) {
    return existing;
  }

  fs.ensureDirSync(safePath);
  fs.ensureDirSync(path.join(safePath, 'Attachments'));

  const dbPath = path.join(safePath, ALJAMI_DB_FILENAME);
  const db = openRawSqliteDatabase(dbPath);
  initializeSchema(db);
  dbConnections.set(safePath, db);
  return db;
}

function trimOpenSqliteDatabase(db: SqliteDatabaseLike): boolean {
  try {
    db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    db.exec('PRAGMA shrink_memory;');
    db.exec('PRAGMA optimize;');
    return true;
  } catch {
    return false;
  }
}

/**
 * Releases cached SQLite pages and flushes WAL frames back into `aljami.db`
 * without blocking or closing the connection. Safe to call whenever idle.
 */
export function trimVaultMemory(vaultPath: string): boolean {
  const safePath = path.resolve(resolveSafeVaultPath(vaultPath));
  const db = dbConnections.get(safePath);
  if (!db) return false;
  return trimOpenSqliteDatabase(db);
}

/**
 * Trims SQLite memory across all open vault database handles.
 */
export function trimAllVaultDatabasesMemory(): number {
  let trimmed = 0;
  for (const db of dbConnections.values()) {
    if (trimOpenSqliteDatabase(db)) {
      trimmed += 1;
    }
  }
  return trimmed;
}

export function closeVaultDatabase(vaultPath: string): void {
  const safePath = path.resolve(resolveSafeVaultPath(vaultPath));
  const db = dbConnections.get(safePath);
  if (db) {
    try {
      db.exec('PRAGMA optimize;');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Ignore pre-close checkpoint errors (e.g. read-only or busy)
    }
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
    dbConnections.delete(safePath);
  }
}

export function closeAllVaultDatabases(): void {
  for (const [key, db] of dbConnections.entries()) {
    try {
      db.exec('PRAGMA optimize;');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Ignore pre-close checkpoint errors
    }
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
    dbConnections.delete(key);
  }
}
