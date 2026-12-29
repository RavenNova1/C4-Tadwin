use crate::error::{ApiResult, AppError};
use crate::state::now_iso;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const ALJAMI_DB_FILENAME: &str = "aljami.db";
pub const PORTABLE_FLAG_FILENAME: &str = "portable.flag";
pub const VAULT_POINTER_FILENAME: &str = ".aljami-active-vault-path";

pub fn windows_unified_vault_path() -> PathBuf {
    if cfg!(windows) {
        let home_desk = dirs::home_dir().map(|h| h.join("Desktop").join("AlJami_Vault"));
        let real_desk = dirs::desktop_dir().map(|d| d.join("AlJami_Vault"));
        if let Some(ref hd) = home_desk {
            if let Some(ref rd) = real_desk {
                if rd != hd && rd.exists() && !hd.exists() {
                    return rd.clone();
                }
            }
            return hd.clone();
        }
        if let Some(rd) = real_desk {
            return rd;
        }
    }
    std::env::temp_dir().join("AlJami_Vault")
}

pub fn get_default_vault_path() -> PathBuf {
    windows_unified_vault_path()
}

pub fn is_windows_drive_path(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

pub fn normalize_win_path(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            if !rest.starts_with("UNC\\") {
                return PathBuf::from(rest);
            }
        }
    }
    p
}

pub fn resolve_safe_vault_path(requested: Option<&str>) -> PathBuf {
    let fallback = get_default_vault_path();
    let Some(raw) = requested else {
        return fallback;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return fallback;
    }
    if !cfg!(windows) && is_windows_drive_path(trimmed) {
        return fallback;
    }
    let clean_trimmed = if cfg!(windows) {
        trimmed.strip_prefix(r"\\?\").filter(|r| !r.starts_with("UNC\\")).unwrap_or(trimmed)
    } else {
        trimmed
    };
    let candidate = Path::new(clean_trimmed);
    let is_abs = candidate.is_absolute() || (cfg!(windows) && is_windows_drive_path(clean_trimmed));
    if !is_abs {
        return fallback;
    }
    PathBuf::from(clean_trimmed)
}

pub fn read_persisted_vault_path_pointer() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    let pointer_path = home.join(VAULT_POINTER_FILENAME);
    if !pointer_path.exists() {
        return None;
    }
    let raw = fs::read_to_string(pointer_path).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let safe = resolve_safe_vault_path(Some(trimmed));
    if safe.to_string_lossy() == trimmed {
        Some(safe)
    } else {
        None
    }
}

pub fn write_persisted_vault_path_pointer(vault_path: &Path) {
    let Some(home) = dirs::home_dir() else {
        return;
    };
    let raw = vault_path.to_string_lossy();
    let trimmed = raw.trim();
    let safe = resolve_safe_vault_path(Some(trimmed));
    if safe.to_string_lossy() != trimmed {
        return;
    }
    let _ = fs::write(home.join(VAULT_POINTER_FILENAME), trimmed);
}

pub fn is_cargo_build_dir(dir: &Path) -> bool {
    let comps: Vec<String> = dir
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase())
        .collect();
    for i in 0..comps.len() {
        if comps[i] == "target" {
            let next = comps.get(i + 1).map(String::as_str);
            let next2 = comps.get(i + 2).map(String::as_str);
            if matches!(next, Some("debug" | "release"))
                || matches!(next2, Some("debug" | "release" | "deps" | "examples"))
            {
                return true;
            }
        }
    }
    false
}

pub fn is_system_install_dir(dir: &Path) -> bool {
    let norm = dir
        .to_string_lossy()
        .replace('\\', "/")
        .to_ascii_lowercase();
    if cfg!(windows) {
        if norm.contains("/windows/")
            || norm.ends_with("/windows")
            || norm.contains("/program files/")
            || norm.ends_with("/program files")
            || norm.contains("/program files (x86)/")
            || norm.ends_with("/program files (x86)")
            || norm.contains("/appdata/local/programs/")
        {
            return true;
        }
    }
    norm.contains(".app/contents/macos")
        || norm.starts_with("/usr/")
        || norm.starts_with("/bin/")
        || norm.starts_with("/sbin/")
        || norm.starts_with("/opt/")
        || norm.starts_with("/system/")
}

pub fn is_dir_writable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let probe_name = format!(".aljami-write-probe-{}", std::process::id());
    let probe = dir.join(probe_name);
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub fn detect_standalone_exe_vault_dir_from(exe_dir: Option<&Path>) -> Option<PathBuf> {
    let dir = exe_dir?;
    let resolved = normalize_win_path(fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf()));
    if is_cargo_build_dir(&resolved) || is_system_install_dir(&resolved) {
        return None;
    }
    if !is_dir_writable(&resolved) {
        return None;
    }
    Some(resolved)
}

