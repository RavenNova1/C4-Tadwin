use jami_al_masail::db::hadith_codec::{
    classify_narrator_tier, normalize_hadith_arabic_for_fts, pack_chapters_blob,
    split_sanad_and_matn_for_fts, unpack_chapters_blob, zstd_compress_block,
    zstd_decompress_block, NarratorRecord, CANONICAL_NINE_BOOKS,
};
use jami_al_masail::db::hadith_v3::{
    build_chain_vocab_and_rank, build_cii_v3, decode_chain_from_bucket_v3,
    decode_hadith_from_bucket_v3, execute_cii_bm25_query, lookup_term_postings_in_bucket,
    pack_chain_bucket_v3, pack_chain_vocab, pack_hadith_bucket_v3, pack_hadith_meta_blob,
    pack_narrator_bucket_v3, pack_narrator_fts_blob, pack_narrator_hadiths_blob,
    pack_narrator_meta_blob, unpack_chain_vocab, unpack_cii_meta, unpack_hadith_meta_blob,
    unpack_narrator_bucket_v3, unpack_narrator_meta_blob, BookRangeMeta, CiiTermPostingSource,
    HadithGlobalMeta, VocalDict, HADITH_V3_BUCKET_SIZE, HADITH_V3_SCHEMA_SQL,
    HADITH_V3_SCHEMA_VERSION, NARRATOR_V3_BUCKET_SIZE, VOCAL_DICT_MAX_ENTRIES,
};
use jami_al_masail::media::sha1_digest;
use rusqlite::{params, Connection};
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

const DEFAULT_SOURCE_DIR: &str = "hadith-master";
const DEFAULT_OUT_DB: &str = "hadith.db";
const ZSTD_BLOCK_LEVEL: i32 = 19;

struct HadithSourceRow {
    id: u32,
    book_id: i64,
    chapter_id: i64,
    takhreej_group_id: Option<i64>,
    chains: Vec<Vec<u32>>,
    hadith_txt: String,
    matn: String,
    sanad_norm: String,
    matn_norm: String,
    sha1_digest: [u8; 20],
}

struct NarratorBuilder {
    record: NarratorRecord,
    birth_num: Option<f64>,
    death_num: Option<f64>,
}

/// Streams RFC-4180 CSV rows from a UTF-8 file, supporting quoted multiline values.
fn parse_csv_rows(path: &Path) -> Result<Vec<Vec<String>>, String> {
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed reading {}: {e}", path.display()))?;
    let text = raw.strip_prefix('\u{FEFF}').unwrap_or(&raw);
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let bytes = text.as_bytes();
    let mut i = 0usize;

    // Iterate char boundaries safely via UTF-8 slice scanning on quotes/commas/newlines (all ASCII delimiters).
    while i < bytes.len() {
        let b = bytes[i];
        if in_quotes {
            if b == b'"' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'"' {
                    cur.push('"');
                    i += 2;
                    continue;
                }
                in_quotes = false;
                i += 1;
                continue;
            }
            let next_delim = scan_until_byte(bytes, i, b'"');
            cur.push_str(&text[i..next_delim]);
            i = next_delim;
        } else {
            match b {
                b'"' => {
                    in_quotes = true;
                    i += 1;
                }
                b',' => {
                    row.push(std::mem::take(&mut cur));
                    i += 1;
                }
                b'\r' | b'\n' => {
                    if b == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                        i += 2;
                    } else {
                        i += 1;
                    }
                    row.push(std::mem::take(&mut cur));
                    if row.len() > 1 || !row[0].is_empty() {
                        rows.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
                _ => {
                    let next_delim = scan_until_any_ascii(bytes, i);
                    cur.push_str(&text[i..next_delim]);
                    i = next_delim;
                }
            }
        }
    }
    if !cur.is_empty() || !row.is_empty() {
        row.push(cur);
        if row.len() > 1 || !row[0].is_empty() {
            rows.push(row);
        }
    }
    Ok(rows)
}

fn scan_until_byte(bytes: &[u8], start: usize, needle: u8) -> usize {
    let mut i = start;
    while i < bytes.len() && bytes[i] != needle {
        i += 1;
    }
    i
}

fn scan_until_any_ascii(bytes: &[u8], start: usize) -> usize {
    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' || b == b',' || b == b'\r' || b == b'\n' {
            break;
        }
        i += 1;
    }
    i
}

fn col(row: &[String], idx: usize) -> String {
    row.get(idx).map(|s| s.trim().to_string()).unwrap_or_default()
}

fn col_raw(row: &[String], idx: usize) -> &str {
    row.get(idx).map(|s| s.as_str()).unwrap_or("")
}

