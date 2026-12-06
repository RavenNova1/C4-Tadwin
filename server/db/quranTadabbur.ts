import {
  SqliteDatabaseLike,
  createVaultStatusError,
  openVaultDatabase,
  runInTransaction,
} from './connection';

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
  content: any;
}

function normalizeSurahNumber(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1 || n > 114) {
    throw createVaultStatusError('رقم السورة يجب أن يكون بين 1 و 114', 400);
  }
  return n;
}

function countQuranTadabburWords(text: string): number {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function hydrateQuranTadabburRow(row: any): QuranTadabburRecord {
  let content: any = { type: 'doc', content: [{ type: 'paragraph' }] };
  if (typeof row?.content_json === 'string' && row.content_json.trim()) {
    try {
      content = JSON.parse(row.content_json);
    } catch {
      // Keep default empty doc
    }
  }
  const plainText = typeof row?.plain_text === 'string' ? row.plain_text : '';
  const wordCount =
    typeof row?.word_count === 'number' && Number.isFinite(row.word_count)
      ? Math.max(0, Math.floor(row.word_count))
      : countQuranTadabburWords(plainText);
  const updatedAt = row?.updated_at ? String(row.updated_at) : new Date().toISOString();
  const lastEditedAt = row?.last_edited_at ? String(row.last_edited_at) : updatedAt;

  return {
    surahNumber: Number(row?.surah_number || 1),
    surahName: String(row?.surah_name || ''),
    plainText,
    content,
    wordCount,
    updatedAt,
    lastEditedAt,
    hasNotes: wordCount > 0 || plainText.trim().length > 0,
  };
}

export function listQuranTadabburSummariesFromDb(vaultPath: string): QuranTadabburSummary[] {
  const db = openVaultDatabase(vaultPath);
  const rows = db
    .prepare(
      `SELECT surah_number, surah_name, plain_text, word_count, updated_at, last_edited_at
       FROM quran_tadabbur
       ORDER BY surah_number ASC`
    )
    .all() as any[];

  return rows.map((row) => {
    const plainText = typeof row?.plain_text === 'string' ? row.plain_text : '';
    const wordCount =
      typeof row?.word_count === 'number' && Number.isFinite(row.word_count)
        ? Math.max(0, Math.floor(row.word_count))
        : countQuranTadabburWords(plainText);
    const updatedAt = row?.updated_at ? String(row.updated_at) : '';
    const lastEditedAt = row?.last_edited_at ? String(row.last_edited_at) : updatedAt;
    return {
      surahNumber: Number(row.surah_number),
      surahName: String(row.surah_name || ''),
      wordCount,
      updatedAt,
      lastEditedAt,
      hasNotes: wordCount > 0 || plainText.trim().length > 0,
    };
  });
}

export function getQuranTadabburFromDb(
  vaultPath: string,
  surahNumber: number
): QuranTadabburRecord | null {
  const num = normalizeSurahNumber(surahNumber);
  const db = openVaultDatabase(vaultPath);
  const row = db
    .prepare(
      `SELECT surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at
       FROM quran_tadabbur
       WHERE surah_number = ?`
    )
    .get(num);
  if (!row) return null;
  return hydrateQuranTadabburRow(row);
}

export function saveQuranTadabburToDb(
  vaultPath: string,
  surahNumber: number,
  input: {
    surahName?: string;
    content?: any;
    plainText?: string;
  }
): QuranTadabburRecord {
  const num = normalizeSurahNumber(surahNumber);
  const db = openVaultDatabase(vaultPath);
  const now = new Date().toISOString();

  const existing = db
    .prepare(
      `SELECT surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at
       FROM quran_tadabbur
       WHERE surah_number = ?`
    )
    .get(num) as any;

  const surahName =
    typeof input.surahName === 'string' && input.surahName.trim()
      ? input.surahName.trim().slice(0, 120)
      : existing?.surah_name || '';

  const content =
    input.content && typeof input.content === 'object'
      ? input.content
      : existing?.content_json
        ? JSON.parse(existing.content_json)
        : { type: 'doc', content: [{ type: 'paragraph' }] };

  const plainText =
    typeof input.plainText === 'string'
      ? input.plainText
      : typeof existing?.plain_text === 'string'
        ? existing.plain_text
        : '';

  const wordCount = countQuranTadabburWords(plainText);
  const contentJson = JSON.stringify(content);

  db.prepare(
    `INSERT OR REPLACE INTO quran_tadabbur
       (surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(num, surahName, plainText, contentJson, wordCount, now, now);

  return {
    surahNumber: num,
    surahName,
    plainText,
    content,
    wordCount,
    updatedAt: now,
    lastEditedAt: now,
    hasNotes: wordCount > 0 || plainText.trim().length > 0,
  };
}

export function exportAllQuranTadabburFromDb(vaultPath: string): QuranTadabburRecord[] {
  const db = openVaultDatabase(vaultPath);
  const rows = db
    .prepare(
      `SELECT surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at
       FROM quran_tadabbur
       ORDER BY surah_number ASC`
    )
    .all() as any[];
  return rows.map(hydrateQuranTadabburRow);
}

export function importQuranTadabburInOpenDb(
  db: SqliteDatabaseLike,
  items: unknown,
  mode: 'merge' | 'replace'
): number {
  if (mode === 'replace') {
    db.exec('DELETE FROM quran_tadabbur');
  }
  if (!Array.isArray(items) || items.length === 0) return 0;

  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO quran_tadabbur
       (surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  let saved = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const num = Math.floor(Number(item.surahNumber ?? item.surah_number));
    if (!Number.isFinite(num) || num < 1 || num > 114) continue;

    const surahName = String(item.surahName ?? item.surah_name ?? '').slice(0, 120);
    const plainText =
      typeof item.plainText === 'string'
        ? item.plainText
        : typeof item.plain_text === 'string'
          ? item.plain_text
          : '';
    const contentObj =
      item.content && typeof item.content === 'object'
        ? item.content
        : typeof item.content_json === 'string'
          ? (() => {
              try {
                return JSON.parse(item.content_json);
              } catch {
                return { type: 'doc', content: [{ type: 'paragraph' }] };
              }
            })()
          : { type: 'doc', content: [{ type: 'paragraph' }] };
    const wordCount =
      typeof item.wordCount === 'number' && Number.isFinite(item.wordCount)
        ? Math.max(0, Math.floor(item.wordCount))
        : countQuranTadabburWords(plainText);
    const updatedAt = String(item.updatedAt ?? item.updated_at ?? now);
    const lastEditedAt = String(item.lastEditedAt ?? item.last_edited_at ?? updatedAt);

    stmt.run(
      num,
      surahName,
      plainText,
      JSON.stringify(contentObj),
      wordCount,
      updatedAt,
      lastEditedAt
    );
    saved++;
  }
  return saved;
}

export function importQuranTadabburToDb(
  vaultPath: string,
  items: unknown,
  mode: 'merge' | 'replace'
): number {
  const db = openVaultDatabase(vaultPath);
  return runInTransaction(db, () => importQuranTadabburInOpenDb(db, items, mode));
}