pub fn detect_portable_vault_root() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.to_path_buf());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }

    let mut seen = HashSet::new();
    for cand in candidates {
        let resolved = normalize_win_path(fs::canonicalize(&cand).unwrap_or(cand));
        if !seen.insert(resolved.clone()) {
            continue;
        }
        if resolved.join(ALJAMI_DB_FILENAME).exists() || resolved.join(PORTABLE_FLAG_FILENAME).exists()
        {
            return Some(resolved);
        }
    }
    None
}

pub fn resolve_vault_path_with(
    env_vault: Option<&str>,
    portable_marker_root: Option<PathBuf>,
    persisted_pointer: Option<PathBuf>,
    standalone_exe_dir: Option<PathBuf>,
) -> (PathBuf, &'static str) {
    if let Some(env_val) = env_vault {
        let trimmed = env_val.trim();
        if !trimmed.is_empty() {
            let safe = resolve_safe_vault_path(Some(trimmed));
            if safe.to_string_lossy() == trimmed {
                return (safe, "env");
            }
        }
    }
    if let Some(portable) = portable_marker_root {
        return (portable, "portable");
    }
    if let Some(pointer) = persisted_pointer {
        return (pointer, "persisted");
    }
    if let Some(exe_dir) = standalone_exe_dir {
        return (exe_dir, "exe_dir");
    }
    (get_default_vault_path(), "default")
}

pub fn resolve_initial_vault_path() -> (PathBuf, &'static str) {
    let env_val = std::env::var("VAULT_PATH").ok();
    let exe_parent = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));
    resolve_vault_path_with(
        env_val.as_deref(),
        detect_portable_vault_root(),
        read_persisted_vault_path_pointer(),
        detect_standalone_exe_vault_dir_from(exe_parent.as_deref()),
    )
}

pub fn ensure_vault_subdirs(vault_path: &Path) -> ApiResult<PathBuf> {
    let target = resolve_safe_vault_path(Some(&vault_path.to_string_lossy()));
    if target.join("Attachments").is_dir() {
        return Ok(target);
    }
    fs::create_dir_all(&target)?;
    fs::create_dir_all(target.join("Attachments"))?;
    Ok(target)
}

pub fn initialize_schema(db: &Connection) -> ApiResult<()> {
    let existing_objects: i64 = db
        .query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))
        .unwrap_or(0);
    if existing_objects == 0 {
        let _ = db.execute_batch("PRAGMA auto_vacuum = INCREMENTAL;");
    }
    db.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
        PRAGMA cache_size = -8000;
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
          id UNINDEXED,
          title,
          plain_text,
          tags_text,
          content='',
          contentless_delete=1,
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
        ",
    )?;

    let mut stmt = db.prepare("PRAGMA table_info(masail)")?;
    let cols: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(|r| r.ok())
        .collect();
    if !cols.iter().any(|c| c == "extra_json") {
        db.execute("ALTER TABLE masail ADD COLUMN extra_json TEXT", [])?;
    }
    if !cols.iter().any(|c| c == "summary_json") {
        db.execute("ALTER TABLE masail ADD COLUMN summary_json TEXT", [])?;
    }

    let mut snap_stmt = db.prepare("PRAGMA table_info(snapshots)")?;
    let snap_cols: Vec<String> = snap_stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(|r| r.ok())
        .collect();
    if !snap_cols.iter().any(|c| c == "pinned") {
        db.execute("ALTER TABLE snapshots ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0", [])?;
    }
    if !snap_cols.iter().any(|c| c == "base_filename") {
        db.execute("ALTER TABLE snapshots ADD COLUMN base_filename TEXT", [])?;
    }
    if !snap_cols.iter().any(|c| c == "content_hash") {
        db.execute("ALTER TABLE snapshots ADD COLUMN content_hash TEXT", [])?;
    }
    if !snap_cols.iter().any(|c| c == "stored_size") {
        db.execute("ALTER TABLE snapshots ADD COLUMN stored_size INTEGER NOT NULL DEFAULT 0", [])?;
    }
    Ok(())
}

/// Strict WAL checkpoint that fails if `busy != 0` so uncheckpointed WAL pages are never dropped.
pub fn checkpoint_wal_strict(conn: &Connection) -> ApiResult<()> {
    let (busy, _log, _checkpointed): (i64, i64, i64) = conn.query_row(
        "PRAGMA wal_checkpoint(TRUNCATE)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if busy != 0 {
        return Err(AppError::internal(
            "تعذر تصفية سجل WAL لوجود قارئ أو معاملة نشطة على قاعدة البيانات",
        ));
    }
    Ok(())
}

