use crate::db::compression::{compress_str_to_sqlite_val, decode_col};
use crate::db::connection::get_kv_in_db;
use crate::db::snapshot_delta::{
    apply_snapshot_delta, compute_snapshot_content_hash, encode_snapshot_delta, is_delta_payload,
};
use crate::error::{ApiResult, AppError};
use crate::media::extract_base64_images_from_doc;
use crate::state::{hex_encode_lower, now_iso, now_millis, random_bytes, utc_ymd_hms_ms_now};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

const CORE_MASALA_KEYS: &[&str] = &[
    "id",
    "title",
    "plainText",
    "content",
    "folderId",
    "tags",
    "isFavorite",
    "isArchived",
    "isDeleted",
    "deletedAt",
    "createdAt",
    "updatedAt",
    "lastEditedAt",
    "wordCount",
    "snippet",
    "isSummary",
    "preserveUpdatedAt",
];

fn make_masala_id() -> String {
    let mut r = [0u8; 3];
    random_bytes(&mut r);
    format!("mas_{}_{}", now_millis(), hex_encode_lower(&r))
}

pub fn compute_word_count(plain_text: &str, explicit_count: Option<i64>) -> i64 {
    if let Some(c) = explicit_count.filter(|v| *v >= 0) {
        return c;
    }
    plain_text.split_whitespace().count() as i64
}

pub fn extract_masala_summary(masala: &Value) -> Value {
    let raw_text = masala
        .get("plainText")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let trimmed = raw_text.trim();
    let word_count = masala
        .get("wordCount")
        .and_then(|v| v.as_i64())
        .unwrap_or_else(|| trimmed.split_whitespace().count() as i64);

    let cleaned: String = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    let snippet = if cleaned.chars().count() > 180 {
        let sliced: String = cleaned.chars().take(180).collect();
        let cutoff = sliced
            .rfind(' ')
            .filter(|&byte_idx| sliced[..byte_idx].chars().count() > 108);
        match cutoff {
            Some(idx) => format!("{}…", sliced[..idx].trim()),
            None => format!("{}…", sliced.trim()),
        }
    } else {
        cleaned
    };

    let mut obj = Map::new();
    obj.insert(
        "id".into(),
        masala.get("id").cloned().unwrap_or(Value::String(String::new())),
    );
    obj.insert(
        "title".into(),
        Value::String(
            masala
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        ),
    );
    obj.insert("plainText".into(), Value::String(snippet.clone()));
    obj.insert("snippet".into(), Value::String(snippet));
    obj.insert("wordCount".into(), json!(word_count));
    obj.insert("isSummary".into(), Value::Bool(true));
    obj.insert(
        "folderId".into(),
        masala.get("folderId").cloned().unwrap_or(Value::Null),
    );
    if let Some(sec) = masala.get("secondaryFolderIds").filter(|v| v.is_array()) {
        if !sec.as_array().map(|a| a.is_empty()).unwrap_or(true) {
            obj.insert("secondaryFolderIds".into(), sec.clone());
        }
    }
    if let Some(drafts) = masala.get("draftNotes").filter(|v| v.is_array()) {
        if !drafts.as_array().map(|a| a.is_empty()).unwrap_or(true) {
            obj.insert("draftNotes".into(), drafts.clone());
        }
    }
    if masala.get("hasDraft").and_then(|v| v.as_bool()) == Some(true) {
        obj.insert("hasDraft".into(), Value::Bool(true));
    }
    if let Some(dwc) = masala.get("draftWordCount").and_then(|v| v.as_i64()).filter(|n| *n > 0) {
        obj.insert("draftWordCount".into(), json!(dwc));
    }
    obj.insert(
        "tags".into(),
        masala
            .get("tags")
            .filter(|v| v.is_array())
            .cloned()
            .unwrap_or_else(|| json!([])),
    );
    obj.insert(
        "isFavorite".into(),
        Value::Bool(masala.get("isFavorite").and_then(|v| v.as_bool()).unwrap_or(false)),
    );
    obj.insert(
        "isArchived".into(),
        Value::Bool(masala.get("isArchived").and_then(|v| v.as_bool()).unwrap_or(false)),
    );
    obj.insert(
        "isDeleted".into(),
        Value::Bool(masala.get("isDeleted").and_then(|v| v.as_bool()).unwrap_or(false)),
    );
    obj.insert(
        "deletedAt".into(),
        masala.get("deletedAt").cloned().unwrap_or(Value::Null),
    );
    if let Some(ca) = masala.get("createdAt") {
        obj.insert("createdAt".into(), ca.clone());
    }
    if let Some(ua) = masala.get("updatedAt") {
        obj.insert("updatedAt".into(), ua.clone());
    }
    if let Some(le) = masala.get("lastEditedAt").filter(|v| !v.is_null()) {
        obj.insert("lastEditedAt".into(), le.clone());
    }
    Value::Object(obj)
}

pub fn hydrate_masala_row(row: &rusqlite::Row, include_content: bool, has_extra_col: bool) -> rusqlite::Result<Value> {
    let id: String = row.get(0)?;
    let title: String = row.get::<_, Option<String>>(1)?.unwrap_or_default();
    let plain_text = crate::db::compression::decode_col(row, 2)?.unwrap_or_default();

    let offset = if include_content { 1 } else { 0 };
    let content_json_opt: Option<String> = if include_content { decode_col(row, 3)? } else { None };
    let folder_id: Option<String> = row.get(3 + offset)?;
    let tags_json: String = crate::db::compression::decode_col(row, 4 + offset)?
        .unwrap_or_else(|| "[]".to_string());
    let is_favorite = row.get::<_, i64>(5 + offset)? != 0;
    let is_archived = row.get::<_, i64>(6 + offset)? != 0;
    let is_deleted = row.get::<_, i64>(7 + offset)? != 0;
    let deleted_at: Option<String> = row.get(8 + offset)?;
    let created_at: String = row.get::<_, Option<String>>(9 + offset)?.unwrap_or_else(now_iso);
    let updated_at: String = row
        .get::<_, Option<String>>(10 + offset)?
        .unwrap_or_else(|| created_at.clone());
    let last_edited_at: Option<String> = row.get(11 + offset)?;
    let word_count: Option<i64> = row.get(12 + offset)?;
    let extra_json_opt: Option<String> = if has_extra_col {
        decode_col(row, 13 + offset)?
    } else {
        None
    };

    let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
    let mut obj = Map::new();
    if let Some(ej) = extra_json_opt {
        if let Ok(Value::Object(extra_map)) = serde_json::from_str::<Value>(&ej) {
            for (k, v) in extra_map {
                obj.insert(k, v);
            }
        }
    }

    obj.insert("id".into(), Value::String(id));
    obj.insert("title".into(), Value::String(title));
    obj.insert("plainText".into(), Value::String(plain_text));
    obj.insert(
        "folderId".into(),
        folder_id.map(Value::String).unwrap_or(Value::Null),
    );
    obj.insert("tags".into(), json!(tags));
    obj.insert("isFavorite".into(), Value::Bool(is_favorite));
    obj.insert("isArchived".into(), Value::Bool(is_archived));
    obj.insert("isDeleted".into(), Value::Bool(is_deleted));
    obj.insert(
        "deletedAt".into(),
        deleted_at.map(Value::String).unwrap_or(Value::Null),
    );
    obj.insert("createdAt".into(), Value::String(created_at));
    obj.insert("updatedAt".into(), Value::String(updated_at));
    if let Some(le) = last_edited_at {
        obj.insert("lastEditedAt".into(), Value::String(le));
    }

    if include_content {
        if let Some(cj) = content_json_opt.filter(|s| !s.is_empty()) {
            let val = serde_json::from_str::<Value>(&cj).unwrap_or(Value::String(cj));
            obj.insert("content".into(), val);
        }
        return Ok(Value::Object(obj));
    }

    if let Some(wc) = word_count {
        obj.insert("wordCount".into(), json!(wc));
    }
    Ok(extract_masala_summary(&Value::Object(obj)))
}

pub fn upsert_masala_in_open_db(db: &Connection, masala: &Value) -> ApiResult<()> {
    let Some(map) = masala.as_object() else {
        return Ok(());
    };
    let now = now_iso();
    let id = map
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let title = map.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let plain_text = map.get("plainText").and_then(|v| v.as_str()).unwrap_or("");
    let content_json = map
        .get("content")
        .filter(|v| !v.is_null())
        .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "null".to_string()));
    let folder_id = map
        .get("folderId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let tags: Vec<String> = map
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let tags_json_raw = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let tags_json_val = compress_str_to_sqlite_val(&tags_json_raw);
    let tags_text = tags.join(" ");
    let is_favorite = if map.get("isFavorite").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
    let is_archived = if map.get("isArchived").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
    let is_deleted = if map.get("isDeleted").and_then(|v| v.as_bool()) == Some(true) { 1 } else { 0 };
    let deleted_at = map.get("deletedAt").and_then(|v| v.as_str()).map(|s| s.to_string());
    let created_at = map
        .get("createdAt")
        .and_then(|v| v.as_str())
        .unwrap_or(&now)
        .to_string();
    let updated_at = map
        .get("updatedAt")
        .and_then(|v| v.as_str())
        .unwrap_or(&created_at)
        .to_string();
    let last_edited_at = map
        .get("lastEditedAt")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let explicit_wc = map.get("wordCount").and_then(|v| v.as_i64());
    let word_count = compute_word_count(plain_text, explicit_wc);

    let mut extra = Map::new();
    for (k, v) in map {
        if !CORE_MASALA_KEYS.contains(&k.as_str()) && !v.is_null() {
            extra.insert(k.clone(), v.clone());
        }
    }
    let extra_json = if extra.is_empty() {
        None
    } else {
        Some(serde_json::to_string(&Value::Object(extra)).unwrap_or_else(|_| "{}".to_string()))
    };

    let plain_text_val = compress_str_to_sqlite_val(plain_text);
    let content_json_val = content_json
        .as_deref()
        .map(compress_str_to_sqlite_val)
        .unwrap_or(rusqlite::types::Value::Null);
    let extra_json_val = extra_json
        .as_deref()
        .map(compress_str_to_sqlite_val)
        .unwrap_or(rusqlite::types::Value::Null);
    let summary_json_val = serde_json::to_string(&extract_masala_summary(masala))
        .ok()
        .map(|s| compress_str_to_sqlite_val(&s))
        .unwrap_or(rusqlite::types::Value::Null);

    let prev_fts_src: Option<(String, String, String, Option<String>)> = db
        .query_row(
            "SELECT title, plain_text, tags_json, content_json FROM masail WHERE id = ?1",
            params![&id],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?.unwrap_or_default(),
                    decode_col(r, 1)?.unwrap_or_default(),
                    decode_col(r, 2)?.unwrap_or_else(|| "[]".to_string()),
                    decode_col(r, 3)?,
                ))
            },
        )
        .optional()?;

    db.execute(
        "INSERT INTO masail (
           id, title, plain_text, content_json, folder_id, tags_json,
           is_favorite, is_archived, is_deleted, deleted_at,
           created_at, updated_at, last_edited_at, word_count, extra_json, summary_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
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
           summary_json = excluded.summary_json",
        params![
            id,
            title,
            plain_text_val,
            content_json_val,
            folder_id,
            tags_json_val,
            is_favorite,
            is_archived,
            is_deleted,
            deleted_at,
            created_at,
            updated_at,
            last_edited_at,
            word_count,
            extra_json_val,
            summary_json_val
        ],
    )?;

    let rowid: i64 = db.query_row("SELECT rowid FROM masail WHERE id = ?1", params![id], |r| r.get(0))?;
    let doc_in_fts: bool = db
        .query_row(
            "SELECT 1 FROM masail_fts_docsize WHERE id = ?1",
            params![rowid],
            |_| Ok(true),
        )
        .optional()
        .unwrap_or(None)
        .unwrap_or(false);

    if doc_in_fts {
        if let Some((ref pt, ref pp, ref ptags, ref pc)) = prev_fts_src {
            if pt == title && pp == plain_text && ptags == &tags_json_raw && pc.as_deref() == content_json.as_deref() {
                return Ok(());
            }
        }
    }

    let mut fts_body = plain_text.to_string();
    if let Some(content_val) = map.get("content").filter(|v| !v.is_null()) {
        let mut extra_buf = String::new();
        append_fts_extra_text(content_val, &mut extra_buf);
        if !extra_buf.is_empty() {
            fts_body.push('\n');
            fts_body.push_str(&extra_buf);
        }
    }
    let norm_title = normalize_arabic_for_fts(title);
    let norm_plain = normalize_arabic_for_fts(&fts_body);
    let norm_tags = normalize_arabic_for_fts(&tags_text);

    let fts_unchanged = if doc_in_fts {
        if let Some((pt, pp, ptags_json, pc_opt)) = prev_fts_src {
            let p_tags_vec: Vec<String> = serde_json::from_str(&ptags_json).unwrap_or_default();
            let mut prev_body = pp;
            if let Some(pc_str) = pc_opt.filter(|s| !s.is_empty()) {
                if let Ok(parsed) = serde_json::from_str::<Value>(&pc_str) {
                    let mut extra_buf = String::new();
                    append_fts_extra_text(&parsed, &mut extra_buf);
                    if !extra_buf.is_empty() {
                        prev_body.push('\n');
                        prev_body.push_str(&extra_buf);
                    }
                }
            }
            normalize_arabic_for_fts(&pt) == norm_title
                && normalize_arabic_for_fts(&prev_body) == norm_plain
                && normalize_arabic_for_fts(&p_tags_vec.join(" ")) == norm_tags
        } else {
            false
        }
    } else {
        false
    };
    if !fts_unchanged {
        let _ = db.execute("DELETE FROM masail_fts WHERE rowid = ?1", params![rowid]);
        db.execute(
            "INSERT INTO masail_fts (rowid, id, title, plain_text, tags_text) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![rowid, id, norm_title, norm_plain, norm_tags],
        )?;
    }
    Ok(())
}

