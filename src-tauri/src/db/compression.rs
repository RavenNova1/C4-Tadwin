use crate::db::connection::ALJAMI_DB_FILENAME;
use crate::error::ApiResult;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params, Connection, Row};
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::OnceLock;

pub const ZSTD_BLOB_MAGIC: &[u8] = b"AJZS1\0";
pub const ZSTD_DICT_BLOB_MAGIC: &[u8] = b"AJZD2\0";
const ZSTD_LEVEL: i32 = 11;
const MIN_COMPRESS_BYTES: usize = 128;
const MAX_DECOMPRESS_BYTES: usize = 64 * 1024 * 1024;

const TIPTAP_DICT_BYTES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/tiptap_dict.bin"));

static ENCODER_DICT: OnceLock<zstd::dict::EncoderDictionary<'static>> = OnceLock::new();
static DECODER_DICT: OnceLock<zstd::dict::DecoderDictionary<'static>> = OnceLock::new();

/// Scoped Zstd-11 compressor reused across all columns of a single save, then immediately dropped
/// so zero working-memory buffers remain pinned between saves.
#[derive(Default)]
pub struct SaveCompressor {
    plain: Option<zstd::bulk::Compressor<'static>>,
    dict: Option<zstd::bulk::Compressor<'static>>,
}

impl SaveCompressor {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn compress_str(&mut self, raw: &str) -> SqlValue {
        if raw.len() < MIN_COMPRESS_BYTES {
            return SqlValue::Text(raw.to_string());
        }
        if let Some((blob, _)) = compress_bytes_best(raw.as_bytes(), &mut self.plain, &mut self.dict) {
            return blob;
        }
        SqlValue::Text(raw.to_string())
    }
}

fn encoder_dict() -> &'static zstd::dict::EncoderDictionary<'static> {
    ENCODER_DICT.get_or_init(|| zstd::dict::EncoderDictionary::copy(TIPTAP_DICT_BYTES, ZSTD_LEVEL))
}

fn decoder_dict() -> &'static zstd::dict::DecoderDictionary<'static> {
    DECODER_DICT.get_or_init(|| zstd::dict::DecoderDictionary::copy(TIPTAP_DICT_BYTES))
}

fn wrap_magic(magic: &[u8], payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(magic.len() + payload.len());
    out.extend_from_slice(magic);
    out.extend_from_slice(payload);
    out
}

fn is_zstd_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(ZSTD_DICT_BLOB_MAGIC) || bytes.starts_with(ZSTD_BLOB_MAGIC)
}

fn decode_blob_bytes(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.starts_with(ZSTD_DICT_BLOB_MAGIC) {
        if TIPTAP_DICT_BYTES.is_empty() {
            return None;
        }
        let payload = &bytes[ZSTD_DICT_BLOB_MAGIC.len()..];
        if let Ok(Some(sz)) = zstd::zstd_safe::get_frame_content_size(payload) {
            if (sz as usize) <= MAX_DECOMPRESS_BYTES {
                if let Ok(mut dec) = zstd::bulk::Decompressor::with_prepared_dictionary(decoder_dict()) {
                    if let Ok(out) = dec.decompress(payload, sz as usize) {
                        return Some(out);
                    }
                }
            }
        }
        let mut dec = zstd::stream::Decoder::with_prepared_dictionary(payload, decoder_dict()).ok()?;
        let mut out = Vec::new();
        dec.read_to_end(&mut out).ok()?;
        return Some(out);
    }
    if bytes.starts_with(ZSTD_BLOB_MAGIC) {
        let payload = &bytes[ZSTD_BLOB_MAGIC.len()..];
        if let Ok(Some(sz)) = zstd::zstd_safe::get_frame_content_size(payload) {
            if (sz as usize) <= MAX_DECOMPRESS_BYTES {
                if let Ok(out) = zstd::bulk::decompress(payload, sz as usize) {
                    return Some(out);
                }
            }
        }
        return zstd::stream::decode_all(payload).ok();
    }
    None
}