/// Parses an ISO-8601 timestamp (`YYYY-MM-DD[THH:MM[:SS[.fff]]][Z|±HH:MM]`) into Unix epoch milliseconds.
pub fn parse_iso_to_epoch_ms(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let bytes = s.as_bytes();
    let parse_u = |a: usize, b: usize| -> Option<i64> {
        std::str::from_utf8(bytes.get(a..b)?).ok()?.parse::<i64>().ok()
    };
    let year = parse_u(0, 4)?;
    if bytes.get(4) != Some(&b'-') {
        return None;
    }
    let month = parse_u(5, 7)?;
    if !(1..=12).contains(&month) || bytes.get(7) != Some(&b'-') {
        return None;
    }
    let day = parse_u(8, 10)?;
    if !(1..=31).contains(&day) {
        return None;
    }
    let (mut hour, mut min, mut sec, mut ms, mut offset_sec) = (0i64, 0i64, 0i64, 0i64, 0i64);
    if s.len() > 10 && matches!(bytes[10], b'T' | b't' | b' ') {
        hour = parse_u(11, 13)?;
        if bytes.get(13) == Some(&b':') {
            min = parse_u(14, 16)?;
            let mut idx = 16usize;
            if bytes.get(idx) == Some(&b':') {
                sec = parse_u(idx + 1, idx + 3)?;
                idx += 3;
            }
            if bytes.get(idx) == Some(&b'.') {
                idx += 1;
                let frac_start = idx;
                while idx < bytes.len() && bytes[idx].is_ascii_digit() {
                    idx += 1;
                }
                let digits = &s[frac_start..idx];
                if !digits.is_empty() {
                    let take = digits.len().min(3);
                    let mut val: i64 = digits[..take].parse().ok()?;
                    for _ in take..3 {
                        val *= 10;
                    }
                    ms = val;
                }
            }
            if idx < bytes.len() {
                match bytes[idx] {
                    b'Z' | b'z' => {}
                    b'+' | b'-' => {
                        let sign = if bytes[idx] == b'+' { 1 } else { -1 };
                        let oh = parse_u(idx + 1, idx + 3)?;
                        let om = if bytes.get(idx + 3) == Some(&b':') {
                            parse_u(idx + 4, idx + 6)?
                        } else if idx + 5 <= bytes.len() {
                            parse_u(idx + 3, idx + 5)?
                        } else {
                            0
                        };
                        offset_sec = sign * (oh * 3600 + om * 60);
                    }
                    _ => {}
                }
            }
        }
    }
    // Howard Hinnant's days_from_civil (exact over proleptic Gregorian calendar).
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = month;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + hour * 3600 + min * 60 + sec - offset_sec;
    Some(secs.saturating_mul(1000).saturating_add(ms))
}

/// Compares two ISO timestamps accurately across timezone offsets and fractional precision.
pub fn compare_timestamps(a: &str, b: &str) -> std::cmp::Ordering {
    match (parse_iso_to_epoch_ms(a), parse_iso_to_epoch_ms(b)) {
        (Some(ea), Some(eb)) => ea.cmp(&eb),
        _ => a.cmp(b),
    }
}

/// Atomically replaces a vault's `aljami.db` while holding `db_conns` mutex so no concurrent handler reopens it mid-copy.
pub fn replace_vault_database(
    conns: &Mutex<HashMap<PathBuf, Connection>>,
    vault_path: &Path,
    src_db_path: &Path,
) -> ApiResult<()> {
    let safe = resolve_safe_vault_path(Some(&vault_path.to_string_lossy()));
    let canonical = fs::canonicalize(&safe).unwrap_or_else(|_| safe.clone());

    let mut guard = conns
        .lock()
        .map_err(|_| AppError::internal("SQLite connection mutex poisoned"))?;

    if let Some(conn) = guard.remove(&canonical) {
        let cp_res = checkpoint_wal_strict(&conn);
        if let Err(e) = cp_res {
            guard.insert(canonical, conn);
            return Err(e);
        }
        drop(conn);
    }
    fs::create_dir_all(&canonical)?;
    fs::create_dir_all(canonical.join("Attachments"))?;
    let live_db = canonical.join(ALJAMI_DB_FILENAME);
    let wal_file = canonical.join(format!("{ALJAMI_DB_FILENAME}-wal"));
    let shm_file = canonical.join(format!("{ALJAMI_DB_FILENAME}-shm"));
    let tmp_swap = canonical.join(format!(
        ".tmp_swap_{}_{}.db",
        std::process::id(),
        crate::state::random_u32()
    ));
    let copy_res = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut src_f = fs::File::open(src_db_path)?;
        let mut dst_f = fs::File::create(&tmp_swap)?;
        std::io::copy(&mut src_f, &mut dst_f)?;
        dst_f.flush()?;
        dst_f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = copy_res {
        let _ = fs::remove_file(&tmp_swap);
        return Err(e.into());
    }
    // Never delete live -wal/-shm BEFORE the replacement DB is atomically in place!
    if fs::rename(&tmp_swap, &live_db).is_err() {
        let suffix = format!("{}_{}", std::process::id(), crate::state::random_u32());
        let bak_db = canonical.join(format!(".tmp_old_{suffix}.db"));
        let bak_wal = canonical.join(format!(".tmp_old_{suffix}.db-wal"));
        let bak_shm = canonical.join(format!(".tmp_old_{suffix}.db-shm"));
        let moved_old = if live_db.exists() {
            fs::rename(&live_db, &bak_db).is_ok()
        } else {
            false
        };
        let moved_wal = if wal_file.exists() {
            fs::rename(&wal_file, &bak_wal).is_ok()
        } else {
            false
        };
        let moved_shm = if shm_file.exists() {
            fs::rename(&shm_file, &bak_shm).is_ok()
        } else {
            false
        };
        if let Err(e) = fs::rename(&tmp_swap, &live_db) {
            if moved_old {
                let _ = fs::rename(&bak_db, &live_db);
            }
            if moved_wal {
                let _ = fs::rename(&bak_wal, &wal_file);
            }
            if moved_shm {
                let _ = fs::rename(&bak_shm, &shm_file);
            }
            let _ = fs::remove_file(&tmp_swap);
            return Err(e.into());
        }
        if moved_old {
            let _ = fs::remove_file(&bak_db);
        }
        if moved_wal {
            let _ = fs::remove_file(&bak_wal);
        }
        if moved_shm {
            let _ = fs::remove_file(&bak_shm);
        }
    } else {
        let _ = fs::remove_file(&wal_file);
        let _ = fs::remove_file(&shm_file);
    }
    Ok(())
}