/// Collects structured node text (footnotes, toggles, Quran verses, sources, transclusions) for full-text indexing.
fn append_fts_extra_text(node: &Value, out: &mut String) {
    let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    if let Some(attrs) = node.get("attrs").and_then(|v| v.as_object()) {
        let keys: &[&str] = match ntype {
            "footnote" => &["note"],
            "toggle" | "toggleBlock" => &["title"],
            "scholarlyQuote" => &["source"],
            "quranVerse" => &["surahName", "text"],
            "sectionTransclusion" => &["masalaTitle", "sectionTitle"],
            "linkMention" | "bookmarkBlock" | "embedBlock" => &["title", "description", "caption"],
            _ => &[],
        };
        for key in keys {
            if let Some(val) = attrs.get(*key).and_then(|v| v.as_str()) {
                let t = val.trim();
                if !t.is_empty() {
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(t);
                }
            }
        }
    }
    if let Some(arr) = node.get("content").and_then(|v| v.as_array()) {
        for child in arr {
            append_fts_extra_text(child, out);
        }
    }
}

/// Normalizes Arabic text for diacritic-insensitive, hamza-insensitive full-text indexing & querying.
pub fn normalize_arabic_for_fts(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            // Arabic tashkeel / harakat / Quranic marks & tatweel
            '\u{0610}'..='\u{061A}'
            | '\u{064B}'..='\u{065F}'
            | '\u{0670}'
            | '\u{06D6}'..='\u{06ED}'
            | '\u{0640}' => {}
            // Alif variants -> bare Alif
            'أ' | 'إ' | 'آ' | 'ٱ' => out.push('ا'),
            // Alif Maqsura -> Ya
            'ى' => out.push('ي'),
            // Ta Marbuta -> Ha
            'ة' => out.push('ه'),
            // Keep everything else
            other => out.push(other),
        }
    }
    out
}

pub fn rebuild_fts_index(db: &Connection) -> ApiResult<()> {
    db.execute("DELETE FROM masail_fts", [])?;
    let rows: Vec<(i64, String, String, String, String, Option<String>)> = {
        let mut stmt = db.prepare("SELECT rowid, id, title, plain_text, tags_json, content_json FROM masail")?;
        let out = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    crate::db::compression::decode_col(r, 3)?.unwrap_or_default(),
                    crate::db::compression::decode_col(r, 4)?.unwrap_or_else(|| "[]".to_string()),
                    decode_col(r, 5)?,
                ))
            })?
            .filter_map(|r| r.ok())
            .collect();
        out
    };

    let mut ins = db.prepare(
        "INSERT INTO masail_fts (rowid, id, title, plain_text, tags_text) VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    for (rowid, id, title, mut plain, tags_json, content_json_opt) in rows {
        if let Some(cj) = content_json_opt {
            if let Ok(parsed) = serde_json::from_str::<Value>(&cj) {
                let mut extra_buf = String::new();
                append_fts_extra_text(&parsed, &mut extra_buf);
                if !extra_buf.is_empty() {
                    plain.push('\n');
                    plain.push_str(&extra_buf);
                }
            }
        }
        let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
        let norm_title = normalize_arabic_for_fts(&title);
        let norm_plain = normalize_arabic_for_fts(&plain);
        let norm_tags = normalize_arabic_for_fts(&tags.join(" "));
        ins.execute(params![rowid, id, norm_title, norm_plain, norm_tags])?;
    }
    Ok(())
}

fn sort_key_desc(item: &Value) -> &str {
    item.get("lastEditedAt")
        .or_else(|| item.get("updatedAt"))
        .or_else(|| item.get("createdAt"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

pub fn list_masail_in_db(db: &Connection, summary_only: bool) -> ApiResult<Vec<Value>> {
    let mut items: Vec<Value> = if summary_only {
        let mut fast_stmt = db.prepare("SELECT id, summary_json FROM masail")?;
        let mut out = Vec::new();
        let mut legacy_ids = Vec::new();
        let rows = fast_stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, crate::db::compression::decode_col(r, 1)?))
        })?;
        for r in rows.flatten() {
            if let Some(sj) = r.1 {
                if let Ok(val) = serde_json::from_str::<Value>(&sj) {
                    if val.is_object() {
                        out.push(val);
                        continue;
                    }
                }
            }
            legacy_ids.push(r.0);
        }
        if !legacy_ids.is_empty() {
            let mut fallback_stmt = db.prepare(
                "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                        is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
                 FROM masail WHERE id = ?1",
            )?;
            for lid in legacy_ids {
                if let Ok(val) = fallback_stmt.query_row(params![lid], |r| hydrate_masala_row(r, false, true)) {
                    out.push(val);
                }
            }
        }
        out
    } else {
        let mut stmt = db.prepare(
            "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail",
        )?;
        let out = stmt
            .query_map([], |r| hydrate_masala_row(r, true, true))?
            .filter_map(|r| r.ok())
            .collect();
        out
    };

    items.sort_by(|a, b| sort_key_desc(b).cmp(sort_key_desc(a)));
    Ok(items)
}

pub fn get_masala_in_db(db: &Connection, id: &str) -> ApiResult<Option<Value>> {
    let item = db
        .query_row(
            "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail WHERE id = ?1",
            params![id],
            |r| hydrate_masala_row(r, true, true),
        )
        .optional()?;
    Ok(item)
}