fn compress_bytes_best(
    bytes: &[u8],
    plain_comp: &mut Option<zstd::bulk::Compressor<'static>>,
    dict_comp: &mut Option<zstd::bulk::Compressor<'static>>,
) -> Option<(SqlValue, usize)> {
    if bytes.len() < MIN_COMPRESS_BYTES {
        return None;
    }

    if plain_comp.is_none() {
        *plain_comp = zstd::bulk::Compressor::new(ZSTD_LEVEL).ok();
    }
    let plain_candidate = plain_comp
        .as_mut()
        .and_then(|c| c.compress(bytes).ok())
        .or_else(|| zstd::bulk::compress(bytes, ZSTD_LEVEL).ok())
        .map(|c| wrap_magic(ZSTD_BLOB_MAGIC, &c));

    let dict_candidate = if !TIPTAP_DICT_BYTES.is_empty() {
        if dict_comp.is_none() {
            *dict_comp = zstd::bulk::Compressor::with_prepared_dictionary(encoder_dict()).ok();
        }
        dict_comp
            .as_mut()
            .and_then(|c| c.compress(bytes).ok())
            .map(|c| wrap_magic(ZSTD_DICT_BLOB_MAGIC, &c))
    } else {
        None
    };

    let best = match (plain_candidate, dict_candidate) {
        (Some(p), Some(d)) => {
            if d.len() < p.len() {
                d
            } else {
                p
            }
        }
        (Some(p), None) => p,
        (None, Some(d)) => d,
        (None, None) => return None,
    };

    if best.len() < bytes.len() {
        let out_len = best.len();
        Some((SqlValue::Blob(best), out_len))
    } else {
        None
    }
}

/// Compresses UTF-8 strings >= 128 bytes using Zstd-11 (picking plain `AJZS1\0` or
/// TipTap-dictionary `AJZD2\0`, whichever is smallest) only when strictly smaller than raw text.
pub fn compress_str_to_sqlite_val(raw: &str) -> SqlValue {
    let mut sc = SaveCompressor::new();
    sc.compress_str(raw)
}

/// Compresses UTF-8 strings >= 128 bytes at an explicit Zstd level (clamped to 1..=19),
/// using `AJZS1\0` only when strictly smaller than raw text. Ideal for vector/structured KV blobs.
pub fn compress_str_to_sqlite_val_level(raw: &str, level: i32) -> SqlValue {
    let bytes = raw.as_bytes();
    if bytes.len() < MIN_COMPRESS_BYTES {
        return SqlValue::Text(raw.to_string());
    }
    let clamped = level.clamp(1, 19);
    if clamped == ZSTD_LEVEL {
        return compress_str_to_sqlite_val(raw);
    }
    if let Ok(comp) = zstd::bulk::compress(bytes, clamped) {
        let wrapped = wrap_magic(ZSTD_BLOB_MAGIC, &comp);
        if wrapped.len() < bytes.len() {
            return SqlValue::Blob(wrapped);
        }
    }
    SqlValue::Text(raw.to_string())
}

/// Transparently decodes legacy UTF-8 `TEXT` or Zstd-compressed `BLOB` (`AJZS1\0` / `AJZD2\0`).
/// Returns `None` if decompression fails on a corrupt payload instead of leaking binary bytes.
pub fn decode_sqlite_text_ref(val: ValueRef<'_>) -> Option<String> {
    match val {
        ValueRef::Null => None,
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => {
            if is_zstd_magic(bytes) {
                return decode_blob_bytes(bytes).map(|d| String::from_utf8_lossy(&d).into_owned());
            }
            Some(String::from_utf8_lossy(bytes).into_owned())
        }
        ValueRef::Integer(i) => Some(i.to_string()),
        ValueRef::Real(f) => Some(f.to_string()),
    }
}

pub fn decode_col(row: &Row<'_>, idx: usize) -> rusqlite::Result<Option<String>> {
    let val = row.get_ref(idx)?;
    if let ValueRef::Blob(bytes) = val {
        if is_zstd_magic(bytes) {
            return decode_sqlite_text_ref(val).map(Some).ok_or_else(|| {
                rusqlite::Error::FromSqlConversionFailure(
                    idx,
                    rusqlite::types::Type::Blob,
                    Box::new(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "Corrupt Zstd payload",
                    )),
                )
            });
        }
    }
    Ok(decode_sqlite_text_ref(val))
}

