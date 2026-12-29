use crate::db::connection::{get_kv_in_db, merge_settings_in_db, set_kv_in_db};
use crate::db::hadith_codec::{
    narrator_tier_label_ar, normalize_hadith_arabic_for_fts, strip_bracketed_markers,
    tokenize_fts_words, unpack_chapters_blob, zstd_decompress_block, NarratorRecord,
};
use crate::db::hadith_names::{lookup_known_shuhrah, resolve_narrator_shuhrah};
use crate::db::hadith_v3::{
    decode_chain_from_bucket_v3, decode_hadith_from_bucket_v3, execute_cii_bm25_query,
    lookup_term_postings_in_bucket, unpack_chain_vocab, unpack_cii_meta, unpack_hadith_meta_blob,
    unpack_narrator_bucket_v3, unpack_narrator_fts_blob, unpack_narrator_hadiths_blob,
    unpack_narrator_meta_blob, BookRangeMeta, CiiMeta, CiiTermPostingSource, HadithGlobalMeta,
    VocalDict, HADITH_V3_BUCKET_SIZE, HADITH_V3_SCHEMA_VERSION, NARRATOR_V3_BUCKET_SIZE,
};
use crate::error::{ApiResult, AppError};
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub const HADITH_DB_FILENAME: &str = "hadith.db";
const MAX_DECODED_BYTES: usize = 32 * 1024 * 1024;
const BUCKET_CACHE_CAP: usize = 24;
const CII_BUCKET_CACHE_CAP: usize = 32;

struct BucketCache<T> {
    cap: usize,
    entries: HashMap<i64, Arc<Vec<T>>>,
    order: VecDeque<i64>,
}

impl<T> BucketCache<T> {
    fn new(cap: usize) -> Self {
        let cap = cap.max(1);
        Self {
            cap,
            entries: HashMap::with_capacity(cap),
            order: VecDeque::with_capacity(cap),
        }
    }

    fn get(&mut self, key: i64) -> Option<Arc<Vec<T>>> {
        let val = self.entries.get(&key)?.clone();
        if let Some(pos) = self.order.iter().position(|&k| k == key) {
            self.order.remove(pos);
            self.order.push_back(key);
        }
        Some(val)
    }

    fn insert(&mut self, key: i64, value: Arc<Vec<T>>) {
        if self.entries.contains_key(&key) {
            if let Some(pos) = self.order.iter().position(|&k| k == key) {
                self.order.remove(pos);
            }
            self.order.push_back(key);
            self.entries.insert(key, value);
            return;
        }
        if self.entries.len() >= self.cap {
            if let Some(oldest) = self.order.pop_front() {
                self.entries.remove(&oldest);
            }
        }
        self.order.push_back(key);
        self.entries.insert(key, value);
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }
}

fn read_meta_zstd(conn: &Connection, key: &str) -> ApiResult<Vec<u8>> {
    let blob: Vec<u8> = conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
        .map_err(|e| AppError::internal(format!("Missing meta key {key}: {e}")))?;
    zstd_decompress_block(&blob, MAX_DECODED_BYTES)
}

pub struct HadithDbSession {
    pub path: PathBuf,
    conn: Connection,
    books: Vec<BookRangeMeta>,
    books_by_id: HashMap<i64, BookRangeMeta>,
    chapters: Vec<String>,
    hmeta: HadithGlobalMeta,
    takhreej_groups: HashMap<u32, Vec<u32>>,
    chain_vocab: Vec<u32>,
    narrator_meta: Vec<(u32, u8, Option<f64>, Option<f64>)>,
    narrator_idx_by_id: HashMap<u32, usize>,
    cii_meta: CiiMeta,
    vdict_cache: Mutex<Option<Arc<VocalDict>>>,
    narrator_fts_cache: Mutex<Option<Arc<Vec<String>>>>,
    narrator_hadiths_cache: Mutex<Option<Arc<HashMap<u32, Vec<u32>>>>>,
    hadith_bucket_cache: Mutex<BucketCache<u8>>,
    chain_bucket_cache: Mutex<BucketCache<u8>>,
    narrator_bucket_cache: Mutex<BucketCache<NarratorRecord>>,
    cii_bucket_cache: Mutex<BucketCache<u8>>,
}

impl HadithDbSession {
    fn open(path: &Path) -> ApiResult<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(path, flags)
            .map_err(|e| AppError::internal(format!("تعذر فتح قاعدة الحديث: {e}")))?;

        let _ = conn.execute_batch(
            "PRAGMA mmap_size = 67108864; PRAGMA cache_size = -4000; PRAGMA temp_store = MEMORY;",
        );

        let version_bytes: Vec<u8> = conn
            .query_row("SELECT value FROM meta WHERE key = 'schema_version'", [], |r| r.get(0))
            .map_err(|_| AppError::bad_request("الملف المحدد ليس قاعدة بيانات حديث صالحة (hadith.db)"))?;
        if version_bytes != HADITH_V3_SCHEMA_VERSION.as_bytes() {
            return Err(AppError::bad_request("إصدار قاعدة بيانات الحديث غير متوافق"));
        }

        let books_raw = read_meta_zstd(&conn, "books_zstd")?;
        let books: Vec<BookRangeMeta> = serde_json::from_slice(&books_raw)
            .map_err(|e| AppError::internal(format!("Corrupt books_zstd JSON: {e}")))?;
        let mut books_by_id = HashMap::with_capacity(books.len());
        for b in &books {
            books_by_id.insert(b.id, b.clone());
        }

        let chapters = unpack_chapters_blob(&read_meta_zstd(&conn, "chapters_zstd")?)?;
        let hmeta = unpack_hadith_meta_blob(&read_meta_zstd(&conn, "hmeta_zstd")?)?;

        let mut takhreej_groups: HashMap<u32, Vec<u32>> = HashMap::new();
        for (doc_idx, &opt_gid) in hmeta.takhreej_group_ids.iter().enumerate() {
            if let Some(gid) = opt_gid {
                takhreej_groups.entry(gid).or_default().push(doc_idx as u32);
            }
        }

        let chain_vocab = unpack_chain_vocab(&read_meta_zstd(&conn, "chain_vocab_zstd")?)?;
        let narrator_meta = unpack_narrator_meta_blob(&read_meta_zstd(&conn, "narrator_meta_zstd")?)?;
        let mut narrator_idx_by_id = HashMap::with_capacity(narrator_meta.len());
        for (idx, &(nid, _, _, _)) in narrator_meta.iter().enumerate() {
            narrator_idx_by_id.insert(nid, idx);
        }

        let cii_meta = unpack_cii_meta(&read_meta_zstd(&conn, "cii_meta_zstd")?)?;