pub fn build_safe_fts5_query(raw: &str) -> Option<String> {
    let normalized = normalize_arabic_for_fts(raw);
    let cleaned: String = normalized
        .chars()
        .map(|c| {
            if matches!(
                c,
                '"' | '*' | '^' | '(' | ')' | ':' | '+' | '-' | '{' | '}' | '[' | ']' | '~' | '\\'
            ) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let tokens: Vec<String> = cleaned
        .split_whitespace()
        .take(12)
        .map(|token| {
            let escaped = token.replace('"', "\"\"");
            let is_arabic = !token.is_empty() && token.chars().all(|c| ('\u{0600}'..='\u{06FF}').contains(&c));
            if is_arabic && token.chars().count() >= 2 {
                if let Some(stem) = escaped.strip_prefix("ال").filter(|s| s.chars().count() >= 2) {
                    format!("(\"{escaped}\"* OR \"{stem}\"* OR \"لل{stem}\"* OR \"وال{stem}\"* OR \"بال{stem}\"*)")
                } else {
                    format!("(\"{escaped}\"* OR \"ال{escaped}\"* OR \"لل{escaped}\"* OR \"وال{escaped}\"* OR \"بال{escaped}\"*)")
                }
            } else {
                format!("\"{escaped}\"*")
            }
        })
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

fn slice_char_window(text: &str, byte_start: usize, byte_end: usize, before_chars: usize, after_chars: usize) -> Value {
    let before_slice = &text[..byte_start];
    let matched = &text[byte_start..byte_end];
    let after_slice = &text[byte_end..];

    let before_vec: Vec<(usize, char)> = before_slice.char_indices().collect();
    let before_trim_start = if before_vec.len() > before_chars {
        before_vec[before_vec.len() - before_chars].0
    } else {
        0
    };
    let mut before_text = before_slice[before_trim_start..].replace('\n', " ");
    if before_trim_start > 0 {
        before_text = format!("…{}", before_text.trim_start());
    }

    let after_vec: Vec<(usize, char)> = after_slice.char_indices().collect();
    let after_trim_end = if after_vec.len() > after_chars {
        after_vec[after_chars].0
    } else {
        after_slice.len()
    };
    let mut after_text = after_slice[..after_trim_end].replace('\n', " ");
    if after_trim_end < after_slice.len() {
        after_text = format!("{}…", after_text.trim_end());
    }

    json!({
        "before": before_text,
        "match": matched.replace('\n', " "),
        "after": after_text,
        "matchedText": matched.trim()
    })
}

fn find_best_match_range(haystack: &str, raw_query: &str) -> Option<(usize, usize)> {
    let norm_full = normalize_arabic_for_link(raw_query);
    if !norm_full.is_empty() {
        if let Some(range) = find_normalized_substring_range_opts(haystack, &norm_full, false) {
            return Some(range);
        }
    }
    for token in norm_full.split_whitespace() {
        if token.chars().count() >= 2 {
            if let Some(range) = find_normalized_substring_range_opts(haystack, token, false) {
                return Some(range);
            }
            if let Some(stem) = token.strip_prefix("ال").filter(|s| s.chars().count() >= 2) {
                if let Some(range) = find_normalized_substring_range_opts(haystack, stem, false) {
                    return Some(range);
                }
            }
        }
    }
    None
}

fn attach_search_highlight(mut summary: Value, full_plain: &str, raw_query: &str) -> Value {
    if raw_query.trim().is_empty() {
        return summary;
    }
    let title = summary
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let highlight = if let Some((s, e)) = find_best_match_range(full_plain, raw_query) {
        let mut h = slice_char_window(full_plain, s, e, 52, 85);
        if let Some(m) = h.as_object_mut() {
            m.insert("source".into(), Value::String("body".into()));
        }
        Some(h)
    } else if let Some((s, e)) = find_best_match_range(&title, raw_query) {
        let mut h = slice_char_window(&title, s, e, 40, 60);
        if let Some(m) = h.as_object_mut() {
            m.insert("source".into(), Value::String("title".into()));
        }
        Some(h)
    } else {
        None
    };

    if let (Some(hl), Some(obj)) = (highlight, summary.as_object_mut()) {
        obj.insert("matchHighlight".into(), hl);
    }
    summary
}

pub fn search_masail_in_db(db: &Connection, query: &str, include_archived: bool) -> ApiResult<Vec<Value>> {
    let q = query.trim();
    if q.is_empty() {
        let sql = if include_archived {
            "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail WHERE is_deleted = 0"
        } else {
            "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail WHERE is_deleted = 0 AND is_archived = 0"
        };
        let mut stmt = db.prepare(sql)?;
        let mut items: Vec<Value> = stmt
            .query_map([], |r| hydrate_masala_row(r, false, true))?
            .filter_map(|r| r.ok())
            .collect();
        items.sort_by(|a, b| sort_key_desc(b).cmp(sort_key_desc(a)));
        return Ok(items);
    }

    let mut rows: Vec<Value> = Vec::new();
    if let Some(fts_q) = build_safe_fts5_query(q) {
        let sql = if include_archived {
            "SELECT m.id, m.title, m.plain_text, m.folder_id, m.tags_json, m.is_favorite, m.is_archived,
                    m.is_deleted, m.deleted_at, m.created_at, m.updated_at, m.last_edited_at, m.word_count, m.extra_json
             FROM masail_fts
             JOIN masail m ON m.rowid = masail_fts.rowid
             WHERE m.is_deleted = 0
               AND masail_fts MATCH ?1
             ORDER BY bm25(masail_fts, 12.0, 2.5, 5.0) ASC, m.updated_at DESC
             LIMIT 30"
        } else {
            "SELECT m.id, m.title, m.plain_text, m.folder_id, m.tags_json, m.is_favorite, m.is_archived,
                    m.is_deleted, m.deleted_at, m.created_at, m.updated_at, m.last_edited_at, m.word_count, m.extra_json
             FROM masail_fts
             JOIN masail m ON m.rowid = masail_fts.rowid
             WHERE m.is_deleted = 0 AND m.is_archived = 0
               AND masail_fts MATCH ?1
             ORDER BY bm25(masail_fts, 12.0, 2.5, 5.0) ASC, m.updated_at DESC
             LIMIT 30"
        };
        if let Ok(mut stmt) = db.prepare(sql) {
            if let Ok(mapped) = stmt.query_map(params![fts_q], |r| {
                let raw_plain = decode_col(r, 2)?.unwrap_or_default();
                let summary = hydrate_masala_row(r, false, true)?;
                Ok(attach_search_highlight(summary, &raw_plain, q))
            }) {
                rows = mapped.filter_map(|r| r.ok()).collect();
            }
        }
    }

    if rows.is_empty() {
        let needle = q.to_lowercase();
        let sql = if include_archived {
            "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail
             WHERE is_deleted = 0
             ORDER BY updated_at DESC"
        } else {
            "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
             FROM masail
             WHERE is_deleted = 0 AND is_archived = 0
             ORDER BY updated_at DESC"
        };
        let mut stmt = db.prepare(sql)?;
        let mut mapped = stmt.query_map([], |r| {
            let title: String = r.get::<_, Option<String>>(1)?.unwrap_or_default();
            let raw_plain = decode_col(r, 2)?.unwrap_or_default();
            let tags_json: String = crate::db::compression::decode_col(r, 4)?.unwrap_or_default();
            if title.to_lowercase().contains(&needle)
                || raw_plain.to_lowercase().contains(&needle)
                || tags_json.to_lowercase().contains(&needle)
            {
                let summary = hydrate_masala_row(r, false, true)?;
                Ok(Some(attach_search_highlight(summary, &raw_plain, q)))
            } else {
                Ok(None)
            }
        })?;
        let mut fallback_rows = Vec::new();
        while let Some(item) = mapped.next() {
            if let Ok(Some(val)) = item {
                fallback_rows.push(val);
                if fallback_rows.len() >= 30 {
                    break;
                }
            }
        }
        rows = fallback_rows;
    }

    Ok(rows)
}

pub fn save_masala_in_db(db: &mut Connection, incoming: &Value, attachments_dir: &Path) -> ApiResult<Value> {
    let payload_map = incoming.as_object().cloned().unwrap_or_default();
    let id = payload_map
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(make_masala_id);

    let payload_is_summary = payload_map.get("isSummary").and_then(|v| v.as_bool()).unwrap_or(false);
    let is_summary_patch = payload_is_summary || !payload_map.contains_key("content");
    let preserve_updated_at = payload_map
        .get("preserveUpdatedAt")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let mut masala_map = payload_map.clone();
    masala_map.insert("id".into(), Value::String(id.clone()));
    masala_map.remove("isSummary");
    masala_map.remove("preserveUpdatedAt");
    masala_map.remove("wordCount");
    masala_map.remove("snippet");

    let existing_before = get_masala_in_db(db, &id)?;
    let mut existing_updated_at: Option<String> = None;
    let mut existing_last_edited_at: Option<String> = None;

    if let Some(Value::Object(ref ex_map)) = existing_before {
        existing_updated_at = ex_map
            .get("updatedAt")
            .or_else(|| ex_map.get("createdAt"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        existing_last_edited_at = ex_map
            .get("lastEditedAt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        if is_summary_patch {
            if payload_is_summary {
                masala_map.remove("plainText");
                masala_map.remove("content");
            }
            let mut merged = ex_map.clone();
            for (k, v) in masala_map {
                merged.insert(k, v);
            }
            masala_map = merged;
        }
    }

    if preserve_updated_at && (existing_updated_at.is_some() || masala_map.get("updatedAt").and_then(|v| v.as_str()).is_some()) {
        if let Some(ua) = existing_updated_at {
            masala_map.insert("updatedAt".into(), Value::String(ua));
        }
        if let Some(le) = existing_last_edited_at {
            masala_map.insert("lastEditedAt".into(), Value::String(le));
        }
    } else {
        let now = now_iso();
        masala_map.insert("updatedAt".into(), Value::String(now.clone()));
        masala_map.insert("lastEditedAt".into(), Value::String(now));
    }

    if !masala_map.get("createdAt").and_then(|v| v.as_str()).is_some_and(|s| !s.is_empty()) {
        let ua = masala_map
            .get("updatedAt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        masala_map.insert("createdAt".into(), Value::String(ua));
    }

    if let Some(content_val) = masala_map.get_mut("content") {
        extract_base64_images_from_doc(content_val, attachments_dir);
    }
    if let Some(draft_val) = masala_map.get_mut("draftContent") {
        extract_base64_images_from_doc(draft_val, attachments_dir);
    }

    let new_title = masala_map.get("title").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let old_title = existing_before
        .as_ref()
        .and_then(|v| v.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let title_renamed = existing_before.is_some() && !new_title.is_empty() && old_title != new_title;

    let final_masala = Value::Object(masala_map);
    let tx = db.transaction()?;
    upsert_masala_in_open_db(&tx, &final_masala)?;

    if title_renamed {
        let refs: Vec<Value> = {
            let mut stmt = tx.prepare(
                "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                        is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json
                 FROM masail
                 WHERE id != ?1 AND content_json IS NOT NULL",
            )?;
            let out = stmt
                .query_map(params![id], |r| hydrate_masala_row(r, true, true))?
                .filter_map(|r| r.ok())
                .collect();
            out
        };

        for mut ref_doc in refs {
            let changed = if let Some(content) = ref_doc.get_mut("content") {
                sync_masala_link_titles_in_doc(content, &id, &new_title)
            } else {
                false
            };
            if changed {
                let plain = extract_plain_text_from_doc_json(ref_doc.get("content"));
                if let Some(obj) = ref_doc.as_object_mut() {
                    obj.insert("plainText".into(), Value::String(plain));
                }
                upsert_masala_in_open_db(&tx, &ref_doc)?;
            }
        }
    }

    tx.commit()?;
    Ok(final_masala)
}

pub fn delete_masala_in_db(db: &mut Connection, id: &str, permanent: bool) -> ApiResult<(bool, bool, Option<Value>)> {
    let Some(mut existing) = get_masala_in_db(db, id)? else {
        return Ok((false, permanent, None));
    };
    if permanent {
        let tx = db.transaction()?;
        let rowid_opt: Option<i64> = tx
            .query_row("SELECT rowid FROM masail WHERE id = ?1", params![id], |r| r.get(0))
            .optional()?;
        tx.execute("DELETE FROM masail WHERE id = ?1", params![id])?;
        tx.execute("DELETE FROM snapshots WHERE masala_id = ?1", params![id])?;
        if let Some(rowid) = rowid_opt {
            let _ = tx.execute("DELETE FROM masail_fts WHERE rowid = ?1", params![rowid]);
        }
        tx.commit()?;
        return Ok((true, true, None));
    }
    let now = now_iso();
    if let Some(obj) = existing.as_object_mut() {
        obj.insert("isDeleted".into(), Value::Bool(true));
        obj.insert("deletedAt".into(), Value::String(now));
    }
    let tx = db.transaction()?;
    upsert_masala_in_open_db(&tx, &existing)?;
    tx.commit()?;
    Ok((true, false, Some(existing)))
}

pub fn restore_masala_in_db(db: &mut Connection, id: &str) -> ApiResult<Option<Value>> {
    let Some(mut existing) = get_masala_in_db(db, id)? else {
        return Ok(None);
    };
    if let Some(obj) = existing.as_object_mut() {
        obj.insert("isDeleted".into(), Value::Bool(false));
        obj.insert("deletedAt".into(), Value::Null);
    }
    let tx = db.transaction()?;
    upsert_masala_in_open_db(&tx, &existing)?;
    tx.commit()?;
    Ok(Some(existing))
}

pub fn is_valid_masala_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn is_valid_snapshot_filename(filename: &str, masala_id: &str) -> bool {
    if !is_valid_masala_id(masala_id) {
        return false;
    }
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") || filename.contains('\0') {
        return false;
    }
    let prefix = format!("snap_{masala_id}_");
    if !filename.starts_with(&prefix) || !filename.ends_with(".json") {
        return false;
    }
    let suffix = &filename[prefix.len()..filename.len() - 5];
    let b = suffix.as_bytes();
    // Format: YYYY-MM-DD_HH-MM-SS[-NNNN][_XXXXXXXX]
    if b.len() < 19
        || !b[0..4].iter().all(u8::is_ascii_digit)
        || b[4] != b'-'
        || !b[5..7].iter().all(u8::is_ascii_digit)
        || b[7] != b'-'
        || !b[8..10].iter().all(u8::is_ascii_digit)
        || b[10] != b'_'
        || !b[11..13].iter().all(u8::is_ascii_digit)
        || b[13] != b'-'
        || !b[14..16].iter().all(u8::is_ascii_digit)
        || b[16] != b'-'
        || !b[17..19].iter().all(u8::is_ascii_digit)
    {
        return false;
    }
    let mut i = 19;
    if i < b.len() && b[i] == b'-' {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        let dlen = i - start;
        if !(1..=4).contains(&dlen) {
            return false;
        }
    }
    if i < b.len() && b[i] == b'_' {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_alphanumeric() {
            i += 1;
        }
        let slen = i - start;
        if !(1..=8).contains(&slen) {
            return false;
        }
    }
    i == b.len()
}

fn normalize_backup_reason(raw: Option<&str>) -> &'static str {
    match raw {
        Some("manual") => "manual",
        Some("auto_guard") => "auto_guard",
        Some("pre_restore") => "pre_restore",
        _ => "pre_ai_edit",
    }
}

pub fn sqlite_val_byte_len(val: &rusqlite::types::Value) -> i64 {
    match val {
        rusqlite::types::Value::Blob(b) => b.len() as i64,
        rusqlite::types::Value::Text(s) => s.len() as i64,
        _ => 0,
    }
}

fn decode_snapshot_row_value(
    db: &Connection,
    masala_id: &str,
    backup_filename: &str,
    depth: u8,
) -> ApiResult<Option<Value>> {
    if depth > 4 {
        return Err(AppError::internal("تجاوز عمق سلسلة الفروقات المسموح به"));
    }
    let row: Option<(Option<String>, Option<String>)> = db
        .query_row(
            "SELECT base_filename, payload_json FROM snapshots WHERE backup_filename = ?1 AND masala_id = ?2",
            params![backup_filename, masala_id],
            |r| Ok((r.get(0)?, decode_col(r, 1)?)),
        )
        .optional()?;
    let Some((base_opt, payload_opt)) = row else {
        return Ok(None);
    };
    let payload_str = payload_opt.unwrap_or_else(|| "{}".to_string());
    let val: Value = serde_json::from_str(&payload_str)
        .map_err(|_| AppError::internal("بيانات النسخة الاحتياطية تالفة ولا يمكن قراءتها"))?;

    if is_delta_payload(&val) {
        let base_fname = base_opt
            .as_deref()
            .or_else(|| val.get("base").and_then(|v| v.as_str()))
            .ok_or_else(|| AppError::internal("اللقطة المرجعية الأساسية مفقودة"))?;
        let base_val = decode_snapshot_row_value(db, masala_id, base_fname, depth + 1)?
            .ok_or_else(|| AppError::internal("اللقطة المرجعية الأساسية مفقودة"))?;
        let rebuilt = apply_snapshot_delta(&base_val, &val)
            .ok_or_else(|| AppError::internal("تعذر إعادة بناء اللقطة من الفروقات"))?;
        return Ok(Some(rebuilt));
    }
    Ok(Some(val))
}

/// Deletes a snapshot row safely. If any delta children point to it (`base_filename = fname`),
/// reconstructs the first child as a new Keyframe and rebases remaining children beforehand.
fn delete_snapshot_row_safe(db: &Connection, masala_id: &str, target_fname: &str) -> ApiResult<()> {
    let children: Vec<String> = {
        let mut stmt = db.prepare(
            "SELECT backup_filename FROM snapshots WHERE masala_id = ?1 AND base_filename = ?2 ORDER BY timestamp ASC",
        )?;
        let rows = stmt
            .query_map(params![masala_id, target_fname], |r| r.get(0))?
            .filter_map(|r| r.ok())
            .collect();
        rows
    };

    if !children.is_empty() {
        let mut rebuilt_children: Vec<(String, Value)> = Vec::with_capacity(children.len());
        for child_fname in &children {
            if let Some(full_val) = decode_snapshot_row_value(db, masala_id, child_fname, 0)? {
                rebuilt_children.push((child_fname.clone(), full_val));
            }
        }
        if let Some((new_base_fname, new_base_doc)) = rebuilt_children.first() {
            let new_base_str =
                serde_json::to_string(new_base_doc).unwrap_or_else(|_| "{}".to_string());
            let new_base_val = compress_str_to_sqlite_val(&new_base_str);
            let stored = sqlite_val_byte_len(&new_base_val);
            db.execute(
                "UPDATE snapshots SET base_filename = NULL, stored_size = ?1, payload_json = ?2 WHERE backup_filename = ?3 AND masala_id = ?4",
                params![stored, new_base_val, new_base_fname, masala_id],
            )?;

            for (child_fname, child_doc) in rebuilt_children.iter().skip(1) {
                if let Some(delta_val) = encode_snapshot_delta(new_base_doc, child_doc, new_base_fname) {
                    let delta_str = serde_json::to_string(&delta_val).unwrap_or_else(|_| "{}".to_string());
                    let delta_compressed = compress_str_to_sqlite_val(&delta_str);
                    let d_stored = sqlite_val_byte_len(&delta_compressed);
                    db.execute(
                        "UPDATE snapshots SET base_filename = ?1, stored_size = ?2, payload_json = ?3 WHERE backup_filename = ?4 AND masala_id = ?5",
                        params![new_base_fname, d_stored, delta_compressed, child_fname, masala_id],
                    )?;
                } else {
                    let full_str = serde_json::to_string(child_doc).unwrap_or_else(|_| "{}".to_string());
                    let full_compressed = compress_str_to_sqlite_val(&full_str);
                    let f_stored = sqlite_val_byte_len(&full_compressed);
                    db.execute(
                        "UPDATE snapshots SET base_filename = NULL, stored_size = ?1, payload_json = ?2 WHERE backup_filename = ?3 AND masala_id = ?4",
                        params![f_stored, full_compressed, child_fname, masala_id],
                    )?;
                }
            }
        }
    }

    db.execute(
        "DELETE FROM snapshots WHERE backup_filename = ?1 AND masala_id = ?2",
        params![target_fname, masala_id],
    )?;
    Ok(())
}

pub fn create_masala_backup_in_db(
    db: &Connection,
    masala_id: &str,
    reason_raw: Option<&str>,
    label_raw: Option<&str>,
) -> ApiResult<Value> {
    create_masala_backup_with_opts(db, masala_id, reason_raw, label_raw, false)
}

pub fn create_masala_backup_with_opts(
    db: &Connection,
    masala_id: &str,
    reason_raw: Option<&str>,
    label_raw: Option<&str>,
    pinned: bool,
) -> ApiResult<Value> {
    if !is_valid_masala_id(masala_id) {
        return Err(AppError::bad_request(
            "معرّف المسألة غير صالح لإنشاء نسخة احتياطية",
        ));
    }
    let Some(mut doc) = get_masala_in_db(db, masala_id)? else {
        return Err(AppError::not_found(
            "المسألة غير موجودة لإنشاء نسخة احتياطية لها",
        ));
    };
    if let Some(obj) = doc.as_object_mut() {
        obj.remove("_backupMeta");
    }
    let reason = normalize_backup_reason(reason_raw);
    let content_hash = compute_snapshot_content_hash(&doc);

    // Deduplicate identical consecutive auto_guard checkpoints
    if reason == "auto_guard" {
        let latest_row: Option<(String, String, i64, i64, Option<String>)> = db
            .query_row(
                "SELECT backup_filename, timestamp, size, stored_size, content_hash
                 FROM snapshots WHERE masala_id = ?1
                 ORDER BY timestamp DESC, backup_filename DESC LIMIT 1",
                params![masala_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, Option<i64>>(2)?.unwrap_or(0), r.get::<_, Option<i64>>(3)?.unwrap_or(0), r.get(4)?)),
            )
            .optional()?;
        if let Some((ex_fname, ex_ts, ex_sz, ex_stored, Some(ex_hash))) = latest_row {
            if ex_hash == content_hash {
                return Ok(json!({
                    "success": true,
                    "backupFilename": ex_fname,
                    "masalaId": masala_id,
                    "timestamp": ex_ts,
                    "size": ex_sz,
                    "storedSize": ex_stored,
                    "reason": "auto_guard",
                    "deduplicated": true
                }));
            }
        }
    }

    let timestamp = now_iso();
    let label: Option<String> = label_raw
        .map(|s| s.trim().chars().take(120).collect::<String>())
        .filter(|s| !s.is_empty());

    let mut filename = format!("snap_{}_{}.json", masala_id, utc_ymd_hms_ms_now());
    let collision: Option<i64> = db
        .query_row(
            "SELECT 1 FROM snapshots WHERE backup_filename = ?1",
            params![filename],
            |r| r.get(0),
        )
        .optional()?;
    if collision.is_some() {
        let mut r = [0u8; 2];
        random_bytes(&mut r);
        filename = filename.replace(".json", &format!("_{}.json", hex_encode_lower(&r)));
    }

    let plain = doc.get("plainText").and_then(|v| v.as_str()).unwrap_or("");
    let explicit_wc = doc.get("wordCount").and_then(|v| v.as_i64());
    let word_count = compute_word_count(plain, explicit_wc);
    let title = doc.get("title").and_then(|v| v.as_str()).map(|s| s.to_string());

    let mut payload = doc.as_object().cloned().unwrap_or_default();
    payload.remove("_backupMeta");
    let full_obj = Value::Object(payload);
    let full_json = serde_json::to_string(&full_obj).unwrap_or_else(|_| "{}".to_string());
    let logical_size = full_json.len() as i64;
    let full_compressed = compress_str_to_sqlite_val(&full_json);
    let full_stored = sqlite_val_byte_len(&full_compressed);

    // Git-style Delta Encoding against newest Keyframe with < 15 children
    let mut chosen_base: Option<String> = None;
    let mut chosen_payload = full_compressed;
    let mut chosen_stored = full_stored;

    let keyframe_candidate: Option<String> = db
        .query_row(
            "SELECT k.backup_filename
             FROM snapshots k
             WHERE k.masala_id = ?1
               AND k.base_filename IS NULL
               AND (SELECT COUNT(*) FROM snapshots c WHERE c.base_filename = k.backup_filename) < 15
             ORDER BY k.timestamp DESC, k.backup_filename DESC
             LIMIT 1",
            params![masala_id],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(base_fname) = keyframe_candidate {
        if let Ok(Some(base_doc)) = decode_snapshot_row_value(db, masala_id, &base_fname, 0) {
            if let Some(delta_obj) = encode_snapshot_delta(&base_doc, &full_obj, &base_fname) {
                let delta_json = serde_json::to_string(&delta_obj).unwrap_or_else(|_| "{}".to_string());
                let delta_compressed = compress_str_to_sqlite_val(&delta_json);
                let delta_stored = sqlite_val_byte_len(&delta_compressed);
                let is_same = delta_obj.get("same").and_then(|v| v.as_bool()) == Some(true);
                // Use delta whenever it saves meaningful space (<75% of full compressed keyframe, or tiny identical marker)
                if (delta_stored <= (full_stored * 3 / 4) || is_same) && delta_stored < full_stored {
                    chosen_base = Some(base_fname);
                    chosen_payload = delta_compressed;
                    chosen_stored = delta_stored;
                }
            }
        }
    }

    db.execute(
        "INSERT INTO snapshots (
           backup_filename, masala_id, timestamp, reason, label, title, word_count, size, stored_size, pinned, base_filename, content_hash, payload_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            filename,
            masala_id,
            timestamp,
            reason,
            label,
            title,
            word_count,
            logical_size,
            chosen_stored,
            if pinned { 1 } else { 0 },
            chosen_base,
            content_hash,
            chosen_payload
        ],
    )?;

    // Keep at most 12 unpinned auto_guard checkpoints per Mas'alah safely (preserving delta bases!)
    if reason == "auto_guard" {
        let stale_auto: Vec<String> = {
            let mut stmt = db.prepare(
                "SELECT backup_filename FROM snapshots
                 WHERE masala_id = ?1
                   AND reason = 'auto_guard'
                   AND COALESCE(pinned, 0) = 0
                   AND backup_filename NOT IN (
                     SELECT backup_filename FROM snapshots
                     WHERE masala_id = ?1 AND reason = 'auto_guard' AND COALESCE(pinned, 0) = 0
                     ORDER BY timestamp DESC, backup_filename DESC
                     LIMIT 12
                   )",
            )?;
            let rows = stmt
                .query_map(params![masala_id], |r| r.get(0))?
                .filter_map(|r| r.ok())
                .collect();
            rows
        };
        for stale_fname in stale_auto {
            let _ = delete_snapshot_row_safe(db, masala_id, &stale_fname);
        }
    }

    let mut resp = Map::new();
    resp.insert("success".into(), Value::Bool(true));
    resp.insert("backupFilename".into(), Value::String(filename));
    resp.insert("masalaId".into(), Value::String(masala_id.to_string()));
    resp.insert("timestamp".into(), Value::String(timestamp));
    resp.insert("size".into(), json!(logical_size));
    resp.insert("storedSize".into(), json!(chosen_stored));
    resp.insert("isDelta".into(), Value::Bool(chosen_base.is_some()));
    resp.insert("reason".into(), Value::String(reason.to_string()));
    resp.insert("pinned".into(), Value::Bool(pinned));
    if let Some(lbl) = label {
        resp.insert("label".into(), Value::String(lbl));
    }
    if let Some(t) = title {
        resp.insert("title".into(), Value::String(t));
    }
    resp.insert("wordCount".into(), json!(word_count));
    Ok(Value::Object(resp))
}

pub fn list_masala_backups_in_db(db: &Connection, masala_id: &str) -> ApiResult<Vec<Value>> {
    if !is_valid_masala_id(masala_id) {
        return Err(AppError::bad_request(
            "معرّف المسألة غير صالح لقراءة النسخ الاحتياطية",
        ));
    }
    let mut stmt = db.prepare(
        "SELECT backup_filename, masala_id, timestamp, reason, label, title, word_count, size, COALESCE(stored_size, 0), base_filename, COALESCE(pinned, 0)
         FROM snapshots
         WHERE masala_id = ?1
         ORDER BY COALESCE(pinned, 0) DESC, timestamp DESC, backup_filename DESC",
    )?;
    let rows = stmt.query_map(params![masala_id], |r| {
        let mut obj = Map::new();
        obj.insert("backupFilename".into(), Value::String(r.get(0)?));
        obj.insert("masalaId".into(), Value::String(r.get(1)?));
        obj.insert("timestamp".into(), Value::String(r.get(2)?));
        let reason_raw: String = r.get::<_, Option<String>>(3)?.unwrap_or_default();
        let reason = normalize_backup_reason(Some(&reason_raw));
        obj.insert("reason".into(), Value::String(reason.to_string()));
        if let Some(lbl) = r.get::<_, Option<String>>(4)? {
            if !lbl.is_empty() {
                obj.insert("label".into(), Value::String(lbl));
            }
        }
        if let Some(t) = r.get::<_, Option<String>>(5)? {
            if !t.is_empty() {
                obj.insert("title".into(), Value::String(t));
            }
        }
        if let Some(wc) = r.get::<_, Option<i64>>(6)? {
            obj.insert("wordCount".into(), json!(wc));
        }
        let logical_sz = r.get::<_, Option<i64>>(7)?.unwrap_or(0);
        let stored_sz = r.get::<_, Option<i64>>(8)?.unwrap_or(0);
        let base_fname: Option<String> = r.get(9)?;
        obj.insert("size".into(), json!(logical_sz));
        if stored_sz > 0 {
            obj.insert("storedSize".into(), json!(stored_sz));
        }
        obj.insert("isDelta".into(), Value::Bool(base_fname.is_some()));
        obj.insert("pinned".into(), Value::Bool(r.get::<_, i64>(10).unwrap_or(0) != 0));
        Ok(Value::Object(obj))
    })?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

pub fn list_all_snapshots_in_db(db: &Connection, limit: usize) -> ApiResult<Vec<Value>> {
    let cap = limit.clamp(1, 400) as i64;
    let mut stmt = db.prepare(
        "SELECT s.backup_filename, s.masala_id, s.timestamp, s.reason, s.label, s.title, s.word_count, s.size, COALESCE(s.stored_size, 0), s.base_filename, COALESCE(s.pinned, 0), m.title
         FROM snapshots s
         LEFT JOIN masail m ON m.id = s.masala_id
         ORDER BY COALESCE(s.pinned, 0) DESC, s.timestamp DESC, s.backup_filename DESC
         LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![cap], |r| {
        let mut obj = Map::new();
        obj.insert("backupFilename".into(), Value::String(r.get(0)?));
        obj.insert("masalaId".into(), Value::String(r.get(1)?));
        obj.insert("timestamp".into(), Value::String(r.get(2)?));
        let reason_raw: String = r.get::<_, Option<String>>(3)?.unwrap_or_default();
        let reason = normalize_backup_reason(Some(&reason_raw));
        obj.insert("reason".into(), Value::String(reason.to_string()));
        if let Some(lbl) = r.get::<_, Option<String>>(4)? {
            if !lbl.is_empty() {
                obj.insert("label".into(), Value::String(lbl));
            }
        }
        let snap_title = r.get::<_, Option<String>>(5)?.unwrap_or_default();
        let live_title = r.get::<_, Option<String>>(11)?.unwrap_or_default();
        if !snap_title.is_empty() {
            obj.insert("title".into(), Value::String(snap_title.clone()));
        }
        let resolved_title = if !live_title.is_empty() { live_title } else { snap_title };
        if !resolved_title.is_empty() {
            obj.insert("masalaTitle".into(), Value::String(resolved_title));
        }
        if let Some(wc) = r.get::<_, Option<i64>>(6)? {
            obj.insert("wordCount".into(), json!(wc));
        }
        let logical_sz = r.get::<_, Option<i64>>(7)?.unwrap_or(0);
        let stored_sz = r.get::<_, Option<i64>>(8)?.unwrap_or(0);
        let base_fname: Option<String> = r.get(9)?;
        obj.insert("size".into(), json!(logical_sz));
        if stored_sz > 0 {
            obj.insert("storedSize".into(), json!(stored_sz));
        }
        obj.insert("isDelta".into(), Value::Bool(base_fname.is_some()));
        obj.insert("pinned".into(), Value::Bool(r.get::<_, i64>(10).unwrap_or(0) != 0));
        Ok(Value::Object(obj))
    })?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

pub fn get_masala_backup_in_db(
    db: &Connection,
    masala_id: &str,
    backup_filename: &str,
) -> ApiResult<Value> {
    if !is_valid_masala_id(masala_id) || !is_valid_snapshot_filename(backup_filename, masala_id) {
        return Err(AppError::bad_request("معرّف اللقطة أو المسألة غير صالح"));
    }
    let row: Option<(String, String, String, Option<String>, Option<String>, Option<i64>, i64, i64, Option<String>, i64)> = db
        .query_row(
            "SELECT backup_filename, timestamp, reason, label, title, word_count, size, COALESCE(stored_size, 0), base_filename, COALESCE(pinned, 0)
             FROM snapshots
             WHERE backup_filename = ?1 AND masala_id = ?2",
            params![backup_filename, masala_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get::<_, Option<i64>>(6)?.unwrap_or(0),
                    r.get::<_, Option<i64>>(7)?.unwrap_or(0),
                    r.get(8)?,
                    r.get::<_, i64>(9).unwrap_or(0),
                ))
            },
        )
        .optional()?;
    let Some((fname, ts, reason_raw, lbl, snap_title, wc, sz, stored_sz, base_fname, pinned_i)) = row else {
        return Err(AppError::not_found("اللقطة المطلوبة غير موجودة"));
    };
    let mut snap_val = decode_snapshot_row_value(db, masala_id, backup_filename, 0)?
        .ok_or_else(|| AppError::not_found("اللقطة المطلوبة غير موجودة"))?;
    if let Some(obj) = snap_val.as_object_mut() {
        obj.remove("_backupMeta");
        obj.insert("id".into(), Value::String(masala_id.to_string()));
    }
    let mut summary = Map::new();
    summary.insert("backupFilename".into(), Value::String(fname));
    summary.insert("masalaId".into(), Value::String(masala_id.to_string()));
    summary.insert("timestamp".into(), Value::String(ts));
    summary.insert("reason".into(), Value::String(normalize_backup_reason(Some(&reason_raw)).to_string()));
    if let Some(l) = lbl.filter(|s| !s.is_empty()) {
        summary.insert("label".into(), Value::String(l));
    }
    if let Some(t) = snap_title.filter(|s| !s.is_empty()) {
        summary.insert("title".into(), Value::String(t));
    }
    if let Some(w) = wc {
        summary.insert("wordCount".into(), json!(w));
    }
    summary.insert("size".into(), json!(sz));
    if stored_sz > 0 {
        summary.insert("storedSize".into(), json!(stored_sz));
    }
    summary.insert("isDelta".into(), Value::Bool(base_fname.is_some()));
    summary.insert("pinned".into(), Value::Bool(pinned_i != 0));
    Ok(json!({
        "success": true,
        "summary": Value::Object(summary),
        "masala": snap_val
    }))
}

pub fn update_masala_backup_meta_in_db(
    db: &Connection,
    masala_id: &str,
    backup_filename: &str,
    label_opt: Option<Option<&str>>,
    pinned_opt: Option<bool>,
) -> ApiResult<Value> {
    if !is_valid_masala_id(masala_id) || !is_valid_snapshot_filename(backup_filename, masala_id) {
        return Err(AppError::bad_request("معرّف اللقطة غير صالح"));
    }
    let exists: Option<i64> = db
        .query_row(
            "SELECT 1 FROM snapshots WHERE backup_filename = ?1 AND masala_id = ?2",
            params![backup_filename, masala_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(AppError::not_found("اللقطة المطلوبة غير موجودة"));
    }
    if let Some(new_label_opt) = label_opt {
        let clean = new_label_opt
            .map(|s| s.trim().chars().take(120).collect::<String>())
            .filter(|s| !s.is_empty());
        db.execute(
            "UPDATE snapshots SET label = ?1 WHERE backup_filename = ?2 AND masala_id = ?3",
            params![clean, backup_filename, masala_id],
        )?;
    }
    if let Some(pinned_val) = pinned_opt {
        db.execute(
            "UPDATE snapshots SET pinned = ?1 WHERE backup_filename = ?2 AND masala_id = ?3",
            params![if pinned_val { 1 } else { 0 }, backup_filename, masala_id],
        )?;
    }
    Ok(json!({ "success": true, "backupFilename": backup_filename }))
}

pub fn delete_masala_backup_in_db(
    db: &Connection,
    masala_id: &str,
    backup_filename: &str,
) -> ApiResult<Value> {
    if !is_valid_masala_id(masala_id) || !is_valid_snapshot_filename(backup_filename, masala_id) {
        return Err(AppError::bad_request("معرّف اللقطة غير صالح"));
    }
    let pinned: Option<i64> = db
        .query_row(
            "SELECT COALESCE(pinned, 0) FROM snapshots WHERE backup_filename = ?1 AND masala_id = ?2",
            params![backup_filename, masala_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(p_flag) = pinned else {
        return Err(AppError::not_found("اللقطة المطلوبة غير موجودة"));
    };
    if p_flag != 0 {
        return Err(AppError::bad_request("لا يمكن حذف لقطة مثبّتة قبل فك تثبيتها"));
    }
    delete_snapshot_row_safe(db, masala_id, backup_filename)?;
    Ok(json!({ "success": true, "backupFilename": backup_filename }))
}

pub fn restore_masala_backup_in_db(
    db: &mut Connection,
    masala_id: &str,
    backup_filename: &str,
) -> ApiResult<Value> {
    if !is_valid_masala_id(masala_id) {
        return Err(AppError::bad_request(
            "معرّف المسألة غير صالح لاستعادة النسخة الاحتياطية",
        ));
    }
    if !is_valid_snapshot_filename(backup_filename, masala_id) {
        return Err(AppError::bad_request(
            "اسم ملف النسخة الاحتياطية غير صالح أو لا يخص هذه المسألة",
        ));
    }
    let mut snap_val = decode_snapshot_row_value(db, masala_id, backup_filename, 0)?
        .ok_or_else(|| AppError::not_found("ملف النسخة الاحتياطية المطلوب غير موجود"))?;
    if let Some(obj) = snap_val.as_object_mut() {
        obj.remove("_backupMeta");
        obj.insert("id".into(), Value::String(masala_id.to_string()));
    }

    // Automatically save a safety checkpoint of the live Mas'alah before restoring
    let _ = create_masala_backup_with_opts(
        db,
        masala_id,
        Some("pre_restore"),
        Some("حفظ تلقائي قبل الاستعادة"),
        false,
    );

    let tx = db.transaction()?;
    upsert_masala_in_open_db(&tx, &snap_val)?;
    tx.commit()?;
    Ok(snap_val)
}

// =========================================================================
// Arabic Normalization & Cross-Link / Backlinks Engine
// =========================================================================

fn is_arabic_diacritic(ch: char) -> bool {
    matches!(ch, '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{06D6}'..='\u{06ED}' | '\u{0640}')
}

fn normalize_single_char(ch: char) -> Option<char> {
    if is_arabic_diacritic(ch) {
        return None;
    }
    Some(match ch {
        'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
        'ة' => 'ه',
        'ى' | 'ئ' => 'ي',
        'ؤ' => 'و',
        _ => ch.to_lowercase().next().unwrap_or(ch),
    })
}

pub fn normalize_arabic_for_link(text: &str) -> String {
    let mut out = String::new();
    let mut prev_space = true;
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
            continue;
        }
        if let Some(mapped) = normalize_single_char(ch) {
            out.push(mapped);
            prev_space = false;
        }
    }
    out.trim().to_string()
}

pub fn find_normalized_substring_range(original: &str, norm_needle: &str) -> Option<(usize, usize)> {
    find_normalized_substring_range_opts(original, norm_needle, true)
}

pub fn find_normalized_substring_range_opts(
    original: &str,
    norm_needle: &str,
    require_word_boundaries: bool,
) -> Option<(usize, usize)> {
    if original.is_empty() || norm_needle.is_empty() {
        return None;
    }
    let mut norm_chars: Vec<char> = Vec::new();
    let mut byte_starts: Vec<usize> = Vec::new();
    let mut prev_was_space = false;

    for (b_idx, ch) in original.char_indices() {
        if ch.is_whitespace() {
            if !norm_chars.is_empty() && !prev_was_space {
                norm_chars.push(' ');
                byte_starts.push(b_idx);
                prev_was_space = true;
            }
            continue;
        }
        if let Some(mapped) = normalize_single_char(ch) {
            for lc in mapped.to_lowercase() {
                norm_chars.push(lc);
                byte_starts.push(b_idx);
            }
            prev_was_space = false;
        }
    }

    let needle_chars: Vec<char> = norm_needle.chars().collect();
    if needle_chars.is_empty() || norm_chars.len() < needle_chars.len() {
        return None;
    }

    let mut search_from = 0;
    while search_from + needle_chars.len() <= norm_chars.len() {
        let mut found_at = None;
        for pos in search_from..=(norm_chars.len() - needle_chars.len()) {
            if norm_chars[pos..pos + needle_chars.len()] == needle_chars[..] {
                found_at = Some(pos);
                break;
            }
        }
        let match_pos = found_at?;
        let match_end_pos = match_pos + needle_chars.len() - 1;
        let orig_start = byte_starts[match_pos];
        let last_char_start = byte_starts[match_end_pos];
        let mut orig_end = last_char_start
            + original[last_char_start..]
                .chars()
                .next()
                .map(|c| c.len_utf8())
                .unwrap_or(0);

        while orig_end < original.len() {
            if let Some(next_c) = original[orig_end..].chars().next() {
                if is_arabic_diacritic(next_c) {
                    orig_end += next_c.len_utf8();
                    continue;
                }
            }
            break;
        }

        let before_char = original[..orig_start].chars().next_back();
        let after_char = original[orig_end..].chars().next();
        let valid_left = before_char.map(|c| !c.is_alphanumeric()).unwrap_or(true);
        let valid_right = after_char.map(|c| !c.is_alphanumeric()).unwrap_or(true);

        let preceding = &original[..orig_start];
        let inside_brackets = match (preceding.rfind("[["), preceding.rfind("]]")) {
            (Some(lo), Some(lc)) => lo > lc,
            (Some(_), None) => true,
            _ => false,
        };

        if !require_word_boundaries || (valid_left && valid_right && !inside_brackets) {
            return Some((orig_start, orig_end));
        }
        search_from = match_pos + 1;
    }
    None
}

pub fn extract_plain_text_from_doc_json(node: Option<&Value>) -> String {
    let Some(n) = node else { return String::new() };
    if let Some(s) = n.as_str() {
        return s.to_string();
    }
    let ntype = n.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ntype {
        "text" => n.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        "hardBreak" => "\n".to_string(),
        "masalaLink" => {
            let label = n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or("");
            if label.is_empty() { String::new() } else { format!("[[{label}]]") }
        }
        "mediaTimestamp" => {
            let label = n.get("attrs").and_then(|a| a.get("label")).and_then(|v| v.as_str()).unwrap_or("00:00");
            format!("[{label}]")
        }
        "dateChip" => n
            .get("attrs")
            .and_then(|a| a.get("label").or_else(|| a.get("isoDate")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        _ => {
            let Some(arr) = n.get("content").and_then(|v| v.as_array()) else {
                return String::new();
            };
            let sep = if matches!(
                ntype,
                "doc"
                    | "bulletList"
                    | "orderedList"
                    | "taskList"
                    | "listItem"
                    | "taskItem"
                    | "toggle"
                    | "toggleBlock"
                    | "toggleTitle"
                    | "toggleBody"
                    | "scholarlyQuote"
                    | "blockquote"
                    | "callout"
                    | "table"
                    | "tableRow"
                    | "tableCell"
                    | "tableHeader"
            ) {
                "\n"
            } else {
                ""
            };
            arr.iter()
                .map(|c| extract_plain_text_from_doc_json(Some(c)))
                .collect::<Vec<_>>()
                .join(sep)
        }
    }
}

fn extract_readable_block_text(node: &Value) -> String {
    let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ntype {
        "text" => node.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        "hardBreak" => " ".to_string(),
        "masalaLink" => format!(
            "«{}»",
            node.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or("")
        ),
        "mediaTimestamp" => format!(
            "[{}]",
            node.get("attrs").and_then(|a| a.get("label")).and_then(|v| v.as_str()).unwrap_or("00:00")
        ),
        "dateChip" => node
            .get("attrs")
            .and_then(|a| a.get("label").or_else(|| a.get("isoDate")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        _ => node
            .get("content")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().map(extract_readable_block_text).collect::<Vec<_>>().join(""))
            .unwrap_or_default(),
    }
}

fn build_context_snippet(full_text: &str, needle: Option<&str>, max_chars: usize) -> String {
    let clean: String = full_text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= max_chars {
        return clean;
    }
    if let Some(ndl) = needle {
        let norm_ndl = normalize_arabic_for_link(ndl);
        if let Some((start_b, end_b)) = find_normalized_substring_range(&clean, &norm_ndl) {
            let start_c = clean[..start_b].chars().count();
            let match_c = clean[start_b..end_b].chars().count();
            let half = max_chars.saturating_sub(match_c) / 2;
            let slice_start_c = start_c.saturating_sub(half.max(40));
            let total_c = clean.chars().count();
            let slice_end_c = (start_c + match_c + half.max(60)).min(total_c);
            let excerpt: String = clean
                .chars()
                .skip(slice_start_c)
                .take(slice_end_c - slice_start_c)
                .collect();
            let prefix = if slice_start_c > 0 { "…" } else { "" };
            let suffix = if slice_end_c < total_c { "…" } else { "" };
            return format!("{prefix}{}{suffix}", excerpt.trim());
        }
    }
    let sliced: String = clean.chars().take(max_chars).collect();
    format!("{sliced}…")
}

fn collect_leaf_blocks<'a>(node: &'a Value, out: &mut Vec<&'a Value>) {
    let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    if matches!(ntype, "paragraph" | "heading" | "codeBlock") {
        out.push(node);
        return;
    }
    if let Some(arr) = node.get("content").and_then(|v| v.as_array()) {
        for c in arr {
            collect_leaf_blocks(c, out);
        }
    }
}

/// Calls `f` for each `[[target]]` span matching `\[\[([^\]\n]{1,120})\]\]`.
fn for_each_wiki_link<F: FnMut(&str)>(txt: &str, mut f: F) {
    let mut search_from = 0usize;
    while let Some(rel_open) = txt[search_from..].find("[[") {
        let open_end = search_from + rel_open + 2;
        let rest = &txt[open_end..];
        let mut char_cnt = 0usize;
        let mut matched_end: Option<usize> = None;
        let mut advance_to = open_end;
        for (byte_idx, ch) in rest.char_indices() {
            if ch == ']' {
                if rest[byte_idx..].starts_with("]]") && (1..=120).contains(&char_cnt) {
                    matched_end = Some(byte_idx);
                }
                advance_to = open_end + byte_idx + 1;
                break;
            }
            if ch == '\n' {
                advance_to = open_end + byte_idx + 1;
                break;
            }
            char_cnt += 1;
            if char_cnt > 120 {
                advance_to = open_end + byte_idx + ch.len_utf8();
                break;
            }
        }
        if let Some(end_rel) = matched_end {
            f(&rest[..end_rel]);
            search_from = open_end + end_rel + 2;
        } else if matched_end.is_none() && advance_to == open_end {
            break;
        } else {
            search_from = advance_to;
        }
    }
}

fn block_links_to_target(block: &Value, target_id: &str, target_norm_title: &str) -> usize {
    let mut count = 0;
    fn walk(n: &Value, target_id: &str, target_norm: &str, count: &mut usize) {
        let nt = n.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if nt == "masalaLink" {
            let id_match = n.get("attrs").and_then(|a| a.get("masalaId")).and_then(|v| v.as_str()) == Some(target_id);
            let title_match = !target_norm.is_empty()
                && normalize_arabic_for_link(
                    n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or(""),
                ) == target_norm;
            if id_match || title_match {
                *count += 1;
            }
            return;
        }
        if nt == "text" {
            if let Some(txt) = n.get("text").and_then(|v| v.as_str()) {
                if txt.contains("[[") && !target_norm.is_empty() {
                    for_each_wiki_link(txt, |inner| {
                        if normalize_arabic_for_link(inner) == target_norm {
                            *count += 1;
                        }
                    });
                }
            }
            return;
        }
        if let Some(arr) = n.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                walk(c, target_id, target_norm, count);
            }
        }
    }
    walk(block, target_id, target_norm_title, &mut count);
    count
}

fn find_unlinked_mention_in_block(block: &Value, target_norm_title: &str) -> Option<(String, String)> {
    if block.get("type").and_then(|v| v.as_str()) == Some("codeBlock") {
        return None;
    }
    fn walk(node: &Value, target_norm: &str) -> Option<String> {
        let nt = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if nt == "masalaLink" || nt == "mediaTimestamp" {
            return None;
        }
        if nt == "text" {
            let has_link = node
                .get("marks")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().any(|m| m.get("type").and_then(|t| t.as_str()) == Some("link")))
                .unwrap_or(false);
            if has_link {
                return None;
            }
            let txt = node.get("text").and_then(|v| v.as_str())?;
            let (s, e) = find_normalized_substring_range(txt, target_norm)?;
            return Some(txt[s..e].to_string());
        }
        if let Some(arr) = node.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                if let Some(hit) = walk(c, target_norm) {
                    return Some(hit);
                }
            }
        }
        None
    }
    let matched = walk(block, target_norm_title)?;
    let block_text = extract_readable_block_text(block);
    Some((matched.clone(), build_context_snippet(&block_text, Some(&matched), 210)))
}

pub fn sync_masala_link_titles_in_doc(node: &mut Value, target_id: &str, new_title: &str) -> bool {
    let mut changed = false;
    fn walk(n: &mut Value, target_id: &str, new_title: &str, changed: &mut bool) {
        let nt = n.get("type").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if nt == "masalaLink" {
            if let Some(attrs) = n.get_mut("attrs").and_then(|v| v.as_object_mut()) {
                if attrs.get("masalaId").and_then(|v| v.as_str()) == Some(target_id)
                    && attrs.get("title").and_then(|v| v.as_str()) != Some(new_title)
                {
                    attrs.insert("title".into(), Value::String(new_title.to_string()));
                    *changed = true;
                }
            }
            return;
        }
        if let Some(arr) = n.get_mut("content").and_then(|v| v.as_array_mut()) {
            for c in arr {
                walk(c, target_id, new_title, changed);
            }
        }
    }
    walk(node, target_id, new_title, &mut changed);
    changed
}

pub fn get_backlinks_for_masala_in_db(db: &Connection, masala_id: &str) -> ApiResult<Option<Value>> {
    let Some(target) = get_masala_in_db(db, masala_id)? else {
        return Ok(None);
    };
    let mut active_stmt = db.prepare(
        "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, NULL AS extra_json
         FROM masail WHERE is_deleted = 0 AND is_archived = 0",
    )?;
    let mut active: Vec<Value> = active_stmt
        .query_map([], |r| hydrate_masala_row(r, true, true))?
        .filter_map(|r| r.ok())
        .collect();
    active.sort_by(|a, b| sort_key_desc(b).cmp(sort_key_desc(a)));

    let folders_val = get_kv_in_db(db, "folders")?.unwrap_or_else(|| json!([]));
    let mut folder_map: HashMap<String, (String, Option<String>)> = HashMap::new();
    if let Some(arr) = folders_val.as_array() {
        for f in arr {
            if let (Some(id), Some(name)) = (
                f.get("id").and_then(|v| v.as_str()),
                f.get("name").and_then(|v| v.as_str()),
            ) {
                let color = f.get("color").and_then(|v| v.as_str()).map(|s| s.to_string());
                folder_map.insert(id.to_string(), (name.to_string(), color));
            }
        }
    }

    let mut active_by_id: HashMap<String, &Value> = HashMap::new();
    let mut active_by_norm_title: HashMap<String, &Value> = HashMap::new();
    for m in &active {
        if let Some(id) = m.get("id").and_then(|v| v.as_str()) {
            active_by_id.insert(id.to_string(), m);
            let norm = normalize_arabic_for_link(m.get("title").and_then(|v| v.as_str()).unwrap_or(""));
            if !norm.is_empty() {
                active_by_norm_title.entry(norm).or_insert(m);
            }
        }
    }

    let target_title = target.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let target_norm = normalize_arabic_for_link(target_title);
    let can_detect_unlinked = target_norm.chars().count() >= 3
        && !matches!(
            target_norm.as_str(),
            "مساله جديده" | "مساله بدون عنوان" | "بدون عنوان" | "untitled" | "new note"
        );

    let mut direct_backlinks: Vec<Value> = Vec::new();
    let mut unlinked_mentions: Vec<Value> = Vec::new();

    for other in &active {
        let other_id = other.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if other_id == masala_id {
            continue;
        }
        let other_title = other.get("title").and_then(|v| v.as_str()).unwrap_or("مسألة بدون عنوان");
        let f_info = other
            .get("folderId")
            .and_then(|v| v.as_str())
            .and_then(|fid| folder_map.get(fid));
        let folder_name = f_info.map(|x| x.0.as_str()).unwrap_or("غير مصنف");
        let folder_color = f_info.and_then(|x| x.1.clone());
        let updated_at = other
            .get("lastEditedAt")
            .or_else(|| other.get("updatedAt"))
            .and_then(|v| v.as_str())
            .unwrap_or("");

        let mut blocks = Vec::new();
        if let Some(c) = other.get("content") {
            collect_leaf_blocks(c, &mut blocks);
        }

        let mut total_direct = 0usize;
        let mut first_snippet = String::new();
        if !blocks.is_empty() {
            for b in &blocks {
                let c = block_links_to_target(b, masala_id, &target_norm);
                if c > 0 {
                    total_direct += c;
                    if first_snippet.is_empty() {
                        first_snippet = build_context_snippet(&extract_readable_block_text(b), Some(target_title), 220);
                    }
                }
            }
        } else if let Some(pt) = other.get("plainText").and_then(|v| v.as_str()) {
            if !target_norm.is_empty() {
                for_each_wiki_link(pt, |inner| {
                    if normalize_arabic_for_link(inner) == target_norm {
                        total_direct += 1;
                        if first_snippet.is_empty() {
                            let token = format!("[[{inner}]]");
                            first_snippet = build_context_snippet(pt, Some(&token), 220);
                        }
                    }
                });
            }
        }

        if total_direct > 0 {
            let mut item = Map::new();
            item.insert("masalaId".into(), Value::String(other_id.to_string()));
            item.insert("title".into(), Value::String(other_title.to_string()));
            item.insert("folderName".into(), Value::String(folder_name.to_string()));
            if let Some(fc) = folder_color {
                item.insert("folderColor".into(), Value::String(fc));
            }
            item.insert("updatedAt".into(), Value::String(updated_at.to_string()));
            let fallback_pt: String = other.get("plainText").and_then(|v| v.as_str()).unwrap_or("").chars().take(160).collect();
            item.insert(
                "snippet".into(),
                Value::String(if first_snippet.is_empty() { fallback_pt } else { first_snippet }),
            );
            item.insert("matchCount".into(), json!(total_direct));
            direct_backlinks.push(Value::Object(item));
            continue;
        }

        if can_detect_unlinked {
            let mut hit: Option<(String, String)> = None;
            if !blocks.is_empty() {
                for b in &blocks {
                    if let Some(h) = find_unlinked_mention_in_block(b, &target_norm) {
                        hit = Some(h);
                        break;
                    }
                }
            } else if let Some(pt) = other.get("plainText").and_then(|v| v.as_str()) {
                if let Some((s, e)) = find_normalized_substring_range(pt, &target_norm) {
                    let matched = pt[s..e].to_string();
                    let snip = build_context_snippet(pt, Some(&matched), 210);
                    hit = Some((matched, snip));
                }
            }
            if let Some((matched_text, snippet)) = hit {
                let mut item = Map::new();
                item.insert("masalaId".into(), Value::String(other_id.to_string()));
                item.insert("title".into(), Value::String(other_title.to_string()));
                item.insert("folderName".into(), Value::String(folder_name.to_string()));
                if let Some(fc) = folder_color {
                    item.insert("folderColor".into(), Value::String(fc));
                }
                item.insert("updatedAt".into(), Value::String(updated_at.to_string()));
                item.insert("snippet".into(), Value::String(snippet));
                item.insert("matchedText".into(), Value::String(matched_text));
                unlinked_mentions.push(Value::Object(item));
            }
        }
    }

    // Outgoing links
    let mut raw_links: Vec<(Option<String>, String)> = Vec::new();
    let mut seen_links = HashSet::new();
    fn collect_out_links(
        n: &Value,
        out: &mut Vec<(Option<String>, String)>,
        seen: &mut HashSet<String>,
    ) {
        let nt = n.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if nt == "masalaLink" {
            let mid = n.get("attrs").and_then(|a| a.get("masalaId")).and_then(|v| v.as_str()).map(|s| s.to_string());
            let ttl = n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if mid.is_some() || !ttl.is_empty() {
                let key = match &mid {
                    Some(i) => format!("id:{i}"),
                    None => format!("t:{}", normalize_arabic_for_link(&ttl)),
                };
                if seen.insert(key) {
                    out.push((mid, ttl));
                }
            }
            return;
        }
        if nt == "text" {
            if let Some(txt) = n.get("text").and_then(|v| v.as_str()) {
                if txt.contains("[[") {
                    for_each_wiki_link(txt, |inner| {
                        let ttl = inner.trim().to_string();
                        let key = format!("t:{}", normalize_arabic_for_link(&ttl));
                        if seen.insert(key) {
                            out.push((None, ttl));
                        }
                    });
                }
            }
            return;
        }
        if let Some(arr) = n.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                collect_out_links(c, out, seen);
            }
        }
    }
    if let Some(c) = target.get("content") {
        collect_out_links(c, &mut raw_links, &mut seen_links);
    }

    let mut outgoing_links = Vec::new();
    let mut seen_out = HashSet::new();
    for (mid_opt, ttl) in raw_links {
        let resolved = mid_opt
            .as_deref()
            .and_then(|mid| active_by_id.get(mid).copied())
            .or_else(|| active_by_norm_title.get(&normalize_arabic_for_link(&ttl)).copied());
        let Some(res) = resolved else { continue };
        let res_id = res.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if res_id == masala_id || !seen_out.insert(res_id.to_string()) {
            continue;
        }
        let f_info = res
            .get("folderId")
            .and_then(|v| v.as_str())
            .and_then(|fid| folder_map.get(fid));
        let mut item = Map::new();
        item.insert("masalaId".into(), Value::String(res_id.to_string()));
        item.insert(
            "title".into(),
            Value::String(res.get("title").and_then(|v| v.as_str()).unwrap_or("مسألة بدون عنوان").to_string()),
        );
        item.insert(
            "folderName".into(),
            Value::String(f_info.map(|x| x.0.as_str()).unwrap_or("غير مصنف").to_string()),
        );
        if let Some(fc) = f_info.and_then(|x| x.1.clone()) {
            item.insert("folderColor".into(), Value::String(fc));
        }
        item.insert(
            "updatedAt".into(),
            Value::String(
                res.get("lastEditedAt")
                    .or_else(|| res.get("updatedAt"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
            ),
        );
        outgoing_links.push(Value::Object(item));
    }

    // Related by tags
    let mut target_tags: HashMap<String, String> = HashMap::new();
    if let Some(arr) = target.get("tags").and_then(|v| v.as_array()) {
        for t in arr {
            if let Some(s) = t.as_str() {
                let norm = normalize_arabic_for_link(s);
                if !norm.is_empty() {
                    target_tags.entry(norm).or_insert_with(|| s.to_string());
                }
            }
        }
    }
    let mut related_by_tags: Vec<Value> = Vec::new();
    if !target_tags.is_empty() {
        for other in &active {
            let other_id = other.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if other_id == masala_id {
                continue;
            }
            let mut shared = Vec::new();
            let mut seen_norm = HashSet::new();
            if let Some(arr) = other.get("tags").and_then(|v| v.as_array()) {
                for t in arr {
                    if let Some(s) = t.as_str() {
                        let norm = normalize_arabic_for_link(s);
                        if !norm.is_empty() && seen_norm.insert(norm.clone()) {
                            if let Some(orig) = target_tags.get(&norm) {
                                shared.push(orig.clone());
                            }
                        }
                    }
                }
            }
            if !shared.is_empty() {
                let f_info = other
                    .get("folderId")
                    .and_then(|v| v.as_str())
                    .and_then(|fid| folder_map.get(fid));
                let mut item = Map::new();
                item.insert("masalaId".into(), Value::String(other_id.to_string()));
                item.insert(
                    "title".into(),
                    Value::String(other.get("title").and_then(|v| v.as_str()).unwrap_or("مسألة بدون عنوان").to_string()),
                );
                item.insert(
                    "folderName".into(),
                    Value::String(f_info.map(|x| x.0.as_str()).unwrap_or("غير مصنف").to_string()),
                );
                if let Some(fc) = f_info.and_then(|x| x.1.clone()) {
                    item.insert("folderColor".into(), Value::String(fc));
                }
                item.insert("sharedTags".into(), json!(shared));
                item.insert(
                    "updatedAt".into(),
                    Value::String(
                        other
                            .get("lastEditedAt")
                            .or_else(|| other.get("updatedAt"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                    ),
                );
                related_by_tags.push(Value::Object(item));
            }
        }
        related_by_tags.sort_by(|a, b| {
            let la = a.get("sharedTags").and_then(|v| v.as_array()).map(|x| x.len()).unwrap_or(0);
            let lb = b.get("sharedTags").and_then(|v| v.as_array()).map(|x| x.len()).unwrap_or(0);
            lb.cmp(&la).then_with(|| {
                let ua = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
                let ub = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
                ub.cmp(ua)
            })
        });
        related_by_tags.truncate(8);
    }

    direct_backlinks.sort_by(|a, b| {
        let ua = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        let ub = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        ub.cmp(ua)
    });
    unlinked_mentions.sort_by(|a, b| {
        let ua = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        let ub = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        ub.cmp(ua)
    });

    Ok(Some(json!({
        "masalaId": masala_id,
        "directBacklinks": direct_backlinks,
        "unlinkedMentions": unlinked_mentions,
        "outgoingLinks": outgoing_links,
        "relatedByTags": related_by_tags,
    })))
}

pub fn link_unlinked_mention_in_db(
    db: &mut Connection,
    source_id: &str,
    target_id: &str,
) -> ApiResult<Option<(bool, Value)>> {
    if !is_valid_masala_id(source_id) || !is_valid_masala_id(target_id) {
        return Err(AppError::bad_request("معرّف المسألة غير صالح لربط الإشارة"));
    }
    if source_id == target_id {
        return Err(AppError::bad_request("لا يمكن ربط المسألة بنفسها"));
    }
    let Some(mut source) = get_masala_in_db(db, source_id)? else {
        return Ok(None);
    };
    let Some(target) = get_masala_in_db(db, target_id)? else {
        return Ok(None);
    };
    let is_unavail = |m: &Value| {
        m.get("isDeleted").and_then(|v| v.as_bool()) == Some(true)
            || m.get("isArchived").and_then(|v| v.as_bool()) == Some(true)
    };
    if is_unavail(&source) || is_unavail(&target) {
        return Ok(None);
    }

    let target_title = target.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let norm_target = normalize_arabic_for_link(&target_title);
    let mut doc = source
        .get("content")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| {
            let pt = source.get("plainText").and_then(|v| v.as_str()).unwrap_or("");
            let p_content = if pt.is_empty() {
                json!([])
            } else {
                json!([{ "type": "text", "text": pt }])
            };
            json!({ "type": "doc", "content": [{ "type": "paragraph", "content": p_content }] })
        });

    fn convert_first(node: &mut Value, target_id: &str, target_title: &str, norm_target: &str) -> bool {
        let nt = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if matches!(nt, "codeBlock" | "masalaLink" | "mediaTimestamp") {
            return false;
        }
        let Some(arr) = node.get_mut("content").and_then(|v| v.as_array_mut()) else {
            return false;
        };
        let mut new_arr: Vec<Value> = Vec::with_capacity(arr.len());
        let mut converted = false;
        for child in arr.drain(..) {
            if converted {
                new_arr.push(child);
                continue;
            }
            if child.get("type").and_then(|v| v.as_str()) == Some("text") {
                let has_link = child
                    .get("marks")
                    .and_then(|v| v.as_array())
                    .map(|m| m.iter().any(|mk| mk.get("type").and_then(|t| t.as_str()) == Some("link")))
                    .unwrap_or(false);
                if !has_link {
                    if let Some(txt) = child.get("text").and_then(|v| v.as_str()) {
                        if let Some((s, e)) = find_normalized_substring_range(txt, norm_target) {
                            let before = &txt[..s];
                            let after = &txt[e..];
                            if !before.is_empty() {
                                let mut c_before = child.clone();
                                if let Some(m) = c_before.as_object_mut() {
                                    m.insert("text".into(), Value::String(before.to_string()));
                                }
                                new_arr.push(c_before);
                            }
                            new_arr.push(json!({
                                "type": "masalaLink",
                                "attrs": { "masalaId": target_id, "title": target_title }
                            }));
                            if !after.is_empty() {
                                let mut c_after = child.clone();
                                if let Some(m) = c_after.as_object_mut() {
                                    m.insert("text".into(), Value::String(after.to_string()));
                                }
                                new_arr.push(c_after);
                            }
                            converted = true;
                            continue;
                        }
                    }
                }
                new_arr.push(child);
            } else {
                let mut child_mut = child;
                if convert_first(&mut child_mut, target_id, target_title, norm_target) {
                    converted = true;
                }
                new_arr.push(child_mut);
            }
        }
        *arr = new_arr;
        converted
    }

    if norm_target.is_empty() || !convert_first(&mut doc, target_id, &target_title, &norm_target) {
        return Ok(Some((false, source)));
    }

    let now = now_iso();
    let plain = extract_plain_text_from_doc_json(Some(&doc));
    if let Some(obj) = source.as_object_mut() {
        obj.insert("content".into(), doc);
        obj.insert("plainText".into(), Value::String(plain));
        obj.insert("updatedAt".into(), Value::String(now.clone()));
        obj.insert("lastEditedAt".into(), Value::String(now));
    }

    let tx = db.transaction()?;
    upsert_masala_in_open_db(&tx, &source)?;
    tx.commit()?;
    Ok(Some((true, source)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::connection::{ensure_fts_v2_migrated, initialize_schema};

    #[test]
    fn normalize_arabic_handles_hamza_tashkeel_ta_marbuta() {
        assert_eq!(
            normalize_arabic_for_fts("أَحْمَدُ المسألةُ الكُبْرَى — إِبْراهِيمُ"),
            "احمد المساله الكبري — ابراهيم"
        );
    }

    #[test]
    fn contentless_fts5_matches_normalized_arabic_and_avoids_duplicate_content() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();

        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m1",
                "title": "حكمُ المسألةِ الكبرى",
                "plainText": "ذكرَ الإمامُ أَحْمَدُ بن حنبلٍ في روايةٍ",
                "tags": ["فقه", "أصول"]
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        // Confirm content='' table stores zero duplicate rows in masail_fts_content
        let fts_content_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM masail_fts_content", [], |r| r.get(0))
            .unwrap_or(0);
        assert_eq!(fts_content_count, 0);

        // Search without hamza, tashkeel, or ta marbuta -> hits via FTS5!
        let hits = search_masail_in_db(&conn, "مساله احمد اصول", false).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["id"], "m1");

        // Deleting permanently removes FTS row cleanly via contentless_delete=1
        let (deleted, _, _) = delete_masala_in_db(&mut conn, "m1", true).unwrap();
        assert!(deleted);
        let after_del = search_masail_in_db(&conn, "احمد", false).unwrap();
        assert!(after_del.is_empty());
    }

    #[test]
    fn migrates_legacy_duplicated_fts_table_to_contentless_v2() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE masail (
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
            CREATE TABLE kv_store (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
            CREATE VIRTUAL TABLE masail_fts USING fts5(id, title, plain_text, tags_text, tokenize='unicode61');
            INSERT INTO masail (id, title, plain_text, tags_json, created_at, updated_at)
              VALUES ('legacy1', 'أصول الفقه', 'الإمام الشافعي رحمه الله', '[\"أصول\"]', '2026-01-01', '2026-01-01');
            INSERT INTO masail_fts (id, title, plain_text, tags_text) VALUES ('legacy1', 'أصول الفقه', 'الإمام الشافعي رحمه الله', 'أصول');",
        )
        .unwrap();

        let migrated = ensure_fts_v2_migrated(&mut conn).unwrap();
        assert!(migrated);

        let hits = search_masail_in_db(&conn, "اصول الشافعي", false).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["id"], "legacy1");
    }

    #[test]
    fn fts5_bm25_ranks_title_above_body_indexes_footnotes_and_extracts_highlight_snippet() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();

        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_body",
                "title": "باب عام في المعاملات",
                "plainText": "ذكر مسألة البيع بالتقسيط وفي آخرها إشارة عابرة للاستحسان.",
                "updatedAt": "2026-11-30T10:00:00Z",
                "content": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                { "type": "text", "text": "مقدمة" },
                                { "type": "footnote", "attrs": { "id": "fn1", "note": "انظر بدائع الصنائع في الحاشية" } }
                            ]
                        }
                    ]
                }
            }),
        )
        .unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_title",
                "title": "تحقيق قاعدة الاستحسان عند المالكية والحنفية",
                "plainText": "مبحث محرر في حجية الاستحسان وضوابطه الشرعية عند الأصوليين.",
                "updatedAt": "2026-11-29T10:00:00Z"
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        // Title match must rank first via BM25 even though m_body has a newer updatedAt
        let hits = search_masail_in_db(&conn, "الاستحسان", false).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0]["id"], "m_title");
        assert!(hits[0]["matchHighlight"]["match"].as_str().unwrap().contains("الاستحسان"));

        // Footnote contents must be indexed automatically inside masail_fts
        let fn_hits = search_masail_in_db(&conn, "بدائع الصنائع", false).unwrap();
        assert_eq!(fn_hits.len(), 1);
        assert_eq!(fn_hits[0]["id"], "m_body");
    }

    #[test]
    fn compresses_plain_text_and_supports_fallback_search_and_auto_vacuum() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();
        let auto_vac: i64 = conn
            .query_row("PRAGMA auto_vacuum", [], |r| r.get(0))
            .unwrap();
        assert_eq!(auto_vac, 2, "fresh DBs must default to auto_vacuum = INCREMENTAL");

        let long_body = "هذا نص محرر طويل في تحقيق مسألة فقهية نفيسة في باب الطهارة والصلاة، ويتضمن ذكر أقوال الأئمة الأربعة مع الترجيح والأدلة الواضحة.".repeat(3);
        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_comp",
                "title": "مسألة مضغوطة النص",
                "plainText": long_body,
                "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": &long_body }] }] },
                "updatedAt": "2026-12-01T10:00:00Z"
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        let stored_type: String = conn
            .query_row(
                "SELECT typeof(plain_text) FROM masail WHERE id = 'm_comp'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored_type, "blob");

        let loaded = get_masala_in_db(&conn, "m_comp").unwrap().unwrap();
        assert_eq!(loaded["plainText"], long_body);

        // Infix substring forces FTS5 miss and exercises Rust-decoded fallback scan
        let fallback_hits = search_masail_in_db(&conn, "الأربع", false).unwrap();
        assert_eq!(fallback_hits.len(), 1);
        assert_eq!(fallback_hits[0]["id"], "m_comp");
    }

    #[test]
    fn wiki_link_and_snapshot_filename_parsers_work() {
        let mut links = Vec::new();
        for_each_wiki_link(
            "انظر [[باب الطهارة]] و[[باب الصلاة]] ولا تقبل [[\n]] أو [[]]",
            |t| links.push(t.to_string()),
        );
        assert_eq!(links, vec!["باب الطهارة", "باب الصلاة"]);

        assert!(is_valid_snapshot_filename(
            "snap_note_1_2026-12-02_07-15-00-123_a1b2c3d4.json",
            "note_1"
        ));
        assert!(is_valid_snapshot_filename(
            "snap_note_1_2026-12-02_07-15-00.json",
            "note_1"
        ));
        assert!(!is_valid_snapshot_filename(
            "snap_note_1_../evil.json",
            "note_1"
        ));
        assert!(!is_valid_snapshot_filename(
            "snap_other_2026-12-02_07-15-00.json",
            "note_1"
        ));
    }

    #[test]
    fn snapshot_vault_supports_preview_pin_rename_delete_and_pre_restore_guard() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();

        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_snap_1",
                "title": "الأصل الأول",
                "plainText": "فقرة أولى مهمة في المسألة",
                "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "فقرة أولى مهمة في المسألة" }] }] },
                "updatedAt": "2026-12-09T01:00:00Z"
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        let snap = create_masala_backup_with_opts(
            &conn,
            "m_snap_1",
            Some("manual"),
            Some("نسخة مبدئية"),
            false,
        )
        .unwrap();
        let fname = snap["backupFilename"].as_str().unwrap().to_string();

        // Update metadata (rename & pin)
        update_masala_backup_meta_in_db(
            &conn,
            "m_snap_1",
            &fname,
            Some(Some("نسخة محققة ومثبتة")),
            Some(true),
        )
        .unwrap();

        // Pinned snapshot cannot be deleted directly
        assert!(delete_masala_backup_in_db(&conn, "m_snap_1", &fname).is_err());

        // Preview full payload without mutating live masala
        let detail = get_masala_backup_in_db(&conn, "m_snap_1", &fname).unwrap();
        assert_eq!(detail["summary"]["pinned"], true);
        assert_eq!(detail["summary"]["label"], "نسخة محققة ومثبتة");
        assert_eq!(detail["masala"]["plainText"], "فقرة أولى مهمة في المسألة");

        // Mutate live masala, then restore -> automatically saves pre_restore checkpoint
        let tx2 = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx2,
            &json!({
                "id": "m_snap_1",
                "title": "تعديل عارض",
                "plainText": "تم مسح الفقرة خطأً",
                "content": { "type": "doc", "content": [] },
                "updatedAt": "2026-12-09T02:00:00Z"
            }),
        )
        .unwrap();
        tx2.commit().unwrap();

        let restored = restore_masala_backup_in_db(&mut conn, "m_snap_1", &fname).unwrap();
        assert_eq!(restored["plainText"], "فقرة أولى مهمة في المسألة");

        let all_for_masala = list_masala_backups_in_db(&conn, "m_snap_1").unwrap();
        assert!(all_for_masala.iter().any(|s| s["reason"] == "pre_restore"));
        let all_vault = list_all_snapshots_in_db(&conn, 50).unwrap();
        assert!(!all_vault.is_empty());

        // Unpin then delete safely
        update_masala_backup_meta_in_db(&conn, "m_snap_1", &fname, None, Some(false)).unwrap();
        delete_masala_backup_in_db(&conn, "m_snap_1", &fname).unwrap();
    }
}