fn parse_py_string_list(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "[]" {
        return Vec::new();
    }
    let normalized = trimmed.replace('\'', "\"");
    if let Ok(vec) = serde_json::from_str::<Vec<String>>(&normalized) {
        return vec
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
    }
    trimmed
        .trim_matches(|c| c == '[' || c == ']')
        .split(',')
        .map(|s| s.trim().trim_matches(|c| c == '\'' || c == '"').trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn parse_asaneed_chains(raw: &str) -> Result<Vec<Vec<u32>>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let json_text = trimmed.replace('\'', "\"");
    let parsed: Vec<Vec<serde_json::Value>> =
        serde_json::from_str(&json_text).map_err(|e| format!("Invalid asaneed '{trimmed}': {e}"))?;
    let mut out = Vec::with_capacity(parsed.len());
    for chain in parsed {
        let mut ids = Vec::with_capacity(chain.len());
        for item in chain {
            let id = match item {
                serde_json::Value::Number(n) => n
                    .as_u64()
                    .and_then(|v| u32::try_from(v).ok())
                    .ok_or_else(|| format!("Invalid narrator id number in chain: {n}"))?,
                serde_json::Value::String(s) => s
                    .trim()
                    .parse::<u32>()
                    .map_err(|e| format!("Invalid narrator id string '{s}': {e}"))?,
                other => return Err(format!("Unexpected narrator token: {other}")),
            };
            ids.push(id);
        }
        if !ids.is_empty() {
            out.push(ids);
        }
    }
    Ok(out)
}

fn sha1_of_texts(txt: &str, matn: &str) -> [u8; 20] {
    let mut buf = Vec::with_capacity(txt.len() + 1 + matn.len());
    buf.extend_from_slice(txt.as_bytes());
    buf.push(0u8);
    buf.extend_from_slice(matn.as_bytes());
    sha1_digest(&buf)
}

fn load_merged_narrators(data_dir: &Path) -> Result<BTreeMap<u32, NarratorBuilder>, String> {
    let mut map: BTreeMap<u32, NarratorBuilder> = BTreeMap::new();

    // 1. Base: narrators-utf8.csv (rawi_index, name, grade)
    let utf8_rows = parse_csv_rows(&data_dir.join("narrators-utf8.csv"))?;
    for row in utf8_rows.iter().skip(1) {
        let Ok(id) = col(row, 0).parse::<u32>() else { continue };
        let entry = map.entry(id).or_insert_with(|| NarratorBuilder {
            record: NarratorRecord { id, ..Default::default() },
            birth_num: None,
            death_num: None,
        });
        let name = col(row, 1);
        let grade = col(row, 2);
        if !name.is_empty() {
            entry.record.name = name;
        }
        if !grade.is_empty() {
            entry.record.grade_fallback = grade;
        }
    }

    // 2. Enrich with narrators_data.csv (rawi_index, name, grade, places, birth, death, date_birth, date_death)
    let nar_rows = parse_csv_rows(&data_dir.join("narrators_data.csv"))?;
    for row in nar_rows.iter().skip(1) {
        let Ok(id) = col(row, 0).parse::<u32>() else { continue };
        let entry = map.entry(id).or_insert_with(|| NarratorBuilder {
            record: NarratorRecord { id, ..Default::default() },
            birth_num: None,
            death_num: None,
        });
        let name = col(row, 1);
        let grade = col(row, 2);
        let places = parse_py_string_list(col_raw(row, 3));
        if !name.is_empty() {
            entry.record.name = name;
        }
        if !grade.is_empty() {
            entry.record.grade_fallback = grade;
        }
        if !places.is_empty() {
            entry.record.places = places;
        }
        if let Ok(b) = col(row, 4).parse::<f64>() {
            entry.birth_num = Some(b);
        }
        if let Ok(d) = col(row, 5).parse::<f64>() {
            entry.death_num = Some(d);
        }
        let db = col(row, 6);
        let dd = col(row, 7);
        if !db.is_empty() {
            entry.record.date_birth = db;
        }
        if !dd.is_empty() {
            entry.record.date_death = dd;
        }
    }

    // 3. Full biography & scholar verdicts from rawi_data.csv (18 columns)
    let rawi_rows = parse_csv_rows(&data_dir.join("rawi_data.csv"))?;
    for row in rawi_rows.iter().skip(1) {
        let Ok(id) = col(row, 0).parse::<u32>() else { continue };
        let entry = map.entry(id).or_insert_with(|| NarratorBuilder {
            record: NarratorRecord { id, ..Default::default() },
            birth_num: None,
            death_num: None,
        });
        let assign_if_nonempty = |target: &mut String, idx: usize| {
            let v = col(row, idx);
            if !v.is_empty() {
                *target = v;
            }
        };
        assign_if_nonempty(&mut entry.record.name, 1);
        assign_if_nonempty(&mut entry.record.shuhrah, 2);
        assign_if_nonempty(&mut entry.record.laqab, 3);
        assign_if_nonempty(&mut entry.record.kunyah, 4);
        assign_if_nonempty(&mut entry.record.nasab, 5);
        assign_if_nonempty(&mut entry.record.place_iqama, 6);
        assign_if_nonempty(&mut entry.record.selat_karaba, 7);
        assign_if_nonempty(&mut entry.record.aqeedah, 8);
        assign_if_nonempty(&mut entry.record.date_birth, 9);
        assign_if_nonempty(&mut entry.record.date_death, 10);
        assign_if_nonempty(&mut entry.record.place_birth, 11);
        assign_if_nonempty(&mut entry.record.place_death, 12);
        assign_if_nonempty(&mut entry.record.place_travel, 13);
        assign_if_nonempty(&mut entry.record.date_travel, 14);
        assign_if_nonempty(&mut entry.record.tabaqah, 15);
        assign_if_nonempty(&mut entry.record.grade_ibn_hajar, 16);
        assign_if_nonempty(&mut entry.record.grade_thahabi, 17);
    }

    Ok(map)
}

fn load_takhreej_map(data_dir: &Path) -> Result<HashMap<u32, i64>, String> {
    let rows = parse_csv_rows(&data_dir.join("neo4j").join("takhreej_data.csv"))?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows.iter().skip(1) {
        if let (Ok(hid), Ok(gid)) = (col(row, 0).parse::<u32>(), col(row, 1).parse::<i64>()) {
            map.insert(hid, gid);
        }
    }
    Ok(map)
}

fn main() -> Result<(), String> {
    let started = Instant::now();
    let args: Vec<String> = env::args().skip(1).collect();
    let mut source_dir = PathBuf::from(DEFAULT_SOURCE_DIR);
    let mut out_db = PathBuf::from(DEFAULT_OUT_DB);
    let mut also_zst = false;
    let mut _detail_full = false;

    let mut idx = 0usize;
    while idx < args.len() {
        match args[idx].as_str() {
            "--source" if idx + 1 < args.len() => {
                source_dir = PathBuf::from(&args[idx + 1]);
                idx += 2;
            }
            "--out" if idx + 1 < args.len() => {
                out_db = PathBuf::from(&args[idx + 1]);
                idx += 2;
            }
            "--also-zst" => {
                also_zst = true;
                idx += 1;
            }
            "--detail-full" => {
                _detail_full = true;
                idx += 1;
            }
            other => return Err(format!("Unknown argument: {other}")),
        }
    }

    let data_dir = source_dir.join("data");
    if !data_dir.exists() {
        return Err(format!(
            "Source data dir not found: {} (usage: build_hadith_db --source <hadith-master-dir> --out <hadith.db> [--also-zst])",
            data_dir.display()
        ));
    }
    if let Some(parent) = out_db.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating output dir: {e}"))?;
    }

    println!("[1/6] Loading and merging narrator datasets...");
    let narrators = load_merged_narrators(&data_dir)?;
    println!("      Merged {} narrators.", narrators.len());

    println!("[2/6] Loading takhreej groups and nine_books_data.csv...");
    let takhreej_map = load_takhreej_map(&data_dir)?;
    let hadith_rows = parse_csv_rows(&data_dir.join("nine_books_data.csv"))?;
    let total_hadiths = hadith_rows.len().saturating_sub(1);
    println!(
        "      Parsed {} hadiths and {} takhreej links.",
        total_hadiths,
        takhreej_map.len()
    );

    println!("[3/6] Normalizing chapters, chains, book ID ranges, and text spans...");
    let mut chapter_ids: HashMap<(i64, String), i64> = HashMap::new();
    let mut chapter_titles: Vec<String> = Vec::new();
    let mut book_counts: HashMap<i64, i64> = HashMap::new();
    let mut book_ranges: HashMap<i64, (u32, u32)> = HashMap::new();
    let mut rawi_to_hadiths: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    let mut prepared: Vec<HadithSourceRow> = Vec::with_capacity(total_hadiths);
    let mut raw_text_bytes: usize = 0;

    for row in hadith_rows.iter().skip(1) {
        let id: u32 = col(row, 0)
            .parse()
            .map_err(|e| format!("Invalid hadithID '{}': {e}", col(row, 0)))?;
        let book_id: i64 = col(row, 1)
            .parse::<f64>()
            .map(|v| v.round() as i64)
            .map_err(|e| format!("Invalid BookID '{}': {e}", col(row, 1)))?;
        let chapter_title = col(row, 2);
        let chains = parse_asaneed_chains(col_raw(row, 3))?;
        let hadith_txt = col_raw(row, 4).to_string();
        let matn = col_raw(row, 5).to_string();

        raw_text_bytes += hadith_txt.len() + matn.len();
        *book_counts.entry(book_id).or_insert(0) += 1;
        book_ranges
            .entry(book_id)
            .and_modify(|(mn, mx)| {
                if id < *mn {
                    *mn = id;
                }
                if id > *mx {
                    *mx = id;
                }
            })
            .or_insert((id, id));

        let chapter_id = if let Some(&existing) = chapter_ids.get(&(book_id, chapter_title.clone())) {
            existing
        } else {
            let next_id = (chapter_titles.len() + 1) as i64;
            chapter_ids.insert((book_id, chapter_title.clone()), next_id);
            chapter_titles.push(chapter_title);
            next_id
        };

        for chain in &chains {
            for &rawi_id in chain {
                rawi_to_hadiths.entry(rawi_id).or_default().push(id);
            }
        }

        let hadith_norm_full = normalize_hadith_arabic_for_fts(&hadith_txt);
        let matn_norm_raw = normalize_hadith_arabic_for_fts(&matn);
        let (sanad_norm, matn_norm) =
            split_sanad_and_matn_for_fts(&hadith_norm_full, &matn_norm_raw);
        let digest = sha1_of_texts(&hadith_txt, &matn);

        prepared.push(HadithSourceRow {
            id,
            book_id,
            chapter_id,
            takhreej_group_id: takhreej_map.get(&id).copied(),
            chains,
            hadith_txt,
            matn,
            sanad_norm,
            matn_norm,
            sha1_digest: digest,
        });
    }

    // Sort strictly by hadith ID so adjacent rows in each bucket belong to the same book/chapter
    prepared.sort_by_key(|h| h.id);

    // Assert strictly disjoint book ID intervals so `id BETWEEN min AND max` is exact
    let mut intervals: Vec<(u32, u32, i64)> = book_ranges
        .iter()
        .map(|(&bid, &(mn, mx))| (mn, mx, bid))
        .collect();
    intervals.sort_unstable();
    for win in intervals.windows(2) {
        if win[0].1 >= win[1].0 {
            return Err(format!(
                "Book ID intervals overlap: book {} ({}..{}) vs book {} ({}..{})",
                win[0].2, win[0].0, win[0].1, win[1].2, win[1].0, win[1].1
            ));
        }
    }

    for ids in rawi_to_hadiths.values_mut() {
        ids.sort_unstable();
        ids.dedup();
    }

    // Build narrator metadata, tiers, and FTS strings (sorted by id)
    let mut narrator_tier_map: HashMap<u32, u8> = HashMap::with_capacity(narrators.len());
    let mut narrator_meta_rows: Vec<(u32, u8, Option<f64>, Option<f64>)> =
        Vec::with_capacity(narrators.len());
    let mut narrator_refs: Vec<&NarratorRecord> = Vec::with_capacity(narrators.len());
    let mut narrator_searchable: Vec<String> = Vec::with_capacity(narrators.len());

    for (&id, nb) in &narrators {
        let tier = classify_narrator_tier(
            &nb.record.grade_ibn_hajar,
            &nb.record.grade_fallback,
            &nb.record.grade_thahabi,
            &nb.record.tabaqah,
        );
        narrator_tier_map.insert(id, tier);
        narrator_meta_rows.push((id, tier, nb.birth_num, nb.death_num));
        narrator_refs.push(&nb.record);
        narrator_searchable.push(format!(
            "{}\t{}\t{}\t{}\t{}",
            normalize_hadith_arabic_for_fts(&nb.record.shuhrah),
            normalize_hadith_arabic_for_fts(&nb.record.name),
            normalize_hadith_arabic_for_fts(&nb.record.kunyah),
            normalize_hadith_arabic_for_fts(&nb.record.laqab),
            normalize_hadith_arabic_for_fts(&nb.record.nasab),
        ));
    }

    // Compute contiguous doc_idx ranges per book & id -> doc_idx mapping
    let mut id_to_doc: HashMap<u32, u32> = HashMap::with_capacity(prepared.len());
    let mut book_doc_bounds: HashMap<i64, (usize, usize)> = HashMap::new();
    for (doc_idx, h) in prepared.iter().enumerate() {
        id_to_doc.insert(h.id, doc_idx as u32);
        let entry = book_doc_bounds.entry(h.book_id).or_insert((doc_idx, doc_idx + 1));
        if doc_idx < entry.0 {
            entry.0 = doc_idx;
        }
        if doc_idx + 1 > entry.1 {
            entry.1 = doc_idx + 1;
        }
    }
    let books_meta: Vec<BookRangeMeta> = CANONICAL_NINE_BOOKS
        .iter()
        .map(|&(bid, name, short_name)| {
            let cnt = *book_counts.get(&bid).unwrap_or(&0);
            let (min_id, max_id) = book_ranges.get(&bid).copied().unwrap_or((0, 0));
            let (start_doc, end_doc) = book_doc_bounds.get(&bid).copied().unwrap_or((0, 0));
            BookRangeMeta {
                id: bid,
                name: name.to_string(),
                short_name: short_name.to_string(),
                hadith_count: cnt,
                min_id: min_id as i64,
                max_id: max_id as i64,
                start_doc,
                end_doc,
            }
        })
        .collect();

    // Map narrator_hadiths to sorted dense doc_idx (0..N)
    let mut rawi_doc_entries: Vec<(u32, Vec<u32>)> = Vec::with_capacity(rawi_to_hadiths.len());
    for (&rawi_id, hids) in &rawi_to_hadiths {
        let mut docs: Vec<u32> = hids
            .iter()
            .filter_map(|hid| id_to_doc.get(hid).copied())
            .collect();
        docs.sort_unstable();
        docs.dedup();
        rawi_doc_entries.push((rawi_id, docs));
    }

    // Compute worst_tier per hadith using strongest valid chain (min over chains of max narrator tier in chain).
    let compute_worst_tier = |chains: &[Vec<u32>]| -> u8 {
        let mut best_chain_worst: Option<u8> = None;
        for ch in chains {
            if ch.is_empty() {
                continue;
            }
            let chain_worst = ch
                .iter()
                .map(|nid| narrator_tier_map.get(nid).copied().unwrap_or(15).min(15))
                .max()
                .unwrap_or(15);
            best_chain_worst = Some(match best_chain_worst {
                Some(prev) => prev.min(chain_worst),
                None => chain_worst,
            });
        }
        best_chain_worst.unwrap_or(15)
    };

    println!("[4/6] Training VocalDict, building CII-v3 BM25 index & compressing Schema v3 buckets...");
    let matn_refs: Vec<&str> = prepared.iter().map(|h| h.matn.as_str()).collect();
    let (vdict, vdict_raw) = VocalDict::build(&matn_refs, VOCAL_DICT_MAX_ENTRIES);
    let vdict_zstd =
        zstd_compress_block(&vdict_raw, ZSTD_BLOCK_LEVEL).map_err(|e| format!("{e:?}"))?;

    let all_chains_owned: Vec<Vec<Vec<u32>>> = prepared.iter().map(|h| h.chains.clone()).collect();
    let (chain_vocab, chain_to_rank) = build_chain_vocab_and_rank(&all_chains_owned);
    let chain_vocab_zstd = zstd_compress_block(&pack_chain_vocab(&chain_vocab), ZSTD_BLOCK_LEVEL)
        .map_err(|e| format!("{e:?}"))?;

    let global_meta = HadithGlobalMeta {
        hadith_ids: prepared.iter().map(|h| h.id).collect(),
        chapter_ids: prepared.iter().map(|h| h.chapter_id as u32).collect(),
        takhreej_group_ids: prepared
            .iter()
            .map(|h| h.takhreej_group_id.map(|g| g as u32))
            .collect(),
        worst_tiers: prepared
            .iter()
            .map(|h| compute_worst_tier(&h.chains))
            .collect(),
    };
    let hmeta_zstd = zstd_compress_block(&pack_hadith_meta_blob(&global_meta), ZSTD_BLOCK_LEVEL)
        .map_err(|e| format!("{e:?}"))?;

    let chapters_zstd = zstd_compress_block(&pack_chapters_blob(&chapter_titles), ZSTD_BLOCK_LEVEL)
        .map_err(|e| format!("{e:?}"))?;
    let books_json =
        serde_json::to_vec(&books_meta).map_err(|e| format!("Serialize books error: {e}"))?;
    let books_zstd =
        zstd_compress_block(&books_json, ZSTD_BLOCK_LEVEL).map_err(|e| format!("{e:?}"))?;
    let narrator_meta_zstd = zstd_compress_block(
        &pack_narrator_meta_blob(&narrator_meta_rows),
        ZSTD_BLOCK_LEVEL,
    )
    .map_err(|e| format!("{e:?}"))?;
    let narrator_fts_zstd = zstd_compress_block(
        &pack_narrator_fts_blob(&narrator_searchable),
        ZSTD_BLOCK_LEVEL,
    )
    .map_err(|e| format!("{e:?}"))?;
    let narrator_hadiths_zstd = zstd_compress_block(
        &pack_narrator_hadiths_blob(&rawi_doc_entries),
        ZSTD_BLOCK_LEVEL,
    )
    .map_err(|e| format!("{e:?}"))?;

    let docs_norm: Vec<(String, String)> = prepared
        .iter()
        .map(|h| (h.sanad_norm.clone(), h.matn_norm.clone()))
        .collect();
    let cii = build_cii_v3(&docs_norm, ZSTD_BLOCK_LEVEL).map_err(|e| format!("{e:?}"))?;

    let tmp_db = out_db.with_extension("db.tmp");
    let _ = fs::remove_file(&tmp_db);
    let _ = fs::remove_file(format!("{}-wal", tmp_db.display()));
    let _ = fs::remove_file(format!("{}-shm", tmp_db.display()));

    let mut conn =
        Connection::open(&tmp_db).map_err(|e| format!("Failed opening tmp DB: {e}"))?;
    conn.execute_batch(
        "PRAGMA page_size = 4096;
         PRAGMA journal_mode = OFF;
         PRAGMA synchronous = OFF;
         PRAGMA temp_store = MEMORY;
         PRAGMA cache_size = -131072;",
    )
    .map_err(|e| format!("Pragma setup error: {e}"))?;
    conn.execute_batch(HADITH_V3_SCHEMA_SQL)
        .map_err(|e| format!("Schema error: {e}"))?;

    let mut compressed_payload_bytes: usize = 0;
    let mut compressed_chains_bytes: usize = 0;
    let mut compressed_narrator_bytes: usize = 0;
    let mut compressed_cii_bytes: usize = cii.meta_zstd.len();

    {
        let tx = conn.transaction().map_err(|e| format!("Tx begin error: {e}"))?;

        let meta_kv: [(&str, &[u8]); 10] = [
            ("schema_version", HADITH_V3_SCHEMA_VERSION.as_bytes()),
            ("books_zstd", &books_zstd),
            ("chapters_zstd", &chapters_zstd),
            ("hmeta_zstd", &hmeta_zstd),
            ("vdict_zstd", &vdict_zstd),
            ("chain_vocab_zstd", &chain_vocab_zstd),
            ("narrator_meta_zstd", &narrator_meta_zstd),
            ("narrator_fts_zstd", &narrator_fts_zstd),
            ("narrator_hadiths_zstd", &narrator_hadiths_zstd),
            ("cii_meta_zstd", &cii.meta_zstd),
        ];
        {
            let mut m_stmt = tx
                .prepare("INSERT INTO meta(key, value) VALUES (?1, ?2)")
                .map_err(|e| format!("Meta prepare: {e}"))?;
            for (k, v) in meta_kv {
                m_stmt
                    .execute(params![k, v])
                    .map_err(|e| format!("Meta insert {k}: {e}"))?;
            }
        }

        {
            let mut hb_stmt = tx
                .prepare("INSERT INTO hadith_buckets(bucket_id, data_zstd) VALUES (?1, ?2)")
                .map_err(|e| format!("Hadith bucket prepare: {e}"))?;
            let mut cb_stmt = tx
                .prepare("INSERT INTO chain_buckets(bucket_id, data_zstd) VALUES (?1, ?2)")
                .map_err(|e| format!("Chain bucket prepare: {e}"))?;

            for (bucket_id_idx, chunk) in prepared.chunks(HADITH_V3_BUCKET_SIZE).enumerate() {
                let bucket_id = bucket_id_idx as i64;
                let pairs: Vec<(String, String)> = chunk
                    .iter()
                    .map(|h| (h.hadith_txt.clone(), h.matn.clone()))
                    .collect();
                let packed_bucket = pack_hadith_bucket_v3(&pairs, &vdict);
                let data_zstd = zstd_compress_block(&packed_bucket, ZSTD_BLOCK_LEVEL)
                    .map_err(|e| format!("{e:?}"))?;
                compressed_payload_bytes += data_zstd.len();
                hb_stmt
                    .execute(params![bucket_id, data_zstd])
                    .map_err(|e| format!("Hadith bucket insert {bucket_id}: {e}"))?;

                let chain_refs: Vec<&Vec<Vec<u32>>> = chunk.iter().map(|h| &h.chains).collect();
                let packed_chains = pack_chain_bucket_v3(&chain_refs, &chain_to_rank);
                let chains_zstd = zstd_compress_block(&packed_chains, ZSTD_BLOCK_LEVEL)
                    .map_err(|e| format!("{e:?}"))?;
                compressed_chains_bytes += chains_zstd.len();
                cb_stmt
                    .execute(params![bucket_id, chains_zstd])
                    .map_err(|e| format!("Chain bucket insert {bucket_id}: {e}"))?;
            }
        }

        {
            let mut nb_stmt = tx
                .prepare("INSERT INTO narrator_buckets(bucket_id, data_zstd) VALUES (?1, ?2)")
                .map_err(|e| format!("Narrator bucket prepare: {e}"))?;
            for (bucket_id_idx, chunk) in narrator_refs.chunks(NARRATOR_V3_BUCKET_SIZE).enumerate() {
                let bucket_id = bucket_id_idx as i64;
                let packed = pack_narrator_bucket_v3(chunk);
                let data_zstd = zstd_compress_block(&packed, ZSTD_BLOCK_LEVEL)
                    .map_err(|e| format!("{e:?}"))?;
                compressed_narrator_bytes += data_zstd.len();
                nb_stmt
                    .execute(params![bucket_id, data_zstd])
                    .map_err(|e| format!("Narrator bucket insert {bucket_id}: {e}"))?;
            }
        }

        {
            let mut cii_b_stmt = tx
                .prepare("INSERT INTO cii_buckets(bucket_id, data_zstd) VALUES (?1, ?2)")
                .map_err(|e| format!("CII bucket prepare: {e}"))?;
            for (bid, blob) in cii.buckets_zstd.iter().enumerate() {
                compressed_cii_bytes += blob.len();
                cii_b_stmt
                    .execute(params![bid as i64, blob])
                    .map_err(|e| format!("CII bucket insert {bid}: {e}"))?;
            }

            let mut cii_h_stmt = tx
                .prepare("INSERT INTO cii_hot(term_id, data_zstd) VALUES (?1, ?2)")
                .map_err(|e| format!("CII hot prepare: {e}"))?;
            for (term_id, blob) in &cii.hot_rows {
                compressed_cii_bytes += blob.len();
                cii_h_stmt
                    .execute(params![*term_id as i64, blob])
                    .map_err(|e| format!("CII hot insert {term_id}: {e}"))?;
            }
        }

        let stats = json!({
            "schemaVersion": 3,
            "hadithCount": prepared.len(),
            "narratorCount": narrator_refs.len(),
            "chapterCount": chapter_titles.len(),
            "takhreejCount": takhreej_map.len(),
            "rawTextBytes": raw_text_bytes,
            "compressedPayloadBytes": compressed_payload_bytes,
            "vdictZstdBytes": vdict_zstd.len(),
            "compressedChainsBytes": compressed_chains_bytes,
            "compressedNarratorBytes": compressed_narrator_bytes,
            "compressedCiiBytes": compressed_cii_bytes,
            "chaptersZstdBytes": chapters_zstd.len(),
            "hadithBucketSize": HADITH_V3_BUCKET_SIZE,
            "narratorBucketSize": NARRATOR_V3_BUCKET_SIZE,
            "ftsEngine": "CII-v3 (BM25 matn 2.5, sanad 1.0)",
        });
        tx.execute(
            "INSERT INTO meta(key, value) VALUES (?1, ?2)",
            params!["compression_stats", stats.to_string().as_bytes()],
        )
        .map_err(|e| format!("Meta stats error: {e}"))?;

        tx.commit().map_err(|e| format!("Tx commit error: {e}"))?;
    }

    println!("[5/6] Compacting SQLite pages (VACUUM)...");
    conn.execute_batch("PRAGMA journal_mode = DELETE; VACUUM;")
        .map_err(|e| format!("VACUUM error: {e}"))?;
    drop(conn);

    if out_db.exists() {
        fs::remove_file(&out_db).map_err(|e| format!("Replace old out_db error: {e}"))?;
    }
    fs::rename(&tmp_db, &out_db).map_err(|e| format!("Rename tmp_db error: {e}"))?;

    let final_db_bytes = fs::metadata(&out_db)
        .map_err(|e| format!("Stat out_db error: {e}"))?
        .len();

    println!("[6/6] Running 100% lossless round-trip audit & CII-v3 BM25 latency benchmark...");
    verify_lossless_and_benchmark(&out_db, &prepared, &narrators, &chapter_titles)?;

    if also_zst {
        let zst_path = PathBuf::from(format!("{}.zst", out_db.display()));
        let db_bytes = fs::read(&out_db).map_err(|e| format!("Read final db error: {e}"))?;
        let zst_bytes = zstd::bulk::compress(&db_bytes, 19)
            .map_err(|e| format!("Zstd archive compress error: {e}"))?;
        fs::write(&zst_path, &zst_bytes)
            .map_err(|e| format!("Write zst error: {e}"))?;
        println!(
            "      Archive {}: {:.2} MB",
            zst_path.display(),
            zst_bytes.len() as f64 / 1_048_576.0
        );
    }

    println!("\n=== BUILD COMPLETE ({:.2}s) ===", started.elapsed().as_secs_f64());
    println!("Output SQLite DB : {}", out_db.display());
    println!(
        "Final DB size    : {:.2} MB ({} bytes)",
        final_db_bytes as f64 / 1_048_576.0,
        final_db_bytes
    );
    println!(
        "Raw text bytes   : {:.2} MB -> Payload Zstd (+vdict): {:.2} MB ({:.1}% saved)",
        raw_text_bytes as f64 / 1_048_576.0,
        (compressed_payload_bytes + vdict_zstd.len()) as f64 / 1_048_576.0,
        100.0 * (1.0 - (compressed_payload_bytes + vdict_zstd.len()) as f64 / raw_text_bytes as f64)
    );
    Ok(())
}