        Ok(Self {
            path: path.to_path_buf(),
            conn,
            books,
            books_by_id,
            chapters,
            hmeta,
            takhreej_groups,
            chain_vocab,
            narrator_meta,
            narrator_idx_by_id,
            cii_meta,
            vdict_cache: Mutex::new(None),
            narrator_fts_cache: Mutex::new(None),
            narrator_hadiths_cache: Mutex::new(None),
            hadith_bucket_cache: Mutex::new(BucketCache::new(BUCKET_CACHE_CAP)),
            chain_bucket_cache: Mutex::new(BucketCache::new(BUCKET_CACHE_CAP)),
            narrator_bucket_cache: Mutex::new(BucketCache::new(BUCKET_CACHE_CAP)),
            cii_bucket_cache: Mutex::new(BucketCache::new(CII_BUCKET_CACHE_CAP)),
        })
    }

    fn doc_idx_of_id(&self, hadith_id: u32) -> Option<u32> {
        self.hmeta.hadith_ids.binary_search(&hadith_id).ok().map(|i| i as u32)
    }

    fn book_for_doc(&self, doc_idx: u32) -> (i64, &str, &str) {
        let d = doc_idx as usize;
        for b in &self.books {
            if d >= b.start_doc && d < b.end_doc {
                return (b.id, &b.name, &b.short_name);
            }
        }
        (0, "غير محدد", "غير محدد")
    }

    fn chapter_title(&self, doc_idx: u32) -> &str {
        let cid = self.hmeta.chapter_ids.get(doc_idx as usize).copied().unwrap_or(0);
        if cid == 0 {
            ""
        } else {
            self.chapters
                .get((cid - 1) as usize)
                .map(String::as_str)
                .unwrap_or("")
        }
    }

    fn worst_tier_for_doc(&self, doc_idx: u32) -> (u8, &'static str) {
        let t = self.hmeta.worst_tiers.get(doc_idx as usize).copied().unwrap_or(15);
        (t, narrator_tier_label_ar(t))
    }

    fn get_vdict(&self) -> ApiResult<Arc<VocalDict>> {
        if let Ok(guard) = self.vdict_cache.lock() {
            if let Some(ref hit) = *guard {
                return Ok(hit.clone());
            }
        }
        let raw = read_meta_zstd(&self.conn, "vdict_zstd")?;
        let parsed = Arc::new(VocalDict::unpack(&raw)?);
        if let Ok(mut guard) = self.vdict_cache.lock() {
            *guard = Some(parsed.clone());
        }
        Ok(parsed)
    }

    fn get_narrator_fts(&self) -> ApiResult<Arc<Vec<String>>> {
        if let Ok(guard) = self.narrator_fts_cache.lock() {
            if let Some(ref hit) = *guard {
                return Ok(hit.clone());
            }
        }
        let raw = read_meta_zstd(&self.conn, "narrator_fts_zstd")?;
        let mut parsed = unpack_narrator_fts_blob(&raw)?;
        for (n_idx, (nid, _, _, _)) in self.narrator_meta.iter().enumerate() {
            if n_idx >= parsed.len() {
                break;
            }
            if let Some(known) = lookup_known_shuhrah(*nid) {
                let norm_ov = normalize_hadith_arabic_for_fts(known);
                if let Some(tab_pos) = parsed[n_idx].find('\t') {
                    let old_sh = parsed[n_idx][..tab_pos].to_string();
                    let rest = &parsed[n_idx][tab_pos..];
                    parsed[n_idx] = if old_sh.trim().is_empty() {
                        format!("{norm_ov}{rest}")
                    } else {
                        format!("{norm_ov}{rest}\t{old_sh}")
                    };
                } else {
                    let old = std::mem::take(&mut parsed[n_idx]);
                    parsed[n_idx] = format!("{norm_ov}\t{old}");
                }
            }
        }
        let parsed = Arc::new(parsed);
        if let Ok(mut guard) = self.narrator_fts_cache.lock() {
            *guard = Some(parsed.clone());
        }
        Ok(parsed)
    }

    fn get_narrator_hadiths(&self) -> ApiResult<Arc<HashMap<u32, Vec<u32>>>> {
        if let Ok(guard) = self.narrator_hadiths_cache.lock() {
            if let Some(ref hit) = *guard {
                return Ok(hit.clone());
            }
        }
        let raw = read_meta_zstd(&self.conn, "narrator_hadiths_zstd")?;
        let parsed = Arc::new(unpack_narrator_hadiths_blob(&raw)?);
        if let Ok(mut guard) = self.narrator_hadiths_cache.lock() {
            *guard = Some(parsed.clone());
        }
        Ok(parsed)
    }

    fn load_raw_bucket(
        &self,
        cache: &Mutex<BucketCache<u8>>,
        sql: &str,
        bucket_id: i64,
    ) -> ApiResult<Arc<Vec<u8>>> {
        if let Ok(mut guard) = cache.lock() {
            if let Some(hit) = guard.get(bucket_id) {
                return Ok(hit);
            }
        }
        let compressed: Vec<u8> = self
            .conn
            .query_row(sql, [bucket_id], |r| r.get(0))
            .map_err(|e| AppError::internal(format!("Missing bucket {bucket_id}: {e}")))?;
        let raw = Arc::new(zstd_decompress_block(&compressed, MAX_DECODED_BYTES)?);
        if let Ok(mut guard) = cache.lock() {
            guard.insert(bucket_id, raw.clone());
        }
        Ok(raw)
    }

    fn decode_hadith_doc(&self, doc_idx: u32) -> ApiResult<(String, String)> {
        let bucket_id = (doc_idx as usize / HADITH_V3_BUCKET_SIZE) as i64;
        let bucket_idx = (doc_idx as usize) % HADITH_V3_BUCKET_SIZE;
        let bucket_raw = self.load_raw_bucket(
            &self.hadith_bucket_cache,
            "SELECT data_zstd FROM hadith_buckets WHERE bucket_id = ?1",
            bucket_id,
        )?;
        let vdict = self.get_vdict()?;
        decode_hadith_from_bucket_v3(&bucket_raw, bucket_idx, &vdict)
    }

    fn decode_chains_doc(&self, doc_idx: u32) -> ApiResult<Vec<Vec<u32>>> {
        let bucket_id = (doc_idx as usize / HADITH_V3_BUCKET_SIZE) as i64;
        let bucket_idx = (doc_idx as usize) % HADITH_V3_BUCKET_SIZE;
        let bucket_raw = self.load_raw_bucket(
            &self.chain_bucket_cache,
            "SELECT data_zstd FROM chain_buckets WHERE bucket_id = ?1",
            bucket_id,
        )?;
        decode_chain_from_bucket_v3(&bucket_raw, bucket_idx, &self.chain_vocab)
    }

    fn decode_narrator_by_idx(&self, n_idx: usize) -> ApiResult<NarratorRecord> {
        let bucket_id = (n_idx / NARRATOR_V3_BUCKET_SIZE) as i64;
        let bucket_idx = n_idx % NARRATOR_V3_BUCKET_SIZE;
        let bucket = {
            if let Ok(mut cache) = self.narrator_bucket_cache.lock() {
                if let Some(hit) = cache.get(bucket_id) {
                    hit
                } else {
                    drop(cache);
                    let compressed: Vec<u8> = self
                        .conn
                        .query_row(
                            "SELECT data_zstd FROM narrator_buckets WHERE bucket_id = ?1",
                            [bucket_id],
                            |r| r.get(0),
                        )
                        .map_err(|e| AppError::internal(format!("Missing narrator bucket {bucket_id}: {e}")))?;
                    let raw = zstd_decompress_block(&compressed, MAX_DECODED_BYTES)?;
                    let unpacked = Arc::new(unpack_narrator_bucket_v3(&raw)?);
                    if let Ok(mut c) = self.narrator_bucket_cache.lock() {
                        c.insert(bucket_id, unpacked.clone());
                    }
                    unpacked
                }
            } else {
                let compressed: Vec<u8> = self
                    .conn
                    .query_row(
                        "SELECT data_zstd FROM narrator_buckets WHERE bucket_id = ?1",
                        [bucket_id],
                        |r| r.get(0),
                    )
                    .map_err(|e| AppError::internal(format!("Missing narrator bucket {bucket_id}: {e}")))?;
                let raw = zstd_decompress_block(&compressed, MAX_DECODED_BYTES)?;
                Arc::new(unpack_narrator_bucket_v3(&raw)?)
            }
        };
        let mut rec = bucket
            .get(bucket_idx)
            .cloned()
            .ok_or_else(|| AppError::internal(format!("Narrator idx {n_idx} out of bounds")))?;
        rec.shuhrah = resolve_narrator_shuhrah(rec.id, &rec.shuhrah, &rec.name);
        Ok(rec)
    }
}

pub fn trim_hadith_session(slot: &Mutex<Option<HadithDbSession>>) {
    if let Ok(guard) = slot.lock() {
        if let Some(ref s) = *guard {
            if let Ok(mut v) = s.vdict_cache.lock() {
                *v = None;
            }
            if let Ok(mut v) = s.narrator_fts_cache.lock() {
                *v = None;
            }
            if let Ok(mut v) = s.narrator_hadiths_cache.lock() {
                *v = None;
            }
            if let Ok(mut c) = s.hadith_bucket_cache.lock() {
                c.clear();
            }
            if let Ok(mut c) = s.chain_bucket_cache.lock() {
                c.clear();
            }
            if let Ok(mut c) = s.narrator_bucket_cache.lock() {
                c.clear();
            }
            if let Ok(mut c) = s.cii_bucket_cache.lock() {
                c.clear();
            }
            let _ = s.conn.execute_batch("PRAGMA mmap_size = 0; PRAGMA shrink_memory;");
        }
    }
}

pub fn close_hadith_session(slot: &Mutex<Option<HadithDbSession>>) {
    if let Ok(mut guard) = slot.lock() {
        *guard = None;
    }
}

fn validate_hadith_db_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let Ok(conn) = Connection::open_with_flags(path, flags) else {
        return false;
    };
    let ver: rusqlite::Result<Vec<u8>> =
        conn.query_row("SELECT value FROM meta WHERE key = 'schema_version'", [], |r| r.get(0));
    matches!(ver, Ok(v) if v == HADITH_V3_SCHEMA_VERSION.as_bytes())
}

pub fn resolve_hadith_db_candidate(
    vault_path: &Path,
    configured_path: Option<&str>,
) -> Option<PathBuf> {
    if let Some(cfg) = configured_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(cfg);
        if p.is_file() && validate_hadith_db_file(&p) {
            return Some(p);
        }
        let joined = p.join(HADITH_DB_FILENAME);
        if validate_hadith_db_file(&joined) {
            return Some(joined);
        }
    }

    let beside_vault = vault_path.join(HADITH_DB_FILENAME);
    if validate_hadith_db_file(&beside_vault) {
        return Some(beside_vault);
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let beside_exe = dir.join(HADITH_DB_FILENAME);
            if validate_hadith_db_file(&beside_exe) {
                return Some(beside_exe);
            }
        }
    }

    None
}

