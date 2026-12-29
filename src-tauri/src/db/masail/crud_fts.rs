use super::backlinks::{
    extract_plain_text_from_doc_json, find_normalized_substring_range_opts,
    normalize_arabic_for_link, sync_masala_link_titles_in_doc,
};
use crate::db::compression::{decode_col, SaveCompressor};
use crate::error::ApiResult;
use crate::state::{hex_encode_lower, now_iso, now_millis, random_bytes};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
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
    if masala.get("isFinished").and_then(|v| v.as_bool()) == Some(true) {
        obj.insert("isFinished".into(), Value::Bool(true));
    }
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
    let mut sc = SaveCompressor::new();
    let tags_json_raw = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let tags_json_val = sc.compress_str(&tags_json_raw);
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

    let plain_text_val = sc.compress_str(plain_text);
    let content_json_val = content_json
        .as_deref()
        .map(|s| sc.compress_str(s))
        .unwrap_or(rusqlite::types::Value::Null);
    let extra_json_val = extra_json
        .as_deref()
        .map(|s| sc.compress_str(s))
        .unwrap_or(rusqlite::types::Value::Null);
    let summary_json_val = serde_json::to_string(&extract_masala_summary(masala))
        .ok()
        .map(|s| sc.compress_str(&s))
        .unwrap_or(rusqlite::types::Value::Null);
    drop(sc);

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

