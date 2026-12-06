import { DEFAULT_AI_SETTINGS, sanitizeAiSettings } from '../../src/utils/aiHelpers';
import {
  SqliteDatabaseLike,
  defaultSettings,
  openVaultDatabase,
  resolveSafeVaultPath,
} from './connection';

export function setKvInOpenDb(db: SqliteDatabaseLike, key: string, value: any): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO kv_store (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), nowIso);
}

export function getKvInOpenDb<T = any>(
  db: SqliteDatabaseLike,
  key: string
): { exists: boolean; value: T | null } {
  const row = db.prepare('SELECT value_json FROM kv_store WHERE key = ?').get(key);
  if (!row || typeof row.value_json !== 'string') {
    return { exists: false, value: null };
  }
  try {
    return { exists: true, value: JSON.parse(row.value_json) as T };
  } catch {
    return { exists: true, value: null };
  }
}

export function getKvJson<T = any>(
  vaultPath: string,
  key: string
): { exists: boolean; value: T | null } {
  const db = openVaultDatabase(vaultPath);
  return getKvInOpenDb<T>(db, key);
}

export function setKvJson(vaultPath: string, key: string, value: any): void {
  const db = openVaultDatabase(vaultPath);
  setKvInOpenDb(db, key, value);
}

export function getStoredFolders(vaultPath: string): any[] {
  const res = getKvJson<any[]>(vaultPath, 'folders');
  return Array.isArray(res.value) ? res.value : [];
}

export function saveStoredFolders(vaultPath: string, folders: any[]): any[] {
  const safeFolders = Array.isArray(folders) ? folders : [];
  setKvJson(vaultPath, 'folders', safeFolders);
  return safeFolders;
}

export function getStoredSettings(vaultPath: string): { exists: boolean; settings: any } {
  const safeVault = resolveSafeVaultPath(vaultPath);
  const res = getKvJson<Record<string, any>>(safeVault, 'settings');
  if (res.exists && res.value && typeof res.value === 'object') {
    const stored = res.value;
    const merged = {
      ...defaultSettings,
      ...stored,
      vaultPath:
        typeof stored.vaultPath === 'string' &&
        resolveSafeVaultPath(stored.vaultPath) === stored.vaultPath.trim()
          ? stored.vaultPath.trim()
          : safeVault,
      ai: sanitizeAiSettings(stored.ai, DEFAULT_AI_SETTINGS),
    };
    return { exists: true, settings: merged };
  }
  return {
    exists: false,
    settings: {
      ...defaultSettings,
      vaultPath: safeVault,
      ai: { ...DEFAULT_AI_SETTINGS },
    },
  };
}

export function saveStoredSettings(vaultPath: string, incoming: Record<string, any>): any {
  const safeVault = resolveSafeVaultPath(vaultPath);
  const current = getKvJson<Record<string, any>>(safeVault, 'settings');
  const existing =
    current.exists &&
    current.value &&
    typeof current.value === 'object' &&
    !Array.isArray(current.value)
      ? current.value
      : {};

  const mergedAi = sanitizeAiSettings(
    {
      ...DEFAULT_AI_SETTINGS,
      ...(existing.ai && typeof existing.ai === 'object' ? existing.ai : {}),
      ...(incoming.ai && typeof incoming.ai === 'object' ? incoming.ai : {}),
    },
    DEFAULT_AI_SETTINGS
  );

  const safeVaultPath =
    typeof incoming.vaultPath === 'string' &&
    resolveSafeVaultPath(incoming.vaultPath) === incoming.vaultPath.trim()
      ? incoming.vaultPath.trim()
      : safeVault;

  const merged = {
    ...defaultSettings,
    ...existing,
    ...incoming,
    vaultPath: safeVaultPath,
    ai: mergedAi,
  };

  setKvJson(safeVault, 'settings', merged);
  return merged;
}