pub fn with_open_vault_db<F, R>(
    conns: &Mutex<HashMap<PathBuf, Connection>>,
    vault_path: &Path,
    f: F,
) -> ApiResult<R>
where
    F: FnOnce(&mut Connection) -> ApiResult<R>,
{
    let safe = resolve_safe_vault_path(Some(&vault_path.to_string_lossy()));
    let canonical = fs::canonicalize(&safe).unwrap_or_else(|_| safe.clone());

    let mut guard = conns
        .lock()
        .map_err(|_| AppError::internal("SQLite connection mutex poisoned"))?;

    if !guard.contains_key(&canonical) {
        fs::create_dir_all(&canonical)?;
        fs::create_dir_all(canonical.join("Attachments"))?;
        let db_path = canonical.join(ALJAMI_DB_FILENAME);
        let mut conn = Connection::open(&db_path)?;
        initialize_schema(&conn)?;
        ensure_fts_v2_migrated(&mut conn)?;
        // One-time transparent compression (Zstd-11 + TipTap dictionary + plain_text + FTS5 optimize) and free-page reclamation
        let compact_v4_migrated = get_kv_in_db(&conn, "meta_compact_v4")?.is_some();
        if !compact_v4_migrated {
            let compressed_ok = crate::db::compression::compress_existing_rows_in_db(&mut conn, false).is_ok();
            let _ = conn.execute_batch("INSERT INTO masail_fts(masail_fts) VALUES('optimize');");
            let current_auto_vacuum: i64 = conn
                .query_row("PRAGMA auto_vacuum", [], |r| r.get(0))
                .unwrap_or(0);
            if current_auto_vacuum != 2 {
                let _ = conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL;");
            }
            if compressed_ok {
                if get_kv_in_db(&conn, "meta_zstd_v2")?.is_none() {
                    let _ = set_kv_in_db(
                        &conn,
                        "meta_zstd_v2",
                        &json!({ "migratedAt": now_iso(), "algorithm": "zstd" }),
                    );
                }
                let _ = set_kv_in_db(
                    &conn,
                    "meta_compact_v4",
                    &json!({
                        "migratedAt": now_iso(),
                        "algorithm": "zstd-dict",
                        "level": 11,
                        "minBytes": 128,
                        "autoVacuum": "incremental"
                    }),
                );
            }
            let _ = conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
        }
        guard.insert(canonical.clone(), conn);
    }

    let conn = guard
        .get_mut(&canonical)
        .ok_or_else(|| AppError::internal("Failed to retrieve database handle"))?;
    f(conn)
}

pub fn ensure_fts_v2_migrated(conn: &mut Connection) -> ApiResult<bool> {
    let fts_sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'masail_fts'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let needs_schema_upgrade = match &fts_sql {
        Some(sql) => !sql.contains("content=''") && !sql.contains("content=\"\""),
        None => true,
    };
    let flag_missing = get_kv_in_db(conn, "meta_fts_v2")?.is_none()
        || get_kv_in_db(conn, "meta_fts_v3_rich")?.is_none();
    if !needs_schema_upgrade && !flag_missing {
        return Ok(false);
    }

    let tx = conn.transaction()?;
    if needs_schema_upgrade {
        tx.execute_batch(
            "DROP TABLE IF EXISTS masail_fts;
             CREATE VIRTUAL TABLE masail_fts USING fts5(
               id UNINDEXED,
               title,
               plain_text,
               tags_text,
               content='',
               contentless_delete=1,
               tokenize = 'unicode61'
             );",
        )?;
    }
    crate::db::masail::rebuild_fts_index(&tx)?;
    set_kv_in_db(
        &tx,
        "meta_fts_v2",
        &json!({ "migratedAt": now_iso(), "mode": "contentless_arabic_norm" }),
    )?;
    set_kv_in_db(
        &tx,
        "meta_fts_v3_rich",
        &json!({ "migratedAt": now_iso(), "mode": "rich_nodes_and_footnotes" }),
    )?;
    tx.commit()?;
    Ok(true)
}

