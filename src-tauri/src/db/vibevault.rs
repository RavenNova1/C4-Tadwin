use crate::db::compression::{compress_str_to_sqlite_val, decode_col};
use crate::error::{ApiResult, AppError};
use crate::state::{now_iso, now_millis, random_u32};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn make_id(prefix: &str) -> String {
    let r = random_u32();
    format!("{prefix}_{}_{:08x}", now_millis(), r)
}

pub fn normalize_kind(raw: Option<&str>) -> ApiResult<&'static str> {
    match raw {
        Some("files") => Ok("files"),
        Some("snippets") => Ok("snippets"),
        _ => Err(AppError::bad_request(
            "Invalid VibeVault folder kind (must be files or snippets)",
        )),
    }
}

pub fn sanitize_language(raw: Option<&str>) -> String {
    let cleaned: String = raw
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-'))
        .take(32)
        .collect();
    if cleaned.is_empty() {
        "text".to_string()
    } else {
        cleaned
    }
}

pub fn get_extension_for_language(lang: &str) -> &'static str {
    let norm = lang.trim().to_ascii_lowercase();
    match norm.as_str() {
        "typescript" | "ts" => "ts",
        "tsx" | "tsx / react" => "tsx",
        "javascript" | "js" => "js",
        "python" | "py" => "py",
        "php" => "php",
        "java" => "java",
        "kotlin" | "kt" => "kt",
        "swift" => "swift",
        "rust" | "rs" => "rs",
        "go" => "go",
        "cpp" | "c / c++" => "cpp",
        "sql" => "sql",
        "css" => "css",
        "html" => "html",
        "json" => "json",
        "yaml" | "yml" => "yml",
        "bash" | "bash / shell" | "sh" => "sh",
        "markdown" | "md" => "md",
        _ => "txt",
    }
}

pub fn sanitize_tags(tags: Option<&Vec<Value>>) -> Vec<String> {
    let Some(arr) = tags else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in arr {
        let Some(s) = item.as_str() else { continue };
        let cleaned: String = s.trim().chars().take(48).collect();
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_ascii_lowercase();
        if !seen.insert(key) {
            continue;
        }
        out.push(cleaned);
        if out.len() >= 25 {
            break;
        }
    }
    out
}

fn hydrate_folder(row: &rusqlite::Row) -> rusqlite::Result<Value> {
    let kind_raw: String = row.get(2)?;
    let kind = if kind_raw == "snippets" { "snippets" } else { "files" };
    let created_at: String = row.get::<_, Option<String>>(5)?.unwrap_or_else(now_iso);
    let updated_at: String = row
        .get::<_, Option<String>>(6)?
        .unwrap_or_else(|| created_at.clone());
    Ok(json!({
        "id": row.get::<_, String>(0)?,
        "name": row.get::<_, Option<String>>(1)?.unwrap_or_default(),
        "kind": kind,
        "parentId": row.get::<_, Option<String>>(3)?,
        "sortOrder": row.get::<_, Option<i64>>(4)?.unwrap_or(0),
        "createdAt": created_at,
        "updatedAt": updated_at,
    }))
}

fn hydrate_version(row: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": row.get::<_, String>(0)?,
        "fileId": row.get::<_, String>(1)?,
        "versionNumber": row.get::<_, Option<i64>>(2)?.unwrap_or(1),
        "content": decode_col(row, 3)?.unwrap_or_default(),
        "note": decode_col(row, 4)?.unwrap_or_default(),
        "model": row.get::<_, Option<String>>(5)?.unwrap_or_default(),
        "createdAt": row.get::<_, Option<String>>(6)?.unwrap_or_else(now_iso),
    }))
}

fn hydrate_snippet(row: &rusqlite::Row) -> rusqlite::Result<Value> {
    let tags_raw: String = decode_col(row, 4)?.unwrap_or_else(|| "[]".to_string());
    let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
    let created_at: String = row.get::<_, Option<String>>(9)?.unwrap_or_else(now_iso);
    let updated_at: String = row
        .get::<_, Option<String>>(10)?
        .unwrap_or_else(|| created_at.clone());
    Ok(json!({
        "id": row.get::<_, String>(0)?,
        "title": row.get::<_, Option<String>>(1)?.unwrap_or_default(),
        "language": row.get::<_, Option<String>>(2)?.unwrap_or_else(|| "text".to_string()),
        "code": decode_col(row, 3)?.unwrap_or_default(),
        "tags": tags,
        "note": decode_col(row, 5)?.unwrap_or_default(),
        "folderId": row.get::<_, Option<String>>(6)?,
        "isPinned": row.get::<_, i64>(7)? != 0,
        "isArchived": row.get::<_, i64>(8)? != 0,
        "createdAt": created_at,
        "updatedAt": updated_at,
    }))
}