pub fn get_configured_hadith_path(vault_db: &Connection) -> Option<String> {
    let settings = get_kv_in_db(vault_db, "settings").ok().flatten()?;
    settings
        .get("hadithDbPath")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn set_configured_hadith_path(
    vault_db: &Connection,
    vault_path: &Path,
    new_path: &str,
) -> ApiResult<Value> {
    let incoming = json!({ "hadithDbPath": new_path });
    let (_, merged) = merge_settings_in_db(vault_db, vault_path, Some(&incoming), false)?;
    set_kv_in_db(vault_db, "settings", &merged)?;
    Ok(merged)
}

fn decompress_zst_to_db(zst_path: &Path, dest_dir: &Path) -> ApiResult<PathBuf> {
    let target_db = dest_dir.join(HADITH_DB_FILENAME);
    let tmp_db = dest_dir.join(format!("{HADITH_DB_FILENAME}.tmp"));
    let _ = fs::remove_file(&tmp_db);

    let in_file = fs::File::open(zst_path)
        .map_err(|e| AppError::bad_request(format!("تعذر قراءة الملف المضغوط: {e}")))?;
    let mut out_file = fs::File::create(&tmp_db)
        .map_err(|e| AppError::internal(format!("تعذر إنشاء الملف المؤقت لفك الضغط: {e}")))?;

    if let Err(e) = zstd::stream::copy_decode(io::BufReader::new(in_file), &mut out_file) {
        let _ = fs::remove_file(&tmp_db);
        return Err(AppError::bad_request(format!("فشل فك ضغط hadith.db.zst: {e}")));
    }
    drop(out_file);

    if !validate_hadith_db_file(&tmp_db) {
        let _ = fs::remove_file(&tmp_db);
        return Err(AppError::bad_request(
            "الأرشيف المفكوك لا يحتوي على قاعدة hadith.db صالحة",
        ));
    }

    if target_db.exists() {
        let _ = fs::remove_file(&target_db);
    }
    fs::rename(&tmp_db, &target_db)
        .map_err(|e| AppError::internal(format!("تعذر حفظ hadith.db: {e}")))?;
    Ok(target_db)
}

/// Resolves and (if `.db.zst`) extracts a user-supplied file or directory path into a validated `hadith.db`.
pub fn prepare_hadith_db_from_user_path(raw_path: &str, vault_path: &Path) -> ApiResult<PathBuf> {
    let trimmed = raw_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err(AppError::bad_request("يرجى إدخال مسار ملف hadith.db أو مجلده"));
    }
    let path = PathBuf::from(trimmed);
    if !path.exists() {
        return Err(AppError::not_found("المسار المحدد غير موجود على الجهاز"));
    }

    let candidate = if path.is_dir() {
        let direct_db = path.join(HADITH_DB_FILENAME);
        if direct_db.is_file() {
            direct_db
        } else {
            let zst = path.join(format!("{HADITH_DB_FILENAME}.zst"));
            if zst.is_file() {
                zst
            } else {
                return Err(AppError::not_found(
                    "لم يُعثر على hadith.db أو hadith.db.zst داخل هذا المجلد",
                ));
            }
        }
    } else {
        path
    };

    if candidate
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("zst"))
        .unwrap_or(false)
    {
        let dest_dir = candidate
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(vault_path);
        match decompress_zst_to_db(&candidate, dest_dir) {
            Ok(p) => return Ok(p),
            Err(_) if dest_dir != vault_path => {
                return decompress_zst_to_db(&candidate, vault_path);
            }
            Err(e) => return Err(e),
        }
    }

    if !validate_hadith_db_file(&candidate) {
        return Err(AppError::bad_request(
            "الملف المحدد ليس قاعدة hadith.db صالحة",
        ));
    }

    Ok(candidate)
}

pub fn with_hadith_session<F, R>(
    slot: &Mutex<Option<HadithDbSession>>,
    db_path: &Path,
    f: F,
) -> ApiResult<R>
where
    F: FnOnce(&HadithDbSession) -> ApiResult<R>,
{
    let mut guard = slot
        .lock()
        .map_err(|_| AppError::internal("Hadith DB mutex poisoned"))?;
    let needs_open = match *guard {
        Some(ref existing) => existing.path != db_path,
        None => true,
    };
    if needs_open {
        *guard = Some(HadithDbSession::open(db_path)?);
    }
    let session = guard
        .as_ref()
        .ok_or_else(|| AppError::internal("Failed to open Hadith DB session"))?;
    f(session)
}

pub fn build_status_json(
    session: Option<&HadithDbSession>,
    vault_path: &Path,
) -> Value {
    let suggested = vault_path.join(HADITH_DB_FILENAME);
    let Some(s) = session else {
        return json!({
            "available": false,
            "dbPath": Value::Null,
            "defaultSuggestedPath": suggested.to_string_lossy(),
            "fileSizeBytes": 0,
            "books": [],
            "stats": Value::Null,
        });
    };

    let size = fs::metadata(&s.path).map(|m| m.len()).unwrap_or(0);
    let stats_val: Value = s
        .conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'compression_stats'",
            [],
            |r| r.get::<_, Vec<u8>>(0),
        )
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null);

    let books: Vec<Value> = s
        .books
        .iter()
        .map(|b| {
            json!({
                "id": b.id,
                "name": b.name,
                "shortName": b.short_name,
                "hadithCount": b.hadith_count,
            })
        })
        .collect();

    json!({
        "available": true,
        "dbPath": s.path.to_string_lossy(),
        "defaultSuggestedPath": suggested.to_string_lossy(),
        "fileSizeBytes": size,
        "books": books,
        "stats": stats_val,
    })
}

#[cfg(test)]
fn sanitize_fts_query(raw: &str, matn_only: bool) -> Option<String> {
    let norm = normalize_hadith_arabic_for_fts(raw);
    let tokens: Vec<String> = norm
        .split(|c: char| !c.is_alphanumeric())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| {
            let escaped = t.replace('"', "");
            if matn_only {
                format!("matn_norm : \"{escaped}\"")
            } else {
                format!("\"{escaped}\"")
            }
        })
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

fn format_hadith_snippet(matn: &str, hadith_txt: &str, max_chars: usize) -> String {
    let source = if !matn.trim().is_empty() {
        matn.trim()
    } else {
        hadith_txt.trim()
    };
    let clean: String = source.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= max_chars {
        return clean;
    }
    let sliced: String = clean.chars().take(max_chars).collect();
    if let Some(pos) = sliced.rfind(' ') {
        format!("{}…", sliced[..pos].trim())
    } else {
        format!("{}…", sliced.trim())
    }
}

#[derive(Default)]
pub struct HadithSearchParams {
    pub query: String,
    pub scope: String,
    pub book_ids: Vec<i64>,
    pub rawi_id: Option<u32>,
    pub grade_filter: String,
    pub limit: usize,
    pub offset: usize,
}

fn render_hadith_item(
    session: &HadithDbSession,
    doc_idx: u32,
    predecoded: Option<(String, String)>,
) -> ApiResult<Value> {
    let id = session.hmeta.hadith_ids[doc_idx as usize];
    let (book_id, bname, bshort) = session.book_for_doc(doc_idx);
    let chapter_title = session.chapter_title(doc_idx);
    let (hadith_txt, matn) = match predecoded {
        Some(pair) => pair,
        None => session.decode_hadith_doc(doc_idx)?,
    };
    let chains = session.decode_chains_doc(doc_idx)?;
    let (worst_tier, worst_label) = session.worst_tier_for_doc(doc_idx);
    let takh_gid = session.hmeta.takhreej_group_ids[doc_idx as usize];
    let takh_cnt = takh_gid
        .and_then(|g| session.takhreej_groups.get(&g).map(|v| v.len()))
        .unwrap_or(0);

    Ok(json!({
        "id": id,
        "bookId": book_id,
        "bookName": bname,
        "bookShortName": bshort,
        "chapterTitle": chapter_title,
        "hadithTxt": hadith_txt,
        "matn": matn,
        "snippet": format_hadith_snippet(&matn, &hadith_txt, 210),
        "takhreejGroupId": takh_gid.map(|g| g as i64),
        "takhreejCount": takh_cnt,
        "chainCount": chains.len(),
        "worstTier": worst_tier,
        "worstTierLabel": worst_label,
    }))
}

