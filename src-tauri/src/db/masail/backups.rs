use super::crud_fts::{compute_word_count, get_masala_in_db, upsert_masala_in_open_db};
use crate::db::compression::{compress_str_to_sqlite_val, decode_col};
use crate::db::snapshot_delta::{
    apply_snapshot_delta, compute_snapshot_content_hash, encode_snapshot_delta, is_delta_payload,
};
use crate::error::{ApiResult, AppError};
use crate::state::{hex_encode_lower, now_iso, random_bytes, utc_ymd_hms_ms_now};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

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
    let tx = db.unchecked_transaction()?;
    let children: Vec<String> = {
        let mut stmt = tx.prepare(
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
            if let Some(full_val) = decode_snapshot_row_value(&tx, masala_id, child_fname, 0)? {
                rebuilt_children.push((child_fname.clone(), full_val));
            }
        }
        if let Some((new_base_fname, new_base_doc)) = rebuilt_children.first() {
            let new_base_str =
                serde_json::to_string(new_base_doc).unwrap_or_else(|_| "{}".to_string());
            let new_base_val = compress_str_to_sqlite_val(&new_base_str);
            let stored = sqlite_val_byte_len(&new_base_val);
            tx.execute(
                "UPDATE snapshots SET base_filename = NULL, stored_size = ?1, payload_json = ?2 WHERE backup_filename = ?3 AND masala_id = ?4",
                params![stored, new_base_val, new_base_fname, masala_id],
            )?;

            for (child_fname, child_doc) in rebuilt_children.iter().skip(1) {
                if let Some(delta_val) = encode_snapshot_delta(new_base_doc, child_doc, new_base_fname) {
                    let delta_str = serde_json::to_string(&delta_val).unwrap_or_else(|_| "{}".to_string());
                    let delta_compressed = compress_str_to_sqlite_val(&delta_str);
                    let d_stored = sqlite_val_byte_len(&delta_compressed);
                    tx.execute(
                        "UPDATE snapshots SET base_filename = ?1, stored_size = ?2, payload_json = ?3 WHERE backup_filename = ?4 AND masala_id = ?5",
                        params![new_base_fname, d_stored, delta_compressed, child_fname, masala_id],
                    )?;
                } else {
                    let full_str = serde_json::to_string(child_doc).unwrap_or_else(|_| "{}".to_string());
                    let full_compressed = compress_str_to_sqlite_val(&full_str);
                    let f_stored = sqlite_val_byte_len(&full_compressed);
                    tx.execute(
                        "UPDATE snapshots SET base_filename = NULL, stored_size = ?1, payload_json = ?2 WHERE backup_filename = ?3 AND masala_id = ?4",
                        params![f_stored, full_compressed, child_fname, masala_id],
                    )?;
                }
            }
        }
    }

    tx.execute(
        "DELETE FROM snapshots WHERE backup_filename = ?1 AND masala_id = ?2",
        params![target_fname, masala_id],
    )?;
    tx.commit()?;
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