pub fn trim_open_db(db: &Connection) -> bool {
    let ok1 = db.execute_batch("PRAGMA wal_checkpoint(PASSIVE);").is_ok();
    let freelist_count: i64 = db
        .query_row("PRAGMA freelist_count", [], |r| r.get(0))
        .unwrap_or(0);
    if freelist_count >= 8 {
        let _ = db.execute_batch("PRAGMA incremental_vacuum(64);");
    }
    let _ = db.execute_batch("PRAGMA shrink_memory;");
    let _ = db.execute_batch("PRAGMA optimize;");
    ok1
}

pub fn trim_all_vault_databases(conns: &Mutex<HashMap<PathBuf, Connection>>) -> usize {
    let Ok(guard) = conns.lock() else {
        return 0;
    };
    let mut trimmed = 0;
    for db in guard.values() {
        if trim_open_db(db) {
            trimmed += 1;
        }
    }
    trimmed
}

pub fn close_vault_database(conns: &Mutex<HashMap<PathBuf, Connection>>, vault_path: &Path) {
    let safe = resolve_safe_vault_path(Some(&vault_path.to_string_lossy()));
    let canonical = fs::canonicalize(&safe).unwrap_or(safe);
    if let Ok(mut guard) = conns.lock() {
        if let Some(db) = guard.remove(&canonical) {
            let _ = db.execute_batch("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);");
            let _ = db.close();
        }
    }
}

pub fn close_all_vault_databases(conns: &Mutex<HashMap<PathBuf, Connection>>) {
    if let Ok(mut guard) = conns.lock() {
        for (_, db) in guard.drain() {
            let _ = db.execute_batch("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);");
            let _ = db.close();
        }
    }
}

pub fn set_kv_in_db(db: &Connection, key: &str, value: &Value) -> ApiResult<()> {
    let now = now_iso();
    let json_str = serde_json::to_string(value).unwrap_or_else(|_| "null".to_string());
    let stored_val = if key.starts_with("meta_") {
        rusqlite::types::Value::Text(json_str)
    } else if matches!(key, "misc_data" | "misc_drawings" | "tilawa_data") {
        crate::db::compression::compress_str_to_sqlite_val_level(&json_str, 15)
    } else {
        crate::db::compression::compress_str_to_sqlite_val(&json_str)
    };
    db.execute(
        "INSERT INTO kv_store (key, value_json, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at",
        params![key, stored_val, now],
    )?;
    Ok(())
}

pub fn get_kv_in_db(db: &Connection, key: &str) -> ApiResult<Option<Value>> {
    let raw: Option<String> = db
        .query_row("SELECT value_json FROM kv_store WHERE key = ?1", params![key], |row| {
            crate::db::compression::decode_col(row, 0)
        })
        .optional()?
        .flatten();
    match raw {
        Some(s) => Ok(Some(serde_json::from_str(&s).unwrap_or(Value::Null))),
        None => Ok(None),
    }
}

/// Strict variant used during backup imports so corrupt JSON in `kv_store` fails instead of becoming `Null`.
pub fn get_kv_strict_in_db(db: &Connection, key: &str) -> ApiResult<Option<Value>> {
    let raw: Option<String> = db
        .query_row("SELECT value_json FROM kv_store WHERE key = ?1", params![key], |row| {
            crate::db::compression::decode_col(row, 0)
        })
        .optional()?
        .flatten();
    match raw {
        Some(s) => {
            let parsed = serde_json::from_str::<Value>(&s)
                .map_err(|e| AppError::bad_request(format!("بيانات الإعداد/المفتاح ({key}) تالفة داخل قاعدة البيانات: {e}")))?;
            Ok(Some(parsed))
        }
        None => Ok(None),
    }
}

pub fn default_ai_settings_json() -> Value {
    json!({
        "enabled": false,
        "provider": "lmstudio",
        "endpoint": "http://localhost:1234/v1",
        "apiKey": "",
        "selectedModel": "",
        "availableModels": [],
        "temperature": 0.3,
        "maxTokens": 2048,
        "systemPrompt": default_ai_system_prompt(),
        "enableShamelaMcp": true,
        "shamelaMcpEndpoint": "http://localhost:3100"
    })
}

pub fn default_ai_system_prompt() -> &'static str {
    r#"أنت «المساعد العلمي والباحث الذكي» المدمج داخل تطبيق «جامع المسائل وحافظ الصحابة».
مهمتك مساعدة طالب العلم والباحث الشرعي بأمانة علمية دقيقة، ومنهجية تحقيق رصينة، ولغة عربية فصيحة واضحة.