pub fn list_folders(db: &Connection, kind: Option<&str>) -> ApiResult<Vec<Value>> {
    if let Some(k) = kind {
        let norm_k = normalize_kind(Some(k))?;
        let mut stmt = db.prepare(
            "SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
             FROM vibevault_folders WHERE kind = ?1
             ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map(params![norm_k], hydrate_folder)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    } else {
        let mut stmt = db.prepare(
            "SELECT id, name, kind, parent_id, sort_order, created_at, updated_at
             FROM vibevault_folders
             ORDER BY kind ASC, sort_order ASC, name COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map([], hydrate_folder)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }
}

pub fn create_folder(
    db: &Connection,
    name_raw: Option<&str>,
    kind_raw: Option<&str>,
    parent_raw: Option<&str>,
) -> ApiResult<Value> {
    let name: String = name_raw.unwrap_or("").trim().chars().take(120).collect();
    if name.is_empty() {
        return Err(AppError::bad_request("Folder name is required"));
    }
    let kind = normalize_kind(kind_raw)?;
    let mut parent_id: Option<String> = None;
    if let Some(pid) = parent_raw.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let row: Option<(String, String)> = db
            .query_row(
                "SELECT id, kind FROM vibevault_folders WHERE id = ?1",
                params![pid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((found_id, found_kind)) = row else {
            return Err(AppError::not_found("Parent folder not found for this section"));
        };
        if found_kind != kind {
            return Err(AppError::not_found("Parent folder not found for this section"));
        }
        parent_id = Some(found_id);
    }

    let max_order: i64 = db
        .query_row(
            "SELECT COALESCE(MAX(sort_order), -1) FROM vibevault_folders WHERE kind = ?1 AND parent_id IS ?2",
            params![kind, parent_id],
            |r| r.get(0),
        )
        .unwrap_or(-1);
    let sort_order = max_order + 1;
    let now = now_iso();
    let id = make_id("vvf");

    db.execute(
        "INSERT INTO vibevault_folders (id, name, kind, parent_id, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, name, kind, parent_id, sort_order, now, now],
    )?;

    Ok(json!({
        "id": id,
        "name": name,
        "kind": kind,
        "parentId": parent_id,
        "sortOrder": sort_order,
        "createdAt": now,
        "updatedAt": now,
    }))
}

pub fn rename_folder(
    db: &Connection,
    id: &str,
    name_opt: Option<&str>,
    parent_update: Option<Option<&str>>,
) -> ApiResult<Value> {
    let existing: Option<(String, String, Option<String>)> = db
        .query_row(
            "SELECT name, kind, parent_id FROM vibevault_folders WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((ex_name, ex_kind, ex_parent)) = existing else {
        return Err(AppError::not_found("Folder not found"));
    };

    let next_name: String = match name_opt {
        Some(s) => s.trim().chars().take(120).collect(),
        None => ex_name,
    };
    if next_name.is_empty() {
        return Err(AppError::bad_request("Folder name cannot be empty"));
    }

    let mut next_parent = ex_parent;
    if let Some(p_upd) = parent_update {
        match p_upd {
            None | Some("") => next_parent = None,
            Some(target_p) => {
                if target_p == id {
                    return Err(AppError::bad_request("Folder cannot be its own parent"));
                }
                let mut stmt = db.prepare(
                    "SELECT id, parent_id FROM vibevault_folders WHERE kind = ?1",
                )?;
                let all: HashMap<String, Option<String>> = stmt
                    .query_map(params![ex_kind], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .filter_map(|r| r.ok())
                    .collect();
                if !all.contains_key(target_p) {
                    return Err(AppError::not_found("Target parent folder not found"));
                }
                let mut cursor = Some(target_p.to_string());
                let mut guard = 0;
                while let Some(cur) = cursor {
                    if cur == id {
                        return Err(AppError::bad_request(
                            "Cannot move folder into one of its descendants",
                        ));
                    }
                    cursor = all.get(&cur).and_then(|o| o.clone());
                    guard += 1;
                    if guard >= 100 {
                        break;
                    }
                }
                next_parent = Some(target_p.to_string());
            }
        }
    }

    let now = now_iso();
    db.execute(
        "UPDATE vibevault_folders SET name = ?1, parent_id = ?2, updated_at = ?3 WHERE id = ?4",
        params![next_name, next_parent, now, id],
    )?;

    let updated = db.query_row(
        "SELECT id, name, kind, parent_id, sort_order, created_at, updated_at FROM vibevault_folders WHERE id = ?1",
        params![id],
        hydrate_folder,
    )?;
    Ok(updated)
}

pub fn delete_folder(db: &mut Connection, id: &str) -> ApiResult<Vec<String>> {
    let existing: Option<String> = db
        .query_row(
            "SELECT kind FROM vibevault_folders WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(kind) = existing else {
        return Err(AppError::not_found("Folder not found"));
    };

    let all: Vec<(String, Option<String>)> = {
        let mut stmt = db.prepare("SELECT id, parent_id FROM vibevault_folders WHERE kind = ?1")?;
        let out = stmt
            .query_map(params![kind], |r| Ok((r.get(0)?, r.get(1)?)))?
            .filter_map(|r| r.ok())
            .collect();
        out
    };

    let mut to_delete = HashSet::new();
    to_delete.insert(id.to_string());
    let mut expanded = true;
    while expanded {
        expanded = false;
        for (fid, pid) in &all {
            if let Some(p) = pid {
                if to_delete.contains(p) && to_delete.insert(fid.clone()) {
                    expanded = true;
                }
            }
        }
    }
    let deleted_ids: Vec<String> = to_delete.into_iter().collect();
    let tx = db.transaction()?;
    for fid in &deleted_ids {
        if kind == "files" {
            tx.execute(
                "UPDATE vibevault_files SET folder_id = NULL WHERE folder_id = ?1",
                params![fid],
            )?;
        } else {
            tx.execute(
                "UPDATE vibevault_snippets SET folder_id = NULL WHERE folder_id = ?1",
                params![fid],
            )?;
        }
        tx.execute("DELETE FROM vibevault_folders WHERE id = ?1", params![fid])?;
    }
    tx.commit()?;
    Ok(deleted_ids)
}

pub fn list_files(
    db: &Connection,
    folder_id: Option<&str>,
    include_archived: bool,
    query: Option<&str>,
) -> ApiResult<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT
           f.id, f.name, f.language, f.folder_id, f.is_pinned, f.is_archived, f.created_at, f.updated_at,
           (SELECT COUNT(*) FROM vibevault_file_versions v WHERE v.file_id = f.id) AS version_count,
           (SELECT v.version_number FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_version_number,
           (SELECT v.note FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_note,
           (SELECT v.model FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_model,
           (SELECT v.content FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1) AS latest_content
         FROM vibevault_files f
         ORDER BY f.is_pinned DESC, f.updated_at DESC",
    )?;

    let q_lower = query.map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty());

    let mut out = Vec::new();
    let rows = stmt.query_map([], |r| {
        let id: String = r.get(0)?;
        let name: String = r.get::<_, Option<String>>(1)?.unwrap_or_default();
        let language: String = r.get::<_, Option<String>>(2)?.unwrap_or_else(|| "text".to_string());
        let f_folder: Option<String> = r.get(3)?;
        let is_pinned = r.get::<_, i64>(4)? != 0;
        let is_archived = r.get::<_, i64>(5)? != 0;
        let created_at: String = r.get::<_, Option<String>>(6)?.unwrap_or_else(now_iso);
        let updated_at: String = r.get::<_, Option<String>>(7)?.unwrap_or_else(|| created_at.clone());
        let version_count: Option<i64> = r.get(8)?;
        let latest_ver: Option<i64> = r.get(9)?;
        let latest_note: Option<String> = decode_col(r, 10)?;
        let latest_model: Option<String> = r.get(11)?;
        let latest_content: Option<String> = decode_col(r, 12)?;

        let mut obj = serde_json::Map::new();
        obj.insert("id".into(), Value::String(id));
        obj.insert("name".into(), Value::String(name));
        obj.insert("language".into(), Value::String(language));
        obj.insert(
            "folderId".into(),
            f_folder.map(Value::String).unwrap_or(Value::Null),
        );
        obj.insert("isPinned".into(), Value::Bool(is_pinned));
        obj.insert("isArchived".into(), Value::Bool(is_archived));
        obj.insert("createdAt".into(), Value::String(created_at));
        obj.insert("updatedAt".into(), Value::String(updated_at));
        if let Some(vc) = version_count {
            obj.insert("versionCount".into(), json!(vc));
        }
        if let Some(lv) = latest_ver {
            obj.insert("latestVersionNumber".into(), json!(lv));
        }
        if let Some(ln) = latest_note {
            obj.insert("latestNote".into(), Value::String(ln));
        }
        if let Some(lm) = latest_model {
            obj.insert("latestModel".into(), Value::String(lm));
        }
        if let Some(lc) = latest_content {
            let preview: String = lc.chars().take(240).collect();
            obj.insert("latestContentPreview".into(), Value::String(preview));
        }
        Ok(Value::Object(obj))
    })?;

    for row in rows.filter_map(|r| r.ok()) {
        if !include_archived && row.get("isArchived").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        if let Some(fid) = folder_id.filter(|s| !s.is_empty()) {
            let item_fid = row.get("folderId").and_then(|v| v.as_str());
            if fid == "__unfiled__" {
                if item_fid.is_some() {
                    continue;
                }
            } else if item_fid != Some(fid) {
                continue;
            }
        }
        if let Some(ref q) = q_lower {
            let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            let lang = row.get("language").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            let note = row.get("latestNote").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            let model = row.get("latestModel").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            if !(name.contains(q) || lang.contains(q) || note.contains(q) || model.contains(q)) {
                continue;
            }
        }
        out.push(row);
    }

    Ok(out)
}

fn get_file_summary_by_id(db: &Connection, file_id: &str) -> ApiResult<Option<Value>> {
    let res = db
        .query_row(
            "SELECT
               f.id, f.name, f.language, f.folder_id, f.is_pinned, f.is_archived, f.created_at, f.updated_at,
               (SELECT COUNT(*) FROM vibevault_file_versions v WHERE v.file_id = f.id),
               (SELECT v.version_number FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1),
               (SELECT v.note FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1),
               (SELECT v.model FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1),
               (SELECT v.content FROM vibevault_file_versions v WHERE v.file_id = f.id ORDER BY v.version_number DESC LIMIT 1)
             FROM vibevault_files f WHERE f.id = ?1",
            params![file_id],
            |r| {
                let id: String = r.get(0)?;
                let name: String = r.get::<_, Option<String>>(1)?.unwrap_or_default();
                let language: String = r.get::<_, Option<String>>(2)?.unwrap_or_else(|| "text".to_string());
                let f_folder: Option<String> = r.get(3)?;
                let is_pinned = r.get::<_, i64>(4)? != 0;
                let is_archived = r.get::<_, i64>(5)? != 0;
                let created_at: String = r.get::<_, Option<String>>(6)?.unwrap_or_else(now_iso);
                let updated_at: String = r.get::<_, Option<String>>(7)?.unwrap_or_else(|| created_at.clone());
                let version_count: Option<i64> = r.get(8)?;
                let latest_ver: Option<i64> = r.get(9)?;
                let latest_note: Option<String> = decode_col(r, 10)?;
                let latest_model: Option<String> = r.get(11)?;
                let latest_content: Option<String> = decode_col(r, 12)?;
                let mut obj = serde_json::Map::new();
                obj.insert("id".into(), Value::String(id));
                obj.insert("name".into(), Value::String(name));
                obj.insert("language".into(), Value::String(language));
                obj.insert("folderId".into(), f_folder.map(Value::String).unwrap_or(Value::Null));
                obj.insert("isPinned".into(), Value::Bool(is_pinned));
                obj.insert("isArchived".into(), Value::Bool(is_archived));
                obj.insert("createdAt".into(), Value::String(created_at));
                obj.insert("updatedAt".into(), Value::String(updated_at));
                if let Some(vc) = version_count {
                    obj.insert("versionCount".into(), json!(vc));
                }
                if let Some(lv) = latest_ver {
                    obj.insert("latestVersionNumber".into(), json!(lv));
                }
                if let Some(ln) = latest_note {
                    obj.insert("latestNote".into(), Value::String(ln));
                }
                if let Some(lm) = latest_model {
                    obj.insert("latestModel".into(), Value::String(lm));
                }
                if let Some(lc) = latest_content {
                    let preview: String = lc.chars().take(240).collect();
                    obj.insert("latestContentPreview".into(), Value::String(preview));
                }
                Ok(Value::Object(obj))
            },
        )
        .optional()?;
    Ok(res)
}

pub fn create_file(
    db: &mut Connection,
    name_raw: Option<&str>,
    language_raw: Option<&str>,
    folder_id_raw: Option<&str>,
    content_raw: Option<&str>,
    note_raw: Option<&str>,
    model_raw: Option<&str>,
) -> ApiResult<Value> {
    let name: String = name_raw.unwrap_or("").trim().chars().take(180).collect();
    if name.is_empty() {
        return Err(AppError::bad_request("File name is required"));
    }
    let now = now_iso();
    let file_id = make_id("vvfile");
    let ver_id = make_id("vvver");
    let language = sanitize_language(language_raw);
    let folder_id = folder_id_raw
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let content = content_raw.unwrap_or("").to_string();
    let note: String = note_raw
        .map(|s| s.trim().chars().take(400).collect())
        .unwrap_or_else(|| "Initial version".to_string());
    let model: String = model_raw
        .unwrap_or("")
        .trim()
        .chars()
        .take(80)
        .collect();

    let tx = db.transaction()?;
    tx.execute(
        "INSERT INTO vibevault_files (id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, 0, ?5, ?6)",
        params![file_id, name, language, folder_id, now, now],
    )?;
    let compressed_content = compress_str_to_sqlite_val(&content);
    let compressed_note = compress_str_to_sqlite_val(&note);
    tx.execute(
        "INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
         VALUES (?1, ?2, 1, ?3, ?4, ?5, ?6)",
        params![ver_id, file_id, compressed_content, compressed_note, model, now],
    )?;
    tx.commit()?;

    let preview: String = content.chars().take(240).collect();
    Ok(json!({
        "file": {
            "id": file_id,
            "name": name,
            "language": language,
            "folderId": folder_id,
            "isPinned": false,
            "isArchived": false,
            "createdAt": now,
            "updatedAt": now,
            "versionCount": 1,
            "latestVersionNumber": 1,
            "latestNote": note,
            "latestModel": model,
            "latestContentPreview": preview,
        },
        "initialVersion": {
            "id": ver_id,
            "fileId": file_id,
            "versionNumber": 1,
            "content": content,
            "note": note,
            "model": model,
            "createdAt": now,
        }
    }))
}

pub fn update_file(
    db: &Connection,
    id: &str,
    patch: &Value,
) -> ApiResult<Value> {
    let existing: Option<(String, String, Option<String>, i64, i64)> = db
        .query_row(
            "SELECT name, language, folder_id, is_pinned, is_archived FROM vibevault_files WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((ex_name, ex_lang, ex_folder, ex_pinned, ex_arch)) = existing else {
        return Err(AppError::not_found("File not found"));
    };

    let next_name: String = if let Some(v) = patch.get("name") {
        let s: String = v.as_str().unwrap_or("").trim().chars().take(180).collect();
        if s.is_empty() {
            return Err(AppError::bad_request("File name cannot be empty"));
        }
        s
    } else {
        ex_name
    };
    let next_lang = if let Some(v) = patch.get("language") {
        sanitize_language(v.as_str())
    } else {
        ex_lang
    };
    let next_folder = if let Some(fv) = patch.get("folderId") {
        fv.as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
    } else {
        ex_folder
    };
    let next_pinned = patch
        .get("isPinned")
        .and_then(|v| v.as_bool())
        .map(|b| if b { 1 } else { 0 })
        .unwrap_or(ex_pinned);
    let next_archived = patch
        .get("isArchived")
        .and_then(|v| v.as_bool())
        .map(|b| if b { 1 } else { 0 })
        .unwrap_or(ex_arch);

    let now = now_iso();
    db.execute(
        "UPDATE vibevault_files
         SET name = ?1, language = ?2, folder_id = ?3, is_pinned = ?4, is_archived = ?5, updated_at = ?6
         WHERE id = ?7",
        params![next_name, next_lang, next_folder, next_pinned, next_archived, now, id],
    )?;

    get_file_summary_by_id(db, id)?
        .ok_or_else(|| AppError::not_found("File not found after update"))
}

pub fn duplicate_file(db: &mut Connection, id: &str) -> ApiResult<Value> {
    let source: Option<(String, String, Option<String>)> = db
        .query_row(
            "SELECT name, language, folder_id FROM vibevault_files WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((src_name, src_lang, src_folder)) = source else {
        return Err(AppError::not_found("File not found"));
    };

    let src_versions: Vec<(i64, String, String, String, String)> = {
        let mut stmt = db.prepare(
            "SELECT version_number, content, note, model, created_at
             FROM vibevault_file_versions WHERE file_id = ?1 ORDER BY version_number ASC",
        )?;
        let out = stmt
            .query_map(params![id], |r| {
                Ok((
                    r.get::<_, Option<i64>>(0)?.unwrap_or(1),
                    decode_col(r, 1)?.unwrap_or_default(),
                    decode_col(r, 2)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(4)?.unwrap_or_else(now_iso),
                ))
            })?
            .filter_map(|r| r.ok())
            .collect();
        out
    };

    let now = now_iso();
    let new_file_id = make_id("vvfile");
    let copy_name = match src_name.rfind('.') {
        Some(idx) if idx > 0 => format!("{}.copy{}", &src_name[..idx], &src_name[idx..]),
        _ => format!("{src_name} (copy)"),
    };

    let mut new_versions = Vec::new();
    let tx = db.transaction()?;
    tx.execute(
        "INSERT INTO vibevault_files (id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, 0, ?5, ?6)",
        params![new_file_id, copy_name, src_lang, src_folder, now, now],
    )?;
    if src_versions.is_empty() {
        let vid = make_id("vvver");
        tx.execute(
            "INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
             VALUES (?1, ?2, 1, '', 'Duplicated file', '', ?3)",
            params![vid, new_file_id, now],
        )?;
        new_versions.push(json!({
            "id": vid, "fileId": new_file_id, "versionNumber": 1,
            "content": "", "note": "Duplicated file", "model": "", "createdAt": now
        }));
    } else {
        for (vn, content, note, model, cat) in src_versions {
            let vid = make_id("vvver");
            let c_val = compress_str_to_sqlite_val(&content);
            let n_val = compress_str_to_sqlite_val(&note);
            tx.execute(
                "INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![vid, new_file_id, vn, c_val, n_val, model, cat],
            )?;
            new_versions.push(json!({
                "id": vid, "fileId": new_file_id, "versionNumber": vn,
                "content": content, "note": note, "model": model, "createdAt": cat
            }));
        }
    }
    tx.commit()?;

    let file = get_file_summary_by_id(db, &new_file_id)?
        .unwrap_or_else(|| json!({ "id": new_file_id, "name": copy_name }));
    Ok(json!({ "file": file, "versions": new_versions }))
}

pub fn delete_file(db: &mut Connection, id: &str) -> ApiResult<bool> {
    let exists: Option<String> = db
        .query_row("SELECT id FROM vibevault_files WHERE id = ?1", params![id], |r| {
            r.get(0)
        })
        .optional()?;
    if exists.is_none() {
        return Ok(false);
    }
    let tx = db.transaction()?;
    tx.execute("DELETE FROM vibevault_file_versions WHERE file_id = ?1", params![id])?;
    tx.execute("DELETE FROM vibevault_files WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(true)
}

pub fn list_file_versions(db: &Connection, file_id: &str) -> ApiResult<Value> {
    let Some(file) = get_file_summary_by_id(db, file_id)? else {
        return Err(AppError::not_found("File not found"));
    };

    let mut stmt = db.prepare(
        "SELECT id, file_id, version_number, content, note, model, created_at
         FROM vibevault_file_versions WHERE file_id = ?1 ORDER BY version_number DESC",
    )?;
    let versions: Vec<Value> = stmt
        .query_map(params![file_id], hydrate_version)?
        .filter_map(|r| r.ok())
        .collect();
    Ok(json!({ "file": file, "versions": versions }))
}

pub fn add_file_version(
    db: &mut Connection,
    file_id: &str,
    content: &str,
    note_raw: Option<&str>,
    model_raw: Option<&str>,
) -> ApiResult<Value> {
    let exists: Option<String> = db
        .query_row(
            "SELECT id FROM vibevault_files WHERE id = ?1",
            params![file_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(AppError::not_found("File not found"));
    }
    let note: String = note_raw.unwrap_or("").trim().chars().take(400).collect();
    let model: String = model_raw.unwrap_or("").trim().chars().take(80).collect();
    let now = now_iso();
    let id = make_id("vvver");

    let tx = db.transaction()?;
    let max_ver: i64 = tx
        .query_row(
            "SELECT COALESCE(MAX(version_number), 0) FROM vibevault_file_versions WHERE file_id = ?1",
            params![file_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let next_ver = max_ver + 1;
    let c_val = compress_str_to_sqlite_val(content);
    let n_val = compress_str_to_sqlite_val(&note);
    tx.execute(
        "INSERT INTO vibevault_file_versions (id, file_id, version_number, content, note, model, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, file_id, next_ver, c_val, n_val, model, now],
    )?;
    tx.execute(
        "UPDATE vibevault_files SET updated_at = ?1 WHERE id = ?2",
        params![now, file_id],
    )?;
    tx.commit()?;

    Ok(json!({
        "id": id,
        "fileId": file_id,
        "versionNumber": next_ver,
        "content": content,
        "note": note,
        "model": model,
        "createdAt": now,
    }))
}

pub fn update_version(
    db: &Connection,
    version_id: &str,
    note_opt: Option<&str>,
    model_opt: Option<&str>,
) -> ApiResult<Value> {
    let existing: Option<(String, String)> = db
        .query_row(
            "SELECT note, model FROM vibevault_file_versions WHERE id = ?1",
            params![version_id],
            |r| Ok((decode_col(r, 0)?.unwrap_or_default(), r.get::<_, Option<String>>(1)?.unwrap_or_default())),
        )
        .optional()?;
    let Some((ex_note, ex_model)) = existing else {
        return Err(AppError::not_found("Version not found"));
    };
    let next_note: String = note_opt
        .map(|s| s.trim().chars().take(400).collect())
        .unwrap_or(ex_note);
    let next_model: String = model_opt
        .map(|s| s.trim().chars().take(80).collect())
        .unwrap_or(ex_model);

    let c_next_note = compress_str_to_sqlite_val(&next_note);
    db.execute(
        "UPDATE vibevault_file_versions SET note = ?1, model = ?2 WHERE id = ?3",
        params![c_next_note, next_model, version_id],
    )?;
    let updated = db.query_row(
        "SELECT id, file_id, version_number, content, note, model, created_at FROM vibevault_file_versions WHERE id = ?1",
        params![version_id],
        hydrate_version,
    )?;
    Ok(updated)
}

pub fn delete_version(db: &Connection, version_id: &str) -> ApiResult<Value> {
    let existing: Option<String> = db
        .query_row(
            "SELECT file_id FROM vibevault_file_versions WHERE id = ?1",
            params![version_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(file_id) = existing else {
        return Err(AppError::not_found("Version not found"));
    };
    let cnt: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM vibevault_file_versions WHERE file_id = ?1",
            params![file_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if cnt <= 1 {
        return Err(AppError::bad_request(
            "Cannot delete the only remaining version of a file",
        ));
    }
    db.execute(
        "DELETE FROM vibevault_file_versions WHERE id = ?1",
        params![version_id],
    )?;
    Ok(json!({ "deleted": true, "fileId": file_id }))
}

pub fn get_version_with_file(db: &Connection, version_id: &str) -> ApiResult<Option<(String, String, i64, String)>> {
    let vrow: Option<(String, i64, String)> = db
        .query_row(
            "SELECT file_id, version_number, content FROM vibevault_file_versions WHERE id = ?1",
            params![version_id],
            |r| Ok((r.get(0)?, r.get(1)?, decode_col(r, 2)?.unwrap_or_default())),
        )
        .optional()?;
    let Some((file_id, ver_num, content)) = vrow else {
        return Ok(None);
    };
    let frow: Option<(String, String)> = db
        .query_row(
            "SELECT name, language FROM vibevault_files WHERE id = ?1",
            params![file_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((name, language)) = frow else {
        return Ok(None);
    };
    Ok(Some((name, language, ver_num, content)))
}

pub fn list_snippets(
    db: &Connection,
    folder_id: Option<&str>,
    language: Option<&str>,
    tag: Option<&str>,
    include_archived: bool,
    query: Option<&str>,
) -> ApiResult<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
         FROM vibevault_snippets
         ORDER BY is_pinned DESC, updated_at DESC",
    )?;
    let rows: Vec<Value> = stmt
        .query_map([], hydrate_snippet)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let lang_lower = language
        .filter(|s| *s != "all" && !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let tag_lower = tag
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    let q_lower = query
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());

    let out = rows
        .into_iter()
        .filter(|s| {
            if !include_archived && s.get("isArchived").and_then(|v| v.as_bool()) == Some(true) {
                return false;
            }
            if let Some(fid) = folder_id.filter(|x| !x.is_empty()) {
                let sf = s.get("folderId").and_then(|v| v.as_str());
                if fid == "__unfiled__" {
                    if sf.is_some() {
                        return false;
                    }
                } else if sf != Some(fid) {
                    return false;
                }
            }
            if let Some(ref ll) = lang_lower {
                if s.get("language").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase() != *ll {
                    return false;
                }
            }
            if let Some(ref tl) = tag_lower {
                let has_tag = s
                    .get("tags")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .any(|t| t.as_str().unwrap_or("").to_ascii_lowercase() == *tl)
                    })
                    .unwrap_or(false);
                if !has_tag {
                    return false;
                }
            }
            if let Some(ref q) = q_lower {
                let title = s.get("title").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
                let code = s.get("code").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
                let note = s.get("note").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
                let lang = s.get("language").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
                let tag_hit = s
                    .get("tags")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .any(|t| t.as_str().unwrap_or("").to_ascii_lowercase().contains(q))
                    })
                    .unwrap_or(false);
                if !(title.contains(q) || code.contains(q) || note.contains(q) || lang.contains(q) || tag_hit) {
                    return false;
                }
            }
            true
        })
        .collect();
    Ok(out)
}

pub fn save_snippet(db: &Connection, body: &Value) -> ApiResult<Value> {
    let title: String = body
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(180)
        .collect();
    if title.is_empty() {
        return Err(AppError::bad_request("Snippet title is required"));
    }
    let now = now_iso();
    let language = sanitize_language(body.get("language").and_then(|v| v.as_str()));
    let code = body.get("code").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let tags = sanitize_tags(body.get("tags").and_then(|v| v.as_array()));
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let note: String = body
        .get("note")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(2000)
        .collect();
    let has_folder_key = body.get("folderId").is_some();
    let folder_id = body
        .get("folderId")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    if let Some(ex_id) = body.get("id").and_then(|v| v.as_str()) {
        let ex: Option<(i64, i64, Option<String>)> = db
            .query_row(
                "SELECT is_pinned, is_archived, folder_id FROM vibevault_snippets WHERE id = ?1",
                params![ex_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        if let Some((old_pin, old_arch, old_folder)) = ex {
            let next_folder_id = if has_folder_key { folder_id.clone() } else { old_folder };
            let next_pin = body
                .get("isPinned")
                .and_then(|v| v.as_bool())
                .map(|b| if b { 1 } else { 0 })
                .unwrap_or(old_pin);
            let next_arch = body
                .get("isArchived")
                .and_then(|v| v.as_bool())
                .map(|b| if b { 1 } else { 0 })
                .unwrap_or(old_arch);
            let c_code = compress_str_to_sqlite_val(&code);
            let c_tags = compress_str_to_sqlite_val(&tags_json);
            let c_note = compress_str_to_sqlite_val(&note);
            db.execute(
                "UPDATE vibevault_snippets
                 SET title = ?1, language = ?2, code = ?3, tags_json = ?4, note = ?5, folder_id = ?6,
                     is_pinned = ?7, is_archived = ?8, updated_at = ?9
                 WHERE id = ?10",
                params![
                    title, language, c_code, c_tags, c_note, next_folder_id, next_pin, next_arch, now, ex_id
                ],
            )?;
            let updated = db.query_row(
                "SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
                 FROM vibevault_snippets WHERE id = ?1",
                params![ex_id],
                hydrate_snippet,
            )?;
            return Ok(updated);
        }
    }

    let id = make_id("vvsnip");
    let is_pinned = if body.get("isPinned").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
    let is_archived = if body.get("isArchived").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
    let c_code = compress_str_to_sqlite_val(&code);
    let c_tags = compress_str_to_sqlite_val(&tags_json);
    let c_note = compress_str_to_sqlite_val(&note);
    db.execute(
        "INSERT INTO vibevault_snippets
           (id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            id, title, language, c_code, c_tags, c_note, folder_id, is_pinned, is_archived, now, now
        ],
    )?;
    let inserted = db.query_row(
        "SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
         FROM vibevault_snippets WHERE id = ?1",
        params![id],
        hydrate_snippet,
    )?;
    Ok(inserted)
}

pub fn patch_snippet(db: &Connection, id: &str, patch: &Value) -> ApiResult<Value> {
    let existing = get_snippet(db, id)?
        .ok_or_else(|| AppError::not_found("Snippet not found"))?;
    let merged = json!({
        "id": id,
        "title": patch.get("title").or_else(|| existing.get("title")),
        "language": patch.get("language").or_else(|| existing.get("language")),
        "code": patch.get("code").or_else(|| existing.get("code")),
        "tags": patch.get("tags").or_else(|| existing.get("tags")),
        "note": patch.get("note").or_else(|| existing.get("note")),
        "folderId": if patch.get("folderId").is_some() { patch.get("folderId") } else { existing.get("folderId") },
        "isPinned": patch.get("isPinned").or_else(|| existing.get("isPinned")),
        "isArchived": patch.get("isArchived").or_else(|| existing.get("isArchived")),
    });
    save_snippet(db, &merged)
}

pub fn duplicate_snippet(db: &Connection, id: &str) -> ApiResult<Value> {
    let existing = get_snippet(db, id)?
        .ok_or_else(|| AppError::not_found("Snippet not found"))?;
    let title = format!(
        "{} (copy)",
        existing.get("title").and_then(|v| v.as_str()).unwrap_or("Snippet")
    );
    let payload = json!({
        "title": title,
        "language": existing.get("language"),
        "code": existing.get("code"),
        "tags": existing.get("tags"),
        "note": existing.get("note"),
        "folderId": existing.get("folderId"),
        "isPinned": false,
        "isArchived": false,
    });
    save_snippet(db, &payload)
}

pub fn delete_snippet(db: &Connection, id: &str) -> ApiResult<bool> {
    let exists: Option<String> = db
        .query_row(
            "SELECT id FROM vibevault_snippets WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Ok(false);
    }
    db.execute("DELETE FROM vibevault_snippets WHERE id = ?1", params![id])?;
    Ok(true)
}

pub fn get_snippet(db: &Connection, id: &str) -> ApiResult<Option<Value>> {
    let res = db
        .query_row(
            "SELECT id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at
             FROM vibevault_snippets WHERE id = ?1",
            params![id],
            hydrate_snippet,
        )
        .optional()?;
    Ok(res)
}

pub fn export_snapshot(db: &Connection) -> ApiResult<Value> {
    let folders = list_folders(db, None)?;
    let files = {
        let mut stmt = db.prepare(
            "SELECT id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at
             FROM vibevault_files ORDER BY updated_at DESC",
        )?;
        let out = stmt
            .query_map([], |r| {
                let created_at: String = r.get::<_, Option<String>>(6)?.unwrap_or_else(now_iso);
                let updated_at: String = r.get::<_, Option<String>>(7)?.unwrap_or_else(|| created_at.clone());
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "name": r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    "language": r.get::<_, Option<String>>(2)?.unwrap_or_else(|| "text".to_string()),
                    "folderId": r.get::<_, Option<String>>(3)?,
                    "isPinned": r.get::<_, i64>(4)? != 0,
                    "isArchived": r.get::<_, i64>(5)? != 0,
                    "createdAt": created_at,
                    "updatedAt": updated_at,
                }))
            })?
            .collect::<rusqlite::Result<Vec<Value>>>()?;
        out
    };

    let versions = {
        let mut stmt = db.prepare(
            "SELECT id, file_id, version_number, content, note, model, created_at
             FROM vibevault_file_versions ORDER BY file_id ASC, version_number ASC",
        )?;
        let out = stmt
            .query_map([], hydrate_version)?
            .collect::<rusqlite::Result<Vec<Value>>>()?;
        out
    };

    let snippets = list_snippets(db, None, None, None, true, None)?;
    Ok(json!({
        "folders": folders,
        "files": files,
        "versions": versions,
        "snippets": snippets,
    }))
}

pub fn validate_snapshot_payload(payload: &Value) -> ApiResult<()> {
    let Some(obj) = payload.as_object() else {
        return Err(AppError::bad_request("بيانات VibeVault غير صالحة (يجب أن تكون كائناً)"));
    };
    for (key, req_fields) in [
        ("folders", &["id", "name"][..]),
        ("files", &["id", "name"][..]),
        ("versions", &["id", "fileId"][..]),
        ("snippets", &["id", "title"][..]),
    ] {
        let Some(val) = obj.get(key) else { continue };
        if val.is_null() {
            continue;
        }
        let Some(arr) = val.as_array() else {
            return Err(AppError::bad_request(format!(
                "حقل VibeVault.{key} غير صالح (يجب أن يكون مصفوفة)"
            )));
        };
        for (idx, item) in arr.iter().enumerate() {
            let Some(item_obj) = item.as_object() else {
                return Err(AppError::bad_request(format!(
                    "العنصر رقم {} في VibeVault.{key} غير صالح",
                    idx + 1
                )));
            };
            for field in req_fields {
                if !item_obj
                    .get(*field)
                    .and_then(|v| v.as_str())
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    return Err(AppError::bad_request(format!(
                        "الحقل {field} مفقود أو غير صالح في العنصر رقم {} من VibeVault.{key}",
                        idx + 1
                    )));
                }
            }
        }
    }
    Ok(())
}

pub fn import_snapshot_in_open_db(
    db: &Connection,
    payload: &Value,
    replace: bool,
) -> ApiResult<Value> {
    validate_snapshot_payload(payload)?;
    let now = now_iso();
    let folders = payload.get("folders").and_then(|v| v.as_array());
    let files = payload.get("files").and_then(|v| v.as_array());
    let versions = payload.get("versions").and_then(|v| v.as_array());
    let snippets = payload.get("snippets").and_then(|v| v.as_array());

    // Missing and null sections preserve local data. Only an explicit array replaces it.
    if replace {
        if let Some(rows) = files {
            if versions.is_some() {
                db.execute("DELETE FROM vibevault_file_versions", [])?;
                db.execute("DELETE FROM vibevault_files", [])?;
            } else {
                // Deleting a parent would cascade into history omitted from the backup.
                let incoming: HashSet<_> = rows.iter().filter_map(|r| r["id"].as_str()).collect();
                let mut stmt = db.prepare("SELECT DISTINCT file_id FROM vibevault_file_versions")?;
                for id in stmt.query_map([], |r| r.get::<_, String>(0))? {
                    if !incoming.contains(id?.as_str()) {
                        return Err(AppError::bad_request(
                            "لا يمكن استبدال الملفات دون إصداراتها لأن ذلك سيحذف إصدارات محفوظة",
                        ));
                    }
                }
                db.execute("DELETE FROM vibevault_files WHERE id NOT IN
                            (SELECT file_id FROM vibevault_file_versions)", [])?;
            }
        } else if versions.is_some() {
            db.execute("DELETE FROM vibevault_file_versions", [])?;
        }
        if snippets.is_some() {
            db.execute("DELETE FROM vibevault_snippets", [])?;
        }
        if folders.is_some() {
            db.execute("DELETE FROM vibevault_folders", [])?;
        }
    }

    let mut folders_saved = 0;
    if let Some(arr) = folders {
        let mut stmt = db.prepare(
            "INSERT OR REPLACE INTO vibevault_folders
               (id, name, kind, parent_id, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for f in arr {
            let Some(id) = f.get("id").and_then(|v| v.as_str()) else { continue };
            let Some(name) = f.get("name").and_then(|v| v.as_str()) else { continue };
            let kind = if f.get("kind").and_then(|v| v.as_str()) == Some("snippets") {
                "snippets"
            } else {
                "files"
            };
            let safe_name: String = name.chars().take(120).collect();
            let parent_id = f.get("parentId").and_then(|v| v.as_str());
            let sort_order = f.get("sortOrder").and_then(|v| v.as_i64()).unwrap_or(0);
            let ca = f.get("createdAt").and_then(|v| v.as_str()).unwrap_or(&now);
            let ua_raw = f.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
            if !replace {
                let ex_ua: Option<String> = db
                    .query_row("SELECT updated_at FROM vibevault_folders WHERE id = ?1", params![id], |r| r.get(0))
                    .optional()?;
                if ex_ua.as_deref().is_some_and(|e| {
                    !e.is_empty()
                        && (ua_raw.is_empty()
                            || crate::db::connection::compare_timestamps(e, ua_raw).is_gt())
                }) {
                    continue;
                }
            }
            let ua = if ua_raw.is_empty() { &now } else { ua_raw };
            stmt.execute(params![id, safe_name, kind, parent_id, sort_order, ca, ua])?;
            folders_saved += 1;
        }
    }

    let mut valid_file_ids = HashSet::new();
    let mut files_saved = 0;
    if let Some(arr) = files {
        let mut stmt = db.prepare(
            "INSERT INTO vibevault_files
               (id, name, language, folder_id, is_pinned, is_archived, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, language=excluded.language,
               folder_id=excluded.folder_id, is_pinned=excluded.is_pinned,
               is_archived=excluded.is_archived, created_at=excluded.created_at,
               updated_at=excluded.updated_at",
        )?;
        for file in arr {
            let Some(fid) = file.get("id").and_then(|v| v.as_str()) else { continue };
            let Some(name) = file.get("name").and_then(|v| v.as_str()) else { continue };
            let safe_name: String = name.chars().take(180).collect();
            let lang = sanitize_language(file.get("language").and_then(|v| v.as_str()));
            let folder_id = file.get("folderId").and_then(|v| v.as_str());
            let is_pinned = if file.get("isPinned").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
            let is_archived = if file.get("isArchived").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
            let ca = file.get("createdAt").and_then(|v| v.as_str()).unwrap_or(&now);
            let ua_raw = file.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
            if !replace {
                let ex_ua: Option<String> = db
                    .query_row("SELECT updated_at FROM vibevault_files WHERE id = ?1", params![fid], |r| r.get(0))
                    .optional()?;
                if ex_ua.as_deref().is_some_and(|e| {
                    !e.is_empty()
                        && (ua_raw.is_empty()
                            || crate::db::connection::compare_timestamps(e, ua_raw).is_gt())
                }) {
                    valid_file_ids.insert(fid.to_string());
                    continue;
                }
            }
            let ua = if ua_raw.is_empty() { &now } else { ua_raw };
            stmt.execute(params![fid, safe_name, lang, folder_id, is_pinned, is_archived, ca, ua])?;
            valid_file_ids.insert(fid.to_string());
            files_saved += 1;
        }
    }

    let mut versions_saved = 0;
    if let Some(arr) = versions {
        let ver_sql = if replace {
            "INSERT OR REPLACE INTO vibevault_file_versions
               (id, file_id, version_number, content, note, model, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
        } else {
            "INSERT OR IGNORE INTO vibevault_file_versions
               (id, file_id, version_number, content, note, model, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
        };
        let mut stmt = db.prepare(ver_sql)?;
        for v in arr {
            let Some(vid) = v.get("id").and_then(|x| x.as_str()) else { continue };
            let Some(fid) = v.get("fileId").and_then(|x| x.as_str()) else { continue };
            if !valid_file_ids.contains(fid) {
                let exists: Option<String> = db
                    .query_row("SELECT id FROM vibevault_files WHERE id = ?1", params![fid], |r| r.get(0))
                    .optional()?;
                if exists.is_none() {
                    if replace {
                        return Err(AppError::bad_request("إصدار مرتبط بملف غير موجود"));
                    }
                    continue;
                }
            }
            let ver_num = v.get("versionNumber").and_then(|x| x.as_i64()).unwrap_or(1).max(1);
            let content = v.get("content").and_then(|x| x.as_str()).unwrap_or("");
            let c_val = compress_str_to_sqlite_val(content);
            let note: String = v.get("note").and_then(|x| x.as_str()).unwrap_or("").chars().take(400).collect();
            let c_note = compress_str_to_sqlite_val(&note);
            let model: String = v.get("model").and_then(|x| x.as_str()).unwrap_or("").chars().take(80).collect();
            let ca = v.get("createdAt").and_then(|x| x.as_str()).unwrap_or(&now);
            stmt.execute(params![vid, fid, ver_num, c_val, c_note, model, ca])?;
            versions_saved += 1;
        }
    }

    let mut snippets_saved = 0;
    if let Some(arr) = snippets {
        let mut stmt = db.prepare(
            "INSERT OR REPLACE INTO vibevault_snippets
               (id, title, language, code, tags_json, note, folder_id, is_pinned, is_archived, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        )?;
        for s in arr {
            let Some(sid) = s.get("id").and_then(|x| x.as_str()) else { continue };
            let Some(title) = s.get("title").and_then(|x| x.as_str()) else { continue };
            let safe_title: String = title.chars().take(180).collect();
            let lang = sanitize_language(s.get("language").and_then(|x| x.as_str()));
            let code = s.get("code").and_then(|x| x.as_str()).unwrap_or("");
            let c_code = compress_str_to_sqlite_val(code);
            let tags = sanitize_tags(s.get("tags").and_then(|x| x.as_array()));
            let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
            let c_tags = compress_str_to_sqlite_val(&tags_json);
            let note: String = s.get("note").and_then(|x| x.as_str()).unwrap_or("").chars().take(2000).collect();
            let c_note = compress_str_to_sqlite_val(&note);
            let folder_id = s.get("folderId").and_then(|x| x.as_str());
            let is_pinned = if s.get("isPinned").and_then(|x| x.as_bool()) == Some(true) { 1 } else { 0 };
            let is_archived = if s.get("isArchived").and_then(|x| x.as_bool()) == Some(true) { 1 } else { 0 };
            let ca = s.get("createdAt").and_then(|x| x.as_str()).unwrap_or(&now);
            let ua_raw = s.get("updatedAt").and_then(|x| x.as_str()).unwrap_or("");
            if !replace {
                let ex_ua: Option<String> = db
                    .query_row("SELECT updated_at FROM vibevault_snippets WHERE id = ?1", params![sid], |r| r.get(0))
                    .optional()?;
                if ex_ua.as_deref().is_some_and(|e| {
                    !e.is_empty()
                        && (ua_raw.is_empty()
                            || crate::db::connection::compare_timestamps(e, ua_raw).is_gt())
                }) {
                    continue;
                }
            }
            let ua = if ua_raw.is_empty() { &now } else { ua_raw };
            stmt.execute(params![
                sid, safe_title, lang, c_code, c_tags, c_note, folder_id, is_pinned, is_archived, ca, ua
            ])?;
            snippets_saved += 1;
        }
    }

    Ok(json!({
        "folders": folders_saved,
        "files": files_saved,
        "versions": versions_saved,
        "snippets": snippets_saved,
    }))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DiffOpType {
    Equal,
    Del,
    Add,
}

struct UnifiedLine {
    kind: DiffOpType,
    old_line: Option<usize>,
    new_line: Option<usize>,
    text: String,
}

pub fn build_unified_patch(
    file_name: &str,
    old_label: &str,
    new_label: &str,
    old_text: &str,
    new_text: &str,
) -> String {
    let a: Vec<String> = if old_text.is_empty() {
        Vec::new()
    } else {
        old_text.replace("\r\n", "\n").split('\n').map(|s| s.to_string()).collect()
    };
    let b: Vec<String> = if new_text.is_empty() {
        Vec::new()
    } else {
        new_text.replace("\r\n", "\n").split('\n').map(|s| s.to_string()).collect()
    };

    let min_len = a.len().min(b.len());
    let mut prefix = 0;
    while prefix < min_len && a[prefix] == b[prefix] {
        prefix += 1;
    }
    let mut suffix = 0;
    while suffix < min_len - prefix && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix] {
        suffix += 1;
    }

    let mid_a = &a[prefix..a.len() - suffix];
    let mid_b = &b[prefix..b.len() - suffix];
    let mut ops: Vec<(DiffOpType, String)> = Vec::new();

    for item in &a[..prefix] {
        ops.push((DiffOpType::Equal, item.clone()));
    }

    let m = mid_a.len();
    let n = mid_b.len();
    if m == 0 && n > 0 {
        for line in mid_b {
            ops.push((DiffOpType::Add, line.clone()));
        }
    } else if n == 0 && m > 0 {
        for line in mid_a {
            ops.push((DiffOpType::Del, line.clone()));
        }
    } else if m > 0 && n > 0 {
        if m.saturating_mul(n) <= 1_500_000 {
            let cols = n + 1;
            let mut dp = vec![0i32; (m + 1) * cols];
            for i in (0..m).rev() {
                for j in (0..n).rev() {
                    if mid_a[i] == mid_b[j] {
                        dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
                    } else {
                        let down = dp[(i + 1) * cols + j];
                        let right = dp[i * cols + (j + 1)];
                        dp[i * cols + j] = down.max(right);
                    }
                }
            }
            let (mut i, mut j) = (0, 0);
            while i < m && j < n {
                if mid_a[i] == mid_b[j] {
                    ops.push((DiffOpType::Equal, mid_a[i].clone()));
                    i += 1;
                    j += 1;
                } else if dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)] {
                    ops.push((DiffOpType::Del, mid_a[i].clone()));
                    i += 1;
                } else {
                    ops.push((DiffOpType::Add, mid_b[j].clone()));
                    j += 1;
                }
            }
            while i < m {
                ops.push((DiffOpType::Del, mid_a[i].clone()));
                i += 1;
            }
            while j < n {
                ops.push((DiffOpType::Add, mid_b[j].clone()));
                j += 1;
            }
        } else {
            for line in mid_a {
                ops.push((DiffOpType::Del, line.clone()));
            }
            for line in mid_b {
                ops.push((DiffOpType::Add, line.clone()));
            }
        }
    }

    for i in 0..suffix {
        ops.push((DiffOpType::Equal, a[a.len() - suffix + i].clone()));
    }

    let mut unified = Vec::with_capacity(ops.len());
    let (mut old_num, mut new_num) = (1usize, 1usize);
    for (kind, text) in ops {
        match kind {
            DiffOpType::Equal => {
                unified.push(UnifiedLine {
                    kind,
                    old_line: Some(old_num),
                    new_line: Some(new_num),
                    text,
                });
                old_num += 1;
                new_num += 1;
            }
            DiffOpType::Del => {
                unified.push(UnifiedLine {
                    kind,
                    old_line: Some(old_num),
                    new_line: None,
                    text,
                });
                old_num += 1;
            }
            DiffOpType::Add => {
                unified.push(UnifiedLine {
                    kind,
                    old_line: None,
                    new_line: Some(new_num),
                    text,
                });
                new_num += 1;
            }
        }
    }

    let safe_name = if file_name.is_empty() { "file.txt" } else { file_name };
    let mut lines = vec![
        format!("--- a/{safe_name} ({old_label})"),
        format!("+++ b/{safe_name} ({new_label})"),
    ];

    let change_indices: Vec<usize> = unified
        .iter()
        .enumerate()
        .filter(|(_, l)| l.kind != DiffOpType::Equal)
        .map(|(idx, _)| idx)
        .collect();
    if change_indices.is_empty() {
        return format!("{}\n", lines.join("\n"));
    }

    let ctx = 3usize;
    let mut hunks: Vec<(usize, usize)> = Vec::new();
    for ci in change_indices {
        let hs = ci.saturating_sub(ctx);
        let he = (ci + ctx).min(unified.len() - 1);
        if let Some(prev) = hunks.last_mut() {
            if hs <= prev.1 + 1 {
                prev.1 = prev.1.max(he);
                continue;
            }
        }
        hunks.push((hs, he));
    }

    for (hs, he) in hunks {
        let slice = &unified[hs..=he];
        let old_start = slice.iter().find_map(|l| l.old_line).unwrap_or(1);
        let new_start = slice.iter().find_map(|l| l.new_line).unwrap_or(1);
        let old_count = slice.iter().filter(|l| l.kind != DiffOpType::Add).count();
        let new_count = slice.iter().filter(|l| l.kind != DiffOpType::Del).count();
        lines.push(format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@"));
        for l in slice {
            let prefix = match l.kind {
                DiffOpType::Add => '+',
                DiffOpType::Del => '-',
                DiffOpType::Equal => ' ',
            };
            lines.push(format!("{prefix}{}", l.text));
        }
    }
    format!("{}\n", lines.join("\n"))
}