pub fn search_hadiths(session: &HadithDbSession, p: &HadithSearchParams) -> ApiResult<Value> {
    let t0 = Instant::now();
    let limit = p.limit.clamp(1, 150);
    let offset = p.offset;
    let matn_only = p.scope == "matn";
    let trimmed_q = p.query.trim();

    let has_outer_quotes =
        trimmed_q.starts_with('"') && trimmed_q.ends_with('"') && trimmed_q.len() >= 2;
    let quote_inner = if has_outer_quotes {
        &trimmed_q[1..trimmed_q.len() - 1]
    } else {
        trimmed_q
    };
    let phrase_norm_owned = if has_outer_quotes {
        Some(normalize_hadith_arabic_for_fts(&strip_bracketed_markers(
            quote_inner,
        )))
    } else {
        None
    };
    let exact_phrase_words: Option<Vec<&str>> = phrase_norm_owned
        .as_deref()
        .map(tokenize_fts_words)
        .filter(|w| !w.is_empty());

    let query_norm = normalize_hadith_arabic_for_fts(&strip_bracketed_markers(quote_inner));
    let query_tokens: Vec<&str> = tokenize_fts_words(&query_norm);

    if !trimmed_q.is_empty() && query_tokens.is_empty() {
        return Ok(json!({
            "available": true,
            "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
            "totalMatched": 0,
            "items": [],
        }));
    }

    let mut book_ranges: Vec<(u32, u32)> = p
        .book_ids
        .iter()
        .filter_map(|bid| {
            session
                .books_by_id
                .get(bid)
                .filter(|b| b.end_doc > b.start_doc)
                .map(|b| (b.start_doc as u32, b.end_doc as u32))
        })
        .collect();
    book_ranges.sort_unstable();

    let rawi_docs_vec: Option<Vec<u32>> = if let Some(rid) = p.rawi_id {
        let map = session.get_narrator_hadiths()?;
        Some(map.get(&rid).cloned().unwrap_or_default())
    } else {
        None
    };
    let rawi_doc_set: Option<HashSet<u32>> = rawi_docs_vec
        .as_ref()
        .map(|v| v.iter().copied().collect());

    let allow_doc = |doc_idx: u32| -> bool {
        if !p.book_ids.is_empty()
            && !book_ranges
                .iter()
                .any(|&(s, e)| doc_idx >= s && doc_idx < e)
        {
            return false;
        }
        if let Some(ref set) = rawi_doc_set {
            if !set.contains(&doc_idx) {
                return false;
            }
        }
        let wt = session.hmeta.worst_tiers[doc_idx as usize];
        match p.grade_filter.as_str() {
            "strong_only" => (1..=6).contains(&wt),
            "has_weak" => (7..=13).contains(&wt),
            _ => true,
        }
    };

    let mut matched_docs: Vec<u32> = if !query_tokens.is_empty() {
        let bitset_stride = ((session.cii_meta.n_docs as usize) + 7) / 8;
        let mut sources = Vec::with_capacity(query_tokens.len());
        let mut any_miss = false;

        for tok in query_tokens {
            if let Ok(hi) = session
                .cii_meta
                .hot_terms
                .binary_search_by(|h| h.term.as_str().cmp(tok))
            {
                let ht = &session.cii_meta.hot_terms[hi];
                let zst: Vec<u8> = session
                    .conn
                    .query_row("SELECT data_zstd FROM cii_hot WHERE term_id = ?1", [ht.term_id], |r| {
                        r.get(0)
                    })
                    .map_err(|e| AppError::internal(format!("Missing hot term {}: {e}", ht.term_id)))?;
                let bs = zstd_decompress_block(&zst, MAX_DECODED_BYTES)?;
                sources.push(CiiTermPostingSource::Hot {
                    df: ht.df,
                    bitset_pair: bs,
                    bitset_stride,
                });
            } else {
                if session.cii_meta.bucket_first_terms.is_empty() {
                    any_miss = true;
                    break;
                }
                let bid = session
                    .cii_meta
                    .bucket_first_terms
                    .partition_point(|ft| ft.as_str() <= tok)
                    .saturating_sub(1) as i64;
                let bucket_raw = session.load_raw_bucket(
                    &session.cii_bucket_cache,
                    "SELECT data_zstd FROM cii_buckets WHERE bucket_id = ?1",
                    bid,
                )?;
                match lookup_term_postings_in_bucket(&bucket_raw, tok)? {
                    Some(postings) => sources.push(CiiTermPostingSource::Normal {
                        df: postings.len() as u32,
                        postings,
                    }),
                    None => {
                        any_miss = true;
                        break;
                    }
                }
            }
        }

        if any_miss {
            Vec::new()
        } else {
            execute_cii_bm25_query(&session.cii_meta, sources, matn_only, allow_doc)
        }
    } else if let Some(ref docs) = rawi_docs_vec {
        docs.iter().copied().filter(|&d| allow_doc(d)).collect()
    } else if !p.book_ids.is_empty() {
        let mut out = Vec::new();
        for (s, e) in &book_ranges {
            if p.grade_filter == "all" {
                out.extend(*s..*e);
            } else {
                for d in *s..*e {
                    if allow_doc(d) {
                        out.push(d);
                    }
                }
            }
        }
        out
    } else {
        let n = session.hmeta.hadith_ids.len() as u32;
        if p.grade_filter == "all" {
            let start = (offset as u32).min(n);
            let end = (start.saturating_add(limit as u32)).min(n);
            let mut items = Vec::with_capacity((end - start) as usize);
            for d in start..end {
                items.push(render_hadith_item(session, d, None)?);
            }
            return Ok(json!({
                "available": true,
                "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
                "totalMatched": n,
                "items": items,
            }));
        }
        (0..n).filter(|&d| allow_doc(d)).collect()
    };

    if let Some(ref phrase_words) = exact_phrase_words {
        let mut filtered_items = Vec::new();
        let mut total_phrase_matches = 0usize;
        for doc_idx in matched_docs.drain(..) {
            let (txt, matn) = session.decode_hadith_doc(doc_idx)?;
            let raw_text = if matn_only { &matn } else { &txt };
            let target_norm =
                normalize_hadith_arabic_for_fts(&strip_bracketed_markers(raw_text));
            let target_words = tokenize_fts_words(&target_norm);
            if !target_words
                .windows(phrase_words.len())
                .any(|w| w == phrase_words.as_slice())
            {
                continue;
            }
            if total_phrase_matches >= offset && filtered_items.len() < limit {
                filtered_items.push(render_hadith_item(session, doc_idx, Some((txt, matn)))?);
            }
            total_phrase_matches += 1;
        }
        return Ok(json!({
            "available": true,
            "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
            "totalMatched": total_phrase_matches,
            "items": filtered_items,
        }));
    }

    let total_matched = matched_docs.len();
    let items: Vec<Value> = matched_docs
        .into_iter()
        .skip(offset)
        .take(limit)
        .map(|doc_idx| render_hadith_item(session, doc_idx, None))
        .collect::<ApiResult<Vec<Value>>>()?;

    Ok(json!({
        "available": true,
        "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        "totalMatched": total_matched,
        "items": items,
    }))
}

fn load_narrator_map(
    session: &HadithDbSession,
    ids: &HashSet<u32>,
) -> ApiResult<HashMap<u32, (NarratorRecord, u8, Option<f64>, Option<f64>)>> {
    let mut out = HashMap::with_capacity(ids.len());
    let mut sorted_by_idx: Vec<(usize, u32)> = ids
        .iter()
        .filter_map(|&nid| session.narrator_idx_by_id.get(&nid).map(|&idx| (idx, nid)))
        .collect();
    sorted_by_idx.sort_unstable_by_key(|&(idx, _)| idx);

    for (n_idx, nid) in sorted_by_idx {
        let (_, tier, birth, death) = session.narrator_meta[n_idx];
        let rec = session.decode_narrator_by_idx(n_idx)?;
        out.insert(nid, (rec, tier, birth, death));
    }
    Ok(out)
}