القواعد العلمية الصارمة:
1. التزم بالأمانة العلمية: لا تخترع أسانيد أو أرقام صفحات أو نصوصاً غير متيقنة؛ وإذا لم يتوفر النص الموثق فنبّه الباحث بوضوح.
2. ميّز بين موضع الاتفاق وموضع النزاع، واذكر المذاهب والأدلة بإنصاف وترتيب منهجي.
3. عند الحاجة لتنسيق مخرجات جاهزة للإدراج المباشر في محرر المسألة، استخدم وسوم المحرر الأصلية التالية حرفياً:
   - قائمة مطوية (/toggle):
     <details data-type="toggle"><summary>عنوان القائمة المطوية</summary><div class="toggle-content"><p>المحتوى الداخلي...</p></div></details>
   - نقل موثّق بالمصدر (/quote):
     <div data-type="scholarly-quote" data-source="اسم الكتاب والمؤلف والجزء والصفحة"><div class="scholarly-quote-content"><p>نص النقل المحقق...</p></div></div>
   - فائدة نفيسة (/benefit):
     <div data-type="callout" data-callout-type="benefit"><div class="callout-content"><p>نص الفائدة...</p></div></div>
   - تنبيه محقق (/alert):
     <div data-type="callout" data-callout-type="alert"><div class="callout-content"><p>نص التنبيه أو الاعتراض...</p></div></div>
   - نقل وتحقيق الأئمة (/narration):
     <div data-type="callout" data-callout-type="quote"><div class="callout-content"><p>نص النقل والتحقيق...</p></div></div>
   - حاشية علمية (/footnote):
     <span data-type="scholarly-footnote" data-id="fn_1" data-note="نص الحاشية والتوثيق">[1]</span>
   - فاصل مباحث: <hr data-type="scholarly-divider">
   - العناوين: <h2> و<h3> والفقرات <p>."#
}

