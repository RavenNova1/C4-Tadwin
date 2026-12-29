use crate::db::connection::{
    checkpoint_wal_strict, compare_timestamps, default_ai_settings_json, default_settings_json,
    ensure_vault_subdirs, get_kv_in_db, get_kv_strict_in_db, initialize_schema,
    merge_import_settings_in_db, merge_settings_in_db, sanitize_ai_settings_json, set_kv_in_db,
    ALJAMI_DB_FILENAME,
};
use crate::db::masail::{
    hydrate_masala_row, list_masail_in_db, rebuild_fts_index, upsert_masala_in_open_db,
};
use crate::db::quran::{
    export_all_in_db as export_quran_all, import_in_open_db as import_quran,
    validate_import_items as validate_quran_import_items,
};
use crate::db::vibevault::{
    export_snapshot as export_vv_snapshot, import_snapshot_in_open_db as import_vv_snapshot,
    validate_snapshot_payload as validate_vv_snapshot_payload,
};
use crate::error::{ApiResult, AppError};
use crate::media::extract_base64_images_from_doc;
use crate::state::{
    local_hms_compact_now, local_ymd_hms_compact_now, local_ymd_now, now_iso, now_millis,
    system_time_iso, AppState,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;

pub const SQLITE_MAGIC_HEADER: &[u8] = b"SQLite format 3\0";
pub const AUTO_BACKUP_PREFIX: &str = "aljami_auto_";
pub const AUTO_BACKUP_MAX_RETAINED: usize = 5;
const MAX_ZSTD_DECOMPRESSED_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ZIP_NON_ATT_ENTRY_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ZIP_ATT_ENTRY_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_ZIP_TOTAL_EXTRACTED_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_RAM_NON_ATT_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

struct TempPathGuard(std::path::PathBuf);
impl Drop for TempPathGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

struct TempDirGuard(std::path::PathBuf);
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn is_safe_attachment_filename(name: &str) -> bool {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.starts_with('.')
        || name.ends_with('.')
        || name.ends_with(' ')
        || name.contains('/')
        || name.contains('\\')
        || name.contains(':')
        || name.chars().any(|c| c.is_control())
    {
        return false;
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL"
            | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
            | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
    )
}

struct SafetyBackupGuard {
    active: std::sync::Arc<std::sync::Mutex<HashSet<String>>>,
    name: String,
}
impl Drop for SafetyBackupGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = self.active.lock() {
            set.remove(&self.name);
        }
    }
}

fn read_to_vec_capped<R: Read>(reader: R, max_bytes: u64, label: &str) -> ApiResult<Vec<u8>> {
    let mut out = Vec::new();
    let mut limited = reader.take(max_bytes.saturating_add(1));
    limited
        .read_to_end(&mut out)
        .map_err(|e| AppError::bad_request(format!("تعذر قراءة {label}: {e}")))?;
    if out.len() as u64 > max_bytes {
        return Err(AppError::bad_request(format!(
            "الحجم المفكوك لـ {label} يتجاوز الحد المسموح"
        )));
    }
    Ok(out)
}

fn copy_capped<R: Read, W: std::io::Write>(
    reader: R,
    writer: &mut W,
    max_bytes: u64,
    label: &str,
) -> ApiResult<u64> {
    let mut limited = reader.take(max_bytes.saturating_add(1));
    let copied = std::io::copy(&mut limited, writer)
        .map_err(|e| AppError::bad_request(format!("ملف {label} داخل الأرشيف تالف أو غير مكتمل: {e}")))?;
    if copied > max_bytes {
        return Err(AppError::bad_request(format!(
            "الحجم المفكوك للمرفق {label} يتجاوز الحد المسموح"
        )));
    }
    Ok(copied)
}

fn decode_zstd_capped<R: Read>(reader: R, max_bytes: u64, label: &str) -> ApiResult<Vec<u8>> {
    let decoder = zstd::stream::read::Decoder::new(reader)
        .map_err(|e| AppError::bad_request(format!("تعذر تهيئة فك ضغط Zstd لـ {label}: {e}")))?;
    read_to_vec_capped(decoder, max_bytes, label)
}

fn short_stable_hash(input: &str) -> String {
    // Deterministic FNV-1a 64-bit hash so Arabic fallback IDs are stable across imports and collision-free.
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in input.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

pub fn is_sqlite_buffer(buf: &[u8]) -> bool {
    buf.len() >= SQLITE_MAGIC_HEADER.len() && &buf[..SQLITE_MAGIC_HEADER.len()] == SQLITE_MAGIC_HEADER
}

pub fn get_seed_json(rel_path: &str) -> Option<Value> {
    if let Some(bytes) = crate::assets::get_seed_bytes(rel_path) {
        if let Ok(text) = std::str::from_utf8(&bytes) {
            if let Ok(v) = serde_json::from_str::<Value>(text) {
                return Some(v);
            }
        }
    }
    // Disk fallback in dev runs
    let disk = Path::new("seed_vault").join(rel_path);
    if let Ok(text) = fs::read_to_string(disk) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            return Some(v);
        }
    }
    None
}

pub fn get_vault_counts(state: &AppState, vault_path: &Path) -> ApiResult<Value> {
    let target = ensure_vault_subdirs(vault_path)?;
    let (masail_count, snap_count) = state.with_db(&target, |db| {
        let mc: i64 = db
            .query_row("SELECT COUNT(*) FROM masail", [], |r| r.get(0))
            .unwrap_or(0);
        let sc: i64 = db
            .query_row("SELECT COUNT(*) FROM snapshots", [], |r| r.get(0))
            .unwrap_or(0);
        Ok((mc, sc))
    })?;

    let att_count = fs::read_dir(target.join("Attachments"))
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| {
                    !e.file_name().to_string_lossy().starts_with('.')
                        && fs::metadata(e.path()).map(|m| m.is_file()).unwrap_or(false)
                })
                .count()
        })
        .unwrap_or(0);
    let bak_count = fs::read_dir(target.join("Backups"))
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.file_name().to_string_lossy().ends_with(".zip"))
                .count()
        })
        .unwrap_or(0);

    Ok(json!({
        "masail": masail_count,
        "attachments": att_count,
        "backups": bak_count,
        "snapshots": snap_count,
    }))
}

pub fn seed_unified_vault_if_fresh(state: &AppState, vault_path: &Path) -> ApiResult<()> {
    let target = ensure_vault_subdirs(vault_path)?;
    let already = state.with_db(&target, |db| {
        let m = get_kv_in_db(db, "meta_migrated_v1")?.is_some();
        let s = get_kv_in_db(db, "meta_seeded_v1")?.is_some();
        if m || s {
            return Ok(true);
        }
        let mc: i64 = db
            .query_row("SELECT COUNT(*) FROM masail", [], |r| r.get(0))
            .unwrap_or(0);
        let has_set = get_kv_in_db(db, "settings")?.is_some();
        if mc > 0 || has_set {
            set_kv_in_db(
                db,
                "meta_seeded_v1",
                &json!({ "seededAt": now_iso(), "source": "existing_db" }),
            )?;
            return Ok(true);
        }
        Ok(false)
    })?;

    if already {
        return Ok(());
    }

    // Check legacy JSON files inside target
    let masail_dir = target.join("Masail");
    let folders_path = target.join("Folders").join("folder_tree.json");
    let settings_path = target.join("settings.json");
    let sahabah_path = target.join("Sahabah").join("sahabah_data.json");
    let tabiin_path = target.join("Sahabah").join("tabiin_data.json");
    let bookmarks_path = target.join("Bookmarks").join("my_bookmarks.json");

    let mut has_legacy = false;
    let mut legacy_masail = Vec::new();
    if masail_dir.exists() {
        if let Ok(rd) = fs::read_dir(&masail_dir) {
            for ent in rd.filter_map(|e| e.ok()) {
                let name = ent.file_name().to_string_lossy().to_string();
                if name.ends_with(".json") && !name.contains(".tmp") {
                    has_legacy = true;
                    if let Ok(txt) = fs::read_to_string(ent.path()) {
                        if let Ok(mut doc) = serde_json::from_str::<Value>(&txt) {
                            if let Some(obj) = doc.as_object_mut() {
                                if !obj.contains_key("id") {
                                    obj.insert(
                                        "id".into(),
                                        Value::String(name.trim_end_matches(".json").to_string()),
                                    );
                                }
                                legacy_masail.push(doc);
                            }
                        }
                    }
                }
            }
        }
    }

    let read_legacy_json = |p: &Path, flag: &mut bool| -> Option<Value> {
        if p.exists() {
            *flag = true;
            fs::read_to_string(p)
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        } else {
            None
        }
    };

    let legacy_folders = read_legacy_json(&folders_path, &mut has_legacy);
    let legacy_settings = read_legacy_json(&settings_path, &mut has_legacy);
    let legacy_sahabah = read_legacy_json(&sahabah_path, &mut has_legacy);
    let legacy_tabiin = read_legacy_json(&tabiin_path, &mut has_legacy);
    let legacy_bookmarks = read_legacy_json(&bookmarks_path, &mut has_legacy);

    if has_legacy {
        state.with_db(&target, |db| {
            let tx = db.transaction()?;
            for doc in &legacy_masail {
                upsert_masala_in_open_db(&tx, doc)?;
            }
            set_kv_in_db(
                &tx,
                "folders",
                legacy_folders.as_ref().unwrap_or(&json!([])),
            )?;
            let (_, merged_set) = merge_settings_in_db(&tx, &target, legacy_settings.as_ref(), true)?;
            set_kv_in_db(&tx, "settings", &merged_set)?;
            set_kv_in_db(
                &tx,
                "sahabah",
                legacy_sahabah
                    .as_ref()
                    .unwrap_or(&json!({ "groups": [], "stats": {} })),
            )?;
            set_kv_in_db(
                &tx,
                "tabiin",
                legacy_tabiin
                    .as_ref()
                    .unwrap_or(&json!({ "groups": [], "stats": {} })),
            )?;
            set_kv_in_db(
                &tx,
                "bookmarks",
                legacy_bookmarks
                    .as_ref()
                    .unwrap_or(&json!({ "bookmarks": {}, "logs": [] })),
            )?;
            let now = now_iso();
            set_kv_in_db(
                &tx,
                "meta_migrated_v1",
                &json!({
                    "migratedAt": now,
                    "masailCount": legacy_masail.len(),
                    "legacyFilesPreserved": true
                }),
            )?;
            set_kv_in_db(
                &tx,
                "meta_seeded_v1",
                &json!({ "seededAt": now, "source": "legacy_migration" }),
            )?;
            tx.commit()?;
            Ok(())
        })?;
        return Ok(());
    }

    // Fresh vault -> load from embedded seed_vault
    let mut seed_settings = default_settings_json(&target);
    if let Some(Value::Object(raw_s)) = get_seed_json("settings.json") {
        let mut s_val = Value::Object(raw_s.clone());
        let vp_str = raw_s
            .get("vaultPath")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let vp_lower = vp_str.to_ascii_lowercase();
        let is_legacy_pc = vp_lower.len() >= 3
            && vp_lower.as_bytes()[0].is_ascii_alphabetic()
            && vp_lower[1..].starts_with(":\\users\\")
            && vp_lower.ends_with("\\desktop\\aljami_vault");
        if vp_str.is_empty() || is_legacy_pc {
            if let Some(obj) = s_val.as_object_mut() {
                obj.insert(
                    "vaultPath".into(),
                    Value::String(target.to_string_lossy().to_string()),
                );
            }
        }
        if let Some(obj) = s_val.as_object_mut() {
            let ai_clean = sanitize_ai_settings_json(obj.get("ai"), Some(&default_ai_settings_json()));
            obj.insert("ai".into(), ai_clean);
        }
        let mut def_map = seed_settings.as_object().cloned().unwrap_or_default();
        if let Some(m) = s_val.as_object() {
            for (k, v) in m {
                def_map.insert(k.clone(), v.clone());
            }
        }
        seed_settings = Value::Object(def_map);
    }

    let seed_folders = get_seed_json("Folders/folder_tree.json")
        .filter(|v| v.is_array())
        .unwrap_or_else(|| json!([]));
    let seed_bookmarks =
        get_seed_json("Bookmarks/my_bookmarks.json").unwrap_or_else(|| json!({ "bookmarks": {}, "logs": [] }));

    let mut seed_masail = Vec::new();
    for path in crate::assets::iter_seed_paths() {
        let norm = path.replace('\\', "/");
        if norm.starts_with("Masail/") && norm.ends_with(".json") && !norm.contains(".tmp") {
            if let Some(mut doc) = get_seed_json(&norm) {
                let stem = Path::new(&norm)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("seed")
                    .to_string();
                if let Some(obj) = doc.as_object_mut() {
                    if !obj.contains_key("id") {
                        obj.insert("id".into(), Value::String(stem));
                    }
                    seed_masail.push(doc);
                }
            }
        }
    }

    let m_len = seed_masail.len();
    state.with_db(&target, |db| {
        let tx = db.transaction()?;
        for doc in &seed_masail {
            upsert_masala_in_open_db(&tx, doc)?;
        }
        set_kv_in_db(&tx, "settings", &seed_settings)?;
        set_kv_in_db(&tx, "folders", &seed_folders)?;
        set_kv_in_db(&tx, "bookmarks", &seed_bookmarks)?;
        set_kv_in_db(
            &tx,
            "meta_seeded_v1",
            &json!({
                "seededAt": now_iso(),
                "source": "seed_vault",
                "masailCount": m_len
            }),
        )?;
        tx.commit()?;
        Ok(())
    })?;

    // Copy bundled binary attachments
    let target_att_dir = target.join("Attachments");
    let _ = fs::create_dir_all(&target_att_dir);
    for path in crate::assets::iter_seed_paths() {
        let norm = path.replace('\\', "/");
        if let Some(fname) = norm.strip_prefix("Attachments/") {
            if fname.starts_with('.') || fname.contains('/') || fname.is_empty() {
                continue;
            }
            let dest = target_att_dir.join(fname);
            if !dest.exists() {
                if let Some(bytes) = crate::assets::get_seed_bytes(&norm) {
                    let _ = fs::write(dest, &bytes);
                }
            }
        }
    }
    Ok(())
}

pub fn normalize_backup_entry_path(raw: &str) -> Option<String> {
    let norm = raw.replace('\\', "/").trim_start_matches('/').trim().to_string();
    if norm.is_empty()
        || norm.contains("__MACOSX")
        || norm.ends_with(".DS_Store")
        || norm.contains(':')
        || norm.split('/').any(|seg| seg == "..")
    {
        return None;
    }
    let lower = norm.to_ascii_lowercase();
    if lower.starts_with("backups/") || lower.contains("/backups/") {
        return None;
    }
    if lower == "aljami.db" || lower.ends_with("/aljami.db") {
        return Some(ALJAMI_DB_FILENAME.to_string());
    }
    if let Some(idx) = lower.find("masail/") {
        let rest = &norm[idx + "masail/".len()..];
        if !rest.contains('/') && rest.to_ascii_lowercase().ends_with(".json") && !rest.contains(".tmp") {
            return Some(format!("Masail/{rest}"));
        }
    }
    if lower == "folders/folder_tree.json" || lower.ends_with("/folders/folder_tree.json") {
        return Some("Folders/folder_tree.json".to_string());
    }
    if let Some(idx) = lower.find("attachments/") {
        let rest = &norm[idx + "attachments/".len()..];
        if is_safe_attachment_filename(rest) {
            return Some(format!("Attachments/{rest}"));
        }
    }
    if lower == "sahabah/sahabah_data.json" || lower.ends_with("/sahabah/sahabah_data.json") {
        return Some("Sahabah/sahabah_data.json".to_string());
    }
    if lower == "sahabah/tabiin_data.json" || lower.ends_with("/sahabah/tabiin_data.json") {
        return Some("Sahabah/tabiin_data.json".to_string());
    }
    if lower == "sahabah/sahabah_trees.json" || lower.ends_with("/sahabah/sahabah_trees.json") {
        return Some("Sahabah/sahabah_trees.json".to_string());
    }
    if lower == "bookmarks/my_bookmarks.json"
        || lower.ends_with("/bookmarks/my_bookmarks.json")
        || lower == "bookmark/my_bookmarks.json"
        || lower.ends_with("/bookmark/my_bookmarks.json")
    {
        return Some("Bookmarks/my_bookmarks.json".to_string());
    }
    if lower == "settings.json" || lower.ends_with("/settings.json") {
        return Some("settings.json".to_string());
    }
    if lower == "al_jami_full_backup.json" || lower.ends_with("/al_jami_full_backup.json") {
        return Some("AL_JAMI_FULL_BACKUP.json".to_string());
    }
    None
}