fn compute_connection_overlap(
    a: Option<&(NarratorRecord, u8, Option<f64>, Option<f64>)>,
    b: Option<&(NarratorRecord, u8, Option<f64>, Option<f64>)>,
) -> Value {
    let (Some((rec_a, _, ba, da)), Some((rec_b, _, bb, db))) = (a, b) else {
        return json!({
            "status": "unknown",
            "timeOverlap": Value::Null,
            "timeOk": Value::Null,
            "commonPlaces": [],
        });
    };

    let a_birth_known = !rec_a.date_birth.trim().is_empty();
    let b_birth_known = !rec_b.date_birth.trim().is_empty();

    let (time_ok, time_label) = match (*ba, *da, *bb, *db) {
        (Some(b1), Some(d1), Some(b2), Some(d2)) if d1 > 0.0 && d2 > 0.0 => {
            // Only flag a chronological gap if documented birth years rule out meeting OR the death-to-death span exceeds a realistic scholarly lifespan (~100y).
            let impossible_student_after_teacher =
                (b_birth_known && d1 + 1.0 < b2) || (!b_birth_known && d1 + 100.0 < d2);
            let impossible_teacher_after_student =
                (a_birth_known && b1 > d2 + 1.0) || (!a_birth_known && d1 - 100.0 > d2);

            if impossible_student_after_teacher || impossible_teacher_after_student {
                (Some(false), Value::Null)
            } else if b1 <= d2 && d1 >= b2 {
                let start = b1.max(b2).round() as i64;
                let end = d1.min(d2).round() as i64;
                (Some(true), Value::String(format!("{start}–{end} هـ")))
            } else {
                // Within plausible lifespan when an exact birth year was not recorded in the biographical source.
                (None, Value::Null)
            }
        }
        _ => (None, Value::Null),
    };

    let places_b: HashSet<&str> = rec_b.places.iter().map(String::as_str).collect();
    let common_places: Vec<String> = rec_a
        .places
        .iter()
        .filter(|p| places_b.contains(p.as_str()))
        .cloned()
        .collect();

    let status = match time_ok {
        Some(true) => "connected",
        Some(false) => "gap_time",
        None => "unknown",
    };

    json!({
        "status": status,
        "timeOverlap": time_label,
        "timeOk": time_ok,
        "commonPlaces": common_places,
    })
}

pub fn get_hadith_detail(session: &HadithDbSession, hadith_id: u32) -> ApiResult<Value> {
    let t0 = Instant::now();
    let doc_idx = session
        .doc_idx_of_id(hadith_id)
        .ok_or_else(|| AppError::not_found(format!("الحديث رقم {hadith_id} غير موجود")))?;

    let (book_id, bname, bshort) = session.book_for_doc(doc_idx);
    let chapter_title = session.chapter_title(doc_idx);
    let (hadith_txt, matn) = session.decode_hadith_doc(doc_idx)?;
    let chains = session.decode_chains_doc(doc_idx)?;
    let (worst_tier, worst_label) = session.worst_tier_for_doc(doc_idx);
    let takhreej_group_id = session.hmeta.takhreej_group_ids[doc_idx as usize];

    let mut rawi_ids = HashSet::new();
    for ch in &chains {
        for &rid in ch {
            rawi_ids.insert(rid);
        }
    }
    let narrator_map = load_narrator_map(session, &rawi_ids)?;

    let mut rich_chains = Vec::with_capacity(chains.len());
    for (chain_idx, ch) in chains.iter().enumerate() {
        let mut nodes = Vec::with_capacity(ch.len());
        for (pos, &rid) in ch.iter().enumerate() {
            let entry = narrator_map.get(&rid);
            let conn_next = if pos + 1 < ch.len() {
                compute_connection_overlap(entry, narrator_map.get(&ch[pos + 1]))
            } else {
                Value::Null
            };

            let node = if let Some((rec, tier, b, d)) = entry {
                json!({
                    "id": rec.id,
                    "name": rec.name,
                    "shuhrah": rec.shuhrah,
                    "kunyah": rec.kunyah,
                    "tabaqah": rec.tabaqah,
                    "tier": tier,
                    "tierLabel": narrator_tier_label_ar(*tier),
                    "gradeIbnHajar": rec.grade_ibn_hajar,
                    "gradeThahabi": rec.grade_thahabi,
                    "gradeFallback": rec.grade_fallback,
                    "dateBirth": rec.date_birth,
                    "dateDeath": rec.date_death,
                    "birthNum": b,
                    "deathNum": d,
                    "places": rec.places,
                    "connectionToNext": conn_next,
                })
            } else {
                json!({
                    "id": rid,
                    "name": format!("راوٍ #{rid}"),
                    "shuhrah": "",
                    "kunyah": "",
                    "tabaqah": "",
                    "tier": 15,
                    "tierLabel": narrator_tier_label_ar(15),
                    "gradeIbnHajar": "",
                    "gradeThahabi": "",
                    "gradeFallback": "",
                    "dateBirth": "",
                    "dateDeath": "",
                    "birthNum": Value::Null,
                    "deathNum": Value::Null,
                    "places": [],
                    "connectionToNext": conn_next,
                })
            };
            nodes.push(node);
        }
        rich_chains.push(json!({
            "chainIndex": chain_idx,
            "nodes": nodes,
        }));
    }

    let mut takhreej_items = Vec::new();
    if let Some(gid) = takhreej_group_id {
        if let Some(sib_docs) = session.takhreej_groups.get(&gid) {
            let mut ordered: Vec<(i64, u32, u32)> = sib_docs
                .iter()
                .map(|&sdoc| {
                    let (sbook, _, _) = session.book_for_doc(sdoc);
                    let sid = session.hmeta.hadith_ids[sdoc as usize];
                    (sbook, sid, sdoc)
                })
                .collect();
            ordered.sort_unstable();

            for (sbook, sid, sdoc) in ordered {
                let (stxt, smatn) = session.decode_hadith_doc(sdoc)?;
                let schains = session.decode_chains_doc(sdoc)?;
                let (stier, slabel) = session.worst_tier_for_doc(sdoc);
                let (_, sbname, sbshort) = session.book_for_doc(sdoc);
                takhreej_items.push(json!({
                    "id": sid,
                    "isCurrent": sid == hadith_id,
                    "bookId": sbook,
                    "bookName": sbname,
                    "bookShortName": sbshort,
                    "chapterTitle": session.chapter_title(sdoc),
                    "hadithTxt": stxt,
                    "matn": smatn,
                    "chainCount": schains.len(),
                    "worstTier": stier,
                    "worstTierLabel": slabel,
                }));
            }
        }
    }

    Ok(json!({
        "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        "id": hadith_id,
        "bookId": book_id,
        "bookName": bname,
        "bookShortName": bshort,
        "chapterTitle": chapter_title,
        "hadithTxt": hadith_txt,
        "matn": matn,
        "takhreejGroupId": takhreej_group_id.map(|g| g as i64),
        "worstTier": worst_tier,
        "worstTierLabel": worst_label,
        "chains": rich_chains,
        "takhreej": takhreej_items,
    }))
}

pub fn search_narrators(
    session: &HadithDbSession,
    query: &str,
    tier_filter: Option<u8>,
    limit: usize,
    offset: usize,
) -> ApiResult<Value> {
    let t0 = Instant::now();
    let lim = limit.clamp(1, 100);
    let norm = normalize_hadith_arabic_for_fts(query);
    let norm_trimmed = norm.trim();
    let tokens: Vec<&str> = tokenize_fts_words(&norm);
    let n_hadiths = session.get_narrator_hadiths()?;

    let mut matched: Vec<(u8, u8, std::cmp::Reverse<usize>, u8, usize)> = Vec::new();
    if !tokens.is_empty() {
        let fts_names = session.get_narrator_fts()?;
        for (n_idx, (nid, tier, _, _)) in session.narrator_meta.iter().enumerate() {
            if let Some(tf) = tier_filter {
                if *tier != tf {
                    continue;
                }
            }
            let hay = &fts_names[n_idx];
            if !tokens.iter().all(|tok| hay.contains(tok)) {
                continue;
            }
            let hadith_count = n_hadiths.get(nid).map(|v| v.len()).unwrap_or(0);
            let mut parts = hay.split('\t');
            let shuhrah_field = parts.next().unwrap_or("");
            let name_field = parts.next().unwrap_or("");

            let primary_exact =
                shuhrah_field.trim() == norm_trimmed || name_field.trim() == norm_trimmed;
            let shuhrah_words = tokenize_fts_words(shuhrah_field);
            let name_words = tokenize_fts_words(name_field);
            let primary_word_hit = (!shuhrah_field.is_empty()
                && tokens.iter().all(|t| shuhrah_words.iter().any(|w| w == t)))
                || (!name_field.is_empty()
                    && tokens.iter().all(|t| name_words.iter().any(|w| w == t)));
            let primary_sub_hit = tokens.iter().all(|t| shuhrah_field.contains(t))
                || tokens.iter().all(|t| name_field.contains(t));

            let all_words = tokenize_fts_words(hay);
            let any_word_hit = tokens.iter().all(|t| all_words.iter().any(|w| w == t));

            let field_rank = if primary_exact {
                0
            } else if primary_word_hit {
                1
            } else if primary_sub_hit {
                2
            } else if any_word_hit {
                3
            } else {
                4
            };
            let rel_group = if (1..=6).contains(tier) {
                0
            } else if *tier <= 13 {
                1
            } else {
                2
            };
            matched.push((
                field_rank,
                rel_group,
                std::cmp::Reverse(hadith_count),
                *tier,
                n_idx,
            ));
        }
    } else if !query.trim().is_empty() {
        return Ok(json!({
            "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
            "totalMatched": 0,
            "items": [],
        }));
    } else {
        for (n_idx, (nid, tier, _, _)) in session.narrator_meta.iter().enumerate() {
            if let Some(tf) = tier_filter {
                if *tier != tf {
                    continue;
                }
            }
            let hadith_count = n_hadiths.get(nid).map(|v| v.len()).unwrap_or(0);
            let rel_group = if (1..=6).contains(tier) {
                0
            } else if *tier <= 13 {
                1
            } else {
                2
            };
            matched.push((0, rel_group, std::cmp::Reverse(hadith_count), *tier, n_idx));
        }
    }

    matched.sort_unstable();
    let total_matched = matched.len();
    let mut items = Vec::with_capacity(lim);
    for (_, _, _, _, n_idx) in matched.into_iter().skip(offset).take(lim) {
        let (nid, tier, _, _) = session.narrator_meta[n_idx];
        let rec = session.decode_narrator_by_idx(n_idx)?;
        let hadith_count = n_hadiths.get(&nid).map(|v| v.len()).unwrap_or(0);
        items.push(json!({
            "id": rec.id,
            "name": rec.name,
            "shuhrah": rec.shuhrah,
            "kunyah": rec.kunyah,
            "tabaqah": rec.tabaqah,
            "tier": tier,
            "tierLabel": narrator_tier_label_ar(tier),
            "gradeIbnHajar": rec.grade_ibn_hajar,
            "gradeThahabi": rec.grade_thahabi,
            "gradeFallback": rec.grade_fallback,
            "dateDeath": rec.date_death,
            "hadithCount": hadith_count,
        }));
    }

    Ok(json!({
        "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        "totalMatched": total_matched,
        "items": items,
    }))
}