fn verify_lossless_and_benchmark(
    db_path: &Path,
    expected_hadiths: &[HadithSourceRow],
    expected_narrators: &BTreeMap<u32, NarratorBuilder>,
    expected_chapters: &[String],
) -> Result<(), String> {
    let conn = Connection::open(db_path).map_err(|e| format!("Verify open error: {e}"))?;

    let read_meta = |key: &str| -> Result<Vec<u8>, String> {
        let blob: Vec<u8> = conn
            .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
            .map_err(|e| format!("Read meta {key} error: {e}"))?;
        zstd_decompress_block(&blob, 32 * 1024 * 1024).map_err(|e| format!("{e:?}"))
    };

    // 1. Verify chapters & global meta
    let decoded_chapters = unpack_chapters_blob(&read_meta("chapters_zstd")?).map_err(|e| format!("{e:?}"))?;
    if decoded_chapters.as_slice() != expected_chapters {
        return Err("Chapters mismatch after decompression".into());
    }
    let hmeta = unpack_hadith_meta_blob(&read_meta("hmeta_zstd")?).map_err(|e| format!("{e:?}"))?;
    if hmeta.hadith_ids.len() != expected_hadiths.len() {
        return Err("hmeta count mismatch".into());
    }
    let vdict = VocalDict::unpack(&read_meta("vdict_zstd")?).map_err(|e| format!("{e:?}"))?;
    let chain_vocab = unpack_chain_vocab(&read_meta("chain_vocab_zstd")?).map_err(|e| format!("{e:?}"))?;
    let cii_meta = unpack_cii_meta(&read_meta("cii_meta_zstd")?).map_err(|e| format!("{e:?}"))?;

    // 2. Verify every single hadith SHA-1 + metadata + chains via selective bucket decode
    let verify_start = Instant::now();
    let mut raw_hadith_buckets: HashMap<i64, Vec<u8>> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT bucket_id, data_zstd FROM hadith_buckets")
            .map_err(|e| format!("{e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))
            .map_err(|e| format!("{e}"))?;
        for r in rows {
            let (bid, zst) = r.map_err(|e| format!("{e}"))?;
            raw_hadith_buckets.insert(
                bid,
                zstd_decompress_block(&zst, 16 * 1024 * 1024).map_err(|e| format!("{e:?}"))?,
            );
        }
    }
    let mut raw_chain_buckets: HashMap<i64, Vec<u8>> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT bucket_id, data_zstd FROM chain_buckets")
            .map_err(|e| format!("{e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))
            .map_err(|e| format!("{e}"))?;
        for r in rows {
            let (bid, zst) = r.map_err(|e| format!("{e}"))?;
            raw_chain_buckets.insert(
                bid,
                zstd_decompress_block(&zst, 8 * 1024 * 1024).map_err(|e| format!("{e:?}"))?,
            );
        }
    }

    for (doc_idx, exp) in expected_hadiths.iter().enumerate() {
        if hmeta.hadith_ids[doc_idx] != exp.id
            || hmeta.chapter_ids[doc_idx] as i64 != exp.chapter_id
            || hmeta.takhreej_group_ids[doc_idx].map(|g| g as i64) != exp.takhreej_group_id
        {
            return Err(format!("Meta mismatch at doc_idx {doc_idx} (id {})", exp.id));
        }
        let bid = (doc_idx / HADITH_V3_BUCKET_SIZE) as i64;
        let bidx = doc_idx % HADITH_V3_BUCKET_SIZE;
        let h_raw = raw_hadith_buckets
            .get(&bid)
            .ok_or_else(|| format!("Missing hadith bucket {bid}"))?;
        let (txt, matn) =
            decode_hadith_from_bucket_v3(h_raw, bidx, &vdict).map_err(|e| format!("{e:?}"))?;
        if sha1_of_texts(&txt, &matn) != exp.sha1_digest {
            return Err(format!("SHA-1 mismatch after v3 decompression for hadith {}", exp.id));
        }
        let c_raw = raw_chain_buckets
            .get(&bid)
            .ok_or_else(|| format!("Missing chain bucket {bid}"))?;
        let dec_chains =
            decode_chain_from_bucket_v3(c_raw, bidx, &chain_vocab).map_err(|e| format!("{e:?}"))?;
        if dec_chains != exp.chains {
            return Err(format!("Chain mismatch for hadith {}", exp.id));
        }
    }

    // 3. Verify all 18,861 narrators
    let nmeta = unpack_narrator_meta_blob(&read_meta("narrator_meta_zstd")?).map_err(|e| format!("{e:?}"))?;
    let mut n_stmt = conn
        .prepare("SELECT bucket_id, data_zstd FROM narrator_buckets ORDER BY bucket_id ASC")
        .map_err(|e| format!("{e}"))?;
    let nb_rows = n_stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))
        .map_err(|e| format!("{e}"))?;
    let mut decoded_narrators: Vec<NarratorRecord> = Vec::with_capacity(expected_narrators.len());
    for r in nb_rows {
        let (_, zst) = r.map_err(|e| format!("{e}"))?;
        let raw = zstd_decompress_block(&zst, 16 * 1024 * 1024).map_err(|e| format!("{e:?}"))?;
        decoded_narrators.extend(unpack_narrator_bucket_v3(&raw).map_err(|e| format!("{e:?}"))?);
    }
    if decoded_narrators.len() != expected_narrators.len() || nmeta.len() != expected_narrators.len() {
        return Err("Narrator count mismatch in v3 verify".into());
    }
    for (idx, ((&exp_id, exp_nb), dec_rec)) in expected_narrators
        .iter()
        .zip(decoded_narrators.iter())
        .enumerate()
    {
        if nmeta[idx].0 != exp_id || dec_rec != &exp_nb.record {
            return Err(format!("Narrator {exp_id} mismatch at idx {idx}"));
        }
    }

    println!(
        "      100% VERIFIED LOSSLESS: {} hadiths + {} narrators + {} chapters round-tripped in {:.2}s!",
        expected_hadiths.len(),
        decoded_narrators.len(),
        decoded_chapters.len(),
        verify_start.elapsed().as_secs_f64()
    );

    // 4. CII-v3 BM25 + selective bucket decode benchmark
    let queries = ["الاعمال بالنيات", "بني الاسلام علي خمس", "الحلال بين", "الله قال رسول"];
    let mut cii_b_stmt = conn
        .prepare("SELECT data_zstd FROM cii_buckets WHERE bucket_id = ?1")
        .map_err(|e| format!("{e}"))?;
    let mut cii_h_stmt = conn
        .prepare("SELECT data_zstd FROM cii_hot WHERE term_id = ?1")
        .map_err(|e| format!("{e}"))?;
    let mut hb_stmt = conn
        .prepare("SELECT data_zstd FROM hadith_buckets WHERE bucket_id = ?1")
        .map_err(|e| format!("{e}"))?;
    let bitset_stride = ((cii_meta.n_docs as usize) + 7) / 8;

    for q in queries {
        let t0 = Instant::now();
        let norm = normalize_hadith_arabic_for_fts(q);
        let tokens: Vec<&str> = norm.split_whitespace().collect();
        let mut sources = Vec::with_capacity(tokens.len());
        let mut miss = false;
        for tok in tokens {
            if let Ok(hi) = cii_meta.hot_terms.binary_search_by(|h| h.term.as_str().cmp(tok)) {
                let ht = &cii_meta.hot_terms[hi];
                let zst: Vec<u8> = cii_h_stmt.query_row([ht.term_id], |r| r.get(0)).map_err(|e| format!("{e}"))?;
                let bs = zstd_decompress_block(&zst, 4 * 1024 * 1024).map_err(|e| format!("{e:?}"))?;
                sources.push(CiiTermPostingSource::Hot {
                    df: ht.df,
                    bitset_pair: bs,
                    bitset_stride,
                });
            } else {
                let bid = cii_meta
                    .bucket_first_terms
                    .partition_point(|ft| ft.as_str() <= tok)
                    .saturating_sub(1);
                let zst: Vec<u8> = cii_b_stmt.query_row([bid as i64], |r| r.get(0)).map_err(|e| format!("{e}"))?;
                let raw = zstd_decompress_block(&zst, 4 * 1024 * 1024).map_err(|e| format!("{e:?}"))?;
                match lookup_term_postings_in_bucket(&raw, tok).map_err(|e| format!("{e:?}"))? {
                    Some(postings) => sources.push(CiiTermPostingSource::Normal {
                        df: postings.len() as u32,
                        postings,
                    }),
                    None => {
                        miss = true;
                        break;
                    }
                }
            }
        }
        let ranked = if miss {
            Vec::new()
        } else {
            execute_cii_bm25_query(&cii_meta, sources, false, |_| true)
        };
        let search_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let t1 = Instant::now();
        let mut hb_cache: HashMap<i64, Vec<u8>> = HashMap::new();
        for &doc_idx in ranked.iter().take(20) {
            let bid = (doc_idx as usize / HADITH_V3_BUCKET_SIZE) as i64;
            let bidx = (doc_idx as usize) % HADITH_V3_BUCKET_SIZE;
            if !hb_cache.contains_key(&bid) {
                let zst: Vec<u8> = hb_stmt.query_row([bid], |r| r.get(0)).map_err(|e| format!("{e}"))?;
                let raw = zstd_decompress_block(&zst, 16 * 1024 * 1024).map_err(|e| format!("{e:?}"))?;
                hb_cache.insert(bid, raw);
            }
            let _ = decode_hadith_from_bucket_v3(hb_cache.get(&bid).unwrap(), bidx, &vdict)
                .map_err(|e| format!("{e:?}"))?;
        }
        let total_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let decode_ms = t1.elapsed().as_secs_f64() * 1000.0;
        println!(
            "      Bench '{}' -> {} matched (search {:.2} ms + decode 20 hits {:.2} ms = {:.2} ms total)",
            q,
            ranked.len(),
            search_ms,
            decode_ms,
            total_ms
        );
    }

    Ok(())
}