fn measure_value_ref(val: ValueRef<'_>) -> (usize, usize, bool) {
    match val {
        ValueRef::Null => (0, 0, false),
        ValueRef::Text(bytes) => (bytes.len(), bytes.len(), false),
        ValueRef::Blob(bytes) => {
            if is_zstd_magic(bytes) {
                let decoded_len = decode_blob_bytes(bytes)
                    .map(|v| v.len())
                    .unwrap_or(bytes.len());
                (decoded_len, bytes.len(), true)
            } else {
                (bytes.len(), bytes.len(), false)
            }
        }
        _ => (0, 0, false),
    }
}

fn recompress_cell_if_smaller(
    plain_comp: &mut Option<zstd::bulk::Compressor<'static>>,
    dict_comp: &mut Option<zstd::bulk::Compressor<'static>>,
    val_ref: ValueRef<'_>,
) -> Option<(SqlValue, usize)> {
    match val_ref {
        ValueRef::Text(bytes) => {
            let (val, new_len) = compress_bytes_best(bytes, plain_comp, dict_comp)?;
            Some((val, bytes.len().saturating_sub(new_len)))
        }
        ValueRef::Blob(bytes) if bytes.starts_with(ZSTD_BLOB_MAGIC) => {
            let raw = decode_blob_bytes(bytes)?;
            let (val, new_len) = compress_bytes_best(&raw, plain_comp, dict_comp)?;
            if new_len < bytes.len() {
                Some((val, bytes.len().saturating_sub(new_len)))
            } else {
                None
            }
        }
        _ => None,
    }
}