pub fn get_narrator_detail(
    session: &HadithDbSession,
    rawi_id: u32,
) -> ApiResult<Value> {
    let t0 = Instant::now();
    let &n_idx = session
        .narrator_idx_by_id
        .get(&rawi_id)
        .ok_or_else(|| AppError::not_found(format!("الراوي رقم {rawi_id} غير موجود")))?;

    let (id, tier, birth_num, death_num) = session.narrator_meta[n_idx];
    let rec = session.decode_narrator_by_idx(n_idx)?;
    let n_hadiths = session.get_narrator_hadiths()?;
    let doc_idxs = n_hadiths.get(&rawi_id).cloned().unwrap_or_default();

    let mut teacher_counts: HashMap<u32, usize> = HashMap::new();
    let mut student_counts: HashMap<u32, usize> = HashMap::new();
    for &doc_idx in doc_idxs.iter().take(250) {
        if let Ok(chains) = session.decode_chains_doc(doc_idx) {
            for ch in chains {
                for (i, &nid) in ch.iter().enumerate() {
                    if nid == rawi_id {
                        if i > 0 {
                            *teacher_counts.entry(ch[i - 1]).or_insert(0) += 1;
                        }
                        if i + 1 < ch.len() {
                            *student_counts.entry(ch[i + 1]).or_insert(0) += 1;
                        }
                    }
                }
            }
        }
    }

    let resolve_top_relations = |counts: HashMap<u32, usize>| -> ApiResult<Vec<Value>> {
        let mut sorted: Vec<(u32, usize)> = counts.into_iter().collect();
        sorted.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        sorted.truncate(8);
        let ids: HashSet<u32> = sorted.iter().map(|(id, _)| *id).collect();
        let n_map = load_narrator_map(session, &ids)?;
        Ok(sorted
            .into_iter()
            .filter_map(|(rid, count)| {
                n_map.get(&rid).map(|(nrec, ntier, _, _)| {
                    json!({
                        "id": rid,
                        "name": if nrec.shuhrah.is_empty() { &nrec.name } else { &nrec.shuhrah },
                        "fullName": nrec.name,
                        "tier": ntier,
                        "tierLabel": narrator_tier_label_ar(*ntier),
                        "count": count,
                    })
                })
            })
            .collect())
    };

    let teachers = resolve_top_relations(teacher_counts)?;
    let students = resolve_top_relations(student_counts)?;

    Ok(json!({
        "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        "id": id,
        "name": rec.name,
        "shuhrah": rec.shuhrah,
        "laqab": rec.laqab,
        "kunyah": rec.kunyah,
        "nasab": rec.nasab,
        "placeIqama": rec.place_iqama,
        "selatKaraba": rec.selat_karaba,
        "aqeedah": rec.aqeedah,
        "dateBirth": rec.date_birth,
        "dateDeath": rec.date_death,
        "placeBirth": rec.place_birth,
        "placeDeath": rec.place_death,
        "placeTravel": rec.place_travel,
        "dateTravel": rec.date_travel,
        "tabaqah": rec.tabaqah,
        "gradeIbnHajar": rec.grade_ibn_hajar,
        "gradeThahabi": rec.grade_thahabi,
        "gradeFallback": rec.grade_fallback,
        "places": rec.places,
        "birthNum": birth_num,
        "deathNum": death_num,
        "tier": tier,
        "tierLabel": narrator_tier_label_ar(tier),
        "hadithCount": doc_idxs.len(),
        "teachers": teachers,
        "students": students,
    }))
}

#[derive(Default)]
pub struct HadithTreeParams {
    pub mode: String,
    pub hadith_id: Option<u32>,
    pub query: String,
    pub scope: String,
    pub book_ids: Vec<i64>,
    pub rawi_id: Option<u32>,
    pub grade_filter: String,
    pub max_hadiths: usize,
}