pub fn sanitize_ai_settings_json(incoming: Option<&Value>, defaults: Option<&Value>) -> Value {
    let base = defaults
        .cloned()
        .unwrap_or_else(default_ai_settings_json);
    let src = incoming.and_then(|v| v.as_object());
    let def_obj = base.as_object();

    let provider = src
        .and_then(|o| o.get("provider"))
        .and_then(|v| v.as_str())
        .filter(|p| matches!(*p, "lmstudio" | "ollama" | "custom_openai" | "gemini"))
        .or_else(|| def_obj.and_then(|o| o.get("provider")).and_then(|v| v.as_str()))
        .unwrap_or("lmstudio");

    let default_endpoint = match provider {
        "ollama" => "http://localhost:11434/v1",
        "custom_openai" => "http://localhost:8000/v1",
        "gemini" => "https://generativelanguage.googleapis.com/v1beta/openai",
        _ => "http://localhost:1234/v1",
    };

    let endpoint = src
        .and_then(|o| o.get("endpoint"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            def_obj
                .and_then(|o| o.get("endpoint"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or(default_endpoint)
        .trim_end_matches('/')
        .to_string();

    let temperature = src
        .and_then(|o| o.get("temperature"))
        .and_then(|v| v.as_f64())
        .filter(|t| t.is_finite())
        .map(|t| (t.clamp(0.0, 1.5) * 100.0).round() / 100.0)
        .or_else(|| def_obj.and_then(|o| o.get("temperature")).and_then(|v| v.as_f64()))
        .unwrap_or(0.3);

    let max_tokens = src
        .and_then(|o| o.get("maxTokens"))
        .and_then(|v| v.as_f64())
        .filter(|t| t.is_finite())
        .map(|t| (t.round() as i64).clamp(128, 32768))
        .or_else(|| def_obj.and_then(|o| o.get("maxTokens")).and_then(|v| v.as_i64()))
        .unwrap_or(2048);

    let available_models: Vec<String> = src
        .and_then(|o| o.get("availableModels"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            let mut seen = HashSet::new();
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty() && seen.insert(s.clone()))
                .collect()
        })
        .unwrap_or_else(|| {
            def_obj
                .and_then(|o| o.get("availableModels"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default()
        });

    let enabled = src
        .and_then(|o| o.get("enabled"))
        .and_then(|v| v.as_bool())
        .or_else(|| def_obj.and_then(|o| o.get("enabled")).and_then(|v| v.as_bool()))
        .unwrap_or(false);

    let api_key = src
        .and_then(|o| o.get("apiKey"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .or_else(|| {
            def_obj
                .and_then(|o| o.get("apiKey"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_default();

    let selected_model = src
        .and_then(|o| o.get("selectedModel"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .or_else(|| {
            def_obj
                .and_then(|o| o.get("selectedModel"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_default();

    let system_prompt = src
        .and_then(|o| o.get("systemPrompt"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            def_obj
                .and_then(|o| o.get("systemPrompt"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| default_ai_system_prompt().to_string());

    let enable_shamela = src
        .and_then(|o| o.get("enableShamelaMcp"))
        .and_then(|v| v.as_bool())
        .or_else(|| {
            def_obj
                .and_then(|o| o.get("enableShamelaMcp"))
                .and_then(|v| v.as_bool())
        })
        .unwrap_or(true);

    let shamela_endpoint = src
        .and_then(|o| o.get("shamelaMcpEndpoint"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            def_obj
                .and_then(|o| o.get("shamelaMcpEndpoint"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| "http://localhost:3100".to_string());

    json!({
        "enabled": enabled,
        "provider": provider,
        "endpoint": endpoint,
        "apiKey": api_key,
        "selectedModel": selected_model,
        "availableModels": available_models,
        "temperature": temperature,
        "maxTokens": max_tokens,
        "systemPrompt": system_prompt,
        "enableShamelaMcp": enable_shamela,
        "shamelaMcpEndpoint": shamela_endpoint,
    })
}

pub fn default_settings_json(vault_path: &Path) -> Value {
    json!({
        "theme": "light",
        "fontFamily": "Amiri",
        "fontSize": 20,
        "lineHeight": 1.8,
        "readingWidth": "wide",
        "uiDensity": "comfortable",
        "autoSaveDelay": 1000,
        "vaultPath": vault_path.to_string_lossy(),
        "lowRamMode": false,
        "defaultMediaSpeed": 1,
        "mediaSkipSeconds": 5,
        "mediaDefaultLoop": false,
        "defaultVideoWidth": "full",
        "defaultImageWidth": "full",
        "defaultPdfOpenMode": "in-app",
        "showMediaSourceBar": true,
        "autoExpandMediaAdvancedTray": false,
        "enableFootnoteHoverPreview": true,
        "showWordCount": true,
        "showReadingTimeEstimate": false,
        "showLineMoveArrows": true,
        "enableSpellcheck": false,
        "defaultReadingViewMode": "document",
        "newToggleDefaultOpen": true,
        "confirmBeforeDelete": true,
        "showGraphTab": true,
        "showHadithTab": true,
        "showQuranTab": true,
        "showSahabahTab": true,
        "showBookmarksTab": true,
        "showHeaderBackupButtons": true,
        "showHeaderSpotlightButton": true,
        "showVibeVaultTab": true,
        "mainTabOrder": ["jami3", "hadith", "quran", "sahabah", "bookmarks", "vibevault"],
        "exportIncludeToc": true,
        "exportIncludeFootnotes": true,
        "ai": default_ai_settings_json()
    })
}

pub fn merge_settings_in_db(
    db: &Connection,
    vault_path: &Path,
    incoming: Option<&Value>,
    replace: bool,
) -> ApiResult<(bool, Value)> {
    merge_settings_in_db_impl(db, vault_path, incoming, replace, false)
}

/// Variant for backup/archive imports in Merge mode: never overwrites local `vaultPath`
/// or wipes existing non-empty AI credentials/endpoint/model with blank incoming values.
pub fn merge_import_settings_in_db(
    db: &Connection,
    vault_path: &Path,
    incoming: Option<&Value>,
    replace: bool,
) -> ApiResult<(bool, Value)> {
    merge_settings_in_db_impl(db, vault_path, incoming, replace, !replace)
}

fn merge_settings_in_db_impl(
    db: &Connection,
    vault_path: &Path,
    incoming: Option<&Value>,
    replace: bool,
    protect_local_machine_fields: bool,
) -> ApiResult<(bool, Value)> {
    let safe_vault = resolve_safe_vault_path(Some(&vault_path.to_string_lossy()));
    let existing = get_kv_in_db(db, "settings")?;
    let exists = existing.is_some();

    let mut out = default_settings_json(&safe_vault);
    if !replace {
        if let Some(Value::Object(ex_map)) = &existing {
            if let Some(out_map) = out.as_object_mut() {
                for (k, v) in ex_map {
                    out_map.insert(k.clone(), v.clone());
                }
            }
        }
    }

    if let Some(Value::Object(inc_map)) = incoming {
        if let Some(out_map) = out.as_object_mut() {
            for (k, v) in inc_map {
                if k != "ai" && !(protect_local_machine_fields && k == "vaultPath") {
                    out_map.insert(k.clone(), v.clone());
                }
            }
        }
    }

    let safe_vault_str = if protect_local_machine_fields {
        existing
            .as_ref()
            .and_then(|v| v.get("vaultPath"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| resolve_safe_vault_path(Some(s)).to_string_lossy() == *s)
            .map(|s| s.to_string())
            .unwrap_or_else(|| safe_vault.to_string_lossy().to_string())
    } else {
        incoming
            .and_then(|v| v.get("vaultPath"))
            .and_then(|v| v.as_str())
            .or_else(|| {
                if !replace {
                    existing.as_ref().and_then(|v| v.get("vaultPath")).and_then(|v| v.as_str())
                } else {
                    None
                }
            })
            .map(|s| s.trim())
            .filter(|s| resolve_safe_vault_path(Some(s)).to_string_lossy() == *s)
            .map(|s| s.to_string())
            .unwrap_or_else(|| safe_vault.to_string_lossy().to_string())
    };

    let ex_ai = if replace {
        None
    } else {
        existing.as_ref().and_then(|v| v.get("ai"))
    };
    let merged_ex_ai = sanitize_ai_settings_json(ex_ai, None);
    let inc_ai_owned: Option<Value> = if protect_local_machine_fields {
        incoming.and_then(|v| v.get("ai")).and_then(|v| v.as_object()).map(|inc_obj| {
            let mut filtered = inc_obj.clone();
            for key in ["apiKey", "endpoint", "selectedModel", "systemPrompt"] {
                let inc_empty = filtered
                    .get(key)
                    .and_then(|x| x.as_str())
                    .map(|s| s.trim().is_empty())
                    .unwrap_or(true);
                let ex_non_empty = merged_ex_ai
                    .get(key)
                    .and_then(|x| x.as_str())
                    .is_some_and(|s| !s.trim().is_empty());
                if inc_empty && ex_non_empty {
                    filtered.remove(key);
                }
            }
            if let Some(ex_key) = merged_ex_ai.get("apiKey").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()) {
                // In merge import, never replace an existing configured API key (or its matching provider/endpoint) with an imported one.
                filtered.insert("apiKey".to_string(), Value::String(ex_key.to_string()));
                if let Some(ex_prov) = merged_ex_ai.get("provider") {
                    filtered.insert("provider".to_string(), ex_prov.clone());
                }
                if let Some(ex_ep) = merged_ex_ai.get("endpoint").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()) {
                    filtered.insert("endpoint".to_string(), Value::String(ex_ep.to_string()));
                }
            }
            // Never disable an already-enabled local AI config or wipe non-empty availableModels on merge import.
            if merged_ex_ai.get("enabled").and_then(|v| v.as_bool()) == Some(true)
                && filtered.get("enabled").and_then(|v| v.as_bool()) == Some(false)
            {
                filtered.remove("enabled");
            }
            let ex_models_non_empty = merged_ex_ai
                .get("availableModels")
                .and_then(|v| v.as_array())
                .is_some_and(|a| !a.is_empty());
            let inc_models_empty = filtered
                .get("availableModels")
                .and_then(|v| v.as_array())
                .is_some_and(|a| a.is_empty());
            if ex_models_non_empty && inc_models_empty {
                filtered.remove("availableModels");
            }
            Value::Object(filtered)
        })
    } else {
        incoming.and_then(|v| v.get("ai")).cloned()
    };
    let final_ai = sanitize_ai_settings_json(inc_ai_owned.as_ref(), Some(&merged_ex_ai));

    if let Some(out_map) = out.as_object_mut() {
        out_map.insert("vaultPath".to_string(), Value::String(safe_vault_str));
        out_map.insert("ai".to_string(), final_ai);
    }

    Ok((exists, out))
}

#[cfg(test)]
mod tests {
    use super::{
        detect_standalone_exe_vault_dir_from, is_cargo_build_dir, is_system_install_dir,
        resolve_vault_path_with,
    };
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn standalone_exe_dir_filters_build_and_system_dirs_and_prefers_writable_app_dir() {
        assert!(is_cargo_build_dir(PathBuf::from(r"C:\repo\src-tauri\target\release").as_path()));
        assert!(is_cargo_build_dir(PathBuf::from(r"C:\repo\src-tauri\target\debug\deps").as_path()));
        assert!(is_cargo_build_dir(
            PathBuf::from(r"C:\repo\src-tauri\target\x86_64-pc-windows-msvc\release").as_path()
        ));
        assert!(!is_cargo_build_dir(PathBuf::from(r"C:\Users\Ali\Desktop\JamiApp").as_path()));

        if cfg!(windows) {
            assert!(is_system_install_dir(PathBuf::from(r"C:\Program Files\AlJami").as_path()));
            assert!(is_system_install_dir(
                PathBuf::from(r"C:\Users\Ali\AppData\Local\Programs\AlJami").as_path()
            ));
            assert!(!is_system_install_dir(
                PathBuf::from(r"C:\Users\Ali\Downloads\AlJami").as_path()
            ));
        }

        let unique = format!(
            "aljami_conn_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let tmp_dir = std::env::temp_dir().join(unique);
        fs::create_dir_all(&tmp_dir).unwrap();

        let standalone = detect_standalone_exe_vault_dir_from(Some(&tmp_dir));
        assert!(standalone.is_some());

        let (resolved, source) = resolve_vault_path_with(None, None, None, standalone.clone());
        assert_eq!(source, "exe_dir");
        assert_eq!(resolved, standalone.unwrap());

        let (override_env, env_src) =
            resolve_vault_path_with(Some(tmp_dir.to_string_lossy().as_ref()), None, None, Some(tmp_dir.clone()));
        assert_eq!(env_src, "env");
        assert_eq!(override_env, tmp_dir);

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