/// Compresses remaining uncompressed text/JSON payloads >= 128 bytes (including `masail.plain_text`)
/// and upgrades legacy `AJZS1\0` blobs to Zstd-11 / `AJZD2\0` when strictly smaller.
pub fn compress_existing_rows_in_db(db: &mut Connection, run_vacuum: bool) -> ApiResult<(usize, usize)> {
    let mut rows_compressed = 0usize;
    let mut bytes_saved = 0usize;

    let mut plain_comp: Option<zstd::bulk::Compressor<'static>> = None;
    let mut dict_comp: Option<zstd::bulk::Compressor<'static>> = None;

    {
        let tx = db.transaction()?;

        // 1. Masail (content_json, extra_json, plain_text, summary_json, tags_json)
        let masail_updates: Vec<(
            String,
            Option<SqlValue>,
            Option<SqlValue>,
            Option<SqlValue>,
            Option<SqlValue>,
            Option<SqlValue>,
            usize,
        )> = {
            let mut stmt = tx.prepare(
                "SELECT id, content_json, extra_json, plain_text, summary_json, tags_json FROM masail",
            )?;
            let rows = stmt.query_map([], |r| {
                let id: String = r.get(0)?;
                let mut saved = 0usize;
                let new_c = recompress_cell_if_smaller(&mut plain_comp, &mut dict_comp, r.get_ref(1)?)
                    .map(|(v, s)| {
                        saved += s;
                        v
                    });
                let new_e = recompress_cell_if_smaller(&mut plain_comp, &mut dict_comp, r.get_ref(2)?)
                    .map(|(v, s)| {
                        saved += s;
                        v
                    });
                let new_p = recompress_cell_if_smaller(&mut plain_comp, &mut dict_comp, r.get_ref(3)?)
                    .map(|(v, s)| {
                        saved += s;
                        v
                    });
                let new_s = recompress_cell_if_smaller(&mut plain_comp, &mut dict_comp, r.get_ref(4)?)
                    .map(|(v, s)| {
                        saved += s;
                        v
                    });
                let new_t = recompress_cell_if_smaller(&mut plain_comp, &mut dict_comp, r.get_ref(5)?)
                    .map(|(v, s)| {
                        saved += s;
                        v
                    });
                Ok((id, new_c, new_e, new_p, new_s, new_t, saved))
            })?;
            rows.filter_map(|r| r.ok())
                .filter(|(_, nc, ne, np, ns, nt, _)| {
                    nc.is_some() || ne.is_some() || np.is_some() || ns.is_some() || nt.is_some()
                })
                .collect()
        };

        for (id, new_c, new_e, new_p, new_s, new_t, saved) in masail_updates {
            if let Some(c_val) = new_c {
                tx.execute("UPDATE masail SET content_json = ?1 WHERE id = ?2", params![c_val, id])?;
            }
            if let Some(e_val) = new_e {
                tx.execute("UPDATE masail SET extra_json = ?1 WHERE id = ?2", params![e_val, id])?;
            }
            if let Some(p_val) = new_p {
                tx.execute("UPDATE masail SET plain_text = ?1 WHERE id = ?2", params![p_val, id])?;
            }
            if let Some(s_val) = new_s {
                tx.execute("UPDATE masail SET summary_json = ?1 WHERE id = ?2", params![s_val, id])?;
            }
            if let Some(t_val) = new_t {
                tx.execute("UPDATE masail SET tags_json = ?1 WHERE id = ?2", params![t_val, id])?;
            }
            rows_compressed += 1;
            bytes_saved = bytes_saved.saturating_add(saved);
        }

        // 2. Single-column compressed tables
        let single_cols: &[(&str, &str, &str, Option<&str>)] = &[
            ("snapshots", "backup_filename", "payload_json", None),
            ("quran_tadabbur", "surah_number", "plain_text", None),
            ("quran_tadabbur", "surah_number", "content_json", None),
            ("vibevault_file_versions", "id", "content", None),
            ("vibevault_file_versions", "id", "note", None),
            ("vibevault_snippets", "id", "code", None),
            ("vibevault_snippets", "id", "note", None),
            ("vibevault_snippets", "id", "tags_json", None),
            ("kv_store", "key", "value_json", Some("key NOT LIKE 'meta\\_%' ESCAPE '\\'")),
        ];

        for &(table, pk_col, val_col, where_clause) in single_cols {
            let select_sql = match where_clause {
                Some(w) => format!("SELECT {pk_col}, {val_col} FROM {table} WHERE {w}"),
                None => format!("SELECT {pk_col}, {val_col} FROM {table}"),
            };
            let updates: Vec<(SqlValue, SqlValue, usize)> = {
                let mut stmt = tx.prepare(&select_sql)?;
                let rows = stmt.query_map([], |r| {
                    let pk: SqlValue = r.get(0)?;
                    Ok(
                        recompress_cell_if_smaller(&mut plain_comp, &mut dict_comp, r.get_ref(1)?)
                            .map(|(v, s)| (pk, v, s)),
                    )
                })?;
                rows.filter_map(|r| r.ok().flatten()).collect()
            };
            if !updates.is_empty() {
                let update_sql = format!("UPDATE {table} SET {val_col} = ?1 WHERE {pk_col} = ?2");
                for (pk, val, saved) in updates {
                    tx.execute(&update_sql, params![val, pk])?;
                    rows_compressed += 1;
                    bytes_saved = bytes_saved.saturating_add(saved);
                }
            }
        }

        tx.commit()?;
    }

    let _ = db.execute("INSERT INTO masail_fts(masail_fts) VALUES('optimize')", []);
    let _ = db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    if run_vacuum {
        let auto_vac: i64 = db
            .query_row("PRAGMA auto_vacuum", [], |r| r.get(0))
            .unwrap_or(0);
        if auto_vac != 2 {
            let _ = db.execute_batch("PRAGMA auto_vacuum = INCREMENTAL;");
        }
        // Migrate legacy misc_data.drawings into split Zstd-15 misc_drawings if needed
        if let Ok(Some(mut misc_val)) = crate::db::connection::get_kv_in_db(db, "misc_data") {
            if let Some(draw_val) = misc_val.as_object_mut().and_then(|o| o.remove("drawings")) {
                if crate::db::connection::set_kv_in_db(db, "misc_drawings", &draw_val).is_ok()
                    && crate::db::connection::set_kv_in_db(db, "misc_data", &misc_val).is_ok()
                {
                    rows_compressed += 1;
                }
            }
        }
        // Upgrade high-value structured KV blobs (misc_data, misc_drawings, tilawa_data) to Zstd-15 if smaller
        for kv_key in ["misc_data", "misc_drawings", "tilawa_data"] {
            if let Ok((cur_len, raw_str)) = db.query_row(
                "SELECT length(value_json), value_json FROM kv_store WHERE key = ?1",
                params![kv_key],
                |r| {
                    let stored_len: usize = r.get::<_, i64>(0).unwrap_or(0).max(0) as usize;
                    let text = decode_sqlite_text_ref(r.get_ref(1)?).unwrap_or_default();
                    Ok((stored_len, text))
                },
            ) {
                if !raw_str.is_empty() {
                    if let SqlValue::Blob(new_blob) = compress_str_to_sqlite_val_level(&raw_str, 15) {
                        if new_blob.len() < cur_len {
                            let saved = cur_len.saturating_sub(new_blob.len());
                            if db
                                .execute(
                                    "UPDATE kv_store SET value_json = ?1 WHERE key = ?2",
                                    params![SqlValue::Blob(new_blob), kv_key],
                                )
                                .is_ok()
                            {
                                rows_compressed += 1;
                                bytes_saved = bytes_saved.saturating_add(saved);
                            }
                        }
                    }
                }
            }
        }
        let _ = db.execute_batch("VACUUM; PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);");
    }

    Ok((rows_compressed, bytes_saved))
}