/// Collects structured node text (footnotes, toggles, Quran verses, sources, transclusions, media comments & markers) for full-text indexing.
fn append_fts_extra_text(node: &Value, out: &mut String) {
    let push_non_empty = |buf: &mut String, s: &str| {
        let t = s.trim();
        if !t.is_empty() {
            if !buf.is_empty() {
                buf.push(' ');
            }
            buf.push_str(t);
        }
    };

    let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    if let Some(attrs) = node.get("attrs").and_then(|v| v.as_object()) {
        let keys: &[&str] = match ntype {
            "footnote" => &["note"],
            "toggle" | "toggleBlock" => &["title"],
            "scholarlyQuote" => &["source"],
            "quranVerse" => &["surahName", "text"],
            "sectionTransclusion" => &["masalaTitle", "sectionTitle"],
            "linkMention" | "bookmarkBlock" | "embedBlock" => &["title", "description", "caption"],
            "audioBlock" | "videoBlock" => &["title", "source"],
            "mediaTimestamp" => &["mediaTitle"],
            "subPaperDeck" => &["title"],
            _ => &[],
        };
        for key in keys {
            if let Some(val) = attrs.get(*key).and_then(|v| v.as_str()) {
                push_non_empty(out, val);
            }
        }
        // Index sub-paper deck titles, rich TipTap contents, and nested footnotes/toggles/quotes
        if ntype == "subPaperDeck" {
            if let Some(items) = attrs.get("items").and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(title) = item.get("title").and_then(|v| v.as_str()) {
                        push_non_empty(out, title);
                    }
                    if let Some(doc_val) = item.get("content") {
                        let doc_plain = extract_plain_text_from_doc_json(Some(doc_val));
                        push_non_empty(out, &doc_plain);
                        append_fts_extra_text(doc_val, out);
                    }
                }
            }
        }
        // Index sticking-out edge bookmark labels on any block
        if let Some(bm_label) = attrs
            .get("edgeBookmark")
            .and_then(|eb| eb.get("label"))
            .and_then(|v| v.as_str())
        {
            push_non_empty(out, bm_label);
        }
        // Index rich timestamp comments inside YouTube bookmark/embed cards
        if matches!(ntype, "bookmarkBlock" | "embedBlock") {
            if let Some(bookmarks) = attrs.get("bookmarks").and_then(|v| v.as_array()) {
                for bm in bookmarks {
                    if let Some(title) = bm.get("title").and_then(|v| v.as_str()) {
                        push_non_empty(out, title);
                    }
                    if let Some(label) = bm.get("label").and_then(|v| v.as_str()) {
                        push_non_empty(out, label);
                    }
                    if let Some(doc_val) = bm.get("doc") {
                        let doc_plain = extract_plain_text_from_doc_json(Some(doc_val));
                        push_non_empty(out, &doc_plain);
                    }
                    if let Some(eb_label) = bm
                        .get("edgeBookmark")
                        .and_then(|eb| eb.get("label"))
                        .and_then(|v| v.as_str())
                    {
                        push_non_empty(out, eb_label);
                    }
                    if let Some(tags) = bm.get("tags").and_then(|v| v.as_array()) {
                        for tag in tags {
                            if let Some(ts) = tag.as_str() {
                                push_non_empty(out, ts);
                            }
                        }
                    }
                }
            }
        }
        // Index timestamp marker labels inside local audio/video blocks
        if matches!(ntype, "audioBlock" | "videoBlock") {
            if let Some(markers) = attrs.get("markers").and_then(|v| v.as_array()) {
                for mk in markers {
                    if let Some(label) = mk.get("label").and_then(|v| v.as_str()) {
                        push_non_empty(out, label);
                    }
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
            // Alif Maqsura / Hamza on Ya -> Ya
            'ى' | 'ئ' => out.push('ي'),
            // Hamza on Waw -> Waw
            'ؤ' => out.push('و'),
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
            .collect::<rusqlite::Result<Vec<_>>>()?;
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

pub(super) fn sort_key_desc(item: &Value) -> &str {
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
                    m.is_deleted, m.deleted_at, m.created_at, m.updated_at, m.last_edited_at, m.word_count, m.extra_json, m.content_json
             FROM masail_fts
             JOIN masail m ON m.rowid = masail_fts.rowid
             WHERE m.is_deleted = 0
               AND masail_fts MATCH ?1
             ORDER BY bm25(masail_fts, 0.0, 12.0, 2.5, 5.0) ASC, m.updated_at DESC
             LIMIT 30"
        } else {
            "SELECT m.id, m.title, m.plain_text, m.folder_id, m.tags_json, m.is_favorite, m.is_archived,
                    m.is_deleted, m.deleted_at, m.created_at, m.updated_at, m.last_edited_at, m.word_count, m.extra_json, m.content_json
             FROM masail_fts
             JOIN masail m ON m.rowid = masail_fts.rowid
             WHERE m.is_deleted = 0 AND m.is_archived = 0
               AND masail_fts MATCH ?1
             ORDER BY bm25(masail_fts, 0.0, 12.0, 2.5, 5.0) ASC, m.updated_at DESC
             LIMIT 30"
        };
        if let Ok(mut stmt) = db.prepare(sql) {
            if let Ok(mapped) = stmt.query_map(params![fts_q], |r| {
                let summary = hydrate_masala_row(r, false, true)?;
                let mut full_plain = decode_col(r, 2)?.unwrap_or_default();
                if let Some(cj) = decode_col(r, 14)? {
                    if let Ok(parsed) = serde_json::from_str::<Value>(&cj) {
                        let mut extra_buf = String::new();
                        append_fts_extra_text(&parsed, &mut extra_buf);
                        if !extra_buf.is_empty() {
                            full_plain.push('\n');
                            full_plain.push_str(&extra_buf);
                        }
                    }
                }
                Ok(attach_search_highlight(summary, &full_plain, q))
            }) {
                rows = mapped.filter_map(|r| r.ok()).collect();
            }
        }
    }

    if rows.is_empty() {
        let needle = normalize_arabic_for_fts(q).to_lowercase();
        let sql = if include_archived {
            "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json, content_json
             FROM masail
             WHERE is_deleted = 0
             ORDER BY updated_at DESC"
        } else {
            "SELECT id, title, plain_text, folder_id, tags_json, is_favorite, is_archived,
                    is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, extra_json, content_json
             FROM masail
             WHERE is_deleted = 0 AND is_archived = 0
             ORDER BY updated_at DESC"
        };
        let mut stmt = db.prepare(sql)?;
        let mut mapped = stmt.query_map([], |r| {
            let title: String = r.get::<_, Option<String>>(1)?.unwrap_or_default();
            let mut full_plain = decode_col(r, 2)?.unwrap_or_default();
            if let Some(cj) = decode_col(r, 14)? {
                if let Ok(parsed) = serde_json::from_str::<Value>(&cj) {
                    let mut extra_buf = String::new();
                    append_fts_extra_text(&parsed, &mut extra_buf);
                    if !extra_buf.is_empty() {
                        full_plain.push('\n');
                        full_plain.push_str(&extra_buf);
                    }
                }
            }
            let tags_json: String = crate::db::compression::decode_col(r, 4)?.unwrap_or_default();
            let tags_text = serde_json::from_str::<Vec<String>>(&tags_json)
                .map(|arr| arr.join(" "))
                .unwrap_or_default();
            let norm_title = normalize_arabic_for_fts(&title).to_lowercase();
            let norm_plain = normalize_arabic_for_fts(&full_plain).to_lowercase();
            let norm_tags = normalize_arabic_for_fts(&tags_text).to_lowercase();
            if !needle.is_empty()
                && (norm_title.contains(&needle)
                    || norm_plain.contains(&needle)
                    || norm_tags.contains(&needle))
            {
                let summary = hydrate_masala_row(r, false, true)?;
                Ok(Some(attach_search_highlight(summary, &full_plain, q)))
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

    let mut created_files = Vec::new();
    if let Some(content_val) = masala_map.get_mut("content") {
        crate::media::extract_base64_images_from_doc_tracked(
            content_val,
            attachments_dir,
            &mut created_files,
        );
    }
    if let Some(draft_val) = masala_map.get_mut("draftContent") {
        crate::media::extract_base64_images_from_doc_tracked(
            draft_val,
            attachments_dir,
            &mut created_files,
        );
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
    if let Some(ref ex_doc) = existing_before {
        let old_draft_len = ex_doc
            .get("draftPlainText")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().chars().count())
            .unwrap_or(0);
        let new_draft_len = final_masala
            .get("draftPlainText")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().chars().count())
            .unwrap_or(0);
        if old_draft_len >= 120 && new_draft_len.saturating_mul(2) < old_draft_len {
            let _ = super::backups::create_masala_backup_with_opts(
                db,
                &id,
                Some("auto_guard"),
                Some("نسخة وقائية قبل تقليص المسودة"),
                false,
            );
        }
    }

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

    if let Err(e) = tx.commit() {
        for p in created_files {
            let _ = std::fs::remove_file(p);
        }
        return Err(e.into());
    }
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

#[cfg(test)]
mod search_tests {
    use super::{normalize_arabic_for_fts, save_masala_in_db, search_masail_in_db};
    use crate::db::connection::initialize_schema;
    use rusqlite::Connection;
    use serde_json::json;

    #[test]
    fn search_highlights_past_180_chars_normalizes_hamza_and_ignores_json_punctuation() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize_schema(&db).unwrap();
        let att = std::env::temp_dir().join(format!("aljami_fts_t_{}", crate::state::now_millis()));
        let prefix = "كلام ".repeat(60);
        let body = format!("{prefix}الكلمةالنادرة في آخر البحث");
        save_masala_in_db(
            &mut db,
            &json!({"id":"m_long","title":"عنوان","plainText":body,"tags":["فقه"]}),
            &att,
        ).unwrap();

        let hits = search_masail_in_db(&db, "الكلمةالنادرة", false).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].get("matchHighlight").is_some());
        assert_eq!(normalize_arabic_for_fts("مسائل"), normalize_arabic_for_fts("مسايل"));
        assert_eq!(normalize_arabic_for_fts("مؤمن"), normalize_arabic_for_fts("مومن"));

        // Punctuation from empty tags_json must never match
        let junk = search_masail_in_db(&db, "[]", false).unwrap();
        assert!(junk.is_empty());
    }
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

