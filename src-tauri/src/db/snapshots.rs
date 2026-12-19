use crate::db::connection::{
    default_ai_settings_json, default_settings_json, ensure_vault_subdirs, get_kv_in_db,
    initialize_schema, merge_settings_in_db, sanitize_ai_settings_json, set_kv_in_db,
    ALJAMI_DB_FILENAME,
};
use crate::db::masail::{
    hydrate_masala_row, list_masail_in_db, rebuild_fts_index, upsert_masala_in_open_db,
};
use crate::db::quran::{export_all_in_db as export_quran_all, import_in_open_db as import_quran};
use crate::db::vibevault::{
    export_snapshot as export_vv_snapshot, import_snapshot_in_open_db as import_vv_snapshot,
};
use crate::error::{ApiResult, AppError};
use crate::media::extract_base64_images_from_doc;
use crate::state::{
    local_hms_compact_now, local_ymd_hms_compact_now, local_ymd_now, now_iso, now_millis,
    system_time_iso, AppState,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;

pub const SQLITE_MAGIC_HEADER: &[u8] = b"SQLite format 3\0";
pub const AUTO_BACKUP_PREFIX: &str = "aljami_auto_";
pub const AUTO_BACKUP_MAX_RETAINED: usize = 5;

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
                .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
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
    if norm.is_empty() || norm.contains("__MACOSX") || norm.ends_with(".DS_Store") || norm.contains("..") {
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
        if !rest.contains('/') && !rest.is_empty() && !rest.starts_with('.') {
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
        ))
    })?;

    masail.sort_by(|a, b| {
        let ua = a.get("updatedAt").or_else(|| a.get("createdAt")).and_then(|v| v.as_str()).unwrap_or("");
        let ub = b.get("updatedAt").or_else(|| b.get("createdAt")).and_then(|v| v.as_str()).unwrap_or("");
        ub.cmp(ua)
    });

    let mut attachments = Map::new();
    let att_dir = target.join("Attachments");
    if include_attachments_b64 && att_dir.exists() {
        if let Ok(rd) = fs::read_dir(&att_dir) {
            for ent in rd.filter_map(|e| e.ok()) {
                let name = ent.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                if let Ok(meta) = ent.metadata() {
                    if meta.is_file() && meta.len() <= 15 * 1024 * 1024 {
                        if let Ok(bytes) = fs::read(ent.path()) {
                            attachments.insert(name, Value::String(BASE64.encode(bytes)));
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
            "hasSahabah": has_sahabah,
            "hasTabiin": has_tabiin,
            "hasBookmarks": has_bookmarks,
            "vibeVaultFilesCount": vv_files,
            "vibeVaultSnippetsCount": vv_snips,
            "quranTadabburCount": qt_notes,
        },
        "settings": settings,
        "folders": folders,
        "masail": masail,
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
    if !is_sqlite_buffer(db_buf) {
        return Err(AppError::bad_request(
            "ملف قاعدة البيانات غير صالح (ليس ملف SQLite سليم)",
        ));
    }
    let target = ensure_vault_subdirs(vault_path)?;
    let temp_dir = std::env::temp_dir().join(format!("aljami-db-restore-{}", crate::state::now_millis()));
    fs::create_dir_all(&temp_dir)?;
    let temp_db_path = temp_dir.join(ALJAMI_DB_FILENAME);

    let res = (|| -> ApiResult<(usize, usize, bool, bool)> {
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
        if !tables.contains("masail") && !tables.contains("kv_store") {
            return Err(AppError::bad_request(
                "ملف قاعدة البيانات لا يحتوي على جداول جامع المسائل المطلوبة",
            ));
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
                .filter_map(|r| r.ok())
                .collect();
        }

        let mut source_folders: Option<Vec<Value>> = None;
        let mut source_settings: Option<Value> = None;
        let mut source_sahabah: Option<Value> = None;
        let mut source_tabiin: Option<Value> = None;
        let mut source_sahabah_trees: Option<Value> = None;
        let mut source_bookmarks: Option<Value> = None;
        if tables.contains("kv_store") {
            source_folders = get_kv_in_db(&probe, "folders")?.and_then(|v| v.as_array().cloned());
            source_settings = get_kv_in_db(&probe, "settings")?;
            source_sahabah = get_kv_in_db(&probe, "sahabah")?;
            source_tabiin = get_kv_in_db(&probe, "tabiin")?;
            source_sahabah_trees = get_kv_in_db(&probe, "sahabah_trees")?;
            source_bookmarks = get_kv_in_db(&probe, "bookmarks")?;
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
                .filter_map(|r| r.ok())
                .collect();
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
            state.replace_vault_db(&target, &temp_db_path)?;

            state.with_db(&target, |reopened| {
                initialize_schema(reopened)?;
                crate::db::connection::ensure_fts_v2_migrated(reopened)?;
                let tx = reopened.transaction()?;
                rebuild_fts_index(&tx)?;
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
                Ok(())
            })?;
            return Ok((source_masail.len(), folders_cnt, has_sah, has_bk));
        }

        // Merge mode
        let mut merged_folders_cnt = 0;
        state.with_db(&target, |db| {
            let tx = db.transaction()?;
            for m in &source_masail {
                upsert_masala_in_open_db(&tx, m)?;
            }
            if let Some(ref sf) = source_folders {
                if !sf.is_empty() {
                    let cur = get_kv_in_db(&tx, "folders")?
                        .and_then(|v| v.as_array().cloned())
                        .unwrap_or_default();
                    let mut map: HashMap<String, Value> = HashMap::new();
                    let mut order: Vec<String> = Vec::new();
                    for f in cur.into_iter().chain(sf.iter().cloned()) {
                        if let Some(fid) = f.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                            if !map.contains_key(&fid) {
                                order.push(fid.clone());
                            }
                            map.insert(fid, f);
                        }
                    }
                    let merged: Vec<Value> = order.into_iter().filter_map(|id| map.remove(&id)).collect();
                    merged_folders_cnt = merged.len();
                    set_kv_in_db(&tx, "folders", &Value::Array(merged))?;
                }
            }
            if let Some(ref ss) = source_settings {
                let (_, merged_set) = merge_settings_in_db(&tx, &target, Some(ss), false)?;
                set_kv_in_db(&tx, "settings", &merged_set)?;
            }
            if let Some(ref s_sah) = source_sahabah {
                if s_sah.get("groups").and_then(|v| v.as_array()).is_some() {
                    set_kv_in_db(&tx, "sahabah", s_sah)?;
                }
            }
            if let Some(ref s_tab) = source_tabiin {
                if s_tab.get("groups").and_then(|v| v.as_array()).is_some() {
                    set_kv_in_db(&tx, "tabiin", s_tab)?;
                }
            }
            if let Some(ref s_trees) = source_sahabah_trees {
                if s_trees.get("trees").and_then(|v| v.as_array()).is_some() {
                    set_kv_in_db(&tx, "sahabah_trees", s_trees)?;
                }
            }
            if let Some(ref s_bk) = source_bookmarks {
                if s_bk.is_object() {
                    set_kv_in_db(&tx, "bookmarks", s_bk)?;
                }
            }
            if !source_snapshots.is_empty() {
                let mut stmt = tx.prepare(
                    "INSERT OR REPLACE INTO snapshots
                       (backup_filename, masala_id, timestamp, reason, label, title, word_count, size, stored_size, pinned, base_filename, content_hash, payload_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                )?;
                for (bf, mid, ts, reason, lbl, ttl, wc, sz, stored_sz, pinned_i, base_fn, chash, pj) in &source_snapshots {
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
            set_kv_in_db(
                &tx,
                "meta_seeded_v1",
                &json!({ "seededAt": now_iso(), "source": "db_merge" }),
            )?;
            tx.commit()?;
            Ok(())
        })?;
        Ok((source_masail.len(), merged_folders_cnt, has_sah, has_bk))
    })();

    let _ = fs::remove_dir_all(&temp_dir);
    res
}

pub fn apply_vault_import_payload(
    state: &AppState,
    vault_path: &Path,
    payload: &Value,
    replace: bool,
) -> ApiResult<(usize, usize, usize, bool, bool)> {
    let target = ensure_vault_subdirs(vault_path)?;
    let att_dir = target.join("Attachments");

    if let Some(db_b64) = payload.get("dbBase64").and_then(|v| v.as_str()) {
        let stripped = db_b64.split(";base64,").nth(1).unwrap_or(db_b64);
        let clean: String = stripped.chars().filter(|c| !c.is_whitespace()).collect();
        let buf = BASE64
            .decode(clean.as_bytes())
            .map_err(|_| AppError::bad_request("بيانات SQLite المشفرة غير صالحة"))?;
        let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &buf, replace)?;
        return Ok((mc, fc, 0, sah, bk));
    }

    let resolved: Value = if let Some(raw_str) = payload.as_str() {
        parse_saved_data_bundle_text(raw_str)
            .or_else(|| serde_json::from_str::<Value>(raw_str).ok())
            .unwrap_or(Value::Null)
    } else if let Some(bundle_str) = payload.get("rawBundleText").and_then(|v| v.as_str()) {
        parse_saved_data_bundle_text(bundle_str).unwrap_or_else(|| payload.clone())
    } else {
        payload.clone()
    };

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
    let mut imported_attachments: Map<String, Value> = Map::new();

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
        if let Some(s) = obj.get("vibeVault").filter(|v| v.is_object()) {
            imported_vv = Some(s.clone());
        }
        if let Some(arr) = obj.get("quranTadabbur").and_then(|v| v.as_array()) {
            imported_qt = Some(arr.clone());
        }
        if let Some(att) = obj.get("attachments").and_then(|v| v.as_object()) {
            imported_attachments = att.clone();
        }
    }

    let mut att_restored = 0usize;
    if !imported_attachments.is_empty() {
        fs::create_dir_all(&att_dir)?;
        for (name, b64_val) in &imported_attachments {
            let Some(b64_str) = b64_val.as_str() else { continue };
            let Some(safe_name) = Path::new(name).file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if safe_name.is_empty() || safe_name == "." || safe_name == ".." {
                continue;
            }
            let clean: String = b64_str.chars().filter(|c| !c.is_whitespace()).collect();
            if let Ok(bytes) = BASE64.decode(clean.as_bytes()) {
                if fs::write(att_dir.join(safe_name), bytes).is_ok() {
                    att_restored += 1;
                }
            }
        }
    }

    let mut saved_folders_count = 0usize;
    let saved_masail_count = imported_masail.len();

    state.with_db(&target, |db| {
        let tx = db.transaction()?;
        if replace {
            tx.execute_batch(
                "DELETE FROM masail;
                 DELETE FROM masail_fts;
                 DELETE FROM snapshots;
                 DELETE FROM vibevault_files;
                 DELETE FROM vibevault_file_versions;
                 DELETE FROM vibevault_snippets;
                 DELETE FROM vibevault_folders;
                 DELETE FROM quran_tadabbur;
                 DELETE FROM kv_store WHERE key IN (
                   'sahabah_trees',
                   'bookmarks_config',
                   'tilawa_data',
                   'misc_data',
                   'misc_drawings',
                   'global_draft_scratchpad',
                   'vibevault_config',
                   'external_file_search_roots',
                   'workbench_standalone_files'
                 );",
            )?;
        }
        for (idx, mut item) in imported_masail.into_iter().enumerate() {
            if let Some(content) = item.get_mut("content") {
                att_restored += extract_base64_images_from_doc(content, &att_dir);
            }
            if let Some(draft_c) = item.get_mut("draftContent") {
                att_restored += extract_base64_images_from_doc(draft_c, &att_dir);
            }
            let now = now_iso();
            let ms = crate::state::now_millis();
            if let Some(obj) = item.as_object_mut() {
                if !obj.get("id").and_then(|v| v.as_str()).is_some_and(|s| !s.is_empty()) {
                    obj.insert("id".into(), Value::String(format!("mas_{ms}_{idx}")));
                }
                if !obj.contains_key("updatedAt") {
                    obj.insert("updatedAt".into(), Value::String(now.clone()));
                }
                if !obj.contains_key("createdAt") {
                    obj.insert("createdAt".into(), Value::String(now));
                }
            }
            upsert_masala_in_open_db(&tx, &item)?;
        }

        if !imported_folders.is_empty() {
            if replace {
                saved_folders_count = imported_folders.len();
                set_kv_in_db(&tx, "folders", &Value::Array(imported_folders))?;
            } else {
                let cur = get_kv_in_db(&tx, "folders")?
                    .and_then(|v| v.as_array().cloned())
                    .unwrap_or_default();
                let mut map = HashMap::new();
                let mut order = Vec::new();
                for f in cur.into_iter().chain(imported_folders) {
                    if let Some(fid) = f.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                        if !map.contains_key(&fid) {
                            order.push(fid.clone());
                        }
                        map.insert(fid, f);
                    }
                }
                let merged: Vec<Value> = order.into_iter().filter_map(|id| map.remove(&id)).collect();
                saved_folders_count = merged.len();
                set_kv_in_db(&tx, "folders", &Value::Array(merged))?;
            }
        }

        if let Some(ref iset) = imported_settings {
            let (_, next_set) = merge_settings_in_db(&tx, &target, Some(iset), replace)?;
            set_kv_in_db(&tx, "settings", &next_set)?;
        }
        if let Some(ref sah) = imported_sahabah {
            if sah.get("groups").and_then(|v| v.as_array()).is_some() {
                set_kv_in_db(&tx, "sahabah", sah)?;
            }
        }
        if let Some(ref tab) = imported_tabiin {
            if tab.get("groups").and_then(|v| v.as_array()).is_some() {
                set_kv_in_db(&tx, "tabiin", tab)?;
            }
        }
        if let Some(ref st) = imported_sahabah_trees {
            if st.get("trees").and_then(|v| v.as_array()).is_some() {
                set_kv_in_db(&tx, "sahabah_trees", st)?;
            }
        }
        if let Some(ref bk) = imported_bookmarks {
            set_kv_in_db(&tx, "bookmarks", bk)?;
        }
        if let Some(ref bc) = imported_bookmarks_cfg {
            set_kv_in_db(&tx, "bookmarks_config", bc)?;
        }
        if let Some(ref td) = imported_tilawa {
            set_kv_in_db(&tx, "tilawa_data", td)?;
        }
        if let Some(ref md) = imported_misc {
            let mut rest = md.clone();
            if let Some(draw_val) = rest.as_object_mut().and_then(|o| o.remove("drawings")) {
                set_kv_in_db(&tx, "misc_drawings", &draw_val)?;
            }
            set_kv_in_db(&tx, "misc_data", &rest)?;
        }
        if let Some(mut gd) = imported_global_draft {
            if let Some(doc_val) = gd.get_mut("doc") {
                att_restored += extract_base64_images_from_doc(doc_val, &att_dir);
            }
            set_kv_in_db(&tx, "global_draft_scratchpad", &gd)?;
        }
        if let Some(ref vc) = imported_vv_cfg {
            set_kv_in_db(&tx, "vibevault_config", vc)?;
        }
        if let Some(ref er) = imported_ext_roots {
            set_kv_in_db(&tx, "external_file_search_roots", er)?;
        }
        if let Some(ref wb) = imported_wb_files {
            set_kv_in_db(&tx, "workbench_standalone_files", wb)?;
        }
        if let Some(ref vv) = imported_vv {
            import_vv_snapshot(&tx, vv, replace)?;
        }
        if let Some(ref qt) = imported_qt {
            import_quran(&tx, Some(qt), replace)?;
        }

        set_kv_in_db(
            &tx,
            "meta_seeded_v1",
            &json!({ "seededAt": now_iso(), "source": "import" }),
        )?;
        tx.commit()?;
        Ok(())
    })?;

    Ok((
        saved_masail_count,
        saved_folders_count,
        att_restored,
        imported_sahabah.is_some(),
        imported_bookmarks.is_some(),
    ))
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

    let tmp_db_path = backups_dir.join(format!(".tmp_{ymd}_{}.db", now_millis()));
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
        let _ = fs::remove_file(&tmp_db_path);
        return Err(AppError::internal(
            "فشل فحص سلامة قاعدة البيانات قبل النسخ الاحتياطي التلقائي",
        ));
    }

    let raw_bytes = fs::read(&tmp_db_path)?;
    let _ = fs::remove_file(&tmp_db_path);

    let compressed = zstd::bulk::compress(&raw_bytes, 15)
        .map_err(|e| AppError::internal(format!("فشل ضغط النسخة الاحتياطية: {e}")))?;
    let final_path = backups_dir.join(&filename);
    let tmp_zst_path = backups_dir.join(format!(".tmp_{}.db.zst", now_millis()));
    fs::write(&tmp_zst_path, &compressed)?;
    fs::rename(&tmp_zst_path, &final_path)?;

    let pruned = prune();
    let backups = list_auto_backups(&target);
    Ok(json!({
        "success": true,
        "created": true,
        "filename": filename,
        "compressed": true,
        "rawSize": raw_bytes.len(),
        "size": compressed.len(),
        "pruned": pruned,
        "backups": backups,
    }))
}

pub fn restore_auto_backup(state: &AppState, vault_path: &Path, filename: &str) -> ApiResult<Value> {
    if parse_auto_backup_date(filename).is_none() {
        return Err(AppError::bad_request("اسم ملف النسخة التلقائية غير صالح"));
    }
    let target = ensure_vault_subdirs(vault_path)?;
    let backups_dir = target.join("Backups");
    let resolved = backups_dir.join(filename);
    if !resolved.exists() {
        return Err(AppError::not_found("ملف النسخة الاحتياطية التلقائية غير موجود"));
    }
    let file_bytes = fs::read(&resolved)?;
    let is_zst_magic = file_bytes.len() >= 4 && file_bytes[..4] == [0x28, 0xB5, 0x2F, 0xFD];
    let db_buf = if filename.ends_with(".zst") || is_zst_magic {
        zstd::stream::decode_all(&file_bytes[..])
            .map_err(|e| AppError::bad_request(format!("تعذر فك ضغط النسخة الاحتياطية: {e}")))?
    } else {
        file_bytes
    };
    if !is_sqlite_buffer(&db_buf) {
        return Err(AppError::bad_request(
            "ملف النسخة التلقائية تالف أو ليس قاعدة بيانات SQLite صالحة",
        ));
    }

    let safety_name = format!("aljami_pre_restore_{}.db.zst", local_ymd_hms_compact_now());
    let safety_path = backups_dir.join(&safety_name);
    let tmp_safety = backups_dir.join(format!(".tmp_prerestore_{}.db", now_millis()));
    export_sqlite_backup_file(state, &target, &tmp_safety)?;
    let safety_raw = fs::read(&tmp_safety)?;
    let _ = fs::remove_file(&tmp_safety);
    let safety_comp = zstd::bulk::compress(&safety_raw, 15)
        .map_err(|e| AppError::internal(format!("فشل ضغط نسخة الأمان: {e}")))?;
    let tmp_safety_zst = backups_dir.join(format!(".tmp_prerestore_{}.db.zst", now_millis()));
    fs::write(&tmp_safety_zst, &safety_comp)?;
    fs::rename(&tmp_safety_zst, &safety_path)?;

    // Prune older pre-restore files, keeping at most 3
    if let Ok(rd) = fs::read_dir(&backups_dir) {
        let mut pre_files: Vec<String> = rd
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("aljami_pre_restore_") && (n.ends_with(".db") || n.ends_with(".db.zst")))
            .collect();
        pre_files.sort_by(|a, b| b.cmp(a));
        for stale in pre_files.iter().skip(3) {
            let _ = fs::remove_file(backups_dir.join(stale));
        }
    }

    let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &db_buf, true)?;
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

pub fn import_zip_archive_bytes(
    state: &AppState,
    vault_path: &Path,
    bytes: &[u8],
    replace: bool,
) -> ApiResult<(usize, usize, usize, bool, bool)> {
    let target = ensure_vault_subdirs(vault_path)?;
    // Support Zstd-compressed .db.zst or .json.zst backups transparently
    if bytes.len() >= 4 && bytes[..4] == [0x28, 0xB5, 0x2F, 0xFD] {
        let decoded = zstd::stream::decode_all(bytes)
            .map_err(|e| AppError::bad_request(format!("تعذر فك ضغط الملف المضغوط بـ Zstd: {e}")))?;
        if is_sqlite_buffer(&decoded) {
            let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &decoded, replace)?;
            return Ok((mc, fc, 0, sah, bk));
        }
        if let Ok(val) = serde_json::from_slice::<Value>(&decoded) {
            return apply_vault_import_payload(state, vault_path, &val, replace);
        }
    }
    if is_sqlite_buffer(bytes) {
        let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, bytes, replace)?;
        return Ok((mc, fc, 0, sah, bk));
    }

    let cursor = std::io::Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| AppError::bad_request(format!("تعذر فتح ملف ZIP: {e}")))?;

    let att_dir = target.join("Attachments");
    fs::create_dir_all(&att_dir)?;

    let mut sqlite_bytes: Option<Vec<u8>> = None;
    let mut full_backup_json: Option<String> = None;
    let mut attachments_extracted = 0usize;
    let mut other_entries: Vec<(String, Vec<u8>)> = Vec::new();

    for i in 0..archive.len() {
        let mut file = archive
            .by_index(i)
            .map_err(|e| AppError::internal(format!("خطأ في قراءة أرشيف ZIP: {e}")))?;
        if file.is_dir() {
            continue;
        }
        let Some(canonical) = normalize_backup_entry_path(file.name()) else {
            continue;
        };
        let mut data = Vec::new();
        if file.read_to_end(&mut data).is_err() {
            continue;
        }
        if canonical == ALJAMI_DB_FILENAME {
            sqlite_bytes = Some(data);
        } else if canonical == "AL_JAMI_FULL_BACKUP.json" {
            full_backup_json = String::from_utf8(data).ok();
        } else if let Some(att_name) = canonical.strip_prefix("Attachments/") {
            if !att_name.is_empty() && !att_name.contains('/') && !att_name.starts_with('.') {
                other_entries.push((canonical, data));
            }
        } else {
            other_entries.push((canonical, data));
        }
    }

    if let Some(db_bytes) = sqlite_bytes {
        let (mc, fc, sah, bk) = restore_or_merge_sqlite_buffer(state, &target, &db_bytes, replace)?;
        for (canonical, data) in &other_entries {
            if let Some(att_name) = canonical.strip_prefix("Attachments/") {
                if fs::write(att_dir.join(att_name), data).is_ok() {
                    attachments_extracted += 1;
                }
            }
        }
        return Ok((mc, fc, attachments_extracted, sah, bk));
    }

    let mut masail_extracted = 0usize;
    let mut folders_extracted = 0usize;
    let mut sahabah_extracted = false;
    let mut bookmarks_extracted = false;

    if !other_entries.is_empty() {
        state.with_db(&target, |db| {
            let tx = db.transaction()?;
            if replace {
                tx.execute_batch(
                    "DELETE FROM masail;
                     DELETE FROM masail_fts;
                     DELETE FROM snapshots;
                     DELETE FROM vibevault_files;
                     DELETE FROM vibevault_file_versions;
                     DELETE FROM vibevault_snippets;
                     DELETE FROM vibevault_folders;
                     DELETE FROM quran_tadabbur;
                     DELETE FROM kv_store WHERE key IN (
                       'sahabah_trees',
                       'bookmarks_config',
                       'tilawa_data',
                       'misc_data',
                       'misc_drawings',
                       'global_draft_scratchpad',
                       'vibevault_config',
                       'external_file_search_roots',
                       'workbench_standalone_files'
                     );",
                )?;
            }
            for (canonical, data) in &other_entries {
                if let Some(att_name) = canonical.strip_prefix("Attachments/") {
                    if fs::write(att_dir.join(att_name), data).is_ok() {
                        attachments_extracted += 1;
                    }
                    continue;
                }
                let Ok(txt) = std::str::from_utf8(data) else { continue };
                let Ok(mut val) = serde_json::from_str::<Value>(txt) else { continue };

                if canonical.starts_with("Masail/") && canonical.ends_with(".json") && val.is_object() {
                    if let Some(content) = val.get_mut("content") {
                        attachments_extracted += extract_base64_images_from_doc(content, &att_dir);
                    }
                    let raw_stem = Path::new(canonical)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("mas");
                    let safe_stem: String = raw_stem
                        .chars()
                        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
                        .take(80)
                        .collect();
                    let fallback_id = if safe_stem.trim_matches('_').is_empty() {
                        format!("mas_{}_{}", crate::state::now_millis(), masail_extracted)
                    } else {
                        safe_stem
                    };
                    if let Some(obj) = val.as_object_mut() {
                        if !obj.get("id").and_then(|v| v.as_str()).is_some_and(|s| crate::db::masail::is_valid_masala_id(s)) {
                            obj.insert("id".into(), Value::String(fallback_id));
                        }
                        if !obj.contains_key("createdAt") {
                            obj.insert("createdAt".into(), Value::String(now_iso()));
                        }
                        if !obj.contains_key("updatedAt") {
                            obj.insert("updatedAt".into(), Value::String(now_iso()));
                        }
                    }
                    upsert_masala_in_open_db(&tx, &val)?;
                    masail_extracted += 1;
                } else if canonical == "Folders/folder_tree.json" && val.is_array() {
                    let arr = val.as_array().cloned().unwrap_or_default();
                    if replace {
                        folders_extracted = arr.len();
                        set_kv_in_db(&tx, "folders", &Value::Array(arr))?;
                    } else {
                        let cur = get_kv_in_db(&tx, "folders")?
                            .and_then(|v| v.as_array().cloned())
                            .unwrap_or_default();
                        let mut map = HashMap::new();
                        let mut order = Vec::new();
                        for f in cur.into_iter().chain(arr) {
                            if let Some(fid) = f.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                                if !map.contains_key(&fid) {
                                    order.push(fid.clone());
                                }
                                map.insert(fid, f);
                            }
                        }
                        let merged: Vec<Value> = order.into_iter().filter_map(|id| map.remove(&id)).collect();
                        folders_extracted = merged.len();
                        set_kv_in_db(&tx, "folders", &Value::Array(merged))?;
                    }
                } else if canonical == "Sahabah/sahabah_data.json" {
                    set_kv_in_db(&tx, "sahabah", &val)?;
                    sahabah_extracted = true;
                } else if canonical == "Sahabah/tabiin_data.json" {
                    set_kv_in_db(&tx, "tabiin", &val)?;
                    sahabah_extracted = true;
                } else if canonical == "Sahabah/sahabah_trees.json" {
                    set_kv_in_db(&tx, "sahabah_trees", &val)?;
                    sahabah_extracted = true;
                } else if canonical == "Bookmarks/my_bookmarks.json" {
                    set_kv_in_db(&tx, "bookmarks", &val)?;
                    bookmarks_extracted = true;
                } else if canonical == "settings.json" && val.is_object() {
                    let (_, next_set) = merge_settings_in_db(&tx, &target, Some(&val), replace)?;
                    set_kv_in_db(&tx, "settings", &next_set)?;
                }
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

    if masail_extracted == 0 {
        if let Some(full_txt) = full_backup_json {
            if let Ok(snapshot) = serde_json::from_str::<Value>(&full_txt) {
                let (mc, fc, ac, sah, bk) =
                    apply_vault_import_payload(state, &target, &snapshot, replace)?;
                masail_extracted = mc;
                folders_extracted = fc;
                attachments_extracted += ac;
                sahabah_extracted = sah;
                bookmarks_extracted = bk;
            }
        }
    }

    Ok((
        masail_extracted,
        folders_extracted,
        attachments_extracted,
        sahabah_extracted,
        bookmarks_extracted,
    ))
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
    let temp_db = std::env::temp_dir().join(format!("aljami_zip_{}.db", crate::state::now_millis()));
    export_sqlite_backup_file(state, &target, &temp_db)?;

    let buf = Vec::new();
    let cursor = std::io::Cursor::new(buf);
    let mut zip_w = zip::ZipWriter::new(cursor);
    let deflate_opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let store_opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored);

    let db_bytes = fs::read(&temp_db).map_err(|e| {
        let _ = fs::remove_file(&temp_db);
        AppError::internal(format!("تعذر قراءة نسخة قاعدة البيانات: {e}"))
    })?;
    let _ = fs::remove_file(&temp_db);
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

#[cfg(test)]
mod tests {
    use super::{parse_auto_backup_date, parse_saved_data_bundle_text};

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
}