pub fn get_db_compression_stats(db: &Connection, vault_path: &Path) -> ApiResult<Value> {
    let _ = db.execute_batch("PRAGMA wal_checkpoint(PASSIVE);");
    let db_path = vault_path.join(ALJAMI_DB_FILENAME);
    let wal_path = vault_path.join("aljami.db-wal");
    let db_size_bytes = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
    let wal_size_bytes = fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    let page_size: u64 = db
        .query_row("PRAGMA page_size", [], |r| r.get(0))
        .unwrap_or(4096);
    let page_count: u64 = db
        .query_row("PRAGMA page_count", [], |r| r.get(0))
        .unwrap_or(0);
    let freelist_count: u64 = db
        .query_row("PRAGMA freelist_count", [], |r| r.get(0))
        .unwrap_or(0);
    let freelist_bytes = page_size.saturating_mul(freelist_count);
    let active_data_bytes = page_size.saturating_mul(page_count.saturating_sub(freelist_count));

    let mut total_blobs = 0usize;
    let mut compressed_blobs = 0usize;
    let mut raw_bytes = 0usize;
    let mut stored_bytes = 0usize;

    let mut record = |(raw, stored, is_comp): (usize, usize, bool)| {
        if raw > 0 {
            total_blobs += 1;
            if is_comp {
                compressed_blobs += 1;
            }
            raw_bytes += raw;
            stored_bytes += stored;
        }
    };

    if let Ok(mut stmt) = db.prepare(
        "SELECT content_json, extra_json, plain_text, summary_json, tags_json FROM masail",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok([
                measure_value_ref(r.get_ref(0)?),
                measure_value_ref(r.get_ref(1)?),
                measure_value_ref(r.get_ref(2)?),
                measure_value_ref(r.get_ref(3)?),
                measure_value_ref(r.get_ref(4)?),
            ])
        }) {
            for cols in rows.flatten() {
                for m in cols {
                    record(m);
                }
            }
        }
    }

    for sql in [
        "SELECT payload_json FROM snapshots",
        "SELECT plain_text FROM quran_tadabbur",
        "SELECT content_json FROM quran_tadabbur",
        "SELECT content FROM vibevault_file_versions",
        "SELECT note FROM vibevault_file_versions",
        "SELECT code FROM vibevault_snippets",
        "SELECT note FROM vibevault_snippets",
        "SELECT tags_json FROM vibevault_snippets",
        "SELECT value_json FROM kv_store WHERE key NOT LIKE 'meta\\_%' ESCAPE '\\'",
    ] {
        if let Ok(mut stmt) = db.prepare(sql) {
            if let Ok(rows) = stmt.query_map([], |r| Ok(measure_value_ref(r.get_ref(0)?))) {
                for m in rows.flatten() {
                    record(m);
                }
            }
        }
    }

    let saved_bytes = raw_bytes.saturating_sub(stored_bytes);
    let saved_percent = if raw_bytes > 0 {
        ((saved_bytes as f64 / raw_bytes as f64) * 100.0).round() as u64
    } else {
        0
    };

    Ok(json!({
        "success": true,
        "algorithm": "zstd-dict",
        "dbSizeBytes": db_size_bytes,
        "walSizeBytes": wal_size_bytes,
        "activeDataBytes": active_data_bytes,
        "freelistBytes": freelist_bytes,
        "totalBlobs": total_blobs,
        "compressedBlobs": compressed_blobs,
        "rawJsonBytes": raw_bytes,
        "storedJsonBytes": stored_bytes,
        "savedBytes": saved_bytes,
        "savedPercent": saved_percent,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::types::Value as SqlValue;

    #[test]
    fn codec_roundtrips_ajzd2_dict_and_legacy_ajzs1_losslessly() {
        let tiptap_sample = json!({
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": { "level": 2, "dir": "rtl", "textAlign": "right" },
                    "content": [{ "type": "text", "text": "تحقيق مسألة المسح على الخفين عند الفقهاء" }]
                },
                {
                    "type": "scholarlyQuote",
                    "attrs": { "author": "الإمام النووي في المجموع", "source": "المجموع شرح المهذب", "page": "42" },
                    "content": [{ "type": "paragraph", "attrs": { "dir": "rtl" }, "content": [{ "type": "text", "marks": [{ "type": "bold" }], "text": "القول الراجح عند المحققين في المسألة." }] }]
                },
                {
                    "type": "toggle",
                    "attrs": { "toggleOpen": true },
                    "content": [
                        { "type": "toggleTitle", "content": [{ "type": "text", "text": "الأدلة ومناقشة المخالفين" }] },
                        { "type": "toggleBody", "content": [{ "type": "callout", "attrs": { "variant": "info" }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "انظر المصادر المعتمدة." }] }] }] }
                    ]
                }
            ]
        })
        .to_string();

        let encoded = compress_str_to_sqlite_val(&tiptap_sample);
        match &encoded {
            SqlValue::Blob(bytes) => {
                assert!(
                    bytes.len() < tiptap_sample.len(),
                    "compressed blob should be strictly smaller than raw JSON"
                );
                assert!(is_zstd_magic(bytes));
                let decoded = decode_sqlite_text_ref(ValueRef::Blob(bytes)).unwrap();
                assert_eq!(decoded, tiptap_sample);
            }
            _ => panic!("expected compressed Blob for TipTap JSON"),
        }

        // Legacy AJZS1 blob remains decodable
        let legacy_comp = zstd::bulk::compress(tiptap_sample.as_bytes(), 3).unwrap();
        let legacy_blob = wrap_magic(ZSTD_BLOB_MAGIC, &legacy_comp);
        let legacy_decoded = decode_sqlite_text_ref(ValueRef::Blob(&legacy_blob)).unwrap();
        assert_eq!(legacy_decoded, tiptap_sample);

        // Explicit Zstd level 15 compresses structured drawing vectors strictly smaller & roundtrips cleanly
        let vector_sample = r#"{"id":"b1","elements":[{"id":"e1","type":"pen","color":"\#1c1917","strokeWidth":3,"dp":[100,100,2,1,3,2,2,1,1,2,3,1,2,2,3,1,2,2,4,1,2,2,3,2,2,1,1,2,3,1,2,2]}]}"#.repeat(3);
        let vec_blob = compress_str_to_sqlite_val_level(&vector_sample, 15);
        match &vec_blob {
            SqlValue::Blob(bytes) => {
                assert!(bytes.len() < vector_sample.len());
                let decoded = decode_sqlite_text_ref(ValueRef::Blob(bytes)).unwrap();
                assert_eq!(decoded, vector_sample);
            }
            _ => panic!("expected level-15 compressed Blob for drawing vectors"),
        }
    }

    #[test]
    fn compress_existing_rows_migrates_plain_text_and_quran_losslessly() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::connection::initialize_schema(&conn).unwrap();

        let arabic_plain =
            "تدبر سورة الفاتحة وما فيها من معاني الهداية والرحمة والصراط المستقيم عند أهل التفسير."
                .repeat(3);
        let legacy_masala_plain =
            "مسألة فقهية مخزنة كنص صريح قبل الترحيل وتتضمن تحقيق الأقوال والترجيح بين المذاهب."
                .repeat(3);
        let raw_content = json!({
            "type": "doc",
            "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": legacy_masala_plain }] }]
        })
        .to_string();

        conn.execute(
            "INSERT INTO masail (id, title, plain_text, content_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
            params!["m_legacy", "مسألة قديمة", legacy_masala_plain, raw_content],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO quran_tadabbur (surah_number, surah_name, plain_text, content_json, word_count, updated_at, last_edited_at)
             VALUES (1, 'الفاتحة', ?1, ?2, 42, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
            params![arabic_plain, raw_content],
        )
        .unwrap();

        let (rows_comp, bytes_saved) = compress_existing_rows_in_db(&mut conn, false).unwrap();
        assert!(rows_comp >= 2);
        assert!(bytes_saved > 0);

        let m_type: String = conn
            .query_row(
                "SELECT typeof(plain_text) FROM masail WHERE id = 'm_legacy'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let q_type: String = conn
            .query_row(
                "SELECT typeof(plain_text) FROM quran_tadabbur WHERE surah_number = 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(m_type, "blob");
        assert_eq!(q_type, "blob");

        let loaded_m = crate::db::masail::get_masala_in_db(&conn, "m_legacy")
            .unwrap()
            .unwrap();
        assert_eq!(loaded_m["plainText"], legacy_masala_plain);

        let loaded_q = crate::db::quran::get_tadabbur_in_db(&conn, 1)
            .unwrap()
            .unwrap();
        assert_eq!(loaded_q["plainText"], arabic_plain);

        // Save, list, export, and re-import compressed quran_tadabbur rows cleanly
        let long_s2 = "فوائد سورة البقرة وآيات الأحكام والأمثال والقصص القرآني العظيم.".repeat(3);
        let saved = crate::db::quran::save_tadabbur_in_db(
            &conn,
            2,
            Some("البقرة"),
            Some(&json!({
                "type": "doc",
                "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": long_s2 }] }]
            })),
            Some(&long_s2),
        )
        .unwrap();
        assert_eq!(saved["plainText"], long_s2);
        let q2_type: String = conn
            .query_row(
                "SELECT typeof(plain_text) FROM quran_tadabbur WHERE surah_number = 2",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(q2_type, "blob");

        let summaries = crate::db::quran::list_summaries_in_db(&conn).unwrap();
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[1]["hasNotes"], true);

        let exported = crate::db::quran::export_all_in_db(&conn).unwrap();
        assert_eq!(exported.len(), 2);
        assert_eq!(exported[1]["plainText"], long_s2);

        let imported = crate::db::quran::import_in_open_db(&conn, Some(&exported), true).unwrap();
        assert_eq!(imported, 2);
        assert_eq!(
            crate::db::quran::get_tadabbur_in_db(&conn, 2)
                .unwrap()
                .unwrap()["plainText"],
            long_s2
        );
    }

    #[test]
    fn compresses_summary_json_tags_and_vibevault_notes_losslessly() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::connection::initialize_schema(&conn).unwrap();

        let long_text = "تحرير محل النزاع في مسألة المسح على الخفين وضوابط أهل العلم فيها.".repeat(3);
        let masala = json!({
            "id": "m_comp_test",
            "title": "مسألة المسح على الخفين",
            "plainText": long_text,
            "tags": ["الفقه", "الطهارة", "المسح على الخفين", "تحرير النزاع"],
            "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": long_text }] }] },
            "updatedAt": "2026-12-15T10:00:00Z"
        });
        crate::db::masail::upsert_masala_in_open_db(&conn, &masala).unwrap();

        let summary_type: String = conn
            .query_row("SELECT typeof(summary_json) FROM masail WHERE id = 'm_comp_test'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(summary_type, "blob");

        let summaries = crate::db::masail::list_masail_in_db(&conn, true).unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0]["id"], "m_comp_test");

        let snippet_note = "ملاحظة تفصيلية طويلة حول استخدام هذه الشيفرة في مشاريع البحث العلمي والتوثيق.".repeat(3);
        let saved_snip = crate::db::vibevault::save_snippet(
            &conn,
            &json!({
                "title": "Test snippet",
                "language": "rust",
                "code": "fn main() { println!(\"hello world\"); }".repeat(5),
                "tags": ["rust", "compression", "testing", "benchmarking", "zstd-dict"],
                "note": snippet_note
            }),
        )
        .unwrap();
        assert_eq!(saved_snip["note"], snippet_note);

        let (_rows, _saved) = compress_existing_rows_in_db(&mut conn, false).unwrap();
        let note_type: String = conn
            .query_row("SELECT typeof(note) FROM vibevault_snippets WHERE id = ?1", params![saved_snip["id"].as_str().unwrap()], |r| r.get(0))
            .unwrap();
        assert_eq!(note_type, "blob");
    }
}
