use crate::db::compression::{compress_str_to_sqlite_val, decode_col};
use crate::error::{ApiResult, AppError};
use crate::state::now_iso;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

fn count_words(text: &str) -> i64 {
    text.split_whitespace().count() as i64
}

pub fn normalize_surah_number(raw: i64) -> ApiResult<i64> {
    if !(1..=114).contains(&raw) {
        return Err(AppError::bad_request(
            "رقم السورة غير صالح (يجب أن يكون بين 1 و 114)",
        ));
    }
    Ok(raw)
}

pub fn hydrate_row(
    surah_number: i64,
    surah_name: String,
    plain_text: String,
    content_json: Option<String>,
    word_count_raw: Option<i64>,
    updated_at: String,
    last_edited_at: Option<String>,
) -> Value {
    let content = content_json
        .and_then(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                serde_json::from_str::<Value>(trimmed).ok()
            }
        })
        .unwrap_or_else(|| json!({ "type": "doc", "content": [{ "type": "paragraph" }] }));

    let wc = word_count_raw
        .filter(|w| *w >= 0)
        .unwrap_or_else(|| count_words(&plain_text));
    let last_ed = last_edited_at.unwrap_or_else(|| updated_at.clone());
    let has_notes = wc > 0 || !plain_text.trim().is_empty();

    json!({
        "surahNumber": surah_number,
        "surahName": surah_name,
        "plainText": plain_text,
        "content": content,
        "wordCount": wc,
        "updatedAt": updated_at,
        "lastEditedAt": last_ed,
        "hasNotes": has_notes,
    })
}

pub fn list_summaries_in_db(db: &Connection) -> ApiResult<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT surah_number, surah_name, plain_text, word_count, updated_at, last_edited_at
         FROM quran_tadabbur
         ORDER BY surah_number ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let surah_number: i64 = row.get(0)?;
        let surah_name: String = row.get::<_, Option<String>>(1)?.unwrap_or_default();
        let wc_opt: Option<i64> = row.get(3)?;
        let updated_at: String = row.get::<_, Option<String>>(4)?.unwrap_or_default();
        let last_edited_opt: Option<String> = row.get(5)?;
        let (wc, has_notes) = if let Some(valid_wc) = wc_opt.filter(|w| *w >= 0) {
            (valid_wc, valid_wc > 0)
        } else {
            let plain_text: String = decode_col(row, 2)?.unwrap_or_default();
            let computed = count_words(&plain_text);
            (computed, computed > 0 || !plain_text.trim().is_empty())
        };
        let last_ed = last_edited_opt.unwrap_or_else(|| updated_at.clone());
        Ok(json!({
            "surahNumber": surah_number,
            "surahName": surah_name,
            "wordCount": wc,
            "updatedAt": updated_at,
            "lastEditedAt": last_ed,
            "hasNotes": has_notes,
        }))
    })?;

    Ok(rows.filter_map(|r| r.ok()).collect())
}

pub fn get_tadabbur_in_db(db: &Connection, surah_number: i64) -> ApiResult<Option<Value>> {
    let num = normalize_surah_number(surah_number)?;
    let row = db
        .query_row(
            "SELECT surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at
             FROM quran_tadabbur
             WHERE surah_number = ?1",
            params![num],
            |row| {
                Ok(hydrate_row(
                    row.get(0)?,
                    row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    decode_col(row, 2)?.unwrap_or_default(),
                    decode_col(row, 3)?,
                    row.get(4)?,
                    row.get::<_, Option<String>>(5)?.unwrap_or_else(now_iso),
                    row.get(6)?,
                ))
            },
        )
        .optional()?;
    Ok(row)
}