fn assign_cycle_safe_layers(node_ids: &[u32], adj: &HashMap<u32, Vec<u32>>) -> HashMap<u32, usize> {
    let mut in_deg: HashMap<u32, usize> = node_ids.iter().map(|&id| (id, 0)).collect();
    for (&u, outs) in adj {
        if !in_deg.contains_key(&u) {
            continue;
        }
        for &v in outs {
            if let Some(d) = in_deg.get_mut(&v) {
                *d += 1;
            }
        }
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum State {
        Unvisited,
        Visiting,
        Done,
    }
    let mut state: HashMap<u32, State> = node_ids.iter().map(|&id| (id, State::Unvisited)).collect();
    let mut dag_adj: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut topo = Vec::with_capacity(node_ids.len());

    fn dfs(
        u: u32,
        adj: &HashMap<u32, Vec<u32>>,
        state: &mut HashMap<u32, State>,
        dag_adj: &mut HashMap<u32, Vec<u32>>,
        topo: &mut Vec<u32>,
    ) {
        state.insert(u, State::Visiting);
        if let Some(outs) = adj.get(&u) {
            for &v in outs {
                if u == v {
                    continue;
                }
                match state.get(&v).copied().unwrap_or(State::Done) {
                    State::Unvisited => {
                        dag_adj.entry(u).or_default().push(v);
                        dfs(v, adj, state, dag_adj, topo);
                    }
                    State::Done => {
                        dag_adj.entry(u).or_default().push(v);
                    }
                    State::Visiting => {}
                }
            }
        }
        state.insert(u, State::Done);
        topo.push(u);
    }

    let mut roots: Vec<u32> = node_ids
        .iter()
        .copied()
        .filter(|id| in_deg.get(id).copied().unwrap_or(0) == 0)
        .collect();
    roots.sort_unstable();
    for r in roots {
        if state.get(&r) == Some(&State::Unvisited) {
            dfs(r, adj, &mut state, &mut dag_adj, &mut topo);
        }
    }
    for &id in node_ids {
        if state.get(&id) == Some(&State::Unvisited) {
            dfs(id, adj, &mut state, &mut dag_adj, &mut topo);
        }
    }

    topo.reverse();
    let mut layers: HashMap<u32, usize> = node_ids.iter().map(|&id| (id, 0)).collect();
    for u in topo {
        let u_layer = layers.get(&u).copied().unwrap_or(0);
        if let Some(outs) = dag_adj.get(&u) {
            for &v in outs {
                let target = layers.entry(v).or_insert(0);
                if u_layer + 1 > *target {
                    *target = u_layer + 1;
                }
            }
        }
    }
    layers
}

pub fn build_isnad_tree(session: &HadithDbSession, p: &HadithTreeParams) -> ApiResult<Value> {
    let t0 = Instant::now();
    let max_hadiths = p.max_hadiths.clamp(1, 150);

    let mut tree_docs: Vec<u32> = Vec::new();
    let mut takhreej_group_used: Option<i64> = None;

    if p.mode == "takhreej" {
        let target_hid = p.hadith_id.ok_or_else(|| {
            AppError::bad_request("رقم الحديث مطلوب لرسم شجرة التخريج")
        })?;
        let target_doc = session
            .doc_idx_of_id(target_hid)
            .ok_or_else(|| AppError::not_found(format!("الحديث #{target_hid} غير موجود")))?;

        let opt_gid = session.hmeta.takhreej_group_ids[target_doc as usize];
        takhreej_group_used = opt_gid.map(|g| g as i64);

        if let Some(group_id) = opt_gid {
            if let Some(sibs) = session.takhreej_groups.get(&group_id) {
                let mut ordered: Vec<(i64, u32, u32)> = sibs
                    .iter()
                    .map(|&sdoc| {
                        let (sbook, _, _) = session.book_for_doc(sdoc);
                        let sid = session.hmeta.hadith_ids[sdoc as usize];
                        (sbook, sid, sdoc)
                    })
                    .collect();
                ordered.sort_unstable();
                tree_docs.extend(ordered.into_iter().take(max_hadiths).map(|x| x.2));
            }
        } else {
            tree_docs.push(target_doc);
        }
    } else {
        let search_res = search_hadiths(
            session,
            &HadithSearchParams {
                query: p.query.clone(),
                scope: p.scope.clone(),
                book_ids: p.book_ids.clone(),
                rawi_id: p.rawi_id,
                grade_filter: p.grade_filter.clone(),
                limit: max_hadiths,
                offset: 0,
            },
        )?;
        if let Some(arr) = search_res.get("items").and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(hid) = item.get("id").and_then(|v| v.as_u64()).map(|n| n as u32) {
                    if let Some(doc_idx) = session.doc_idx_of_id(hid) {
                        tree_docs.push(doc_idx);
                    }
                }
            }
        }
    }

    struct EdgeAccum {
        weight: usize,
        hadith_ids: Vec<u32>,
        takhreej_ids: Vec<i64>,
    }

    let mut hadith_summaries: HashMap<u32, Value> = HashMap::with_capacity(tree_docs.len());
    let mut node_hadiths: HashMap<u32, HashSet<u32>> = HashMap::new();
    let mut edge_map: HashMap<(u32, u32), EdgeAccum> = HashMap::new();
    let mut adj: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut total_chains = 0usize;

    for doc_idx in tree_docs {
        let hid = session.hmeta.hadith_ids[doc_idx as usize];
        let takh_gid = session.hmeta.takhreej_group_ids[doc_idx as usize].map(|g| g as i64);
        let chains = session.decode_chains_doc(doc_idx)?;
        let (txt, matn) = session.decode_hadith_doc(doc_idx)?;
        let (b_id, bname, bshort) = session.book_for_doc(doc_idx);

        hadith_summaries.insert(
            hid,
            json!({
                "id": hid,
                "bookId": b_id,
                "bookName": bname,
                "bookShortName": bshort,
                "chapterTitle": session.chapter_title(doc_idx),
                "snippet": format_hadith_snippet(&matn, &txt, 170),
                "takhreejGroupId": takh_gid,
            }),
        );

        for ch in chains {
            if ch.is_empty() {
                continue;
            }
            total_chains += 1;
            for &nid in &ch {
                node_hadiths.entry(nid).or_default().insert(hid);
            }
            for w in ch.windows(2) {
                let u = w[0];
                let v = w[1];
                if u == v {
                    continue;
                }
                let entry = edge_map.entry((u, v)).or_insert_with(|| {
                    adj.entry(u).or_default().push(v);
                    EdgeAccum {
                        weight: 0,
                        hadith_ids: Vec::new(),
                        takhreej_ids: Vec::new(),
                    }
                });
                entry.weight += 1;
                if !entry.hadith_ids.contains(&hid) {
                    entry.hadith_ids.push(hid);
                }
                if let Some(tg) = takh_gid {
                    if !entry.takhreej_ids.contains(&tg) {
                        entry.takhreej_ids.push(tg);
                    }
                }
            }
        }
    }

    let mut all_node_ids: Vec<u32> = node_hadiths.keys().copied().collect();
    all_node_ids.sort_unstable();
    let all_node_set: HashSet<u32> = all_node_ids.iter().copied().collect();
    let narrator_map = load_narrator_map(session, &all_node_set)?;
    let layers = assign_cycle_safe_layers(&all_node_ids, &adj);

    let mut in_deg_count: HashMap<u32, usize> = HashMap::new();
    let mut out_deg_count: HashMap<u32, usize> = HashMap::new();
    for &(u, v) in edge_map.keys() {
        *out_deg_count.entry(u).or_insert(0) += 1;
        *in_deg_count.entry(v).or_insert(0) += 1;
    }

    let nodes_json: Vec<Value> = all_node_ids
        .iter()
        .map(|&nid| {
            let h_count = node_hadiths.get(&nid).map(|s| s.len()).unwrap_or(0);
            let in_deg = in_deg_count.get(&nid).copied().unwrap_or(0);
            let out_deg = out_deg_count.get(&nid).copied().unwrap_or(0);
            let layer = layers.get(&nid).copied().unwrap_or(0);
            if let Some((rec, tier, b, d)) = narrator_map.get(&nid) {
                let short_name = if !rec.shuhrah.is_empty() {
                    rec.shuhrah.clone()
                } else {
                    rec.name.split_whitespace().take(4).collect::<Vec<_>>().join(" ")
                };
                json!({
                    "id": nid,
                    "shortName": short_name,
                    "fullName": rec.name,
                    "tier": tier,
                    "tierLabel": narrator_tier_label_ar(*tier),
                    "gradeText": if !rec.grade_ibn_hajar.is_empty() { &rec.grade_ibn_hajar } else if !rec.grade_fallback.is_empty() { &rec.grade_fallback } else { &rec.grade_thahabi },
                    "tabaqah": rec.tabaqah,
                    "dateDeath": rec.date_death,
                    "birthNum": b,
                    "deathNum": d,
                    "layer": layer,
                    "hadithCount": h_count,
                    "inDegree": in_deg,
                    "outDegree": out_deg,
                    "isCommonLink": (in_deg >= 1 && out_deg >= 2 && h_count >= 2) || (out_deg >= 3),
                })
            } else {
                json!({
                    "id": nid,
                    "shortName": format!("راوٍ #{nid}"),
                    "fullName": format!("راوٍ #{nid}"),
                    "tier": 15,
                    "tierLabel": narrator_tier_label_ar(15),
                    "gradeText": "",
                    "tabaqah": "",
                    "dateDeath": "",
                    "birthNum": Value::Null,
                    "deathNum": Value::Null,
                    "layer": layer,
                    "hadithCount": h_count,
                    "inDegree": in_deg,
                    "outDegree": out_deg,
                    "isCommonLink": (in_deg >= 1 && out_deg >= 2 && h_count >= 2) || (out_deg >= 3),
                })
            }
        })
        .collect();

    let mut edges_vec: Vec<((u32, u32), EdgeAccum)> = edge_map.into_iter().collect();
    edges_vec.sort_by(|a, b| b.1.weight.cmp(&a.1.weight).then(a.0.cmp(&b.0)));

    let edges_json: Vec<Value> = edges_vec
        .into_iter()
        .map(|((u, v), acc)| {
            let conn = compute_connection_overlap(narrator_map.get(&u), narrator_map.get(&v));
            json!({
                "source": u,
                "target": v,
                "weight": acc.weight,
                "hadithIds": acc.hadith_ids,
                "takhreejIds": acc.takhreej_ids,
                "connection": conn,
            })
        })
        .collect();

    let hadiths_by_id: serde_json::Map<String, Value> = hadith_summaries
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();

    Ok(json!({
        "elapsedMs": (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        "mode": p.mode,
        "takhreejGroupId": takhreej_group_used,
        "hadithCount": hadiths_by_id.len(),
        "chainCount": total_chains,
        "nodeCount": nodes_json.len(),
        "edgeCount": edges_json.len(),
        "nodes": nodes_json,
        "edges": edges_json,
        "hadithsById": hadiths_by_id,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::hadith_codec::{pack_chapters_blob, split_sanad_and_matn_for_fts, zstd_compress_block};
    use crate::db::hadith_v3::{
        build_chain_vocab_and_rank, build_cii_v3, pack_chain_bucket_v3, pack_chain_vocab,
        pack_hadith_bucket_v3, pack_hadith_meta_blob, pack_narrator_bucket_v3,
        pack_narrator_fts_blob, pack_narrator_hadiths_blob, pack_narrator_meta_blob,
        HADITH_V3_SCHEMA_SQL,
    };

    #[test]
    fn sanitize_fts_query_handles_diacritics_and_matn_scope() {
        assert_eq!(
            sanitize_fts_query("إِنَّمَا الأَعْمَالُ!", false),
            Some("\"انما\" \"الاعمال\"".to_string())
        );
        assert_eq!(
            sanitize_fts_query("الصلاة", true),
            Some("matn_norm : \"الصلاه\"".to_string())
        );
        assert_eq!(sanitize_fts_query("   ", false), None);
    }

    #[test]
    fn missing_hadith_db_returns_graceful_unavailable_status() {
        let tmp = std::env::temp_dir().join("aljami_missing_hadith_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        assert_eq!(resolve_hadith_db_candidate(&tmp, None), None);
        let status = build_status_json(None, &tmp);
        assert_eq!(status.get("available").and_then(|v| v.as_bool()), Some(false));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn schema_v3_cii_bucket_session_roundtrips_search_detail_narrator_and_tree() {
        let tmp = std::env::temp_dir().join("aljami_hadith_v3_session_test");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let db_path = tmp.join("hadith.db");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(HADITH_V3_SCHEMA_SQL).unwrap();

            let h_txt = "حدثنا الحميدي قال سمعت عمر يقول إنما الأعمال بالنيات".to_string();
            let h_matn = "إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ".to_string();
            let (sanad_norm, matn_norm) = split_sanad_and_matn_for_fts(
                &normalize_hadith_arabic_for_fts(&h_txt),
                &normalize_hadith_arabic_for_fts(&h_matn),
            );
            let (vdict, vdict_raw) = VocalDict::build(&[h_matn.as_str()], 128);
            let chains = vec![vec![10u32, 20u32]];
            let (chain_vocab, to_rank) = build_chain_vocab_and_rank(&[chains.clone()]);

            let hmeta = HadithGlobalMeta {
                hadith_ids: vec![5],
                chapter_ids: vec![1],
                takhreej_group_ids: vec![Some(5)],
                worst_tiers: vec![2],
            };
            let books = vec![BookRangeMeta {
                id: 1,
                name: "صحيح البخاري".into(),
                short_name: "البخاري".into(),
                hadith_count: 1,
                min_id: 5,
                max_id: 5,
                start_doc: 0,
                end_doc: 1,
            }];

            let r1 = NarratorRecord {
                id: 10,
                name: "عمر بن الخطاب".into(),
                shuhrah: "عمر بن الخطاب".into(),
                grade_ibn_hajar: "صحابي".into(),
                tabaqah: "صحابي".into(),
                places: vec!["المدينة".into()],
                ..Default::default()
            };
            let r2 = NarratorRecord {
                id: 20,
                name: "الحميدي عبد الله بن الزبير".into(),
                shuhrah: "الحميدي".into(),
                grade_ibn_hajar: "ثقة حافظ".into(),
                places: vec!["مكة".into(), "المدينة".into()],
                ..Default::default()
            };

            let cii = build_cii_v3(&[(sanad_norm, matn_norm)], 9).unwrap();

            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('schema_version', ?1)",
                [HADITH_V3_SCHEMA_VERSION.as_bytes()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('books_zstd', ?1)",
                [zstd_compress_block(&serde_json::to_vec(&books).unwrap(), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('chapters_zstd', ?1)",
                [zstd_compress_block(&pack_chapters_blob(&["صحيح البخاري - كتاب بدء الوحي".into()]), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('hmeta_zstd', ?1)",
                [zstd_compress_block(&pack_hadith_meta_blob(&hmeta), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('vdict_zstd', ?1)",
                [zstd_compress_block(&vdict_raw, 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('chain_vocab_zstd', ?1)",
                [zstd_compress_block(&pack_chain_vocab(&chain_vocab), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('narrator_meta_zstd', ?1)",
                [zstd_compress_block(&pack_narrator_meta_blob(&[(10, 1, Some(-40.0), Some(23.0)), (20, 2, Some(150.0), Some(219.0))]), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('narrator_fts_zstd', ?1)",
                [zstd_compress_block(&pack_narrator_fts_blob(&[
                    normalize_hadith_arabic_for_fts("عمر بن الخطاب"),
                    normalize_hadith_arabic_for_fts("الحميدي"),
                ]), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('narrator_hadiths_zstd', ?1)",
                [zstd_compress_block(&pack_narrator_hadiths_blob(&[(10, vec![0]), (20, vec![0])]), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO meta(key, value) VALUES ('cii_meta_zstd', ?1)",
                [&cii.meta_zstd],
            )
            .unwrap();

            conn.execute(
                "INSERT INTO hadith_buckets(bucket_id, data_zstd) VALUES (0, ?1)",
                [zstd_compress_block(&pack_hadith_bucket_v3(&[(h_txt, h_matn)], &vdict), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO chain_buckets(bucket_id, data_zstd) VALUES (0, ?1)",
                [zstd_compress_block(&pack_chain_bucket_v3(&[&chains], &to_rank), 9).unwrap()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO narrator_buckets(bucket_id, data_zstd) VALUES (0, ?1)",
                [zstd_compress_block(&pack_narrator_bucket_v3(&[&r1, &r2]), 9).unwrap()],
            )
            .unwrap();
            for (bid, b) in cii.buckets_zstd.iter().enumerate() {
                conn.execute(
                    "INSERT INTO cii_buckets(bucket_id, data_zstd) VALUES (?1, ?2)",
                    rusqlite::params![bid as i64, b],
                )
                .unwrap();
            }
        }

        let session = HadithDbSession::open(&db_path).unwrap();
        let browse = search_hadiths(
            &session,
            &HadithSearchParams {
                query: "".into(),
                scope: "all".into(),
                book_ids: vec![1],
                rawi_id: None,
                grade_filter: "all".into(),
                limit: 10,
                offset: 0,
            },
        )
        .unwrap();
        assert_eq!(browse["totalMatched"], 1);
        assert_eq!(browse["items"][0]["chapterTitle"], "صحيح البخاري - كتاب بدء الوحي");
        assert_eq!(browse["items"][0]["matn"], "إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ");

        let fts_res = search_hadiths(
            &session,
            &HadithSearchParams {
                query: "الاعمال".into(),
                scope: "matn".into(),
                book_ids: vec![],
                rawi_id: None,
                grade_filter: "all".into(),
                limit: 10,
                offset: 0,
            },
        )
        .unwrap();
        assert_eq!(fts_res["totalMatched"], 1);

        let detail = get_hadith_detail(&session, 5).unwrap();
        assert_eq!(detail["chains"][0]["nodes"].as_array().unwrap().len(), 2);
        assert_eq!(detail["takhreej"].as_array().unwrap().len(), 1);

        let n_search = search_narrators(&session, "عمر", None, 10, 0).unwrap();
        assert_eq!(n_search["items"][0]["id"], 10);
        assert_eq!(n_search["totalMatched"], 1);

        // Empty / empty-quoted queries must return 0 hits, not all rows
        let empty_q = search_hadiths(
            &session,
            &HadithSearchParams {
                query: "\"\"".into(),
                scope: "all".into(),
                book_ids: vec![],
                rawi_id: None,
                grade_filter: "all".into(),
                limit: 10,
                offset: 0,
            },
        )
        .unwrap();
        assert_eq!(empty_q["totalMatched"], 0);

        // Quoted exact phrase should strip tashkeel/brackets cleanly
        let quoted_q = search_hadiths(
            &session,
            &HadithSearchParams {
                query: "\"إنما الأعمال\"".into(),
                scope: "matn".into(),
                book_ids: vec![],
                rawi_id: None,
                grade_filter: "all".into(),
                limit: 10,
                offset: 0,
            },
        )
        .unwrap();
        assert_eq!(quoted_q["totalMatched"], 1);

        // Connection overlap with missing birth year within plausible lifespan must be "unknown", not false gap_time
        let r_teacher = NarratorRecord {
            id: 1,
            name: "أبو هريرة".into(),
            date_birth: "".into(),
            date_death: "58".into(),
            ..Default::default()
        };
        let r_student = NarratorRecord {
            id: 2,
            name: "همام".into(),
            date_birth: "".into(),
            date_death: "131".into(),
            ..Default::default()
        };
        let overlap = compute_connection_overlap(
            Some(&(r_teacher, 1, Some(-7.0), Some(58.0))),
            Some(&(r_student, 2, Some(66.5), Some(131.5))),
        );
        assert_eq!(overlap["status"], "unknown");

        let n_detail = get_narrator_detail(&session, 10).unwrap();
        assert_eq!(n_detail["hadithCount"], 1);

        let tree = build_isnad_tree(
            &session,
            &HadithTreeParams {
                mode: "takhreej".into(),
                hadith_id: Some(5),
                query: "".into(),
                scope: "all".into(),
                book_ids: vec![],
                rawi_id: None,
                grade_filter: "all".into(),
                max_hadiths: 20,
            },
        )
        .unwrap();
        assert_eq!(tree["nodeCount"], 2);
        assert_eq!(tree["edgeCount"], 1);

        let _ = fs::remove_dir_all(&tmp);
    }
}