pub fn parse_saved_data_bundle_text(raw: &str) -> Option<Value> {
    if !raw.contains("FILE:") || !raw.contains("TARGET_PATH:") {
        return None;
    }

    // Parse blocks delimited by:
    // ={40,}\r?\nFILE:\s*([^\r\n]+)\r?\nTARGET_PATH:\s*([^\r\n]+)\r?\n={40,}\r?\n+
    let bytes = raw.as_bytes();
    let mut headers: Vec<(String, usize, usize)> = Vec::new();
    let mut pos = 0usize;
    while pos < bytes.len() {
        let line_start = pos;
        let line_end = raw[pos..].find('\n').map(|d| pos + d).unwrap_or(raw.len());
        let line = raw[line_start..line_end].trim_end_matches('\r');
        if line.len() >= 40 && line.bytes().all(|b| b == b'=') && line_end < raw.len() {
            let l2_start = line_end + 1;
            if let Some(l2_nl) = raw[l2_start..].find('\n') {
                let l2_end = l2_start + l2_nl;
                let l2 = raw[l2_start..l2_end].trim_end_matches('\r');
                if let Some(file_rest) = l2.strip_prefix("FILE:") {
                    let file_val = file_rest.trim_start();
                    let l3_start = l2_end + 1;
                    if !file_val.is_empty() {
                        if let Some(l3_nl) = raw[l3_start..].find('\n') {
                            let l3_end = l3_start + l3_nl;
                            let l3 = raw[l3_start..l3_end].trim_end_matches('\r');
                            if let Some(tp_rest) = l3.strip_prefix("TARGET_PATH:") {
                                let tp_val = tp_rest.trim_start();
                                let l4_start = l3_end + 1;
                                if !tp_val.is_empty() {
                                    let l4_end = raw[l4_start..].find('\n').map(|d| l4_start + d).unwrap_or(raw.len());
                                    let l4 = raw[l4_start..l4_end].trim_end_matches('\r');
                                    if l4.len() >= 40 && l4.bytes().all(|b| b == b'=') && l4_end < raw.len() {
                                        let mut body_start = l4_end + 1;
                                        while body_start < bytes.len() {
                                            if bytes[body_start] == b'\n' {
                                                body_start += 1;
                                            } else if bytes[body_start..].starts_with(b"\r\n") {
                                                body_start += 2;
                                            } else {
                                                break;
                                            }
                                        }
                                        headers.push((file_val.replace('\\', "/"), line_start, body_start));
                                        pos = body_start;
                                        continue;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        pos = if line_end < raw.len() { line_end + 1 } else { raw.len() };
    }

    if headers.is_empty() {
        return None;
    }
    let mut masail = Vec::new();
    let mut folders = json!([]);
    let mut settings = Value::Null;
    let mut sahabah = Value::Null;
    let mut tabiin = Value::Null;
    let mut sahabah_trees = Value::Null;
    let mut bookmarks = Value::Null;

    for i in 0..headers.len() {
        let rel_file = headers[i].0.trim().to_string();
        let start = headers[i].2;
        let end = if i + 1 < headers.len() {
            headers[i + 1].1
        } else {
            raw.len()
        };
        let chunk = raw[start..end].trim();
        if chunk.is_empty() {
            continue;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(chunk) else {
            continue;
        };
        let canonical = normalize_backup_entry_path(&rel_file).unwrap_or(rel_file);
        if canonical.starts_with("Masail/") && canonical.ends_with(".json") {
            masail.push(parsed);
        } else if canonical == "Folders/folder_tree.json" && parsed.is_array() {
            folders = parsed;
        } else if canonical == "settings.json" && parsed.is_object() {
            settings = parsed;
        } else if canonical == "Sahabah/sahabah_data.json" {
            sahabah = parsed;
        } else if canonical == "Sahabah/tabiin_data.json" {
            tabiin = parsed;
        } else if canonical == "Sahabah/sahabah_trees.json" {
            sahabah_trees = parsed;
        } else if canonical == "Bookmarks/my_bookmarks.json" {
            bookmarks = parsed;
        }
    }

    Some(json!({
        "isBundle": true,
        "masail": masail,
        "folders": folders,
        "settings": settings,
        "sahabah": sahabah,
        "tabiin": tabiin,
        "sahabahTrees": sahabah_trees,
        "bookmarks": bookmarks,
    }))
}

fn export_snapshots_in_db(db: &Connection) -> ApiResult<Vec<Value>> {
    let has_table: bool = db
        .query_row(
            "SELECT COUNT(*) > 0 FROM sqlite_master WHERE type = 'table' AND name = 'snapshots'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(false);
    if !has_table {
        return Ok(Vec::new());
    }
    let mut snap_cols: HashSet<String> = HashSet::new();
    if let Ok(mut cstmt) = db.prepare("PRAGMA table_info(snapshots)") {
        if let Ok(crows) = cstmt.query_map([], |r| r.get::<_, String>(1)) {
            for c in crows.flatten() {
                snap_cols.insert(c);
            }
        }
    }
    let stored_expr = if snap_cols.contains("stored_size") { "stored_size" } else { "NULL" };
    let pinned_expr = if snap_cols.contains("pinned") { "COALESCE(pinned, 0)" } else { "0" };
    let base_expr = if snap_cols.contains("base_filename") { "base_filename" } else { "NULL" };
    let hash_expr = if snap_cols.contains("content_hash") { "content_hash" } else { "NULL" };
    let sql = format!(
        "SELECT backup_filename, masala_id, timestamp, reason, label, title, word_count, size, {stored_expr}, {pinned_expr}, {base_expr}, {hash_expr}, payload_json FROM snapshots"
    );
    let mut stmt = db.prepare(&sql)?;
    let out = stmt
        .query_map([], |r| {
            let payload = crate::db::compression::decode_col(r, 12)?.unwrap_or_default();
            let sz = r.get::<_, Option<i64>>(7)?.unwrap_or(0);
            let stored_sz = r.get::<_, Option<i64>>(8)?.unwrap_or(sz);
            Ok(json!({
                "backupFilename": r.get::<_, String>(0)?,
                "masalaId": r.get::<_, String>(1)?,
                "timestamp": r.get::<_, String>(2)?,
                "reason": r.get::<_, String>(3)?,
                "label": r.get::<_, Option<String>>(4)?,
                "title": r.get::<_, Option<String>>(5)?,
                "wordCount": r.get::<_, Option<i64>>(6)?,
                "size": sz,
                "storedSize": stored_sz,
                "pinned": r.get::<_, i64>(9).unwrap_or(0) != 0,
                "baseFilename": r.get::<_, Option<String>>(10)?,
                "contentHash": r.get::<_, Option<String>>(11)?,
                "payloadJson": payload,
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(out)
}

fn validate_snapshot_entries(items: &[Value]) -> ApiResult<()> {
    for (idx, s) in items.iter().enumerate() {
        let bf_ok = s
            .get("backupFilename")
            .and_then(|v| v.as_str())
            .is_some_and(|x| !x.is_empty());
        let mid_ok = s
            .get("masalaId")
            .and_then(|v| v.as_str())
            .is_some_and(|x| !x.is_empty());
        if !bf_ok || !mid_ok {
            return Err(AppError::bad_request(format!(
                "بيانات اللقطة رقم {} غير صالحة أو ناقصة",
                idx + 1
            )));
        }
    }
    Ok(())
}

fn import_snapshot_values_in_db(tx: &Connection, items: &[Value], replace: bool) -> ApiResult<usize> {
    if items.is_empty() {
        return Ok(0);
    }
    let sql = if replace {
        "INSERT OR REPLACE INTO snapshots
           (backup_filename, masala_id, timestamp, reason, label, title, word_count, size, stored_size, pinned, base_filename, content_hash, payload_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"
    } else {
        "INSERT OR IGNORE INTO snapshots
           (backup_filename, masala_id, timestamp, reason, label, title, word_count, size, stored_size, pinned, base_filename, content_hash, payload_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"
    };
    let mut stmt = tx.prepare(sql)?;
    let mut count = 0usize;
    for s in items {
        let Some(bf) = s.get("backupFilename").and_then(|v| v.as_str()).filter(|x| !x.is_empty()) else {
            continue;
        };
        let Some(mid) = s.get("masalaId").and_then(|v| v.as_str()).filter(|x| !x.is_empty()) else {
            continue;
        };
        let ts = s.get("timestamp").and_then(|v| v.as_str()).unwrap_or("");
        let reason = s.get("reason").and_then(|v| v.as_str()).unwrap_or("manual");
        let label = s.get("label").and_then(|v| v.as_str());
        let title = s.get("title").and_then(|v| v.as_str());
        let wc = s.get("wordCount").and_then(|v| v.as_i64());
        let sz = s.get("size").and_then(|v| v.as_i64()).unwrap_or(0);
        let stored_sz = s.get("storedSize").and_then(|v| v.as_i64()).unwrap_or(sz);
        let pinned_i = if s.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false) { 1i64 } else { 0i64 };
        let base_fn = s.get("baseFilename").and_then(|v| v.as_str());
        let chash = s.get("contentHash").and_then(|v| v.as_str());
        let pj = s.get("payloadJson").and_then(|v| v.as_str()).unwrap_or("{}");
        let pj_val = crate::db::compression::compress_str_to_sqlite_val(pj);
        let final_stored = crate::db::masail::sqlite_val_byte_len(&pj_val).max(stored_sz);
        count += stmt.execute(params![
            bf,
            mid,
            ts,
            reason,
            label,
            title,
            wc,
            sz,
            final_stored,
            pinned_i,
            base_fn,
            chash,
            pj_val
        ])?;
    }
    Ok(count)
}

fn value_id_string(item: &Value, key: &str) -> Option<String> {
    let v = item.get(key)?;
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    } else if let Some(n) = v.as_i64() {
        Some(n.to_string())
    } else if let Some(f) = v.as_f64().filter(|f| f.is_finite() && f.fract() == 0.0) {
        Some((f as i64).to_string())
    } else {
        None
    }
}

fn item_timestamp(item: &Value) -> &str {
    for key in [
        "updatedAt",
        "updated_at",
        "lastEditedAt",
        "modifiedAt",
        "createdAt",
        "created_at",
    ] {
        if let Some(s) = item
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return s;
        }
    }
    ""
}

fn merge_tilawa_tracks_array(cur: &[Value], src: &[Value]) -> (Vec<Value>, HashMap<i64, i64>) {
    let mut merged = cur.to_vec();
    let mut index_remap: HashMap<i64, i64> = HashMap::new();
    let mut used_indices: HashSet<i64> = merged
        .iter()
        .filter_map(|t| value_id_string(t, "index").and_then(|s| s.parse::<i64>().ok()))
        .collect();
    for item in src {
        if merged.iter().any(|e| e == item) {
            continue;
        }
        let item_id = value_id_string(item, "id");
        if let Some(ref tid) = item_id {
            if let Some(pos) = merged.iter().position(|e| value_id_string(e, "id").as_deref() == Some(tid.as_str())) {
                let cur_ts = item_timestamp(&merged[pos]);
                let src_ts = item_timestamp(item);
                let src_newer = if !cur_ts.is_empty() && !src_ts.is_empty() {
                    !compare_timestamps(cur_ts, src_ts).is_gt()
                } else {
                    cur_ts.is_empty()
                };
                if src_newer {
                    let old_idx = value_id_string(&merged[pos], "index").and_then(|s| s.parse::<i64>().ok());
                    let new_idx = value_id_string(item, "index").and_then(|s| s.parse::<i64>().ok());
                    if let Some(oi) = old_idx {
                        used_indices.remove(&oi);
                    }
                    if let Some(ni) = new_idx {
                        used_indices.insert(ni);
                    }
                    merged[pos] = item.clone();
                }
                continue;
            }
        }
        let src_idx_opt = value_id_string(item, "index").and_then(|s| s.parse::<i64>().ok());
        if let Some(src_idx) = src_idx_opt {
            if let Some(pos) = merged
                .iter()
                .position(|e| value_id_string(e, "index").and_then(|s| s.parse::<i64>().ok()) == Some(src_idx))
            {
                let item_url = item.get("url").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty());
                let cur_url = merged[pos].get("url").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty());
                let item_lbl = item.get("label").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty());
                let cur_lbl = merged[pos].get("label").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty());
                let same_track = (item_id.is_some() && value_id_string(&merged[pos], "id") == item_id)
                    || (item_url.is_some() && item_url == cur_url)
                    || (item_lbl.is_some() && item_lbl == cur_lbl && item.get("title") == merged[pos].get("title"));
                if same_track {
                    let cur_ts = item_timestamp(&merged[pos]);
                    let src_ts = item_timestamp(item);
                    let src_newer = if !cur_ts.is_empty() && !src_ts.is_empty() {
                        !compare_timestamps(cur_ts, src_ts).is_gt()
                    } else {
                        cur_ts.is_empty()
                    };
                    if src_newer {
                        merged[pos] = item.clone();
                    }
                    continue;
                }
                // Distinct track colliding on slot index: assign next free index and record remap for incoming clips.
                let mut next_idx = used_indices.iter().copied().max().unwrap_or(0).saturating_add(1).max(1);
                while used_indices.contains(&next_idx) {
                    next_idx = next_idx.saturating_add(1);
                }
                let mut cloned = item.clone();
                if let Some(obj) = cloned.as_object_mut() {
                    obj.insert("index".to_string(), json!(next_idx));
                }
                index_remap.insert(src_idx, next_idx);
                used_indices.insert(next_idx);
                merged.push(cloned);
                continue;
            }
            used_indices.insert(src_idx);
        }
        merged.push(item.clone());
    }
    (merged, index_remap)
}

fn merge_value_array_by_key(cur: &[Value], src: &[Value], id_key: Option<&str>) -> Vec<Value> {
    let mut merged = cur.to_vec();
    for item in src {
        if let Some(key) = id_key {
            if let Some(id_str) = value_id_string(item, key) {
                if let Some(pos) = merged
                    .iter()
                    .position(|e| value_id_string(e, key).as_deref() == Some(id_str.as_str()))
                {
                    let cur_ts = item_timestamp(&merged[pos]);
                    let src_ts = item_timestamp(item);
                    if !src_ts.is_empty()
                        && (cur_ts.is_empty() || !compare_timestamps(cur_ts, src_ts).is_gt())
                    {
                        merged[pos] = item.clone();
                    } else if cur_ts.is_empty() && src_ts.is_empty() && merged[pos] != *item {
                        merged[pos] = item.clone();
                    }
                    continue;
                }
                merged.push(item.clone());
                continue;
            }
        }
        if !merged.iter().any(|e| e == item) {
            merged.push(item.clone());
        }
    }
    merged
}

fn merge_folders_arrays(cur: &[Value], incoming: &[Value]) -> (Vec<Value>, usize) {
    let mut merged = cur.to_vec();
    let mut changed = 0usize;
    for item in incoming {
        if let Some(fid) = value_id_string(item, "id") {
            if let Some(pos) = merged
                .iter()
                .position(|e| value_id_string(e, "id").as_deref() == Some(fid.as_str()))
            {
                let cur_ts = item_timestamp(&merged[pos]);
                let src_ts = item_timestamp(item);
                if (!src_ts.is_empty()
                    && (cur_ts.is_empty() || compare_timestamps(src_ts, cur_ts).is_gt()))
                    || (cur_ts.is_empty() && src_ts.is_empty() && merged[pos] != *item)
                {
                    merged[pos] = item.clone();
                    changed += 1;
                }
            } else {
                merged.push(item.clone());
                changed += 1;
            }
        } else if !merged.iter().any(|e| e == item) {
            merged.push(item.clone());
            changed += 1;
        }
    }
    (merged, changed)
}

fn fill_default_masala_timestamps(doc: &mut Value) {
    let now = now_iso();
    if let Some(obj) = doc.as_object_mut() {
        let missing_updated = !obj
            .get("updatedAt")
            .and_then(|v| v.as_str())
            .is_some_and(|s| !s.trim().is_empty());
        if missing_updated {
            obj.insert("updatedAt".into(), Value::String(now.clone()));
        }
        let missing_created = !obj
            .get("createdAt")
            .and_then(|v| v.as_str())
            .is_some_and(|s| !s.trim().is_empty());
        if missing_created {
            obj.insert("createdAt".into(), Value::String(now));
        }
    }
}

fn masala_content_identity(doc: &Value) -> Value {
    let mut out = Map::new();
    for key in [
        "title",
        "plainText",
        "content",
        "draftContent",
        "folderId",
        "tags",
        "isFavorite",
        "isArchived",
        "isDeleted",
    ] {
        if let Some(v) = doc.get(key) {
            out.insert(key.to_string(), v.clone());
        }
    }
    Value::Object(out)
}

fn masala_exists_in_db(tx: &Connection, id: &str) -> ApiResult<bool> {
    let found: Option<i64> = tx
        .query_row("SELECT 1 FROM masail WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    Ok(found.is_some())
}

fn upsert_masala_merge_if_newer(tx: &Connection, doc: &Value) -> ApiResult<bool> {
    if let Some(id) = doc.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if let Some(existing) = crate::db::masail::get_masala_in_db(tx, id)? {
            let ex_ua = item_timestamp(&existing);
            let inc_ua = item_timestamp(doc);
            if !ex_ua.is_empty()
                && (inc_ua.is_empty() || compare_timestamps(ex_ua, inc_ua).is_gt())
            {
                return Ok(false);
            }
        }
    }
    let mut to_write = doc.clone();
    fill_default_masala_timestamps(&mut to_write);
    upsert_masala_in_open_db(tx, &to_write)?;
    Ok(true)
}

fn merge_dataset_objects(
    cur: &Map<String, Value>,
    src: &Map<String, Value>,
    array_key_map: &[(&str, Option<&str>)],
    object_merge_keys: &[&str],
) -> Map<String, Value> {
    let mut out = cur.clone();
    let mut tilawa_track_remap: HashMap<i64, i64> = HashMap::new();
    // Compute tracks remap first so incoming clips referencing a reassigned track index are updated.
    if array_key_map.iter().any(|(name, _)| *name == "tracks") {
        if let Some(src_tracks) = src.get("tracks").and_then(|v| v.as_array()) {
            let cur_tracks = out
                .get("tracks")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let (next_tracks, remap) = merge_tilawa_tracks_array(&cur_tracks, src_tracks);
            tilawa_track_remap = remap;
            out.insert("tracks".to_string(), Value::Array(next_tracks));
        }
    }
    for (fk, fv) in src {
        if fk == "tracks" && array_key_map.iter().any(|(name, _)| *name == "tracks") {
            continue;
        }
        if let Some((_, id_key)) = array_key_map.iter().find(|(name, _)| *name == fk.as_str()) {
            if let Some(src_arr) = fv.as_array() {
                let remapped_src: Vec<Value>;
                let src_slice = if fk == "clips" && !tilawa_track_remap.is_empty() {
                    remapped_src = src_arr
                        .iter()
                        .map(|clip| {
                            let mut c = clip.clone();
                            if let Some(obj) = c.as_object_mut() {
                                for key in ["trackIndex", "track"] {
                                    if let Some(old_i) = value_id_string(&Value::Object(obj.clone()), key)
                                        .and_then(|s| s.parse::<i64>().ok())
                                    {
                                        if let Some(&new_i) = tilawa_track_remap.get(&old_i) {
                                            obj.insert(key.to_string(), json!(new_i));
                                        }
                                    }
                                }
                            }
                            c
                        })
                        .collect();
                    &remapped_src[..]
                } else {
                    src_arr.as_slice()
                };
                let cur_arr = out
                    .get(fk)
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let next_arr = merge_value_array_by_key(&cur_arr, src_slice, *id_key);
                out.insert(fk.clone(), Value::Array(next_arr));
                continue;
            }
            // Never overwrite an existing array with null or mismatched primitive.
            if out.get(fk).is_some_and(|v| v.is_array()) {
                continue;
            }
        }
        if object_merge_keys.contains(&fk.as_str()) {
            if let Some(src_sub) = fv.as_object() {
                let cur_sub = out
                    .get(fk)
                    .and_then(|v| v.as_object())
                    .cloned()
                    .unwrap_or_default();
                out.insert(
                    fk.clone(),
                    Value::Object(merge_dataset_objects(&cur_sub, src_sub, &[], &[])),
                );
                continue;
            }
            if out.get(fk).is_some_and(|v| v.is_object()) {
                continue;
            }
        }
        if let (Some(cur_arr), Some(src_arr)) = (out.get(fk).and_then(|v| v.as_array()), fv.as_array()) {
            let inferred_key = if src_arr.iter().any(|x| x.get("id").is_some())
                || cur_arr.iter().any(|x| x.get("id").is_some())
            {
                Some("id")
            } else {
                None
            };
            out.insert(
                fk.clone(),
                Value::Array(merge_value_array_by_key(cur_arr, src_arr, inferred_key)),
            );
            continue;
        }
        if let (Some(cur_sub), Some(src_sub)) = (out.get(fk).and_then(|v| v.as_object()), fv.as_object()) {
            out.insert(
                fk.clone(),
                Value::Object(merge_dataset_objects(cur_sub, src_sub, &[], &[])),
            );
            continue;
        }
        // Protect existing arrays/objects from being wiped by null or mismatched primitive types during merge.
        if let Some(existing_val) = out.get(fk) {
            if (existing_val.is_object() && !fv.is_object())
                || (existing_val.is_array() && !fv.is_array())
            {
                continue;
            }
        }
        out.insert(fk.clone(), fv.clone());
    }
    out
}

fn is_meaningful_dataset(key: &str, v: &Value) -> bool {
    match key {
        "sahabah" | "tabiin" => v
            .get("groups")
            .and_then(|x| x.as_array())
            .is_some_and(|a| !a.is_empty()),
        "sahabahTrees" | "sahabah_trees" => v
            .get("trees")
            .and_then(|x| x.as_array())
            .is_some_and(|a| !a.is_empty()),
        "bookmarks" => {
            v.get("bookmarks")
                .and_then(|x| x.as_object())
                .is_some_and(|o| !o.is_empty())
                || v.get("logs")
                    .and_then(|x| x.as_array())
                    .is_some_and(|a| !a.is_empty())
        }
        "folders" => v.as_array().is_some_and(|a| !a.is_empty()),
        "settings" => v.as_object().is_some_and(|o| !o.is_empty()),
        _ => match v {
            Value::Null => false,
            Value::Object(o) => !o.is_empty(),
            Value::Array(a) => !a.is_empty(),
            _ => true,
        },
    }
}

fn merge_named_kv_dataset(tx: &Connection, key: &str, incoming: &Value) -> ApiResult<bool> {
    if !is_meaningful_dataset(key, incoming) {
        return Ok(false);
    }
    let cur = get_kv_in_db(tx, key)?;
    let merged = match (key, cur.as_ref().and_then(|c| c.as_object()), incoming.as_object()) {
        ("sahabah" | "tabiin", Some(cur_o), Some(src_o)) => {
            let mut out = cur_o.clone();
            if let Some(src_groups) = src_o.get("groups").and_then(|v| v.as_array()) {
                let cur_groups = cur_o.get("groups").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let mut next = cur_groups;
                for g in src_groups {
                    let g_id = value_id_string(g, "id").or_else(|| value_id_string(g, "name"));
                    if let Some(ref gid) = g_id {
                        if let Some(pos) = next.iter().position(|e| {
                            value_id_string(e, "id").or_else(|| value_id_string(e, "name")).as_deref() == Some(gid.as_str())
                        }) {
                            let c_ts = item_timestamp(&next[pos]);
                            let s_ts = item_timestamp(g);
                            if let (Some(co), Some(so)) = (next[pos].as_object(), g.as_object()) {
                                if !c_ts.is_empty()
                                    && (s_ts.is_empty() || compare_timestamps(c_ts, s_ts).is_gt())
                                {
                                    continue;
                                }
                                let merged_g = merge_dataset_objects(co, so, &[("items", Some("id")), ("members", Some("id"))], &[]);
                                next[pos] = Value::Object(merged_g);
                            }
                            continue;
                        }
                    }
                    if !next.iter().any(|e| e == g) {
                        next.push(g.clone());
                    }
                }
                out.insert("groups".to_string(), Value::Array(next));
            }
            if let Some(src_stats) = src_o.get("stats").and_then(|v| v.as_object()) {
                let cur_stats = cur_o.get("stats").and_then(|v| v.as_object()).cloned().unwrap_or_default();
                out.insert("stats".to_string(), Value::Object(merge_dataset_objects(&cur_stats, src_stats, &[], &[])));
            }
            Value::Object(out)
        }
        ("sahabah_trees", Some(cur_o), Some(src_o)) => {
            Value::Object(merge_dataset_objects(cur_o, src_o, &[("trees", Some("id"))], &[]))
        }
        ("bookmarks", Some(cur_o), Some(src_o)) => {
            Value::Object(merge_dataset_objects(cur_o, src_o, &[("logs", Some("id"))], &["bookmarks"]))
        }
        _ => incoming.clone(),
    };
    set_kv_in_db(tx, key, &merged)?;
    Ok(true)
}

fn is_valid_non_empty_json_object(v: &Value) -> bool {
    v.as_object().is_some_and(|o| !o.is_empty())
}

fn is_well_typed_masala_entry(v: &Value) -> bool {
    let Some(obj) = v.as_object() else { return false };
    if obj.get("id").is_some_and(|x| !x.is_string() && !x.is_null()) {
        return false;
    }
    if obj.get("title").is_some_and(|x| !x.is_string() && !x.is_null()) {
        return false;
    }
    if obj.get("plainText").is_some_and(|x| !x.is_string() && !x.is_null()) {
        return false;
    }
    if obj.get("folderId").is_some_and(|x| !x.is_string() && !x.is_null()) {
        return false;
    }
    if obj.get("createdAt").is_some_and(|x| !x.is_string() && !x.is_null()) {
        return false;
    }
    if obj.get("updatedAt").is_some_and(|x| !x.is_string() && !x.is_null()) {
        return false;
    }
    if obj.get("isDeleted").is_some_and(|x| !x.is_boolean() && !x.is_null()) {
        return false;
    }
    if obj.get("draftContent").is_some_and(|x| !x.is_object() && !x.is_null()) {
        return false;
    }
    if let Some(tags) = obj.get("tags") {
        if !tags.is_null() {
            let Some(arr) = tags.as_array() else { return false };
            if !arr.iter().all(|t| t.is_string()) {
                return false;
            }
        }
    }
    if obj.get("content").is_some_and(|x| !x.is_object() && !x.is_null()) {
        return false;
    }
    true
}

fn is_valid_masala_entry(v: &Value) -> bool {
    if !is_well_typed_masala_entry(v) {
        return false;
    }
    let obj = v.as_object().unwrap();
    let has_title = obj
        .get("title")
        .and_then(|x| x.as_str())
        .is_some_and(|s| !s.trim().is_empty());
    let has_plain = obj
        .get("plainText")
        .and_then(|x| x.as_str())
        .is_some_and(|s| !s.trim().is_empty());
    let has_doc_content = obj
        .get("content")
        .and_then(|x| x.get("content"))
        .and_then(|x| x.as_array())
        .is_some_and(|a| !a.is_empty());
    has_title || has_plain || has_doc_content
}

fn merge_extra_kv_in_db(tx: &Connection, k: &str, v: &Value) -> ApiResult<()> {
    match k {
        "misc_drawings" | "external_file_search_roots" | "workbench_standalone_files" => {
            if let Some(src_arr) = v.as_array() {
                if src_arr.is_empty() {
                    return Ok(());
                }
                let cur_arr = get_kv_in_db(tx, k)?
                    .and_then(|cv| cv.as_array().cloned())
                    .unwrap_or_default();
                let merged = merge_value_array_by_key(&cur_arr, src_arr, Some("id"));
                set_kv_in_db(tx, k, &Value::Array(merged))?;
            }
        }
        "misc_data" => {
            if let Some(src_obj) = v.as_object() {
                if src_obj.is_empty() {
                    return Ok(());
                }
                let cur_obj = get_kv_in_db(tx, k)?
                    .and_then(|cv| cv.as_object().cloned())
                    .unwrap_or_default();
                let merged = merge_dataset_objects(
                    &cur_obj,
                    src_obj,
                    &[
                        ("events", Some("id")),
                        ("categories", Some("id")),
                        ("pads", Some("id")),
                        ("drawings", Some("id")),
                        ("acknowledgedReminders", None),
                    ],
                    &["settings"],
                );
                set_kv_in_db(tx, k, &Value::Object(merged))?;
            }
        }
        "tilawa_data" => {
            if let Some(src_obj) = v.as_object() {
                if src_obj.is_empty() {
                    return Ok(());
                }
                let cur_obj = get_kv_in_db(tx, k)?
                    .and_then(|cv| cv.as_object().cloned())
                    .unwrap_or_default();
                let merged = merge_dataset_objects(
                    &cur_obj,
                    src_obj,
                    &[
                        ("clips", Some("id")),
                        ("presets", Some("id")),
                        ("tracks", Some("index")),
                        ("recentReciters", None),
                    ],
                    &["surahMeta"],
                );
                set_kv_in_db(tx, k, &Value::Object(merged))?;
            }
        }
        "global_draft_scratchpad" => {
            let src_text = v
                .get("plainText")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            let src_doc = v.get("doc").filter(|d| !d.is_null());
            if src_text.is_empty() && src_doc.is_none() {
                return Ok(());
            }
            let cur_val = get_kv_in_db(tx, k)?;
            let cur_text = cur_val
                .as_ref()
                .and_then(|c| c.get("plainText"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            let cur_doc = cur_val
                .as_ref()
                .and_then(|c| c.get("doc"))
                .filter(|d| !d.is_null());
            let cur_doc_str = cur_doc.and_then(|d| serde_json::to_string(d).ok()).unwrap_or_default();
            let src_doc_str = src_doc.and_then(|d| serde_json::to_string(d).ok()).unwrap_or_default();

            if cur_text.is_empty() && cur_doc.is_none() {
                set_kv_in_db(tx, k, v)?;
            } else if cur_text == src_text && cur_doc.is_none() && src_doc.is_some() {
                // Local lacked structured doc for identical plainText; adopt incoming doc directly without duplication.
                set_kv_in_db(
                    tx,
                    k,
                    &json!({ "doc": src_doc.unwrap().clone(), "plainText": cur_text, "updatedAt": now_iso() }),
                )?;
            } else {
                let text_differs = !src_text.is_empty() && cur_text != src_text;
                let doc_differs = src_doc.is_some() && !src_doc_str.is_empty() && src_doc_str != cur_doc_str;
                let is_exact_dup = cur_text == src_text && (src_doc.is_none() || src_doc_str == cur_doc_str);
                if !is_exact_dup && (text_differs || doc_differs) {
                    let combined_text = if cur_text.is_empty() {
                        src_text.to_string()
                    } else if src_text.is_empty() {
                        cur_text.to_string()
                    } else {
                        format!("{cur_text}\n\n---\n\n{src_text}")
                    };
                    let mut combined_doc = match cur_doc.cloned() {
                        Some(d) if d.get("content").and_then(|c| c.as_array()).is_some() => d,
                        _ => json!({
                            "type": "doc",
                            "content": if cur_text.is_empty() {
                                vec![]
                            } else {
                                vec![json!({ "type": "paragraph", "content": [{ "type": "text", "text": cur_text }] })]
                            }
                        }),
                    };
                    if let Some(cur_content) = combined_doc.get_mut("content").and_then(|c| c.as_array_mut()) {
                        cur_content.push(json!({ "type": "horizontalRule" }));
                        cur_content.push(json!({
                            "type": "paragraph",
                            "content": [{ "type": "text", "text": "مسودة مدمجة من النسخة المستوردة:" }]
                        }));
                        if let Some(src_content) = src_doc.and_then(|d| d.get("content")).and_then(|c| c.as_array()) {
                            cur_content.extend(src_content.iter().cloned());
                        } else if !src_text.is_empty() {
                            cur_content.push(json!({
                                "type": "paragraph",
                                "content": [{ "type": "text", "text": src_text }]
                            }));
                        } else if let Some(sd) = src_doc {
                            cur_content.push(sd.clone());
                        }
                    }
                    set_kv_in_db(
                        tx,
                        k,
                        &json!({ "doc": combined_doc, "plainText": combined_text, "updatedAt": now_iso() }),
                    )?;
                }
            }
        }
        _ => {
            if let Some(src_obj) = v.as_object() {
                if src_obj.is_empty() {
                    return Ok(());
                }
                let cur_obj = get_kv_in_db(tx, k)?
                    .and_then(|cv| cv.as_object().cloned())
                    .unwrap_or_default();
                let merged = merge_dataset_objects(&cur_obj, src_obj, &[], &[]);
                set_kv_in_db(tx, k, &Value::Object(merged))?;
            } else {
                set_kv_in_db(tx, k, v)?;
            }
        }
    }
    Ok(())
}

fn has_valid_full_backup_payload(v: &Value) -> bool {
    let Some(obj) = v.as_object() else { return false };
    obj.get("masail")
        .and_then(|x| x.as_array())
        .is_some_and(|a| !a.is_empty() && a.iter().all(is_valid_masala_entry))
}

fn has_valid_partial_full_backup_payload(v: &Value) -> bool {
    let Some(obj) = v.as_object() else { return false };
    if has_valid_full_backup_payload(v) {
        return true;
    }
    for key in [
        "folders",
        "snapshots",
        "quranTadabbur",
        "externalFileSearchRoots",
        "workbenchStandaloneFiles",
    ] {
        if obj.get(key).and_then(|x| x.as_array()).is_some_and(|a| !a.is_empty()) {
            return true;
        }
    }
    for key in [
        "settings",
        "sahabah",
        "tabiin",
        "sahabahTrees",
        "bookmarks",
        "bookmarksConfig",
        "tilawaData",
        "miscData",
        "globalDraftScratchpad",
        "vibeVaultConfig",
        "vibeVault",
        "attachments",
    ] {
        if let Some(val) = obj.get(key) {
            if is_meaningful_dataset(key, val) {
                return true;
            }
        }
    }
    false
}

fn rollback_db_from_safety_backup(state: &AppState, target: &Path, safety_name: &str) -> ApiResult<()> {
    let safety_path = target.join("Backups").join(safety_name);
    let make_err = |msg: String| {
        AppError::internal(format!(
            "فشل التراجع التلقائي بعد الخطأ؛ نسخة الأمان محفوظة في: {} — {msg}",
            safety_path.display()
        ))
    };
    let comp = fs::File::open(&safety_path).map_err(|e| make_err(format!("تعذر فتح نسخة الأمان: {e}")))?;
    let raw = decode_zstd_capped(comp, MAX_ZSTD_DECOMPRESSED_BYTES, "نسخة الأمان")
        .map_err(|e| make_err(format!("تعذر فك ضغط نسخة الأمان: {}", e.message)))?;
    let tmp_rb = std::env::temp_dir().join(format!("aljami_rb_{}.db", import_id()));
    let _tmp_guard = TempPathGuard(tmp_rb.clone());
    fs::write(&tmp_rb, &raw).map_err(|e| make_err(format!("تعذر كتابة ملف الاسترجاع المؤقت: {e}")))?;
    let rb_res = state.replace_vault_db(target, &tmp_rb);
    rb_res.map_err(|e| make_err(format!("تعذر استبدال القاعدة بنسخة الأمان: {}", e.message)))?;
    Ok(())
}

fn attach_rollback_error(primary: AppError, rb_res: ApiResult<()>) -> AppError {
    match rb_res {
        Ok(()) => primary,
        Err(rb_err) => AppError::internal(format!("{} | {}", primary.message, rb_err.message)),
    }
}

fn atomic_copy_file(src: &Path, dst: &Path) -> std::io::Result<()> {
    let parent = dst.parent().unwrap_or_else(|| Path::new("."));
    let tmp = parent.join(format!(".aljami_tmp_copy_{}", import_id()));
    let _guard = TempPathGuard(tmp.clone());
    let mut reader = std::io::BufReader::new(fs::File::open(src)?);
    let mut writer = fs::File::create(&tmp)?;
    std::io::copy(&mut reader, &mut writer)?;
    writer.sync_all()?;
    drop(writer);
    fs::rename(&tmp, dst)?;
    Ok(())
}

pub fn compress_file_zstd_streaming(
    src_path: &Path,
    dst_path: &Path,
    level: i32,
) -> ApiResult<(u64, u64)> {
    let parent = dst_path.parent().unwrap_or_else(|| Path::new("."));
    let tmp_zst = parent.join(format!(".tmp_zst_{}.zst", import_id()));
    let _tmp_guard = TempPathGuard(tmp_zst.clone());
    let mut reader = std::io::BufReader::new(fs::File::open(src_path)?);
    let out_file = fs::File::create(&tmp_zst)?;
    let mut encoder = zstd::stream::write::Encoder::new(std::io::BufWriter::new(out_file), level)
        .map_err(|e| AppError::internal(format!("فشل تهيئة ضغط Zstd: {e}")))?;
    let raw_bytes = std::io::copy(&mut reader, &mut encoder)
        .map_err(|e| AppError::internal(format!("فشل ضغط النسخة الاحتياطية: {e}")))?;
    let buf_writer = encoder
        .finish()
        .map_err(|e| AppError::internal(format!("فشل إنهاء ضغط Zstd: {e}")))?;
    let file = buf_writer
        .into_inner()
        .map_err(|e| AppError::internal(format!("فشل تفريغ بيانات Zstd: {e}")))?;
    file.sync_all()?;
    drop(file);
    let comp_bytes = fs::metadata(&tmp_zst)?.len();
    fs::rename(&tmp_zst, dst_path)?;
    Ok((raw_bytes, comp_bytes))
}

fn commit_staged_attachments(stage_dir: &Path, att_dir: &Path) -> ApiResult<usize> {
    if !stage_dir.exists() {
        return Ok(0);
    }
    fs::create_dir_all(att_dir)?;
    let rollback_dir = stage_dir.parent().unwrap_or(stage_dir).join("att_rollback");
    let _ = fs::remove_dir_all(&rollback_dir);
    fs::create_dir_all(&rollback_dir)?;

    let mut backed_up: Vec<std::ffi::OsString> = Vec::new();
    let mut created_new: Vec<std::ffi::OsString> = Vec::new();
    let mut moved = 0usize;

    let res: ApiResult<usize> = (|| {
        for ent in fs::read_dir(stage_dir)? {
            let ent = ent?;
            let name = ent.file_name();
            let src = ent.path();
            if !src.is_file() {
                continue;
            }
            let dst = att_dir.join(&name);
            if dst.is_dir() {
                return Err(AppError::internal(format!(
                    "تعذر تثبيت المرفق {} لوجود مجلد بنفس الاسم",
                    name.to_string_lossy()
                )));
            }
            if dst.exists() {
                atomic_copy_file(&dst, &rollback_dir.join(&name))?;
                backed_up.push(name.clone());
            } else {
                created_new.push(name.clone());
            }
            if fs::rename(&src, &dst).is_err() {
                atomic_copy_file(&src, &dst)?;
                let _ = fs::remove_file(&src);
            }
            moved += 1;
        }
        Ok(moved)
    })();

    let mut rollback_errors: Vec<String> = Vec::new();
    if res.is_err() {
        for name in created_new {
            let p = att_dir.join(&name);
            if p.exists() {
                if let Err(e) = fs::remove_file(&p) {
                    rollback_errors.push(format!("{}: {e}", name.to_string_lossy()));
                }
            }
        }
        for name in backed_up {
            let bak = rollback_dir.join(&name);
            let dst = att_dir.join(&name);
            if bak.exists() {
                if let Err(e) = atomic_copy_file(&bak, &dst) {
                    rollback_errors.push(format!("{}: {e}", name.to_string_lossy()));
                }
            }
        }
    }
    if rollback_errors.is_empty() {
        let _ = fs::remove_dir_all(&rollback_dir);
    }
    match res {
        Ok(m) => Ok(m),
        Err(primary) if rollback_errors.is_empty() => Err(primary),
        Err(primary) => Err(AppError::internal(format!(
            "{} | تعذر التراجع الكامل لبعض المرفقات (النسخة الاحتياطية محفوظة في {}): {}",
            primary.message,
            rollback_dir.display(),
            rollback_errors.join("، ")
        ))),
    }
}

fn import_id() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{}_{:010}_{seq:020}", now_millis(), std::process::id())
}

fn create_pre_restore_safety_backup(state: &AppState, target: &Path) -> ApiResult<(String, SafetyBackupGuard)> {
    let backups_dir = target.join("Backups");
    fs::create_dir_all(&backups_dir)?;
    let id = import_id();
    let safety_name = format!("aljami_pre_restore_{}_{id}.db.zst", local_ymd_hms_compact_now());
    let safety_path = backups_dir.join(&safety_name);
    let tmp_safety = backups_dir.join(format!(".tmp_prerestore_{id}.db"));
    let _tmp_db_guard = TempPathGuard(tmp_safety.clone());
    export_sqlite_backup_file(state, target, &tmp_safety)?;
    compress_file_zstd_streaming(&tmp_safety, &safety_path, 15)?;
    drop(_tmp_db_guard);

    if let Ok(mut set) = state.active_safety_backups.lock() {
        set.insert(safety_name.clone());
    }
    let guard = SafetyBackupGuard {
        active: state.active_safety_backups.clone(),
        name: safety_name.clone(),
    };

    if let Ok(rd) = fs::read_dir(&backups_dir) {
        let active_snapshot: HashSet<String> = state
            .active_safety_backups
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        let mut pre_files: Vec<String> = rd
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("aljami_pre_restore_") && (n.ends_with(".db") || n.ends_with(".db.zst")))
            .collect();
        pre_files.sort_by(|a, b| b.cmp(a));
        for stale in pre_files
            .iter()
            .filter(|n| *n != &safety_name && !active_snapshot.contains(*n))
            .skip(2)
        {
            let _ = fs::remove_file(backups_dir.join(stale));
        }
    }
    Ok((safety_name, guard))
}

pub fn build_complete_vault_snapshot(
    state: &AppState,
    vault_path: &Path,
    include_attachments_b64: bool,
) -> ApiResult<Value> {
    let target = ensure_vault_subdirs(vault_path)?;
    let (
        mut masail,
        folders,
        settings,
        sahabah,
        tabiin,
        sahabah_trees,
        bookmarks,
        bookmarks_config,
        tilawa_data,
        misc_data,
        global_draft_scratchpad,
        vibevault_config,
        external_file_search_roots,
        workbench_standalone_files,
        vibevault,
        quran_tadabbur,
        snapshots,
    ) = state.with_db(&target, |db| {
        let masail = list_masail_in_db(db, false)?;
        let folders = get_kv_in_db(db, "folders")?.filter(|v| v.is_array()).unwrap_or_else(|| json!([]));
        let (_, settings) = merge_settings_in_db(db, &target, None, false)?;
        let sahabah = get_kv_in_db(db, "sahabah")?
            .or_else(|| get_seed_json("Sahabah/sahabah_data.json"))
            .unwrap_or_else(|| json!({ "groups": [], "stats": {} }));
        let tabiin = get_kv_in_db(db, "tabiin")?
            .or_else(|| get_seed_json("Sahabah/tabiin_data.json"))
            .unwrap_or_else(|| json!({ "groups": [], "stats": {} }));
        let sahabah_trees = get_kv_in_db(db, "sahabah_trees")?.unwrap_or(Value::Null);
        let bookmarks = get_kv_in_db(db, "bookmarks")?.unwrap_or_else(|| json!({ "bookmarks": {}, "logs": [] }));
        let bookmarks_config = get_kv_in_db(db, "bookmarks_config")?.unwrap_or(Value::Null);
        let tilawa_data = get_kv_in_db(db, "tilawa_data")?.unwrap_or(Value::Null);
        let mut misc_data = get_kv_in_db(db, "misc_data")?.unwrap_or(Value::Null);
        if let Some(misc_drawings) = get_kv_in_db(db, "misc_drawings")?.filter(|v| v.is_array()) {
            if misc_data.is_null() {
                misc_data = json!({});
            }
            if let Some(obj) = misc_data.as_object_mut() {
                obj.insert("drawings".to_string(), misc_drawings);
            }
        }
        let global_draft_scratchpad = get_kv_in_db(db, "global_draft_scratchpad")?.unwrap_or(Value::Null);
        let vibevault_config = get_kv_in_db(db, "vibevault_config")?.unwrap_or(Value::Null);
        let external_file_search_roots = get_kv_in_db(db, "external_file_search_roots")?.unwrap_or(Value::Null);
        let workbench_standalone_files = get_kv_in_db(db, "workbench_standalone_files")?.unwrap_or(Value::Null);
        let vv = export_vv_snapshot(db)?;
        let qt = export_quran_all(db)?;
        let snaps = export_snapshots_in_db(db)?;
        Ok((
            masail,
            folders,
            settings,
            sahabah,
            tabiin,
            sahabah_trees,
            bookmarks,
            bookmarks_config,
            tilawa_data,
            misc_data,
            global_draft_scratchpad,
            vibevault_config,
            external_file_search_roots,
            workbench_standalone_files,
            vv,
            qt,
            snaps,
        ))
    })?;

    masail.sort_by(|a, b| {
        let ua = a.get("updatedAt").or_else(|| a.get("createdAt")).and_then(|v| v.as_str()).unwrap_or("");
        let ub = b.get("updatedAt").or_else(|| b.get("createdAt")).and_then(|v| v.as_str()).unwrap_or("");
        ub.cmp(ua)
    });

    let mut attachments = Map::new();
    let mut attachments_skipped = 0usize;
    let att_dir = target.join("Attachments");
    if include_attachments_b64 && att_dir.exists() {
        if let Ok(rd) = fs::read_dir(&att_dir) {
            for ent in rd.filter_map(|e| e.ok()) {
                let name = ent.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                if let Ok(meta) = ent.metadata() {
                    if meta.is_file() {
                        if meta.len() <= 15 * 1024 * 1024 {
                            match fs::read(ent.path()) {
                                Ok(bytes) => {
                                    attachments.insert(name, Value::String(BASE64.encode(bytes)));
                                }
                                Err(_) => {
                                    attachments_skipped += 1;
                                }
                            }
                        } else {
                            attachments_skipped += 1;
                        }
                    }
                }
            }
        }
    }

    let active_masail = masail
        .iter()
        .filter(|m| m.get("isDeleted").and_then(|v| v.as_bool()) != Some(true))
        .count();
    let trashed_masail = masail.len() - active_masail;
    let folders_count = folders.as_array().map(|a| a.len()).unwrap_or(0);
    let has_sahabah = sahabah
        .get("groups")
        .and_then(|v| v.as_array())
        .is_some_and(|a| !a.is_empty());
    let has_tabiin = tabiin
        .get("groups")
        .and_then(|v| v.as_array())
        .is_some_and(|a| !a.is_empty());
    let has_bookmarks = bookmarks
        .get("bookmarks")
        .and_then(|v| v.as_object())
        .is_some_and(|o| !o.is_empty());
    let vv_files = vibevault.get("files").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
    let vv_snips = vibevault.get("snippets").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
    let qt_notes = quran_tadabbur
        .iter()
        .filter(|q| q.get("wordCount").and_then(|v| v.as_i64()).unwrap_or(0) > 0)
        .count();

    Ok(json!({
        "exportedAt": now_iso(),
        "version": "3.0",
        "storageEngine": "sqlite",
        "app": "جامع المسائل وحافظ الصحابة",
        "stats": {
            "totalMasail": masail.len(),
            "activeMasail": active_masail,
            "trashedMasail": trashed_masail,
            "foldersCount": folders_count,
            "attachmentsCount": attachments.len(),
            "attachmentsSkippedCount": attachments_skipped,
            "hasSahabah": has_sahabah,
            "hasTabiin": has_tabiin,
            "hasBookmarks": has_bookmarks,
            "vibeVaultFilesCount": vv_files,
            "vibeVaultSnippetsCount": vv_snips,
            "quranTadabburCount": qt_notes,
            "snapshotsCount": snapshots.len(),
        },
        "settings": settings,
        "folders": folders,
        "masail": masail,
        "snapshots": snapshots,
        "sahabah": sahabah,
        "tabiin": tabiin,
        "sahabahTrees": sahabah_trees,
        "bookmarks": bookmarks,
        "bookmarksConfig": bookmarks_config,
        "tilawaData": tilawa_data,
        "miscData": misc_data,
        "globalDraftScratchpad": global_draft_scratchpad,
        "vibeVaultConfig": vibevault_config,
        "externalFileSearchRoots": external_file_search_roots,
        "workbenchStandaloneFiles": workbench_standalone_files,
        "vibeVault": vibevault,
        "quranTadabbur": quran_tadabbur,
        "attachments": Value::Object(attachments),
    }))
}

pub fn export_sqlite_backup_file(state: &AppState, vault_path: &Path, dest: &Path) -> ApiResult<()> {
    let target = ensure_vault_subdirs(vault_path)?;
    if let Some(p) = dest.parent() {
        fs::create_dir_all(p)?;
    }
    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    state.with_db(&target, |db| {
        let dest_str = dest.to_string_lossy().to_string();
        if db.execute("VACUUM INTO ?1", params![dest_str]).is_err() {
            let _ = db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            fs::copy(target.join(ALJAMI_DB_FILENAME), dest)?;
        }
        Ok(())
    })
}

pub fn restore_or_merge_sqlite_buffer(
    state: &AppState,
    vault_path: &Path,
    db_buf: &[u8],
    replace: bool,
) -> ApiResult<(usize, usize, bool, bool)> {
    let _imp_guard = state
        .import_lock
        .lock()
        .map_err(|_| AppError::internal("Import lock poisoned"))?;
    import_sqlite(state, vault_path, db_buf, replace, None)
}

fn import_sqlite(
    state: &AppState,
    vault_path: &Path,
    db_buf: &[u8],
    replace: bool,
    existing_backup: Option<&str>,
) -> ApiResult<(usize, usize, bool, bool)> {
    if !is_sqlite_buffer(db_buf) {
        return Err(AppError::bad_request(
            "ملف قاعدة البيانات غير صالح (ليس ملف SQLite سليم)",
        ));
    }
    let target = ensure_vault_subdirs(vault_path)?;
    let temp_dir = std::env::temp_dir().join(format!("aljami-db-restore-{}", import_id()));
    fs::create_dir_all(&temp_dir)?;
    let _temp_dir_guard = TempDirGuard(temp_dir.clone());
    let temp_db_path = temp_dir.join(ALJAMI_DB_FILENAME);

    (|| -> ApiResult<(usize, usize, bool, bool)> {
        fs::write(&temp_db_path, db_buf)?;
        let probe = Connection::open(&temp_db_path)?;
        let integrity: String = probe
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap_or_default();
        if integrity != "ok" {
            return Err(AppError::bad_request(
                "فشل فحص سلامة ملف قاعدة البيانات المستورد",
            ));
        }

        let tables: HashSet<String> = {
            let mut stmt = probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")?;
            let set = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .filter_map(|r| r.ok())
                .collect();
            set
        };
        if replace && !tables.contains("masail") {
            return Err(AppError::bad_request(
                "ملف قاعدة البيانات لا يحتوي على جدول المسائل لاستبدال الخزانة — استخدم وضع الدمج لتحديث الإعدادات أو البيانات الجزئية.",
            ));
        }
        if !tables.contains("masail") && !tables.contains("kv_store") {
            return Err(AppError::bad_request(
                "ملف قاعدة البيانات لا يحتوي على جداول جامع المسائل المطلوبة",
            ));
        }
        if tables.contains("kv_store") {
            let kv_cols: HashSet<String> = {
                let mut stmt = probe.prepare("PRAGMA table_info(kv_store)")?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .collect();
                cols
            };
            if !kv_cols.contains("key") || !kv_cols.contains("value_json") || !kv_cols.contains("updated_at") {
                return Err(AppError::bad_request(
                    "بنية جدول kv_store في قاعدة البيانات المستوردة غير متوافقة (تفتقد أعمدة أساسية مثل updated_at). تم إلغاء الاستيراد لحماية خزنتك.",
                ));
            }
        }

        let mut source_masail = Vec::new();
        if tables.contains("masail") {
            let has_extra = {
                let mut stmt = probe.prepare("PRAGMA table_info(masail)")?;
                let found = stmt
                    .query_map([], |r| r.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .any(|c| c == "extra_json");
                found
            };
            let sql = if has_extra {
                "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                        is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json FROM masail"
            } else {
                "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                        is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count FROM masail"
            };
            let mut stmt = probe.prepare(sql)?;
            source_masail = stmt
                .query_map([], |r| hydrate_masala_row(r, true, has_extra))?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| AppError::bad_request(format!("توجد صفوف تالفة أو غير قابلة للقراءة في جدول المسائل: {e}")))?;
        }

        let mut source_folders: Option<Vec<Value>> = None;
        let mut source_settings: Option<Value> = None;
        let mut source_sahabah: Option<Value> = None;
        let mut source_tabiin: Option<Value> = None;
        let mut source_sahabah_trees: Option<Value> = None;
        let mut source_bookmarks: Option<Value> = None;
        let mut source_extra_kv: Vec<(String, Value)> = Vec::new();
        if tables.contains("kv_store") {
            source_folders = get_kv_strict_in_db(&probe, "folders")?.and_then(|v| v.as_array().cloned());
            source_settings = get_kv_strict_in_db(&probe, "settings")?;
            source_sahabah = get_kv_strict_in_db(&probe, "sahabah")?;
            source_tabiin = get_kv_strict_in_db(&probe, "tabiin")?;
            source_sahabah_trees = get_kv_strict_in_db(&probe, "sahabah_trees")?;
            source_bookmarks = get_kv_strict_in_db(&probe, "bookmarks")?;
            for extra_key in [
                "bookmarks_config",
                "tilawa_data",
                "misc_data",
                "misc_drawings",
                "global_draft_scratchpad",
                "vibevault_config",
                "external_file_search_roots",
                "workbench_standalone_files",
            ] {
                if let Some(val) = get_kv_strict_in_db(&probe, extra_key)? {
                    if !val.is_null() {
                        source_extra_kv.push((extra_key.to_string(), val));
                    }
                }
            }
        }

        let mut source_snapshots: Vec<(
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<i64>,
            i64,
            i64,
            i64,
            Option<String>,
            Option<String>,
            String,
        )> = Vec::new();
        if tables.contains("snapshots") {
            let mut snap_cols: HashSet<String> = HashSet::new();
            if let Ok(mut cstmt) = probe.prepare("PRAGMA table_info(snapshots)") {
                if let Ok(crows) = cstmt.query_map([], |r| r.get::<_, String>(1)) {
                    for c in crows.flatten() {
                        snap_cols.insert(c);
                    }
                }
            }
            let stored_expr = if snap_cols.contains("stored_size") { "stored_size" } else { "NULL" };
            let pinned_expr = if snap_cols.contains("pinned") { "COALESCE(pinned, 0)" } else { "0" };
            let base_expr = if snap_cols.contains("base_filename") { "base_filename" } else { "NULL" };
            let hash_expr = if snap_cols.contains("content_hash") { "content_hash" } else { "NULL" };
            let sql = format!(
                "SELECT backup_filename, masala_id, timestamp, reason, label, title, word_count, size, {stored_expr}, {pinned_expr}, {base_expr}, {hash_expr}, payload_json FROM snapshots"
            );
            let mut stmt = probe.prepare(&sql)?;
            source_snapshots = stmt
                .query_map([], |r| {
                    let payload = crate::db::compression::decode_col(r, 12)?.unwrap_or_default();
                    let sz = r.get::<_, Option<i64>>(7)?.unwrap_or(0);
                    let stored_sz = r.get::<_, Option<i64>>(8)?.unwrap_or(sz);
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<i64>>(6)?,
                        sz,
                        stored_sz,
                        r.get::<_, i64>(9).unwrap_or(0),
                        r.get::<_, Option<String>>(10)?,
                        r.get::<_, Option<String>>(11)?,
                        payload,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| AppError::bad_request(format!("توجد صفوف تالفة أو غير قابلة للقراءة في جدول اللقطات: {e}")))?;
        }

        let source_vv = if tables.contains("vibevault_files") || tables.contains("vibevault_snippets") {
            Some(export_vv_snapshot(&probe)?)
        } else {
            None
        };
        let source_qt = if tables.contains("quran_tadabbur") {
            export_quran_all(&probe)?
        } else {
            Vec::new()
        };
        drop(probe);

        let folders_cnt = source_folders.as_ref().map(|a| a.len()).unwrap_or(0);
        let has_sah = source_sahabah.is_some();
        let has_bk = source_bookmarks.is_some();

        if replace {
            if source_masail.is_empty()
                || !source_masail.iter().all(is_well_typed_masala_entry)
                || !source_masail.iter().any(is_valid_masala_entry)
            {
                return Err(AppError::bad_request(
                    "ملف قاعدة البيانات لا يحتوي على مسائل صالحة أو يضم سجلات تالفة لاستبدال الخزانة — استخدم وضع الدمج لتحديث الإعدادات أو البيانات الجزئية دون حذف بحوثك.",
                ));
            }
            // Run full schema init, migration, FTS rebuild & readability verification on the TEMPORARY DB
            // BEFORE touching the live vault database!
            {
                let mut temp_conn = Connection::open(&temp_db_path)?;
                initialize_schema(&temp_conn)?;
                crate::db::connection::ensure_fts_v2_migrated(&mut temp_conn)?;
                let tx = temp_conn.transaction()?;
                rebuild_fts_index(&tx)?;
                let verified_count: i64 =
                    tx.query_row("SELECT COUNT(*) FROM masail", [], |r| r.get(0))?;
                if verified_count < 1 || (verified_count as usize) != source_masail.len() {
                    return Err(AppError::bad_request(
                        "تعذر التحقق من قراءة كامل المسائل داخل قاعدة البيانات المؤقتة بعد الترحيل",
                    ));
                }
                let (_, mut next_set) = merge_settings_in_db(&tx, &target, None, false)?;
                if let Some(obj) = next_set.as_object_mut() {
                    obj.insert(
                        "vaultPath".into(),
                        Value::String(target.to_string_lossy().to_string()),
                    );
                }
                set_kv_in_db(&tx, "settings", &next_set)?;
                set_kv_in_db(
                    &tx,
                    "meta_seeded_v1",
                    &json!({ "seededAt": now_iso(), "source": "db_restore" }),
                )?;
                tx.commit()?;
                // Strictly verify WAL checkpoint reports busy == 0 before closing & copying.
                checkpoint_wal_strict(&temp_conn)?;
                temp_conn
                    .close()
                    .map_err(|(_, e)| AppError::internal(format!("تعذر إغلاق قاعدة البيانات المؤقتة: {e}")))?;
            }

            let (_safety_guard, safety_name) = match existing_backup {
                Some(name) => (None, name.to_owned()),
                None => {
                    let (n, g) = create_pre_restore_safety_backup(state, &target)?;
                    (Some(g), n)
                }
            };
            if let Err(err) = state.replace_vault_db(&target, &temp_db_path) {
                let rb = rollback_db_from_safety_backup(state, &target, &safety_name);
                return Err(attach_rollback_error(err, rb));
            }

            // Verify live DB opens and all core datasets read cleanly right after swap; roll back automatically if not!
            let verify_res = state.with_db(&target, |reopened| {
                let _ = list_masail_in_db(reopened, false)?;
                let _: i64 = reopened.query_row("SELECT COUNT(*) FROM kv_store", [], |r| r.get(0))?;
                let _ = export_snapshots_in_db(reopened)?;
                let _ = export_vv_snapshot(reopened)?;
                let _ = export_quran_all(reopened)?;
                Ok(())
            });
            if let Err(err) = verify_res {
                let rb = rollback_db_from_safety_backup(state, &target, &safety_name);
                return Err(attach_rollback_error(err, rb));
            }
            return Ok((source_masail.len(), folders_cnt, has_sah, has_bk));
        }

        // Merge mode
        let mut merged_folders_cnt = 0;
        let mut merged_masail_cnt = 0;
        state.with_db(&target, |db| {
            let tx = db.transaction()?;
            for m in &source_masail {
                if upsert_masala_merge_if_newer(&tx, m)? {
                    merged_masail_cnt += 1;
                }
            }
            if let Some(ref sf) = source_folders {
                if !sf.is_empty() {
                    let cur = get_kv_in_db(&tx, "folders")?
                        .and_then(|v| v.as_array().cloned())
                        .unwrap_or_default();
                    let (merged, changed) = merge_folders_arrays(&cur, sf);
                    merged_folders_cnt = changed;
                    if changed > 0 {
                        set_kv_in_db(&tx, "folders", &Value::Array(merged))?;
                    }
                }
            }
            if let Some(ref ss) = source_settings {
                if is_meaningful_dataset("settings", ss) {
                    let (_, merged_set) = merge_import_settings_in_db(&tx, &target, Some(ss), false)?;
                    set_kv_in_db(&tx, "settings", &merged_set)?;
                }
            }
            if let Some(ref s_sah) = source_sahabah {
                merge_named_kv_dataset(&tx, "sahabah", s_sah)?;
            }
            if let Some(ref s_tab) = source_tabiin {
                merge_named_kv_dataset(&tx, "tabiin", s_tab)?;
            }
            if let Some(ref s_trees) = source_sahabah_trees {
                merge_named_kv_dataset(&tx, "sahabah_trees", s_trees)?;
            }
            if let Some(ref s_bk) = source_bookmarks {
                merge_named_kv_dataset(&tx, "bookmarks", s_bk)?;
            }
            if !source_snapshots.is_empty() {
                let mut stmt = tx.prepare(
                    "INSERT OR IGNORE INTO snapshots
                       (backup_filename, masala_id, timestamp, reason, label, title, word_count, size, stored_size, pinned, base_filename, content_hash, payload_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                )?;
                for (bf, mid, ts, reason, lbl, ttl, wc, sz, stored_sz, pinned_i, base_fn, chash, pj) in &source_snapshots {
                    if bf.is_empty() || mid.is_empty() {
                        return Err(AppError::bad_request("صف لقطة تالف (معرّف فارغ) داخل قاعدة البيانات المستوردة"));
                    }
                    let pj_val = crate::db::compression::compress_str_to_sqlite_val(pj);
                    let final_stored = crate::db::masail::sqlite_val_byte_len(&pj_val).max(*stored_sz);
                    stmt.execute(params![
                        bf,
                        mid,
                        ts,
                        reason,
                        lbl,
                        ttl,
                        wc,
                        sz,
                        final_stored,
                        pinned_i,
                        base_fn,
                        chash,
                        pj_val
                    ])?;
                }
            }
            if let Some(ref vv) = source_vv {
                import_vv_snapshot(&tx, vv, false)?;
            }
            if !source_qt.is_empty() {
                import_quran(&tx, Some(&source_qt), false)?;
            }
            for (k, v) in &source_extra_kv {
                if k == "misc_data" {
                    let mut rest = v.clone();
                    if let Some(draw_val) = rest.as_object_mut().and_then(|o| o.remove("drawings")) {
                        merge_extra_kv_in_db(&tx, "misc_drawings", &draw_val)?;
                    }
                    merge_extra_kv_in_db(&tx, "misc_data", &rest)?;
                } else {
                    merge_extra_kv_in_db(&tx, k, v)?;
                }
            }
            set_kv_in_db(
                &tx,
                "meta_seeded_v1",
                &json!({ "seededAt": now_iso(), "source": "db_merge" }),
            )?;
            tx.commit()?;
            Ok(())
        })?;
        Ok((merged_masail_cnt, merged_folders_cnt, has_sah, has_bk))
    })()
}

pub fn apply_vault_import_payload(
    state: &AppState,
    vault_path: &Path,
    payload: &Value,
    replace: bool,
) -> ApiResult<(usize, usize, usize, bool, bool)> {
    let target = ensure_vault_subdirs(vault_path)?;
    if let Some(db_b64) = payload.get("dbBase64").and_then(|v| v.as_str()) {
        let stripped = db_b64.split(";base64,").nth(1).unwrap_or(db_b64);
        let clean: String = stripped.chars().filter(|c| !c.is_whitespace()).collect();
        let buf = BASE64
            .decode(clean.as_bytes())
            .map_err(|_| AppError::bad_request("بيانات SQLite المشفرة غير صالحة"))?;
        let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &buf, replace)?;
        return Ok((mc, fc, 0, sah, bk));
    }

    let _imp_guard = state
        .import_lock
        .lock()
        .map_err(|_| AppError::internal("Import lock poisoned"))?;

    let resolved: Value = if let Some(raw_str) = payload.as_str() {
        parse_saved_data_bundle_text(raw_str)
            .or_else(|| serde_json::from_str::<Value>(raw_str).ok())
            .unwrap_or(Value::Null)
    } else if let Some(bundle_str) = payload.get("rawBundleText").and_then(|v| v.as_str()) {
        parse_saved_data_bundle_text(bundle_str).unwrap_or_else(|| payload.clone())
    } else {
        payload.clone()
    };

    let stage = std::env::temp_dir().join(format!("aljami_json_stage_{}", import_id()));
    fs::create_dir(&stage)?;
    let _stage_guard = TempDirGuard(stage.clone());
    import_json_snapshot(state, &target, resolved, replace, &stage)
}

// The caller owns the stage. A full JSON snapshot inside a ZIP shares the
// archive's stage, transaction and recovery point, including loose attachments.
fn import_json_snapshot(
    state: &AppState,
    target: &Path,
    resolved: Value,
    replace: bool,
    stage_dir: &Path,
) -> ApiResult<(usize, usize, usize, bool, bool)> {
    let att_dir = target.join("Attachments");
    let mut imported_masail: Vec<Value> = Vec::new();
    let mut imported_folders: Vec<Value> = Vec::new();
    let mut imported_settings: Option<Value> = None;
    let mut imported_sahabah: Option<Value> = None;
    let mut imported_tabiin: Option<Value> = None;
    let mut imported_sahabah_trees: Option<Value> = None;
    let mut imported_bookmarks: Option<Value> = None;
    let mut imported_bookmarks_cfg: Option<Value> = None;
    let mut imported_tilawa: Option<Value> = None;
    let mut imported_misc: Option<Value> = None;
    let mut imported_global_draft: Option<Value> = None;
    let mut imported_vv_cfg: Option<Value> = None;
    let mut imported_ext_roots: Option<Value> = None;
    let mut imported_wb_files: Option<Value> = None;
    let mut imported_vv: Option<Value> = None;
    let mut imported_qt: Option<Vec<Value>> = None;
    let mut imported_snapshots: Vec<Value> = Vec::new();
    let mut imported_attachments: Map<String, Value> = Map::new();
    let has_snapshots_array_field = match resolved.as_object().and_then(|o| o.get("snapshots")) {
        Some(Value::Array(_)) => true,
        Some(Value::Null) | None => false,
        Some(_) => {
            return Err(AppError::bad_request(
                "حقل اللقطات (snapshots) في النسخة المستوردة غير صالح (يجب أن يكون مصفوفة)",
            ));
        }
    };

    if let Some(arr) = resolved.as_array() {
        imported_masail = arr.clone();
    } else if let Some(obj) = resolved.as_object() {
        if let Some(arr) = obj.get("masail").and_then(|v| v.as_array()) {
            imported_masail = arr.clone();
        } else if obj.contains_key("id") && (obj.contains_key("content") || obj.contains_key("title")) {
            imported_masail.push(resolved.clone());
        }
        if let Some(arr) = obj.get("folders").and_then(|v| v.as_array()) {
            imported_folders = arr.clone();
        }
        if let Some(s) = obj.get("settings").filter(|v| v.is_object()) {
            imported_settings = Some(s.clone());
        }
        if let Some(s) = obj.get("sahabah").filter(|v| v.is_object()) {
            imported_sahabah = Some(s.clone());
        }
        if let Some(s) = obj.get("tabiin").filter(|v| v.is_object()) {
            imported_tabiin = Some(s.clone());
        }
        if let Some(s) = obj.get("sahabahTrees").filter(|v| v.is_object()) {
            imported_sahabah_trees = Some(s.clone());
        }
        if let Some(s) = obj.get("bookmarks").filter(|v| v.is_object()) {
            imported_bookmarks = Some(s.clone());
        }
        if let Some(s) = obj.get("bookmarksConfig").filter(|v| v.is_object()) {
            imported_bookmarks_cfg = Some(s.clone());
        }
        if let Some(s) = obj.get("tilawaData").filter(|v| v.is_object()) {
            imported_tilawa = Some(s.clone());
        }
        if let Some(s) = obj.get("miscData").filter(|v| v.is_object()) {
            imported_misc = Some(s.clone());
        }
        if let Some(s) = obj.get("globalDraftScratchpad").filter(|v| v.is_object()) {
            imported_global_draft = Some(s.clone());
        }
        if let Some(s) = obj.get("vibeVaultConfig").filter(|v| v.is_object()) {
            imported_vv_cfg = Some(s.clone());
        }
        if let Some(a) = obj.get("externalFileSearchRoots").filter(|v| v.is_array()) {
            imported_ext_roots = Some(a.clone());
        }
        if let Some(a) = obj.get("workbenchStandaloneFiles").filter(|v| v.is_array()) {
            imported_wb_files = Some(a.clone());
        }
        if let Some(vv_val) = obj.get("vibeVault") {
            if !vv_val.is_null() {
                if !vv_val.is_object() {
                    return Err(AppError::bad_request(
                        "حقل vibeVault في النسخة المستوردة غير صالح (يجب أن يكون كائناً)",
                    ));
                }
                validate_vv_snapshot_payload(vv_val)?;
                imported_vv = Some(vv_val.clone());
            }
        }
        if let Some(qt_val) = obj.get("quranTadabbur") {
            if !qt_val.is_null() {
                let Some(arr) = qt_val.as_array() else {
                    return Err(AppError::bad_request(
                        "حقل quranTadabbur في النسخة المستوردة غير صالح (يجب أن يكون مصفوفة)",
                    ));
                };
                validate_quran_import_items(arr)?;
                imported_qt = Some(arr.clone());
            }
        }
        if let Some(arr) = obj.get("snapshots").and_then(|v| v.as_array()) {
            imported_snapshots = arr.clone();
        }
        if let Some(att) = obj.get("attachments").and_then(|v| v.as_object()) {
            imported_attachments = att.clone();
        }
    }

    if replace {
        let has_valid_masail =
            !imported_masail.is_empty() && imported_masail.iter().all(is_valid_masala_entry);
        if !has_valid_masail {
            return Err(AppError::bad_request(
                "ملف النسخة لا يحتوي على مسائل صالحة لاستبدال الخزانة كاملةً — استخدم وضع الدمج لتحديث الإعدادات أو البيانات الجزئية دون حذف بحوثك.",
            ));
        }
    } else if !imported_masail.is_empty() && !imported_masail.iter().all(is_valid_masala_entry) {
        return Err(AppError::bad_request(
            "ملف النسخة يحتوي على سجلات مسائل تالفة أو غير مكتملة — تم إلغاء الدمج لحماية خزنتك.",
        ));
    }

    if !imported_snapshots.is_empty() {
        validate_snapshot_entries(&imported_snapshots)?;
    }

    let mut att_restored = 0usize;
    let stage_att_dir = stage_dir.join("Attachments");
    fs::create_dir_all(&stage_att_dir)?;
    {
        if !imported_attachments.is_empty() {
            let mut total_decoded_bytes: u64 = 0;
            for (name, b64_val) in &imported_attachments {
                let Some(b64_str) = b64_val.as_str() else {
                    return Err(AppError::bad_request(format!(
                        "بيانات المرفق {name} في ملف JSON غير صالحة"
                    )));
                };
                if !is_safe_attachment_filename(name) {
                    return Err(AppError::bad_request(format!(
                        "اسم المرفق {name} غير صالح"
                    )));
                }
                let clean: String = b64_str.chars().filter(|c| !c.is_whitespace()).collect();
                let bytes = BASE64.decode(clean.as_bytes()).map_err(|_| {
                    AppError::bad_request(format!("فشل فك ترميز Base64 للمرفق {name}"))
                })?;
                if bytes.len() as u64 > MAX_ZIP_ATT_ENTRY_BYTES {
                    return Err(AppError::bad_request(format!(
                        "حجم المرفق {name} يتجاوز الحد المسموح"
                    )));
                }
                total_decoded_bytes = total_decoded_bytes.saturating_add(bytes.len() as u64);
                if total_decoded_bytes > MAX_ZIP_TOTAL_EXTRACTED_BYTES {
                    return Err(AppError::bad_request(
                        "إجمالي حجم المرفقات داخل ملف JSON يتجاوز الحد المسموح",
                    ));
                }
                // Explicit ZIP files take precedence over duplicate embedded data.
                let staged = stage_att_dir.join(name);
                if staged.try_exists()? {
                    continue;
                }
                fs::write(staged, bytes).map_err(|e| {
                    AppError::internal(format!("تعذر تجهيز المرفق {name}: {e}"))
                })?;
            }
        }

        // Also stage inline base64 images inside Masail / global draft before touching live Attachments/
        for item in &mut imported_masail {
            if let Some(content) = item.get_mut("content") {
                extract_base64_images_from_doc(content, &stage_att_dir);
            }
            if let Some(draft_c) = item.get_mut("draftContent") {
                extract_base64_images_from_doc(draft_c, &stage_att_dir);
            }
        }
        if let Some(ref mut gd) = imported_global_draft {
            if let Some(doc_val) = gd.get_mut("doc") {
                extract_base64_images_from_doc(doc_val, &stage_att_dir);
            }
        }

        let has_staged_files = fs::read_dir(&stage_att_dir)?.next().transpose()?.is_some();
        let safety_opt = if replace || has_staged_files {
            Some(create_pre_restore_safety_backup(state, target)?)
        } else {
            None
        };
        let safety_name_opt = safety_opt.as_ref().map(|(n, _)| n.clone());

        let mut saved_folders_count = 0usize;
        let mut saved_masail_count = 0usize;

        state.with_db(target, |db| {
            let tx = db.transaction()?;
            if replace {
                tx.execute_batch(
                    "DELETE FROM masail;
                     DELETE FROM masail_fts;",
                )?;
                if has_snapshots_array_field {
                    tx.execute("DELETE FROM snapshots", [])?;
                }
                // The VibeVault and Quran importers own their validated replacements.
                let misc_has_drawings = imported_misc
                    .as_ref()
                    .and_then(|v| v.as_object())
                    .is_some_and(|o| o.contains_key("drawings"));
                for (present, key) in [
                    (imported_sahabah_trees.is_some(), "sahabah_trees"),
                    (imported_bookmarks_cfg.is_some(), "bookmarks_config"),
                    (imported_tilawa.is_some(), "tilawa_data"),
                    (imported_misc.is_some(), "misc_data"),
                    (misc_has_drawings, "misc_drawings"),
                    (imported_global_draft.is_some(), "global_draft_scratchpad"),
                    (imported_vv_cfg.is_some(), "vibevault_config"),
                    (imported_ext_roots.is_some(), "external_file_search_roots"),
                    (imported_wb_files.is_some(), "workbench_standalone_files"),
                ] {
                    if present {
                        tx.execute("DELETE FROM kv_store WHERE key = ?1", params![key])?;
                    }
                }
            }
            // Two-pass ID assignment: reserve all explicit IDs first, skip identical duplicates,
            // and disambiguate distinct documents sharing the same explicit ID so none are silently discarded.
            let mut used_ids: HashSet<String> = imported_masail
                .iter()
                .filter_map(|v| {
                    v.get("id")
                        .and_then(|idv| idv.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                })
                .collect();
            let mut seen_by_id: HashMap<String, Vec<Value>> = HashMap::new();
            let ms = crate::state::now_millis();

            for (idx, mut item) in imported_masail.into_iter().enumerate() {
                let orig_id = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string());
                let content_sig = masala_content_identity(&item);

                let chosen_id = match orig_id {
                    Some(ref eid) => {
                        let bucket = seen_by_id.entry(eid.clone()).or_default();
                        if bucket.is_empty() {
                            bucket.push(content_sig);
                            eid.clone()
                        } else if bucket.iter().any(|prev| prev == &content_sig) {
                            // Exact duplicate entry inside the same payload: skip without inflating count.
                            continue;
                        } else {
                            let base = if crate::db::masail::is_valid_masala_id(eid) {
                                eid.clone()
                            } else {
                                format!("mas_{ms}")
                            };
                            let mut n = 2usize;
                            let mut candidate = format!("{base}_{n}");
                            while used_ids.contains(&candidate)
                                || (!replace && masala_exists_in_db(&tx, &candidate)?)
                            {
                                n = n.saturating_add(1);
                                candidate = format!("{base}_{n}");
                            }
                            used_ids.insert(candidate.clone());
                            bucket.push(content_sig);
                            candidate
                        }
                    }
                    None => {
                        let mut n = idx;
                        let mut candidate = format!("mas_{ms}_{n}");
                        while used_ids.contains(&candidate)
                            || (!replace && masala_exists_in_db(&tx, &candidate)?)
                        {
                            n = n.saturating_add(1);
                            candidate = format!("mas_{ms}_{n}");
                        }
                        used_ids.insert(candidate.clone());
                        candidate
                    }
                };
                if let Some(obj) = item.as_object_mut() {
                    obj.insert("id".into(), Value::String(chosen_id));
                }
                if replace {
                    fill_default_masala_timestamps(&mut item);
                    upsert_masala_in_open_db(&tx, &item)?;
                    saved_masail_count += 1;
                } else if upsert_masala_merge_if_newer(&tx, &item)? {
                    saved_masail_count += 1;
                }
            }

            if !imported_folders.is_empty() {
                if replace {
                    saved_folders_count = imported_folders.len();
                    set_kv_in_db(&tx, "folders", &Value::Array(imported_folders))?;
                } else {
                    let cur = get_kv_in_db(&tx, "folders")?
                        .and_then(|v| v.as_array().cloned())
                        .unwrap_or_default();
                    let (merged, changed) = merge_folders_arrays(&cur, &imported_folders);
                    saved_folders_count = changed;
                    if changed > 0 {
                        set_kv_in_db(&tx, "folders", &Value::Array(merged))?;
                    }
                }
            }

            if let Some(ref iset) = imported_settings {
                let (_, next_set) = merge_import_settings_in_db(&tx, target, Some(iset), replace)?;
                set_kv_in_db(&tx, "settings", &next_set)?;
            }
            if let Some(ref sah) = imported_sahabah {
                if replace {
                    if sah.get("groups").and_then(|v| v.as_array()).is_some() {
                        set_kv_in_db(&tx, "sahabah", sah)?;
                    }
                } else {
                    merge_named_kv_dataset(&tx, "sahabah", sah)?;
                }
            }
            if let Some(ref tab) = imported_tabiin {
                if replace {
                    if tab.get("groups").and_then(|v| v.as_array()).is_some() {
                        set_kv_in_db(&tx, "tabiin", tab)?;
                    }
                } else {
                    merge_named_kv_dataset(&tx, "tabiin", tab)?;
                }
            }
            if let Some(ref st) = imported_sahabah_trees {
                if replace {
                    if st.get("trees").and_then(|v| v.as_array()).is_some() {
                        set_kv_in_db(&tx, "sahabah_trees", st)?;
                    }
                } else {
                    merge_named_kv_dataset(&tx, "sahabah_trees", st)?;
                }
            }
            if let Some(ref bk) = imported_bookmarks {
                if replace {
                    set_kv_in_db(&tx, "bookmarks", bk)?;
                } else {
                    merge_named_kv_dataset(&tx, "bookmarks", bk)?;
                }
            }
            if let Some(ref bc) = imported_bookmarks_cfg {
                if replace {
                    set_kv_in_db(&tx, "bookmarks_config", bc)?;
                } else {
                    merge_extra_kv_in_db(&tx, "bookmarks_config", bc)?;
                }
            }
            if let Some(ref td) = imported_tilawa {
                if replace {
                    set_kv_in_db(&tx, "tilawa_data", td)?;
                } else {
                    merge_extra_kv_in_db(&tx, "tilawa_data", td)?;
                }
            }
            if let Some(ref md) = imported_misc {
                let mut rest = md.clone();
                if let Some(draw_val) = rest.as_object_mut().and_then(|o| o.remove("drawings")) {
                    if replace {
                        set_kv_in_db(&tx, "misc_drawings", &draw_val)?;
                    } else {
                        merge_extra_kv_in_db(&tx, "misc_drawings", &draw_val)?;
                    }
                }
                if replace {
                    set_kv_in_db(&tx, "misc_data", &rest)?;
                } else {
                    merge_extra_kv_in_db(&tx, "misc_data", &rest)?;
                }
            }
            if let Some(ref gd) = imported_global_draft {
                if replace {
                    set_kv_in_db(&tx, "global_draft_scratchpad", gd)?;
                } else {
                    merge_extra_kv_in_db(&tx, "global_draft_scratchpad", gd)?;
                }
            }
            if let Some(ref vc) = imported_vv_cfg {
                if replace {
                    set_kv_in_db(&tx, "vibevault_config", vc)?;
                } else {
                    merge_extra_kv_in_db(&tx, "vibevault_config", vc)?;
                }
            }
            if let Some(ref er) = imported_ext_roots {
                if replace {
                    set_kv_in_db(&tx, "external_file_search_roots", er)?;
                } else {
                    merge_extra_kv_in_db(&tx, "external_file_search_roots", er)?;
                }
            }
            if let Some(ref wb) = imported_wb_files {
                if replace {
                    set_kv_in_db(&tx, "workbench_standalone_files", wb)?;
                } else {
                    merge_extra_kv_in_db(&tx, "workbench_standalone_files", wb)?;
                }
            }
            if let Some(ref vv) = imported_vv {
                import_vv_snapshot(&tx, vv, replace)?;
            }
            if let Some(ref qt) = imported_qt {
                import_quran(&tx, Some(qt), replace)?;
            }
            if !imported_snapshots.is_empty() {
                import_snapshot_values_in_db(&tx, &imported_snapshots, replace)?;
            }

            set_kv_in_db(
                &tx,
                "meta_seeded_v1",
                &json!({ "seededAt": now_iso(), "source": "import" }),
            )?;
            tx.commit()?;
            Ok(())
        })?;

        if has_staged_files {
            match commit_staged_attachments(&stage_att_dir, &att_dir) {
                Ok(m) => att_restored = m,
                Err(err) => {
                    if let Some(sname) = safety_name_opt {
                        let rb = rollback_db_from_safety_backup(state, target, &sname);
                        return Err(attach_rollback_error(err, rb));
                    }
                    return Err(err);
                }
            }
        }

        Ok((
            saved_masail_count,
            saved_folders_count,
            att_restored,
            imported_sahabah.is_some(),
            imported_bookmarks.is_some(),
        ))
    }
}

/// Validates `aljami_auto_YYYY-MM-DD[_HHMMSS].db[.zst]` and returns the `YYYY-MM-DD` slice.
fn parse_auto_backup_date(name: &str) -> Option<&str> {
    let rest = name.strip_prefix(AUTO_BACKUP_PREFIX)?;
    let core = rest.strip_suffix(".zst").unwrap_or(rest).strip_suffix(".db")?;
    let b = core.as_bytes();
    if b.len() != 10 && b.len() != 17 {
        return None;
    }
    if !b[0..4].iter().all(u8::is_ascii_digit)
        || b[4] != b'-'
        || !b[5..7].iter().all(u8::is_ascii_digit)
        || b[7] != b'-'
        || !b[8..10].iter().all(u8::is_ascii_digit)
    {
        return None;
    }
    if b.len() == 17 && (b[10] != b'_' || !b[11..17].iter().all(u8::is_ascii_digit)) {
        return None;
    }
    Some(&core[..10])
}

pub fn list_auto_backups(vault_path: &Path) -> Vec<Value> {
    let backups_dir = vault_path.join("Backups");
    if !backups_dir.exists() {
        return Vec::new();
    }
    let mut items = Vec::new();
    if let Ok(rd) = fs::read_dir(&backups_dir) {
        for ent in rd.filter_map(|e| e.ok()) {
            let name = ent.file_name().to_string_lossy().to_string();
            let Some(date_str) = parse_auto_backup_date(&name) else {
                continue;
            };
            let Ok(meta) = ent.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let created_at = meta
                .modified()
                .ok()
                .map(system_time_iso)
                .unwrap_or_else(now_iso);
            items.push(json!({
                "filename": name,
                "date": date_str,
                "size": meta.len(),
                "createdAt": created_at,
                "compressed": name.ends_with(".zst"),
            }));
        }
    }
    items.sort_by(|a, b| {
        let fa = a.get("filename").and_then(|v| v.as_str()).unwrap_or("");
        let fb = b.get("filename").and_then(|v| v.as_str()).unwrap_or("");
        fb.cmp(fa)
    });
    items
}

pub fn ensure_daily_auto_backup(
    state: &AppState,
    vault_path: &Path,
    force: bool,
) -> ApiResult<Value> {
    let target = ensure_vault_subdirs(vault_path)?;
    let backups_dir = target.join("Backups");
    fs::create_dir_all(&backups_dir)?;

    let ymd = local_ymd_now();
    let daily_zst_name = format!("{AUTO_BACKUP_PREFIX}{ymd}.db.zst");
    let daily_raw_name = format!("{AUTO_BACKUP_PREFIX}{ymd}.db");
    let daily_zst_path = backups_dir.join(&daily_zst_name);
    let daily_raw_path = backups_dir.join(&daily_raw_name);

    let max_retained = state
        .with_db(&target, |db| get_kv_in_db(db, "settings"))
        .ok()
        .flatten()
        .and_then(|v| v.get("maxAutoBackups").and_then(|n| n.as_u64()))
        .map(|n| (n as usize).clamp(3, 30))
        .unwrap_or(AUTO_BACKUP_MAX_RETAINED);

    let prune = || -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(&backups_dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .filter(|n| parse_auto_backup_date(n).is_some())
                    .collect()
            })
            .unwrap_or_default();
        names.sort_by(|a, b| b.cmp(a));
        let mut removed = Vec::new();
        if names.len() > max_retained {
            for stale in &names[max_retained..] {
                if fs::remove_file(backups_dir.join(stale)).is_ok() {
                    removed.push(stale.clone());
                }
            }
        }
        removed
    };

    if !force && (daily_zst_path.exists() || daily_raw_path.exists()) {
        let existing_name = if daily_zst_path.exists() {
            daily_zst_name
        } else {
            daily_raw_name
        };
        let pruned = prune();
        let backups = list_auto_backups(&target);
        return Ok(json!({
            "success": true,
            "created": false,
            "filename": existing_name,
            "pruned": pruned,
            "backups": backups,
        }));
    }

    let filename = if force && (daily_zst_path.exists() || daily_raw_path.exists()) {
        let hms = local_hms_compact_now();
        format!("{AUTO_BACKUP_PREFIX}{ymd}_{hms}.db.zst")
    } else {
        daily_zst_name
    };

    let id = import_id();
    let tmp_db_path = backups_dir.join(format!(".tmp_{ymd}_{id}.db"));
    let _tmp_db_guard = TempPathGuard(tmp_db_path.clone());
    export_sqlite_backup_file(state, &target, &tmp_db_path)?;

    // Verify exported snapshot DB integrity before rotating daily backups
    let check_ok = Connection::open_with_flags(
        &tmp_db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .and_then(|c| c.query_row("PRAGMA quick_check(1)", [], |r| r.get::<_, String>(0)))
    .map(|res| res.eq_ignore_ascii_case("ok"))
    .unwrap_or(false);
    if !check_ok {
        return Err(AppError::internal(
            "فشل فحص سلامة قاعدة البيانات قبل النسخ الاحتياطي التلقائي",
        ));
    }

    let final_path = backups_dir.join(&filename);
    let (raw_len, comp_len) = compress_file_zstd_streaming(&tmp_db_path, &final_path, 15)?;
    drop(_tmp_db_guard);

    let pruned = prune();
    let backups = list_auto_backups(&target);
    Ok(json!({
        "success": true,
        "created": true,
        "filename": filename,
        "compressed": true,
        "rawSize": raw_len,
        "size": comp_len,
        "pruned": pruned,
        "backups": backups,
    }))
}

pub fn restore_auto_backup(state: &AppState, vault_path: &Path, filename: &str) -> ApiResult<Value> {
    if parse_auto_backup_date(filename).is_none() {
        return Err(AppError::bad_request("اسم ملف النسخة التلقائية غير صالح"));
    }
    let _imp_guard = state
        .import_lock
        .lock()
        .map_err(|_| AppError::internal("Import lock poisoned"))?;
    let target = ensure_vault_subdirs(vault_path)?;
    let backups_dir = target.join("Backups");
    let resolved = backups_dir.join(filename);
    if !resolved.exists() {
        return Err(AppError::not_found("ملف النسخة الاحتياطية التلقائية غير موجود"));
    }
    let file_bytes = fs::read(&resolved)?;
    let is_zst_magic = file_bytes.len() >= 4 && file_bytes[..4] == [0x28, 0xB5, 0x2F, 0xFD];
    let db_buf = if filename.ends_with(".zst") || is_zst_magic {
        decode_zstd_capped(&file_bytes[..], MAX_ZSTD_DECOMPRESSED_BYTES, "النسخة الاحتياطية")?
    } else {
        file_bytes
    };
    if !is_sqlite_buffer(&db_buf) {
        return Err(AppError::bad_request(
            "ملف النسخة التلقائية تالف أو ليس قاعدة بيانات SQLite صالحة",
        ));
    }

    let (safety_name, _safety_guard) = create_pre_restore_safety_backup(state, &target)?;
    let (mc, fc, sah, bk) = import_sqlite(state, &target, &db_buf, true, Some(&safety_name))?;
    Ok(json!({
        "success": true,
        "importedMasailCount": mc,
        "importedFoldersCount": fc,
        "restoredSahabah": sah,
        "restoredBookmarks": bk,
        "safetySnapshotFilename": safety_name,
        "restoredFrom": filename,
    }))
}

pub fn import_zip_archive_path(
    state: &AppState,
    vault_path: &Path,
    file_path: &Path,
    replace: bool,
) -> ApiResult<(usize, usize, usize, bool, bool)> {
    let target = ensure_vault_subdirs(vault_path)?;
    let mut head = [0u8; 16];
    let head_len = {
        let mut f = fs::File::open(file_path)?;
        f.read(&mut head).unwrap_or(0)
    };
    let head_slice = &head[..head_len];

    // Transparently handle Zstd-compressed .db.zst or .json.zst
    if head_slice.len() >= 4 && head_slice[..4] == [0x28, 0xB5, 0x2F, 0xFD] {
        let f = fs::File::open(file_path)?;
        let decoded = decode_zstd_capped(f, MAX_ZSTD_DECOMPRESSED_BYTES, "ملف Zstd")?;
        if is_sqlite_buffer(&decoded) {
            let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &decoded, replace)?;
            return Ok((mc, fc, 0, sah, bk));
        }
        if let Ok(val) = serde_json::from_slice::<Value>(&decoded) {
            return apply_vault_import_payload(state, vault_path, &val, replace);
        }
        return Err(AppError::bad_request("محتوى ملف Zstd غير مدعوم أو تالف"));
    }

    // Direct SQLite database file (.db / .sqlite)
    if head_slice == SQLITE_MAGIC_HEADER {
        let bytes = read_to_vec_capped(
            fs::File::open(file_path)?,
            MAX_ZSTD_DECOMPRESSED_BYTES,
            "ملف قاعدة البيانات",
        )?;
        let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &bytes, replace)?;
        return Ok((mc, fc, 0, sah, bk));
    }

    let _imp_guard = state
        .import_lock
        .lock()
        .map_err(|_| AppError::internal("Import lock poisoned"))?;

    let zip_file = fs::File::open(file_path)?;
    let mut archive = zip::ZipArchive::new(zip_file)
        .map_err(|e| AppError::bad_request(format!("تعذر فتح ملف ZIP: {e}")))?;

    // PASS 1: Validate archive contents BEFORE touching the live database or extracting attachments!
    let mut has_sqlite_db = false;
    let mut has_full_backup_json = false;
    let mut has_masail_entries = false;
    let mut has_structured_entries = false;
    for i in 0..archive.len() {
        let file = archive
            .by_index(i)
            .map_err(|e| AppError::bad_request(format!("أرشيف ZIP تالف عند العنصر {i}: {e}")))?;
        if file.is_dir() {
            continue;
        }
        let Some(canonical) = normalize_backup_entry_path(file.name()) else {
            continue;
        };
        if canonical == ALJAMI_DB_FILENAME {
            has_sqlite_db = true;
        } else if canonical == "AL_JAMI_FULL_BACKUP.json" {
            has_full_backup_json = true;
        } else if canonical.starts_with("Masail/") && canonical.ends_with(".json") {
            has_masail_entries = true;
        } else if matches!(
            canonical.as_str(),
            "Folders/folder_tree.json"
                | "Sahabah/sahabah_data.json"
                | "Sahabah/tabiin_data.json"
                | "Sahabah/sahabah_trees.json"
                | "Bookmarks/my_bookmarks.json"
                | "settings.json"
        ) {
            has_structured_entries = true;
        }
    }

    if replace && !has_sqlite_db && !has_full_backup_json && !has_masail_entries && !has_structured_entries {
        return Err(AppError::bad_request(
            "الأرشيف لا يحتوي على قاعدة بيانات أو مسائل للاستبدال (قد يكون أرشيف مرفقات فقط). تم إلغاء الاستبدال لحماية خزنتك.",
        ));
    }

    // Stage attachments into a temporary directory so a failed DB/JSON validation NEVER mutates live Attachments/.
    let stage_dir = std::env::temp_dir().join(format!("aljami_att_stage_{}", import_id()));
    fs::create_dir(&stage_dir)?;
    let _stage_dir_guard = TempDirGuard(stage_dir.clone());
    let stage_att_dir = stage_dir.join("Attachments");
    let att_dir = target.join("Attachments");

    (|| -> ApiResult<(usize, usize, usize, bool, bool)> {
        fs::create_dir_all(&stage_att_dir)?;
        let mut sqlite_bytes: Option<Vec<u8>> = None;
        let mut full_backup_json: Option<String> = None;
        let mut other_entries: Vec<(String, Vec<u8>)> = Vec::new();
        let mut total_extracted_bytes: u64 = 0;
        let mut total_ram_bytes: u64 = 0;

        for i in 0..archive.len() {
            let file = archive
                .by_index(i)
                .map_err(|e| AppError::internal(format!("خطأ في قراءة أرشيف ZIP: {e}")))?;
            if file.is_dir() {
                continue;
            }
            let Some(canonical) = normalize_backup_entry_path(file.name()) else {
                continue;
            };
            if let Some(att_name) = canonical.strip_prefix("Attachments/") {
                if !att_name.is_empty() && !att_name.contains('/') && !att_name.starts_with('.') {
                    use std::io::Write;
                    let remaining = MAX_ZIP_TOTAL_EXTRACTED_BYTES.saturating_sub(total_extracted_bytes);
                    let entry_cap = MAX_ZIP_ATT_ENTRY_BYTES.min(remaining);
                    let mut out_f = fs::File::create(stage_att_dir.join(att_name))?;
                    let copied = copy_capped(file, &mut out_f, entry_cap, att_name)?;
                    total_extracted_bytes = total_extracted_bytes.saturating_add(copied);
                    out_f.flush()?;
                }
                continue;
            }
            let remaining_total = MAX_ZIP_TOTAL_EXTRACTED_BYTES.saturating_sub(total_extracted_bytes);
            let remaining_ram = MAX_RAM_NON_ATT_TOTAL_BYTES.saturating_sub(total_ram_bytes);
            let entry_cap = MAX_ZIP_NON_ATT_ENTRY_BYTES.min(remaining_total).min(remaining_ram);
            let data = read_to_vec_capped(file, entry_cap, &canonical)?;
            total_extracted_bytes = total_extracted_bytes.saturating_add(data.len() as u64);
            total_ram_bytes = total_ram_bytes.saturating_add(data.len() as u64);
            if canonical == ALJAMI_DB_FILENAME {
                sqlite_bytes = Some(data);
            } else if canonical == "AL_JAMI_FULL_BACKUP.json" {
                let txt = String::from_utf8(data)
                    .map_err(|_| AppError::bad_request("ملف AL_JAMI_FULL_BACKUP.json ليس بترميز UTF-8 صالح"))?;
                full_backup_json = Some(txt);
            } else {
                other_entries.push((canonical, data));
            }
        }

        // Branch 1: Archive contains SQLite aljami.db -> snapshot safety backup, restore DB, then commit staged attachments with coordinated rollback!
        if let Some(db_bytes) = sqlite_bytes {
            let safety_opt = if replace || fs::read_dir(&stage_att_dir)?.next().transpose()?.is_some() {
                Some(create_pre_restore_safety_backup(state, &target)?)
            } else {
                None
            };
            let safety_name = safety_opt.as_ref().map(|(n, _)| n.clone());
            let (mc, fc, sah, bk) = import_sqlite(state, &target, &db_bytes, replace, safety_name.as_deref())?;
            let moved = match commit_staged_attachments(&stage_att_dir, &att_dir) {
                Ok(m) => m,
                Err(err) => {
                    if let Some(sname) = safety_name {
                        let rb = rollback_db_from_safety_backup(state, &target, &sname);
                        return Err(attach_rollback_error(err, rb));
                    }
                    return Err(err);
                }
            };
            return Ok((mc, fc, moved, sah, bk));
        }

        // Branch 2: Validate ALL JSON entries strictly BEFORE modifying DB or creating safety backup!
        let mut parsed_masail: Vec<(String, Value)> = Vec::new();
        let mut parsed_folders: Option<Vec<Value>> = None;
        let mut parsed_sahabah: Option<Value> = None;
        let mut parsed_tabiin: Option<Value> = None;
        let mut parsed_sahabah_trees: Option<Value> = None;
        let mut parsed_bookmarks: Option<Value> = None;
        let mut parsed_settings: Option<Value> = None;

        for (canonical, data) in &other_entries {
            if !canonical.ends_with(".json") {
                continue;
            }
            let is_masala = canonical.starts_with("Masail/");
            let is_known_struct = matches!(
                canonical.as_str(),
                "Folders/folder_tree.json"
                    | "Sahabah/sahabah_data.json"
                    | "Sahabah/tabiin_data.json"
                    | "Sahabah/sahabah_trees.json"
                    | "Bookmarks/my_bookmarks.json"
                    | "settings.json"
            );
            if !is_masala && !is_known_struct {
                continue;
            }
            let txt = std::str::from_utf8(data).map_err(|_| {
                AppError::bad_request(format!("الملف {canonical} داخل الأرشيف تالف (ترميز غير صالح)"))
            })?;
            let val: Value = serde_json::from_str(txt).map_err(|e| {
                AppError::bad_request(format!("الملف {canonical} داخل الأرشيف بصيغة JSON غير صالحة: {e}"))
            })?;

            if is_masala {
                if !is_valid_masala_entry(&val) {
                    return Err(AppError::bad_request(format!(
                        "الملف {canonical} لا يمثل مسألة صالحة — تم إلغاء الاستيراد لحماية خزنتك."
                    )));
                }
                parsed_masail.push((canonical.clone(), val));
            } else if canonical == "Folders/folder_tree.json" {
                let Some(arr) = val.as_array() else {
                    return Err(AppError::bad_request("ملف Folders/folder_tree.json ليس مصفوفة صالحة"));
                };
                if !arr.is_empty() {
                    parsed_folders = Some(arr.clone());
                }
            } else if canonical == "Sahabah/sahabah_data.json" {
                if is_meaningful_dataset("sahabah", &val) {
                    parsed_sahabah = Some(val);
                }
            } else if canonical == "Sahabah/tabiin_data.json" {
                if is_meaningful_dataset("tabiin", &val) {
                    parsed_tabiin = Some(val);
                }
            } else if canonical == "Sahabah/sahabah_trees.json" {
                if is_meaningful_dataset("sahabahTrees", &val) {
                    parsed_sahabah_trees = Some(val);
                }
            } else if canonical == "Bookmarks/my_bookmarks.json" {
                if is_meaningful_dataset("bookmarks", &val) {
                    parsed_bookmarks = Some(val);
                }
            } else if canonical == "settings.json" {
                if is_valid_non_empty_json_object(&val) {
                    parsed_settings = Some(val);
                }
            }
        }

        let parsed_full_snapshot: Option<Value> = if let Some(ref full_txt) = full_backup_json {
            let v: Value = serde_json::from_str(full_txt).map_err(|e| {
                AppError::bad_request(format!("ملف AL_JAMI_FULL_BACKUP.json غير صالح: {e}"))
            })?;
            // Reject malformed `masail` entries inside AL_JAMI_FULL_BACKUP.json instead of silently ignoring the file.
            if let Some(m_val) = v.get("masail") {
                if !m_val.is_null() {
                    let Some(m_arr) = m_val.as_array() else {
                        return Err(AppError::bad_request(
                            "حقل masail داخل AL_JAMI_FULL_BACKUP.json غير صالح",
                        ));
                    };
                    if !m_arr.is_empty() && !m_arr.iter().all(is_valid_masala_entry) {
                        return Err(AppError::bad_request(
                            "ملف AL_JAMI_FULL_BACKUP.json يحتوي على سجلات مسائل تالفة أو غير مكتملة",
                        ));
                    }
                }
            }
            if has_valid_full_backup_payload(&v)
                || (!replace && has_valid_partial_full_backup_payload(&v))
                || (!parsed_masail.is_empty() && has_valid_partial_full_backup_payload(&v))
            {
                Some(v)
            } else {
                None
            }
        } else {
            None
        };

        let has_valid_structured = !parsed_masail.is_empty()
            || parsed_folders.is_some()
            || parsed_sahabah.is_some()
            || parsed_tabiin.is_some()
            || parsed_sahabah_trees.is_some()
            || parsed_bookmarks.is_some()
            || parsed_settings.is_some();

        if replace && parsed_masail.is_empty() && parsed_full_snapshot.is_none() {
            return Err(AppError::bad_request(
                "الأرشيف لا يحتوي على مسائل أو قاعدة بيانات كاملة للاستبدال — استخدم وضع الدمج لتحديث الإعدادات أو البيانات الجزئية دون حذف بحوثك.",
            ));
        }

        // Two-pass legacy Masail/*.json ID assignment:
        // Pass A reserves ALL valid explicit IDs first so generated fallback hashes can NEVER collide with them.
        let mut used_ids: HashSet<String> = HashSet::new();
        let mut explicit_ids: Vec<Option<String>> = Vec::with_capacity(parsed_masail.len());
        for (_, val) in &parsed_masail {
            let ex = val
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| crate::db::masail::is_valid_masala_id(s))
                .map(|s| s.to_string());
            if let Some(ref eid) = ex {
                used_ids.insert(eid.clone());
            }
            explicit_ids.push(ex);
        }
        let mut normalized_legacy_masail: Vec<Value> = Vec::with_capacity(parsed_masail.len());
        let mut seen_explicit: HashSet<String> = HashSet::new();
        for (idx, ((canonical, mut val), ex_opt)) in parsed_masail
            .into_iter()
            .zip(explicit_ids.into_iter())
            .enumerate()
        {
            let raw_stem = Path::new(&canonical)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("mas");
            let has_non_ascii = raw_stem.chars().any(|c| !c.is_ascii());
            let safe_stem: String = raw_stem
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
                .take(60)
                .collect();
            let base_id = if has_non_ascii || safe_stem.trim_matches('_').is_empty() {
                let prefix = safe_stem.trim_matches('_');
                let h = short_stable_hash(raw_stem);
                if prefix.is_empty() {
                    format!("mas_{h}")
                } else {
                    format!("{prefix}_{h}")
                }
            } else {
                safe_stem
            };
            if let Some(obj) = val.as_object_mut() {
                let chosen_id = match ex_opt {
                    Some(existing_id) if seen_explicit.insert(existing_id.clone()) => existing_id,
                    _ => {
                        let mut candidate = base_id.clone();
                        let mut n = idx;
                        while used_ids.contains(&candidate) {
                            candidate = format!("{base_id}_{n}");
                            n = n.saturating_add(1);
                        }
                        used_ids.insert(candidate.clone());
                        candidate
                    }
                };
                obj.insert("id".into(), Value::String(chosen_id));
                // Do NOT inject `now_iso()` before merging with AL_JAMI_FULL_BACKUP.json,
                // otherwise an undated legacy doc would look newer than a dated snapshot record.
            }
            normalized_legacy_masail.push(val);
        }

        // Unify AL_JAMI_FULL_BACKUP.json + legacy Masail/*.json + sidecars into one recovery point and transaction.
        if let Some(mut snapshot) = parsed_full_snapshot {
            let obj = snapshot.as_object_mut()
                .ok_or_else(|| AppError::bad_request("بيانات النسخة غير صالحة"))?;
            if !normalized_legacy_masail.is_empty() {
                let cur_arr = obj
                    .get("masail")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let merged_masail = if cur_arr.is_empty() {
                    normalized_legacy_masail
                } else {
                    merge_value_array_by_key(&cur_arr, &normalized_legacy_masail, Some("id"))
                };
                obj.insert("masail".into(), Value::Array(merged_masail));
            }
            for (key, sidecar) in [
                ("folders", parsed_folders.map(Value::Array)),
                ("sahabah", parsed_sahabah),
                ("tabiin", parsed_tabiin),
                ("sahabahTrees", parsed_sahabah_trees),
                ("bookmarks", parsed_bookmarks),
                ("settings", parsed_settings),
            ] {
                if let Some(value) = sidecar {
                    match (key, obj.get_mut(key)) {
                        ("settings", Some(Value::Object(settings))) => {
                            if let Value::Object(defaults) = value {
                                // Recursive merge so e.g. `settings.ai: {}` in snapshot doesn't wipe `settings.json`'s `ai`.
                                let merged = merge_dataset_objects(&defaults, settings, &[], &["ai"]);
                                *settings = merged;
                            }
                        }
                        ("folders", Some(Value::Array(folders))) if !replace || folders.is_empty() => {
                            if let Value::Array(base) = value {
                                *folders = merge_value_array_by_key(&base, folders, Some("id"));
                            }
                        }
                        ("sahabah" | "tabiin", Some(Value::Object(existing_o))) => {
                            if !is_meaningful_dataset(key, &Value::Object(existing_o.clone())) {
                                obj.insert(key.into(), value);
                            } else if let Value::Object(src_o) = value {
                                let merged = merge_dataset_objects(
                                    &src_o,
                                    existing_o,
                                    &[("groups", Some("id"))],
                                    &["stats"],
                                );
                                *existing_o = merged;
                            }
                        }
                        ("sahabahTrees", Some(Value::Object(existing_o))) => {
                            if !is_meaningful_dataset(key, &Value::Object(existing_o.clone())) {
                                obj.insert(key.into(), value);
                            } else if let Value::Object(src_o) = value {
                                let merged = merge_dataset_objects(&src_o, existing_o, &[("trees", Some("id"))], &[]);
                                *existing_o = merged;
                            }
                        }
                        ("bookmarks", Some(Value::Object(existing_o))) => {
                            if !is_meaningful_dataset(key, &Value::Object(existing_o.clone())) {
                                obj.insert(key.into(), value);
                            } else if let Value::Object(src_o) = value {
                                let merged = merge_dataset_objects(
                                    &src_o,
                                    existing_o,
                                    &[("logs", Some("id"))],
                                    &["bookmarks"],
                                );
                                *existing_o = merged;
                            }
                        }
                        (k, Some(existing_val)) if !is_meaningful_dataset(k, existing_val) => {
                            obj.insert(k.into(), value);
                        }
                        (_, None | Some(Value::Null)) => { obj.insert(key.into(), value); }
                        _ => {}
                    }
                }
            }
            return import_json_snapshot(state, &target, snapshot, replace, &stage_dir);
        }

        // Do NOT inject `now_iso()` before merge comparisons so undated legacy docs
        // never masquerade as newer than dated local research records.
        // Stage inline base64 images (content + draftContent) BEFORE opening the DB transaction.
        for val in &mut normalized_legacy_masail {
            if let Some(content) = val.get_mut("content") {
                extract_base64_images_from_doc(content, &stage_att_dir);
            }
            if let Some(draft_c) = val.get_mut("draftContent") {
                extract_base64_images_from_doc(draft_c, &stage_att_dir);
            }
        }

        let mut masail_extracted = 0usize;
        let mut folders_extracted = 0usize;
        let mut sahabah_extracted = false;
        let mut bookmarks_extracted = false;
        let has_any_staged_att = fs::read_dir(&stage_att_dir)?.next().transpose()?.is_some();
        let safety_opt = if replace || has_any_staged_att || has_valid_structured {
            Some(create_pre_restore_safety_backup(state, &target)?)
        } else {
            None
        };
        let safety_name_opt = safety_opt.as_ref().map(|(n, _)| n.clone());

        if has_valid_structured {
            state.with_db(&target, |db| {
                let tx = db.transaction()?;
                if replace {
                    tx.execute_batch(
                        "DELETE FROM masail;
                         DELETE FROM masail_fts;",
                    )?;
                }
                for mut val in normalized_legacy_masail {
                    if replace {
                        fill_default_masala_timestamps(&mut val);
                        upsert_masala_in_open_db(&tx, &val)?;
                        masail_extracted += 1;
                    } else if upsert_masala_merge_if_newer(&tx, &val)? {
                        masail_extracted += 1;
                    }
                }
                if let Some(arr) = parsed_folders {
                    if replace {
                        folders_extracted = arr.len();
                        set_kv_in_db(&tx, "folders", &Value::Array(arr))?;
                    } else {
                        let cur = get_kv_in_db(&tx, "folders")?
                            .and_then(|v| v.as_array().cloned())
                            .unwrap_or_default();
                        let (merged, changed) = merge_folders_arrays(&cur, &arr);
                        folders_extracted = changed;
                        if changed > 0 {
                            set_kv_in_db(&tx, "folders", &Value::Array(merged))?;
                        }
                    }
                }
                if let Some(val) = parsed_sahabah {
                    if replace {
                        set_kv_in_db(&tx, "sahabah", &val)?;
                        sahabah_extracted = true;
                    } else if merge_named_kv_dataset(&tx, "sahabah", &val)? {
                        sahabah_extracted = true;
                    }
                }
                if let Some(val) = parsed_tabiin {
                    if replace {
                        set_kv_in_db(&tx, "tabiin", &val)?;
                        sahabah_extracted = true;
                    } else if merge_named_kv_dataset(&tx, "tabiin", &val)? {
                        sahabah_extracted = true;
                    }
                }
                if let Some(val) = parsed_sahabah_trees {
                    if replace {
                        set_kv_in_db(&tx, "sahabah_trees", &val)?;
                        sahabah_extracted = true;
                    } else if merge_named_kv_dataset(&tx, "sahabah_trees", &val)? {
                        sahabah_extracted = true;
                    }
                }
                if let Some(val) = parsed_bookmarks {
                    if replace {
                        set_kv_in_db(&tx, "bookmarks", &val)?;
                        bookmarks_extracted = true;
                    } else if merge_named_kv_dataset(&tx, "bookmarks", &val)? {
                        bookmarks_extracted = true;
                    }
                }
                if let Some(val) = parsed_settings {
                    let (_, next_set) = merge_import_settings_in_db(&tx, &target, Some(&val), replace)?;
                    set_kv_in_db(&tx, "settings", &next_set)?;
                }
                set_kv_in_db(
                    &tx,
                    "meta_seeded_v1",
                    &json!({ "seededAt": now_iso(), "source": "zip_import" }),
                )?;
                tx.commit()?;
                Ok(())
            })?;
        }

        let moved = match commit_staged_attachments(&stage_att_dir, &att_dir) {
            Ok(m) => m,
            Err(err) => {
                if has_valid_structured {
                    if let Some(sname) = safety_name_opt {
                        let rb = rollback_db_from_safety_backup(state, &target, &sname);
                        return Err(attach_rollback_error(err, rb));
                    }
                }
                return Err(err);
            }
        };
        Ok((
            masail_extracted,
            folders_extracted,
            moved,
            sahabah_extracted,
            bookmarks_extracted,
        ))
    })()
}

fn is_already_compressed_attachment(name: &str) -> bool {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "webp" | "jpg" | "jpeg" | "png" | "gif" | "avif" | "opus" | "ogg" | "mp3" | "mp4" | "m4a" | "webm" | "pdf" | "zip" | "zst"
    )
}

pub fn build_zip_backup_bytes(state: &AppState, vault_path: &Path) -> ApiResult<Vec<u8>> {
    use std::io::Write;
    let target = ensure_vault_subdirs(vault_path)?;
    let temp_db = std::env::temp_dir().join(format!("aljami_zip_{}.db", import_id()));
    let _temp_guard = TempPathGuard(temp_db.clone());
    export_sqlite_backup_file(state, &target, &temp_db)?;

    let buf = Vec::new();
    let cursor = std::io::Cursor::new(buf);
    let mut zip_w = zip::ZipWriter::new(cursor);
    let deflate_opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let store_opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored);

    let db_bytes = fs::read(&temp_db)
        .map_err(|e| AppError::internal(format!("تعذر قراءة نسخة قاعدة البيانات: {e}")))?;
    drop(_temp_guard);
    zip_w
        .start_file(ALJAMI_DB_FILENAME, deflate_opts)
        .map_err(|e| AppError::internal(format!("فشل بدء أرشفة قاعدة البيانات: {e}")))?;
    zip_w
        .write_all(&db_bytes)
        .map_err(|e| AppError::internal(format!("فشل كتابة قاعدة البيانات بالأرشيف: {e}")))?;

    let att_dir = target.join("Attachments");
    if att_dir.exists() {
        for ent in fs::read_dir(&att_dir)?.filter_map(|e| e.ok()) {
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            if ent.metadata().map(|m| m.is_file()).unwrap_or(false) {
                let data = fs::read(ent.path())?;
                let file_opts = if is_already_compressed_attachment(&name) {
                    store_opts
                } else {
                    deflate_opts
                };
                zip_w
                    .start_file(format!("Attachments/{name}"), file_opts)
                    .map_err(|e| AppError::internal(format!("فشل أرشفة المرفق {name}: {e}")))?;
                zip_w
                    .write_all(&data)
                    .map_err(|e| AppError::internal(format!("فشل كتابة المرفق {name}: {e}")))?;
            }
        }
    }

    let finished = zip_w
        .finish()
        .map_err(|e| AppError::internal(format!("فشل ضغط الأرشيف: {e}")))?;
    Ok(finished.into_inner())
}

pub fn import_zip_archive_bytes(
    state: &AppState,
    vault_path: &Path,
    bytes: &[u8],
    replace: bool,
) -> ApiResult<(usize, usize, usize, bool, bool)> {
    let temp_path = std::env::temp_dir().join(format!(
        "aljami_import_bytes_{}.bin",
        import_id()
    ));
    let _temp_guard = TempPathGuard(temp_path.clone());
    fs::write(&temp_path, bytes)?;
    import_zip_archive_path(state, vault_path, &temp_path, replace)
}

#[cfg(test)]
mod tests {
    use super::{
        apply_vault_import_payload, build_complete_vault_snapshot, export_sqlite_backup_file,
        export_quran_all, export_vv_snapshot, import_id,
        import_zip_archive_bytes, parse_auto_backup_date, parse_saved_data_bundle_text,
        restore_or_merge_sqlite_buffer,
    };
    use crate::db::connection::{get_kv_in_db, set_kv_in_db};
    use crate::db::masail::{create_masala_backup_with_opts, list_masala_backups_in_db, list_masail_in_db, save_masala_in_db};
    use crate::state::AppState;
    use serde_json::{json, Value};
    use std::fs;
    use std::io::Write;

    #[test]
    fn replace_zip_rejects_attachment_only_archive_without_wiping_vault() {
        let tmp = std::env::temp_dir().join(format!("aljami_snap_test1_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();
        state
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "m1", "title": "بحث مهم", "plainText": "محتوى أصلي" }), &att_dir)?;
                Ok(())
            })
            .unwrap();

        let mut zip_buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_buf));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("Attachments/orphan.png", opts).unwrap();
            zw.write_all(b"fake-png").unwrap();
            zw.finish().unwrap();
        }

        let err = import_zip_archive_bytes(&state, &tmp, &zip_buf, true).unwrap_err();
        assert!(err.message.contains("لا يحتوي"));

        let count = state
            .with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len()))
            .unwrap();
        assert_eq!(count, 1);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn json_backup_roundtrip_preserves_snapshots_in_replace_mode() {
        let tmp = std::env::temp_dir().join(format!("aljami_snap_test2_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();
        state
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "m1", "title": "مسألة التوثيق", "plainText": "نسخة أولى" }), &att_dir)?;
                create_masala_backup_with_opts(db, "m1", Some("manual"), Some("لقطة 1"), true)?;
                Ok(())
            })
            .unwrap();

        let exported = build_complete_vault_snapshot(&state, &tmp, false).unwrap();
        assert_eq!(exported["stats"]["snapshotsCount"], 1);
        assert_eq!(exported["snapshots"].as_array().unwrap().len(), 1);

        apply_vault_import_payload(&state, &tmp, &exported, true).unwrap();

        let snaps = state
            .with_db(&tmp, |db| list_masala_backups_in_db(db, "m1"))
            .unwrap();
        assert_eq!(snaps.len(), 1);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn sqlite_merge_preserves_tilawa_misc_and_global_draft() {
        let base = std::env::temp_dir().join(format!("aljami_snap_test3_dst_{}", crate::state::now_millis()));
        let src = std::env::temp_dir().join(format!("aljami_snap_test3_src_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&src);
        fs::create_dir_all(&base).unwrap();
        fs::create_dir_all(&src).unwrap();

        let state_dst = AppState::new(base.clone());
        let state_src = AppState::new(src.clone());

        state_src
            .with_db(&src, |db| {
                set_kv_in_db(db, "tilawa_data", &json!({ "tracks": [{ "index": 3, "label": "بصوتي" }] }))?;
                set_kv_in_db(db, "misc_data", &json!({ "events": [{ "id": "ev1", "title": "اختبار" }] }))?;
                set_kv_in_db(db, "misc_drawings", &json!([{ "id": "d1", "name": "رسم" }]))?;
                set_kv_in_db(db, "global_draft_scratchpad", &json!({ "plainText": "مسودة هامة" }))?;
                Ok(())
            })
            .unwrap();

        let exported_db = src.join("export.db");
        export_sqlite_backup_file(&state_src, &src, &exported_db).unwrap();
        let db_bytes = fs::read(&exported_db).unwrap();

        restore_or_merge_sqlite_buffer(&state_dst, &base, &db_bytes, false).unwrap();

        state_dst
            .with_db(&base, |db| {
                assert_eq!(get_kv_in_db(db, "tilawa_data")?.unwrap()["tracks"][0]["label"], "بصوتي");
                assert_eq!(get_kv_in_db(db, "misc_data")?.unwrap()["events"][0]["id"], "ev1");
                assert_eq!(get_kv_in_db(db, "misc_drawings")?.unwrap()[0]["id"], "d1");
                assert_eq!(get_kv_in_db(db, "global_draft_scratchpad")?.unwrap()["plainText"], "مسودة هامة");
                Ok(())
            })
            .unwrap();

        state_dst.close_all_dbs();
        state_src.close_all_dbs();
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&src);
    }

    #[test]
    fn replace_zip_rejects_malformed_masala_and_empty_settings_without_wiping_vault() {
        let tmp = std::env::temp_dir().join(format!("aljami_adv_test1_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();

        state
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "m1", "title": "بحث أصلي", "plainText": "لا يحذف" }), &att_dir)?;
                Ok(())
            })
            .unwrap();

        // 1. Malformed Masail/broken.json
        let mut bad_masala_zip = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut bad_masala_zip));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("Masail/broken.json", opts).unwrap();
            zw.write_all(b"{ not valid json").unwrap();
            zw.finish().unwrap();
        }
        assert!(import_zip_archive_bytes(&state, &tmp, &bad_masala_zip, true).is_err());

        // 2. Empty settings.json `{}`
        let mut empty_settings_zip = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut empty_settings_zip));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("settings.json", opts).unwrap();
            zw.write_all(b"{}").unwrap();
            zw.finish().unwrap();
        }
        assert!(import_zip_archive_bytes(&state, &tmp, &empty_settings_zip, true).is_err());

        let count = state
            .with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len()))
            .unwrap();
        assert_eq!(count, 1);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn failed_zip_with_invalid_db_does_not_overwrite_existing_attachment() {
        let tmp = std::env::temp_dir().join(format!("aljami_adv_test2_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();
        fs::write(att_dir.join("existing.txt"), b"ORIGINAL").unwrap();

        let mut bad_zip = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut bad_zip));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("aljami.db", opts).unwrap();
            zw.write_all(b"NOT A SQLITE FILE").unwrap();
            zw.start_file("Attachments/existing.txt", opts).unwrap();
            zw.write_all(b"CHANGED").unwrap();
            zw.finish().unwrap();
        }

        assert!(import_zip_archive_bytes(&state, &tmp, &bad_zip, true).is_err());
        assert_eq!(fs::read_to_string(att_dir.join("existing.txt")).unwrap(), "ORIGINAL");

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn sqlite_merge_preserves_both_populated_destination_and_source_datasets() {
        let base = std::env::temp_dir().join(format!("aljami_adv_test3_dst_{}", crate::state::now_millis()));
        let src = std::env::temp_dir().join(format!("aljami_adv_test3_src_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&src);
        fs::create_dir_all(&base).unwrap();
        fs::create_dir_all(&src).unwrap();

        let state_dst = AppState::new(base.clone());
        let state_src = AppState::new(src.clone());

        state_dst
            .with_db(&base, |db| {
                set_kv_in_db(db, "tilawa_data", &json!({
                    "tracks": [{ "index": 2, "label": "Track 2" }],
                    "clips": [{ "id": "c_local", "title": "Local Clip" }],
                    "recentReciters": ["minshawi"]
                }))?;
                set_kv_in_db(db, "misc_data", &json!({
                    "events": [{ "id": "ev_local", "title": "Local Event" }],
                    "pads": [{ "id": "p_local", "title": "Local Pad" }],
                    "acknowledgedReminders": ["ev_local@2026-12-01"]
                }))?;
                set_kv_in_db(db, "global_draft_scratchpad", &json!({
                    "plainText": "مسودة محلية مهمة"
                }))?;
                Ok(())
            })
            .unwrap();

        state_src
            .with_db(&src, |db| {
                set_kv_in_db(db, "tilawa_data", &json!({
                    "tracks": [{ "index": 1, "label": "Track 1" }],
                    "clips": [{ "id": "c_src", "title": "Source Clip" }],
                    "recentReciters": ["husary"]
                }))?;
                set_kv_in_db(db, "misc_data", &json!({
                    "events": [{ "id": "ev_src", "title": "Source Event" }],
                    "pads": [{ "id": "p_src", "title": "Source Pad" }],
                    "acknowledgedReminders": ["ev_src@2026-12-02"]
                }))?;
                set_kv_in_db(db, "global_draft_scratchpad", &json!({
                    "plainText": "مسودة مستوردة مهمة"
                }))?;
                Ok(())
            })
            .unwrap();

        let exported_db = src.join("export.db");
        export_sqlite_backup_file(&state_src, &src, &exported_db).unwrap();
        let db_bytes = fs::read(&exported_db).unwrap();

        restore_or_merge_sqlite_buffer(&state_dst, &base, &db_bytes, false).unwrap();

        state_dst
            .with_db(&base, |db| {
                let td = get_kv_in_db(db, "tilawa_data")?.unwrap();
                assert_eq!(td["tracks"].as_array().unwrap().len(), 2);
                assert_eq!(td["clips"].as_array().unwrap().len(), 2);
                assert_eq!(td["recentReciters"].as_array().unwrap().len(), 2);

                let md = get_kv_in_db(db, "misc_data")?.unwrap();
                assert_eq!(md["events"].as_array().unwrap().len(), 2);
                assert_eq!(md["pads"].as_array().unwrap().len(), 2);
                assert_eq!(md["acknowledgedReminders"].as_array().unwrap().len(), 2);

                let gd = get_kv_in_db(db, "global_draft_scratchpad")?.unwrap();
                let txt = gd["plainText"].as_str().unwrap();
                assert!(txt.contains("مسودة محلية مهمة"));
                assert!(txt.contains("مسودة مستوردة مهمة"));
                Ok(())
            })
            .unwrap();

        state_dst.close_all_dbs();
        state_src.close_all_dbs();
        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&src);
    }

    #[test]
    fn replace_zip_rejects_metadata_only_settings_archive() {
        let tmp = std::env::temp_dir().join(format!("aljami_t3_meta_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();

        state
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "m1", "title": "بحث أصلي", "plainText": "لا يحذف" }), &att_dir)?;
                Ok(())
            })
            .unwrap();

        let mut zip_buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_buf));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("settings.json", opts).unwrap();
            zw.write_all(br#"{"theme":"dark"}"#).unwrap();
            zw.finish().unwrap();
        }
        assert!(import_zip_archive_bytes(&state, &tmp, &zip_buf, true).is_err());

        let count = state
            .with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len()))
            .unwrap();
        assert_eq!(count, 1);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn zip_rejects_corrupted_crc_attachment_without_installing_it() {
        let tmp = std::env::temp_dir().join(format!("aljami_t3_crc_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();
        fs::write(att_dir.join("doc.txt"), b"SAFE_ORIGINAL").unwrap();

        let mut zip_buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_buf));
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            zw.start_file("Attachments/doc.txt", opts).unwrap();
            zw.write_all(b"UNIQUEPAYLOAD").unwrap();
            zw.finish().unwrap();
        }
        let pos = zip_buf
            .windows(b"UNIQUEPAYLOAD".len())
            .position(|w| w == b"UNIQUEPAYLOAD")
            .expect("payload bytes must be present");
        zip_buf[pos] = b'X';

        assert!(import_zip_archive_bytes(&state, &tmp, &zip_buf, false).is_err());
        assert_eq!(fs::read_to_string(att_dir.join("doc.txt")).unwrap(), "SAFE_ORIGINAL");

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn json_merge_preserves_both_populated_destination_and_source_datasets() {
        let tmp = std::env::temp_dir().join(format!("aljami_t3_jsonmerge_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        state
            .with_db(&tmp, |db| {
                set_kv_in_db(db, "tilawa_data", &json!({
                    "tracks": [{ "index": 2, "label": "Track 2" }],
                    "clips": [{ "id": "c1", "title": "Local" }]
                }))?;
                set_kv_in_db(db, "misc_data", &json!({
                    "events": [{ "id": "e1", "title": "Local Event" }],
                    "pads": [{ "id": "p1", "title": "Local Pad" }]
                }))?;
                set_kv_in_db(db, "misc_drawings", &json!([{ "id": "d1", "name": "Local Drawing" }]))?;
                set_kv_in_db(db, "global_draft_scratchpad", &json!({ "plainText": "مسودة أصلية" }))?;
                Ok(())
            })
            .unwrap();

        let incoming = json!({
            "tilawaData": {
                "tracks": [{ "index": 1, "label": "Track 1" }],
                "clips": [{ "id": "c2", "title": "Incoming" }]
            },
            "miscData": {
                "events": [{ "id": "e2", "title": "Incoming Event" }],
                "pads": [{ "id": "p2", "title": "Incoming Pad" }],
                "drawings": [{ "id": "d2", "name": "Incoming Drawing" }]
            },
            "globalDraftScratchpad": { "plainText": "مسودة واردة" }
        });
        apply_vault_import_payload(&state, &tmp, &incoming, false).unwrap();

        state
            .with_db(&tmp, |db| {
                let td = get_kv_in_db(db, "tilawa_data")?.unwrap();
                assert_eq!(td["tracks"].as_array().unwrap().len(), 2);
                assert_eq!(td["clips"].as_array().unwrap().len(), 2);
                let md = get_kv_in_db(db, "misc_data")?.unwrap();
                assert_eq!(md["events"].as_array().unwrap().len(), 2);
                assert_eq!(md["pads"].as_array().unwrap().len(), 2);
                let dr = get_kv_in_db(db, "misc_drawings")?.unwrap();
                assert_eq!(dr.as_array().unwrap().len(), 2);
                let gd = get_kv_in_db(db, "global_draft_scratchpad")?.unwrap();
                let txt = gd["plainText"].as_str().unwrap();
                assert!(txt.contains("مسودة أصلية") && txt.contains("مسودة واردة"));
                Ok(())
            })
            .unwrap();

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn failed_attachment_install_rolls_back_replaced_database() {
        let tmp = std::env::temp_dir().join(format!("aljami_t3_rb_{}", crate::state::now_millis()));
        let src = std::env::temp_dir().join(format!("aljami_t3_rb_src_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        let _ = fs::remove_dir_all(&src);
        fs::create_dir_all(&tmp).unwrap();
        fs::create_dir_all(&src).unwrap();

        let state_dst = AppState::new(tmp.clone());
        let state_src = AppState::new(src.clone());
        let dst_att = tmp.join("Attachments");
        fs::create_dir_all(&dst_att).unwrap();
        fs::create_dir_all(dst_att.join("conflict.png")).unwrap();

        state_dst
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "orig1", "title": "أصل 1", "plainText": "نص" }), &dst_att)?;
                save_masala_in_db(db, &json!({ "id": "orig2", "title": "أصل 2", "plainText": "نص" }), &dst_att)?;
                Ok(())
            })
            .unwrap();

        let src_att = src.join("Attachments");
        fs::create_dir_all(&src_att).unwrap();
        state_src
            .with_db(&src, |db| {
                save_masala_in_db(db, &json!({ "id": "new1", "title": "جديد", "plainText": "نص" }), &src_att)?;
                Ok(())
            })
            .unwrap();
        let src_db_path = src.join("aljami.db");
        export_sqlite_backup_file(&state_src, &src, &src_db_path).unwrap();
        let src_db_bytes = fs::read(&src_db_path).unwrap();

        let mut zip_buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_buf));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("aljami.db", opts).unwrap();
            zw.write_all(&src_db_bytes).unwrap();
            zw.start_file("Attachments/conflict.png", opts).unwrap();
            zw.write_all(b"DATA").unwrap();
            zw.finish().unwrap();
        }

        assert!(import_zip_archive_bytes(&state_dst, &tmp, &zip_buf, true).is_err());

        let count = state_dst
            .with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len()))
            .unwrap();
        assert_eq!(count, 2);

        state_dst.close_all_dbs();
        state_src.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
        let _ = fs::remove_dir_all(&src);
    }

    #[test]
    fn replace_sqlite_rejects_metadata_only_and_incompatible_kv_store_without_damaging_live_db() {
        let tmp = std::env::temp_dir().join(format!("aljami_t4_sq_{}", crate::state::now_millis()));
        let bad1 = std::env::temp_dir().join(format!("aljami_t4_sq_meta_{}.db", crate::state::now_millis()));
        let bad2 = std::env::temp_dir().join(format!("aljami_t4_sq_schema_{}.db", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        let _ = fs::remove_file(&bad1);
        let _ = fs::remove_file(&bad2);
        fs::create_dir_all(&tmp).unwrap();

        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();
        state
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "m1", "title": "أصل 1", "plainText": "نص" }), &att_dir)?;
                save_masala_in_db(db, &json!({ "id": "m2", "title": "أصل 2", "plainText": "نص" }), &att_dir)?;
                Ok(())
            })
            .unwrap();

        // 1. Metadata-only kv_store SQLite DB
        {
            let conn = rusqlite::Connection::open(&bad1).unwrap();
            conn.execute_batch(
                "CREATE TABLE kv_store (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
                 INSERT INTO kv_store VALUES ('settings', '{\"theme\":\"dark\"}', '2026-12-01');",
            ).unwrap();
        }
        let b1 = fs::read(&bad1).unwrap();
        assert!(restore_or_merge_sqlite_buffer(&state, &tmp, &b1, true).is_err());

        // 2. Incompatible kv_store missing updated_at column
        {
            let conn = rusqlite::Connection::open(&bad2).unwrap();
            conn.execute_batch(
                "CREATE TABLE kv_store (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
                 INSERT INTO kv_store VALUES ('settings', '{\"theme\":\"dark\"}');",
            ).unwrap();
        }
        let b2 = fs::read(&bad2).unwrap();
        assert!(restore_or_merge_sqlite_buffer(&state, &tmp, &b2, true).is_err());

        let count = state
            .with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len()))
            .unwrap();
        assert_eq!(count, 2);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
        let _ = fs::remove_file(&bad1);
        let _ = fs::remove_file(&bad2);
    }

    #[test]
    fn zip_full_json_legacy_merge_and_direct_json_all_roll_back_on_attachment_failure() {
        let tmp = std::env::temp_dir().join(format!("aljami_t4_allrb_{}", crate::state::now_millis()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");
        fs::create_dir_all(&att_dir).unwrap();
        // Force attachment installation failure via colliding directory name
        fs::create_dir_all(att_dir.join("conflict.png")).unwrap();

        state
            .with_db(&tmp, |db| {
                save_masala_in_db(db, &json!({ "id": "orig1", "title": "أصل 1", "plainText": "نص" }), &att_dir)?;
                save_masala_in_db(db, &json!({ "id": "orig2", "title": "أصل 2", "plainText": "نص" }), &att_dir)?;
                Ok(())
            })
            .unwrap();

        // 1. ZIP containing AL_JAMI_FULL_BACKUP.json + colliding attachment (Replace)
        let full_json_payload = json!({
            "masail": [{ "id": "new1", "title": "جديد", "plainText": "نص" }],
            "attachments": {}
        });
        let mut zip_full_json = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_full_json));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("AL_JAMI_FULL_BACKUP.json", opts).unwrap();
            zw.write_all(full_json_payload.to_string().as_bytes()).unwrap();
            zw.start_file("Attachments/conflict.png", opts).unwrap();
            zw.write_all(b"DATA").unwrap();
            zw.finish().unwrap();
        }
        assert!(import_zip_archive_bytes(&state, &tmp, &zip_full_json, true).is_err());
        assert_eq!(state.with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len())).unwrap(), 2);

        // 2. ZIP containing individual Masail/*.json + colliding attachment (Merge)
        let mut zip_legacy_merge = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_legacy_merge));
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("Masail/extra.json", opts).unwrap();
            zw.write_all(r#"{"id":"extra","title":"إضافة","plainText":"نص"}"#.as_bytes()).unwrap();
            zw.start_file("Attachments/conflict.png", opts).unwrap();
            zw.write_all(b"DATA").unwrap();
            zw.finish().unwrap();
        }
        assert!(import_zip_archive_bytes(&state, &tmp, &zip_legacy_merge, false).is_err());
        assert_eq!(state.with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len())).unwrap(), 2);

        // 3. Direct JSON Replace with unwritable colliding attachment
        let direct_json = json!({
            "masail": [{ "id": "new1", "title": "جديد", "plainText": "نص" }],
            "attachments": {
                "conflict.png": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, b"IMGDATA")
            }
        });
        assert!(apply_vault_import_payload(&state, &tmp, &direct_json, true).is_err());
        assert_eq!(state.with_db(&tmp, |db| Ok(list_masail_in_db(db, true)?.len())).unwrap(), 2);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn mixed_zip_uses_one_recovery_point_for_sidecars_json_and_loose_files() {
        let tmp = std::env::temp_dir().join(format!("aljami_mixed_{}", super::import_id()));
        fs::create_dir(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att = tmp.join("Attachments");
        fs::create_dir_all(att.join("z-conflict.txt")).unwrap();
        fs::write(att.join("a.txt"), b"ORIGINAL").unwrap();
        state.with_db(&tmp, |db| {
            for id in ["local-a", "local-b"] {
                save_masala_in_db(db, &json!({"id": id, "title": id, "plainText": "original"}), &att)?;
            }
            set_kv_in_db(db, "misc_data", &json!({"events":[{"id":"keep"}]}))
        }).unwrap();

        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        z.start_file("settings.json", opts).unwrap();
        z.write_all(br#"{"theme":"dark"}"#).unwrap();
        z.start_file("Folders/folder_tree.json", opts).unwrap();
        z.write_all(br#"[{"id":"folder1","name":"Sidecar"}]"#).unwrap();
        z.start_file("AL_JAMI_FULL_BACKUP.json", opts).unwrap();
        z.write_all(json!({
            "masail": [{"id":"incoming","title":"Incoming","plainText":"replacement"}],
            "attachments": {"a.txt":"Q0hBTkdFRA==", "b.txt":"TkVX", "duplicate.txt":"TkVX"}
        }).to_string().as_bytes()).unwrap();
        z.start_file("Attachments/duplicate.txt", opts).unwrap();
        z.write_all(b"loose").unwrap();
        z.start_file("Attachments/z-conflict.txt", opts).unwrap();
        z.write_all(b"other").unwrap();
        let bytes = z.finish().unwrap().into_inner();
        let backups = || fs::read_dir(tmp.join("Backups")).unwrap()
            .flatten().filter(|e| e.file_name().to_string_lossy().starts_with("aljami_pre_restore_")).count();

        for (i, replace) in [true, false].into_iter().enumerate() {
            let err = import_zip_archive_bytes(&state, &tmp, &bytes, replace).unwrap_err();
            assert!(err.message.contains("z-conflict.txt"), "{}", err.message);
            assert_eq!(backups(), i + 1);
            state.with_db(&tmp, |db| {
                let docs = list_masail_in_db(db, false)?;
                assert_eq!(docs.len(), 2);
                for id in ["local-a","local-b"] {
                    assert!(docs.iter().any(|d| d["id"] == id && d["plainText"] == "original"));
                }
                assert_eq!(get_kv_in_db(db,"misc_data")?.unwrap()["events"][0]["id"], "keep");
                assert!(get_kv_in_db(db,"folders")?.is_none());
                Ok(())
            }).unwrap();
            assert_eq!(fs::read(att.join("a.txt")).unwrap(), b"ORIGINAL");
            assert!(!att.join("b.txt").exists());
            assert!(!att.join("duplicate.txt").exists());
        }

        fs::remove_dir(att.join("z-conflict.txt")).unwrap();
        let (docs, folders, files, _, _) = import_zip_archive_bytes(&state, &tmp, &bytes, true).unwrap();
        assert_eq!((docs, folders, files), (1, 1, 4));
        assert_eq!(backups(), 3);
        assert_eq!(fs::read(att.join("a.txt")).unwrap(), b"CHANGED");
        assert_eq!(fs::read(att.join("b.txt")).unwrap(), b"NEW");
        assert_eq!(fs::read(att.join("duplicate.txt")).unwrap(), b"loose");
        assert_eq!(fs::read(att.join("z-conflict.txt")).unwrap(), b"other");
        state.close_all_dbs();
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn auto_backup_date_and_saved_bundle_parsers_work() {
        assert_eq!(
            parse_auto_backup_date("aljami_auto_2026-12-02.db"),
            Some("2026-12-02")
        );
        assert_eq!(
            parse_auto_backup_date("aljami_auto_2026-12-02_071530.db.zst"),
            Some("2026-12-02")
        );
        assert_eq!(parse_auto_backup_date("aljami_auto_bad.db"), None);
        assert_eq!(parse_auto_backup_date("other.db.zst"), None);

        let bundle = concat!(
            "==========================================\r\n",
            "FILE: Masail/note1.json\r\n",
            "TARGET_PATH: C:\\Vault\\Masail\\note1.json\r\n",
            "==========================================\r\n\r\n",
            "{\"id\":\"note1\",\"title\":\"باب الصيام\"}\n",
            "==========================================\n",
            "FILE: settings.json\n",
            "TARGET_PATH: C:\\Vault\\settings.json\n",
            "==========================================\n\n",
            "{\"theme\":\"sepia\"}\n"
        );
        let parsed = parse_saved_data_bundle_text(bundle).expect("bundle should parse");
        assert_eq!(parsed["isBundle"], true);
        assert_eq!(parsed["masail"][0]["title"], "باب الصيام");
        assert_eq!(parsed["settings"]["theme"], "sepia");
        assert!(parse_saved_data_bundle_text("plain json {}").is_none());
    }

    #[test]
    fn mixed_zip_with_legacy_masail_and_full_backup_preserves_all_datasets_and_sidecars() {
        let tmp = std::env::temp_dir().join(format!("aljami_t28_mixed_{}", super::import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        z.start_file("Masail/legacy_doc.json", opts).unwrap();
        z.write_all(json!({"id":"leg1","title":"مسألة قديمة","plainText":"نص قديم"}).to_string().as_bytes()).unwrap();
        z.start_file("AL_JAMI_FULL_BACKUP.json", opts).unwrap();
        z.write_all(json!({
            "masail": [{"id":"full1","title":"مسألة كاملة","plainText":"نص كامل"}],
            "bookmarks": {"bookmarks": {}, "logs": []},
            "miscData": {"events": [{"id":"ev1","title":"تذكير"}]}
        }).to_string().as_bytes()).unwrap();
        z.start_file("Bookmarks/my_bookmarks.json", opts).unwrap();
        z.write_all(json!({"bookmarks": {"b1": {"title":"فاصلة مهمة"}}, "logs": []}).to_string().as_bytes()).unwrap();
        let bytes = z.finish().unwrap().into_inner();

        let (mc, _, _, _, _) = import_zip_archive_bytes(&state, &tmp, &bytes, true).unwrap();
        assert_eq!(mc, 2);
        state.with_db(&tmp, |db| {
            let docs = list_masail_in_db(db, false)?;
            assert_eq!(docs.len(), 2);
            let misc = get_kv_in_db(db, "misc_data")?.unwrap();
            assert_eq!(misc["events"][0]["id"], "ev1");
            let bk = get_kv_in_db(db, "bookmarks")?.unwrap();
            assert_eq!(bk["bookmarks"]["b1"]["title"], "فاصلة مهمة");
            Ok(())
        }).unwrap();
        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn active_safety_backup_is_never_pruned_and_arabic_zip_ids_do_not_collide() {
        let tmp = std::env::temp_dir().join(format!("aljami_t28_safe_{}", super::import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        let (first_name, _first_guard) = super::create_pre_restore_safety_backup(&state, &tmp).unwrap();
        let _g2 = super::create_pre_restore_safety_backup(&state, &tmp).unwrap();
        let _g3 = super::create_pre_restore_safety_backup(&state, &tmp).unwrap();
        let _g4 = super::create_pre_restore_safety_backup(&state, &tmp).unwrap();
        assert!(tmp.join("Backups").join(&first_name).exists());

        // Arabic legacy filenames that collapse to underscores must produce distinct IDs.
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        z.start_file("Masail/a_الطهارة.json", opts).unwrap();
        z.write_all(json!({"title":"كتاب الطهارة","plainText":"ماء طهور"}).to_string().as_bytes()).unwrap();
        z.start_file("Masail/a_الصلاة.json", opts).unwrap();
        z.write_all(json!({"title":"كتاب الصلاة","plainText":"أركان الصلاة"}).to_string().as_bytes()).unwrap();
        let bytes = z.finish().unwrap().into_inner();
        let (mc, _, _, _, _) = import_zip_archive_bytes(&state, &tmp, &bytes, false).unwrap();
        assert_eq!(mc, 2);
        let docs = state.with_db(&tmp, |db| list_masail_in_db(db, false)).unwrap();
        assert_eq!(docs.len(), 2);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn merge_protects_empty_datasets_track_collisions_nested_fields_and_replace_rejects_empty_masala() {
        let tmp = std::env::temp_dir().join(format!("aljami_t28_merge_{}", super::import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        state.with_db(&tmp, |db| {
            set_kv_in_db(db, "bookmarks", &json!({"bookmarks": {"k1": {"t":"local"}}, "logs": []}))?;
            set_kv_in_db(db, "sahabah_trees", &json!({"trees": [{"id":"t1","name":"محلي"}]}))?;
            set_kv_in_db(db, "tilawa_data", &json!({
                "tracks": [{"index": 1, "label": "Track A", "url": "a.mp3"}],
                "surahMeta": {"1": {"note": "محلي", "done": true}}
            }))?;
            set_kv_in_db(db, "misc_data", &json!({"events": [{"id":"e1","title":"Event"}]}))?;
            Ok(())
        }).unwrap();

        // Replace rejects empty/garbage masala entries.
        assert!(apply_vault_import_payload(&state, &tmp, &json!({"masail": [{"title": ""}]}), true).is_err());
        assert!(apply_vault_import_payload(&state, &tmp, &json!({"masail": [{"tags": 123, "title": "bad"}]}), true).is_err());

        // Merge ignores empty bookmarks/trees, reassigns colliding track index, merges surahMeta recursively, ignores null clobber.
        let incoming = json!({
            "bookmarks": {"bookmarks": {}, "logs": []},
            "sahabahTrees": {"trees": []},
            "tilawaData": {
                "tracks": [{"index": 1, "label": "Track B", "url": "b.mp3"}],
                "surahMeta": {"1": {"done": false, "extra": 2}}
            },
            "miscData": {"events": null},
            "settings": {"vaultPath": "C:\\OtherPC\\Vault", "theme": "dark"}
        });
        apply_vault_import_payload(&state, &tmp, &incoming, false).unwrap();

        state.with_db(&tmp, |db| {
            let bk = get_kv_in_db(db, "bookmarks")?.unwrap();
            assert_eq!(bk["bookmarks"]["k1"]["t"], "local");
            let trees = get_kv_in_db(db, "sahabah_trees")?.unwrap();
            assert_eq!(trees["trees"].as_array().unwrap().len(), 1);
            let td = get_kv_in_db(db, "tilawa_data")?.unwrap();
            assert_eq!(td["tracks"].as_array().unwrap().len(), 2);
            assert_eq!(td["surahMeta"]["1"]["note"], "محلي");
            assert_eq!(td["surahMeta"]["1"]["extra"], 2);
            let md = get_kv_in_db(db, "misc_data")?.unwrap();
            assert_eq!(md["events"].as_array().unwrap().len(), 1);
            let st = get_kv_in_db(db, "settings")?.unwrap();
            assert_ne!(st["vaultPath"].as_str().unwrap(), "C:\\OtherPC\\Vault");
            Ok(())
        }).unwrap();

        // normalize_backup_entry_path allows `..` inside filename and blocks ADS / traversal.
        assert_eq!(
            super::normalize_backup_entry_path("Attachments/report..v2.pdf").as_deref(),
            Some("Attachments/report..v2.pdf")
        );
        assert!(super::normalize_backup_entry_path("Attachments/foo.txt:stream").is_none());
        assert!(super::normalize_backup_entry_path("../evil.json").is_none());
        assert!(super::normalize_backup_entry_path("Attachments/foo..").is_none());
        assert!(super::normalize_backup_entry_path("Attachments/CON.txt").is_none());

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn round2_mixed_zip_rejects_malformed_full_merges_sidecars_and_reserves_explicit_ids() {
        let tmp = std::env::temp_dir().join(format!("aljami_r2_zip_{}", super::import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        // 1. Mixed ZIP with valid Masail/*.json + malformed AL_JAMI_FULL_BACKUP.json must reject!
        let mut z_bad = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        z_bad.start_file("Masail/a.json", opts).unwrap();
        z_bad.write_all(json!({"id":"ok1","title":"سليم","plainText":"نص"}).to_string().as_bytes()).unwrap();
        z_bad.start_file("AL_JAMI_FULL_BACKUP.json", opts).unwrap();
        z_bad.write_all(json!({"masail":[{"title":"bad","tags":123}]}).to_string().as_bytes()).unwrap();
        let bad_bytes = z_bad.finish().unwrap().into_inner();
        assert!(import_zip_archive_bytes(&state, &tmp, &bad_bytes, true).is_err());

        // 2. Populated sidecar bookmarks merges with populated snapshot bookmarks, and explicit ID matching hash never collides!
        let hash_id = format!("a_{}", super::short_stable_hash("a_الطهارة"));
        let mut z_ok = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        z_ok.start_file("Masail/a_الطهارة.json", opts).unwrap();
        z_ok.write_all(json!({"title":"الطهارة","plainText":"ماء"}).to_string().as_bytes()).unwrap();
        z_ok.start_file("Masail/explicit.json", opts).unwrap();
        z_ok.write_all(json!({"id": hash_id, "title":"صريح","plainText":"مطابق"}).to_string().as_bytes()).unwrap();
        z_ok.start_file("AL_JAMI_FULL_BACKUP.json", opts).unwrap();
        z_ok.write_all(json!({
            "masail": [],
            "bookmarks": {"bookmarks": {"b_full": {"title": "من النسخة"}}, "logs": []},
            "settings": {"ai": {}}
        }).to_string().as_bytes()).unwrap();
        z_ok.start_file("Bookmarks/my_bookmarks.json", opts).unwrap();
        z_ok.write_all(json!({"bookmarks": {"b_side": {"title": "من الجانبي"}}, "logs": []}).to_string().as_bytes()).unwrap();
        z_ok.start_file("settings.json", opts).unwrap();
        z_ok.write_all(json!({"ai": {"endpoint": "https://custom.example/v1", "apiKey": "k123"}}).to_string().as_bytes()).unwrap();
        let ok_bytes = z_ok.finish().unwrap().into_inner();
        let (mc, _, _, _, _) = import_zip_archive_bytes(&state, &tmp, &ok_bytes, false).unwrap();
        assert_eq!(mc, 2);
        state.with_db(&tmp, |db| {
            let bk = get_kv_in_db(db, "bookmarks")?.unwrap();
            assert!(bk["bookmarks"].get("b_full").is_some());
            assert!(bk["bookmarks"].get("b_side").is_some());
            let st = get_kv_in_db(db, "settings")?.unwrap();
            assert_eq!(st["ai"]["endpoint"], "https://custom.example/v1");
            Ok(())
        }).unwrap();

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn round2_merge_remaps_clips_protects_ai_and_handles_replace_and_iso_offsets() {
        let tmp = std::env::temp_dir().join(format!("aljami_r2_merge_{}", super::import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());

        state.with_db(&tmp, |db| {
            set_kv_in_db(db, "tilawa_data", &json!({
                "tracks": [{"index": 1, "label": "Track A", "url": "a.mp3"}],
                "clips": [{"id": "c_local", "trackIndex": 1}]
            }))?;
            set_kv_in_db(db, "misc_drawings", &json!([{"id": "d_keep", "name": "رسم"}]))?;
            set_kv_in_db(db, "settings", &json!({
                "vaultPath": tmp.to_string_lossy(),
                "ai": {
                    "enabled": true,
                    "provider": "custom_openai",
                    "endpoint": "https://my-ai.local/v1",
                    "apiKey": "secret-local-key",
                    "availableModels": ["m1"]
                }
            }))?;
            Ok(())
        }).unwrap();

        // Merge: distinct track at index 1 reassigns to index 2 AND remaps incoming clip's trackIndex 1 -> 2;
        // AI enabled/endpoint/availableModels/provider/apiKey stay protected!
        let incoming = json!({
            "tilawaData": {
                "tracks": [{"index": 1, "label": "Track B", "url": "b.mp3"}],
                "clips": [{"id": "c_inc", "trackIndex": 1}]
            },
            "settings": {
                "ai": {
                    "enabled": false,
                    "provider": "ollama",
                    "endpoint": "",
                    "apiKey": "",
                    "availableModels": []
                }
            }
        });
        apply_vault_import_payload(&state, &tmp, &incoming, false).unwrap();

        state.with_db(&tmp, |db| {
            let td = get_kv_in_db(db, "tilawa_data")?.unwrap();
            let inc_clip = td["clips"].as_array().unwrap().iter().find(|c| c["id"] == "c_inc").unwrap();
            assert_eq!(inc_clip["trackIndex"], 2);
            let st = get_kv_in_db(db, "settings")?.unwrap();
            assert_eq!(st["ai"]["enabled"], true);
            assert_eq!(st["ai"]["provider"], "custom_openai");
            assert_eq!(st["ai"]["endpoint"], "https://my-ai.local/v1");
            assert_eq!(st["ai"]["apiKey"], "secret-local-key");
            assert_eq!(st["ai"]["availableModels"][0], "m1");
            Ok(())
        }).unwrap();

        // Merge rejects malformed masala; Replace rejects non-array snapshots; Replace preserves misc_drawings when miscData omits "drawings".
        assert!(apply_vault_import_payload(&state, &tmp, &json!({"masail": [{"title": "bad", "tags": [123]}]}), false).is_err());
        assert!(apply_vault_import_payload(&state, &tmp, &json!({"masail": [{"id": "m1", "title": "ok"}], "snapshots": "bad"}), true).is_err());
        apply_vault_import_payload(
            &state,
            &tmp,
            &json!({"masail": [{"id": "m1", "title": "ok", "plainText": "hi"}], "miscData": {"events": []}}),
            true,
        ).unwrap();
        let dr = state.with_db(&tmp, |db| get_kv_in_db(db, "misc_drawings")).unwrap().unwrap();
        assert_eq!(dr[0]["id"], "d_keep");

        // ISO offset & fractional precision comparison: 2026-12-29T00:00:00.500Z > 2026-12-29T00:00:00Z,
        // and 2026-12-29T01:00:00+02:00 (23:00Z prev day) < 2026-12-29T00:00:00Z.
        assert!(crate::db::connection::compare_timestamps("2026-12-29T00:00:00.500Z", "2026-12-29T00:00:00Z").is_gt());
        assert!(crate::db::connection::compare_timestamps("2026-12-29T01:00:00+02:00", "2026-12-29T00:00:00Z").is_lt());

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn partial_vibevault_replace_preserves_omitted_tables_and_file_history() {
        let tmp = std::env::temp_dir().join(format!("vv_partial_{}", import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let replace = |vv: Value| apply_vault_import_payload(&state, &tmp, &json!({
            "masail":[{"id":"m_test","title":"Test"}], "vibeVault":vv
        }), true);
        replace(json!({
            "folders":[{"id":"folder","name":"Keep"}],
            "files":[{"id":"file","name":"Original"}],
            "versions":[{"id":"version","fileId":"file","content":"History"}],
            "snippets":[{"id":"snippet","title":"Remove"}]
        })).unwrap();
        let read = || state.with_db(&tmp, |db| export_vv_snapshot(db)).unwrap();
        let initial = read();
        assert_eq!(initial["snippets"][0]["id"], "snippet");
        replace(json!({"folders":null})).unwrap();
        assert_eq!(read(), initial);
        replace(json!({"snippets":[]})).unwrap();
        let after = read();
        assert_eq!(after["snippets"], json!([]));
        for key in ["folders", "files", "versions"] {
            assert_eq!(after[key], initial[key]);
        }
        replace(json!({"files":[{"id":"file","name":"Renamed"}]})).unwrap();
        let renamed = read();
        assert_eq!(renamed["files"][0]["name"], "Renamed");
        assert_eq!(renamed["versions"][0]["content"], "History");
        assert!(replace(json!({"files":[]})).is_err());
        assert!(replace(json!({"versions":[{"id":"bad","fileId":"missing"}]})).is_err());
        assert_eq!(read(), renamed);
        replace(json!({"files":[], "versions":[]})).unwrap();
        assert_eq!(read()["files"], json!([]));
        assert_eq!(read()["versions"], json!([]));
        state.close_all_dbs();
        let _ = fs::remove_dir_all(tmp);
    }

    #[test]
    fn quran_replace_rejects_broken_documents_before_changing_the_vault() {
        let tmp = std::env::temp_dir().join(format!("qt_validate_{}", import_id()));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let replace = |items: Value| apply_vault_import_payload(&state, &tmp, &json!({
            "masail":[{"id":"m_test","title":"Test"}], "quranTadabbur":items
        }), true);
        let doc = json!({"type":"doc","content":[{"type":"paragraph","content":[
            {"type":"text","text":"Keep","marks":[{"type":"bold"}]}
        ]}]});
        replace(json!([{"surahNumber":1,"plainText":"Keep","content":doc}])).unwrap();
        for bad in [
            json!({"type":"doc","content":"broken"}),
            json!({"type":"doc","content":[null]}),
            json!({"type":"paragraph"}),
            json!({"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":7}]}]}),
        ] {
            for row in [
                json!({"surahNumber":1,"content":bad}),
                json!({"surahNumber":1,"content_json":bad.to_string()}),
            ] {
                assert!(replace(json!([{"surahNumber":2,"plainText":"Other"},row])).is_err());
                let notes = state.with_db(&tmp, |db| export_quran_all(db)).unwrap();
                assert_eq!(notes.len(), 1);
                assert_eq!(notes[0]["content"], doc);
            }
        }
        replace(json!([
            {"surahNumber":1,"content":{"type":"doc","content":[{"type":"paragraph"}]}},
            {"surahNumber":2,"content_json":doc.to_string()},
            {"surahNumber":3,"plainText":"Legacy"}
        ])).unwrap();
        state.close_all_dbs();
        let _ = fs::remove_dir_all(tmp);
    }

    #[test]
    fn round3_undated_merges_malformed_quran_vibevault_and_duplicate_ids_are_safe() {
        use std::io::Write;
        let tmp = std::env::temp_dir().join(format!(
            "aljami_round3_audit_{}_{}",
            std::process::id(),
            crate::state::now_millis()
        ));
        fs::create_dir_all(&tmp).unwrap();
        let state = AppState::new(tmp.clone());
        let att_dir = tmp.join("Attachments");

        // Seed dated local Masala + Quran Tadabbur + VibeVault folder.
        state
            .with_db(&tmp, |db| {
                crate::db::masail::upsert_masala_in_open_db(
                    db,
                    &json!({
                        "id": "m_local",
                        "title": "Local Title",
                        "plainText": "LOCAL BODY",
                        "createdAt": "2026-12-01T00:00:00Z",
                        "updatedAt": "2026-12-20T12:00:00Z"
                    }),
                )?;
                crate::db::quran::import_in_open_db(
                    db,
                    Some(&vec![json!({
                        "surahNumber": 1,
                        "surahName": "الفاتحة",
                        "plainText": "تأمل محفوظ",
                        "updatedAt": "2026-12-20T12:00:00Z"
                    })]),
                    true,
                )?;
                crate::db::vibevault::import_snapshot_in_open_db(
                    db,
                    &json!({
                        "folders": [{"id": "vvf_keep", "name": "Keep", "kind": "files"}]
                    }),
                    true,
                )?;
                Ok(())
            })
            .unwrap();

        // 1a. Undated JSON Merge must NOT overwrite dated LOCAL BODY.
        let (mc_json, _, _, _, _) = apply_vault_import_payload(
            &state,
            &tmp,
            &json!({"masail": [{"id": "m_local", "title": "Old", "plainText": "OLD BODY"}]}),
            false,
        )
        .unwrap();
        assert_eq!(mc_json, 0);

        // 1b. Undated Legacy ZIP Merge must NOT overwrite dated LOCAL BODY.
        let build_zip = |entries: Vec<(&str, Vec<u8>)>| -> Vec<u8> {
            let mut cursor = std::io::Cursor::new(Vec::new());
            {
                let mut zw = zip::ZipWriter::new(&mut cursor);
                let opts = zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Stored);
                for (name, bytes) in entries {
                    zw.start_file(name, opts).unwrap();
                    zw.write_all(&bytes).unwrap();
                }
                zw.finish().unwrap();
            }
            cursor.into_inner()
        };
        let legacy_zip = build_zip(vec![(
            "Masail/m_local.json",
            serde_json::to_vec(&json!({"id": "m_local", "title": "Old Zip", "plainText": "OLD BODY"}))
                .unwrap(),
        )]);
        let (mc_legacy, _, _, _, _) = import_zip_archive_bytes(&state, &tmp, &legacy_zip, false).unwrap();
        assert_eq!(mc_legacy, 0);

        // 1c. Undated Mixed ZIP Merge must NOT overwrite dated LOCAL BODY.
        let mixed_zip = build_zip(vec![
            (
                "AL_JAMI_FULL_BACKUP.json",
                serde_json::to_vec(&json!({"masail": [], "folders": [{"id": "f_mix", "name": "Mix"}]})).unwrap(),
            ),
            (
                "Masail/m_local.json",
                serde_json::to_vec(&json!({"id": "m_local", "title": "Old Mix", "plainText": "OLD BODY"}))
                    .unwrap(),
            ),
        ]);
        let (mc_mixed, _, _, _, _) = import_zip_archive_bytes(&state, &tmp, &mixed_zip, false).unwrap();
        assert_eq!(mc_mixed, 0);

        // Verify LOCAL BODY survived all 3 undated merge paths.
        state
            .with_db(&tmp, |db| {
                let m = crate::db::masail::get_masala_in_db(db, "m_local")?.unwrap();
                assert_eq!(m["plainText"], "LOCAL BODY");
                Ok(())
            })
            .unwrap();

        // 2. Malformed quranTadabbur: [null] and malformed vibeVault in Replace mode must fail without wiping existing rows.
        assert!(apply_vault_import_payload(
            &state,
            &tmp,
            &json!({
                "masail": [{"id": "m_new", "title": "Valid", "plainText": "body"}],
                "quranTadabbur": [null]
            }),
            true,
        )
        .is_err());
        assert!(apply_vault_import_payload(
            &state,
            &tmp,
            &json!({
                "masail": [{"id": "m_new", "title": "Valid", "plainText": "body"}],
                "vibeVault": {"folders": [null]}
            }),
            true,
        )
        .is_err());
        assert!(apply_vault_import_payload(
            &state,
            &tmp,
            &json!({
                "masail": [{"id": "m_new", "title": "Valid", "plainText": "body"}],
                "quranTadabbur": "not-an-array"
            }),
            true,
        )
        .is_err());
        state
            .with_db(&tmp, |db| {
                let qt = crate::db::quran::export_all_in_db(db)?;
                assert_eq!(qt.len(), 1);
                assert_eq!(qt[0]["plainText"], "تأمل محفوظ");
                let vv = crate::db::vibevault::export_snapshot(db)?;
                assert_eq!(vv["folders"].as_array().unwrap().len(), 1);
                assert_eq!(vv["folders"][0]["id"], "vvf_keep");
                Ok(())
            })
            .unwrap();

        // 3. Duplicate explicit IDs: distinct docs are both retained; exact duplicate is skipped.
        let (mc_dup, _, _, _, _) = apply_vault_import_payload(
            &state,
            &tmp,
            &json!({
                "masail": [
                    {"id": "dup_id", "title": "First", "plainText": "Body One"},
                    {"id": "dup_id", "title": "Second", "plainText": "Body Two"},
                    {"id": "dup_id", "title": "First", "plainText": "Body One"}
                ]
            }),
            true,
        )
        .unwrap();
        assert_eq!(mc_dup, 2);
        state
            .with_db(&tmp, |db| {
                let all = list_masail_in_db(db, false)?;
                assert_eq!(all.len(), 2);
                let bodies: std::collections::HashSet<&str> = all
                    .iter()
                    .filter_map(|m| m["plainText"].as_str())
                    .collect();
                assert!(bodies.contains("Body One"));
                assert!(bodies.contains("Body Two"));
                Ok(())
            })
            .unwrap();

        // 4. Streaming Zstd helper round-trips accurately.
        let src = att_dir.join("stream_src.bin");
        let zst = att_dir.join("stream_dst.zst");
        fs::create_dir_all(&att_dir).unwrap();
        let sample = b"AlJami streaming zstd test payload ".repeat(2048);
        fs::write(&src, &sample).unwrap();
        let (raw_sz, comp_sz) = super::compress_file_zstd_streaming(&src, &zst, 15).unwrap();
        assert_eq!(raw_sz, sample.len() as u64);
        assert!(comp_sz < raw_sz);
        let decoded = super::decode_zstd_capped(
            fs::File::open(&zst).unwrap(),
            super::MAX_ZSTD_DECOMPRESSED_BYTES,
            "test",
        )
        .unwrap();
        assert_eq!(decoded, sample);

        state.close_all_dbs();
        let _ = fs::remove_dir_all(&tmp);
    }
}