pub fn save_tadabbur_in_db(
    db: &Connection,
    surah_number: i64,
    surah_name_opt: Option<&str>,
    content_opt: Option<&Value>,
    plain_text_opt: Option<&str>,
) -> ApiResult<Value> {
    let num = normalize_surah_number(surah_number)?;
    let now = now_iso();

    let existing: Option<(String, String, Option<String>)> = db
        .query_row(
            "SELECT surah_name, plain_text, content_json FROM quran_tadabbur WHERE surah_number = ?1",
            params![num],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?.unwrap_or_default(),
                    decode_col(row, 1)?.unwrap_or_default(),
                    decode_col(row, 2)?,
                ))
            },
        )
        .optional()?;

    let surah_name = surah_name_opt
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(120).collect::<String>())
        .unwrap_or_else(|| existing.as_ref().map(|e| e.0.clone()).unwrap_or_default());

    let content = if let Some(c) = content_opt.filter(|v| v.is_object()) {
        c.clone()
    } else if let Some(ex_json) = existing.as_ref().and_then(|e| e.2.as_deref()) {
        serde_json::from_str::<Value>(ex_json)
            .unwrap_or_else(|_| json!({ "type": "doc", "content": [{ "type": "paragraph" }] }))
    } else {
        json!({ "type": "doc", "content": [{ "type": "paragraph" }] })
    };

    let plain_text = plain_text_opt
        .map(|s| s.to_string())
        .unwrap_or_else(|| existing.as_ref().map(|e| e.1.clone()).unwrap_or_default());

    let wc = count_words(&plain_text);
    let content_json = serde_json::to_string(&content).unwrap_or_else(|_| "{}".to_string());
    let plain_text_val = compress_str_to_sqlite_val(&plain_text);
    let content_val = compress_str_to_sqlite_val(&content_json);

    db.execute(
        "INSERT OR REPLACE INTO quran_tadabbur
           (surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![num, surah_name, plain_text_val, content_val, wc, now, now],
    )?;

    let has_notes = wc > 0 || !plain_text.trim().is_empty();
    Ok(json!({
        "surahNumber": num,
        "surahName": surah_name,
        "plainText": plain_text,
        "content": content,
        "wordCount": wc,
        "updatedAt": now,
        "lastEditedAt": now,
        "hasNotes": has_notes,
    }))
}

pub fn export_all_in_db(db: &Connection) -> ApiResult<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at
         FROM quran_tadabbur
         ORDER BY surah_number ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(hydrate_row(
            row.get(0)?,
            row.get::<_, Option<String>>(1)?.unwrap_or_default(),
            decode_col(row, 2)?.unwrap_or_default(),
            decode_col(row, 3)?,
            row.get(4)?,
            row.get::<_, Option<String>>(5)?.unwrap_or_else(now_iso),
            row.get(6)?,
        ))
    })?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

pub fn import_in_open_db(db: &Connection, items: Option<&Vec<Value>>, replace: bool) -> ApiResult<usize> {
    if replace {
        db.execute("DELETE FROM quran_tadabbur", [])?;
    }
    let Some(arr) = items else {
        return Ok(0);
    };
    if arr.is_empty() {
        return Ok(0);
    }
    let now = now_iso();
    let mut stmt = db.prepare(
        "INSERT OR REPLACE INTO quran_tadabbur
           (surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    let mut saved = 0;
    for raw in arr {
        let Some(obj) = raw.as_object() else { continue };
        let num_val = obj
            .get("surahNumber")
            .or_else(|| obj.get("surah_number"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        if !(1..=114).contains(&num_val) {
            continue;
        }
        let surah_name: String = obj
            .get("surahName")
            .or_else(|| obj.get("surah_name"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .chars()
            .take(120)
            .collect();
        let plain_text = obj
            .get("plainText")
            .or_else(|| obj.get("plain_text"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let content_obj = obj
            .get("content")
            .filter(|v| v.is_object())
            .cloned()
            .or_else(|| {
                obj.get("content_json")
                    .and_then(|v| v.as_str())
                    .and_then(|s| serde_json::from_str::<Value>(s).ok())
            })
            .unwrap_or_else(|| json!({ "type": "doc", "content": [{ "type": "paragraph" }] }));
        let wc = obj
            .get("wordCount")
            .and_then(|v| v.as_i64())
            .filter(|w| *w >= 0)
            .unwrap_or_else(|| count_words(&plain_text));
        let updated_at = obj
            .get("updatedAt")
            .or_else(|| obj.get("updated_at"))
            .and_then(|v| v.as_str())
            .unwrap_or(&now)
            .to_string();
        let last_edited_at = obj
            .get("lastEditedAt")
            .or_else(|| obj.get("last_edited_at"))
            .and_then(|v| v.as_str())
            .unwrap_or(&updated_at)
            .to_string();

        let content_json = serde_json::to_string(&content_obj).unwrap_or_else(|_| "{}".to_string());
        let plain_text_val = compress_str_to_sqlite_val(&plain_text);
        let content_val = compress_str_to_sqlite_val(&content_json);
        stmt.execute(params![
            num_val,
            surah_name,
            plain_text_val,
            content_val,
            wc,
            updated_at,
            last_edited_at
        ])?;
        saved += 1;
    }
    Ok(saved)
}
