# `hadith.db` Lossless Compression & Schema Specification (v3)

This specification records how the offline Hadith database (`hadith.db`, schema version `3`) is compiled from `hadith-master` (`267.87 MB` raw) into a compact, query-ready SQLite database (**14.45 MB** on disk, or **13.73 MB** as `hadith.db.zst`) with **100% lossless round-trip fidelity**, full BM25 column ranking (`matn 2.5 > sanad 1.0`), Takhreej clustering, and sub-millisecond to few-millisecond offline search.

---

## 1. Source Datasets Merged (Zero Data Loss)

| Source CSV File | Data Preserved Verbatim |
| --- | --- |
| `data/nine_books_data.csv` | All `68,560` hadiths across the 9 canonical books (`BookID`, chapter `title`, all `1..24` parallel `asaneed` chains per hadith, full `hadithTxt`, separated `Matn`) |
| `data/neo4j/takhreej_data.csv` | All `66,505` nine-book Takhreej cluster links (`takhreej_group_id`) |
| `data/rawi_data.csv` | Full narrator biographies (`shuhrah`, `laqab`, `kunyah`, `nasab`, `place_iqama`, `selat_karaba`, `aqeedah`, `date_birth`, `date_death`, `place_birth`, `place_death`, `place_travel`, `date_travel`, `tabaqah`, `grade_ibn_hajar`, `grade_thahabi`) |
| `data/narrators_data.csv` & `narrators-utf8.csv` | Merged across `18,861` unique narrators, including fallback grades, numeric `birth_num` / `death_num` Hijri years, and structured `places` arrays for teacher–student overlap checks |

---

## 2. Schema v3 & Binary Compression Layers

Implemented in `src-tauri/src/db/hadith_codec.rs`, `hadith_v3.rs`, `src-tauri/src/bin/build_hadith_db.rs`, and `src-tauri/src/db/hadith.rs`:

1. **Bijective 1-Byte Arabic Folding + `Matn` Copy/Patch Diff + Word Vocalization Prediction (`hadith_buckets`, 512 rows/block):**
   - `arabic_fold` encodes Arabic Unicode (`U+060C..U+0671`) and 26 frequent verbatim phrases (`صلى الله عليه وسلم`, `رضي الله عنه`, `حدثنا `, `ال`, etc.) into single bytes (`0x80..0xFF`), keeping ASCII intact and escaping non-table UTF-8 codepoints cleanly via `0x7F`.
   - `encode_matn_base_diff` encodes each unadorned `Matn` as a slice or copy/skip/literal diff against `hadithTxt` in the same row instead of storing duplicate Arabic text.
   - `VocalDict` (`vdict_zstd`, up to `16,384` frequent words) stores top-1 and top-2 vocalizations per Arabic root word so `encode_matn_marks_v3` emits compact prediction opcodes (`0=plain, 1=top1, 2=top2, 3=nibble fallback`).
   - Bucket TOC byte-lengths allow `HadithDbSession` to decode just the requested row index `O(1)` without unpacking the remaining 511 rows — shrinking **76.13 MB raw text down to 7.71 MB (`89.9%` reduction, including `vdict_zstd`)**.

2. **Custom Compressed Inverted Index (`CII-v3`: `cii_buckets`, `cii_hot`, `cii_meta_zstd`):**
   - Replaces SQLite `FTS5` (whose `detail=column` mode returned `-0.0` for `bm25()`) with front-coded 256-term Zstd-19 buckets (`cii_buckets`, `2.80 MB`), `u64`-intersected Zstd-19 bitset pairs for high-frequency terms (`df >= 1024` in `cii_hot`, `1.44 MB`), and 1-byte per-column quantized document lengths inside `cii_meta_zstd`.
   - Implements genuine length-normalized **BM25 (`matn 2.5 > sanad 1.0`)** and filters by book/narrator/strength **before** top-K scoring.

3. **Frequency-Ranked Isnad Chains (`chain_buckets`, 512 rows/block) & Global Hadith Metadata (`hmeta_zstd`):**
   - Narrator IDs are remapped by corpus frequency (`chain_vocab_zstd`) so common narrators fit in 1 varint byte inside `chain_buckets` (`0.55 MB`).
   - Sorted `hadiths.id`, delta `chapter_id`, `takhreej_group_id`, and 4-bit packed `worst_tier` nibbles live in `meta.hmeta_zstd` alongside `books_zstd` and `chapters_zstd` (`16,465` strings), removing all SQLite secondary indexes (`0` B-tree indexes).

4. **Columnar Binary Narrators & Packed Postings (`narrator_buckets`, `narrator_meta_zstd`, `narrator_fts_zstd`, `narrator_hadiths_zstd`):**
   - Narrator fields are folded with `arabic_fold` and columnar-packed in 512-row Zstd-19 buckets (`0.70 MB`), removing JSON syntax overhead.
   - Narrator search strings and delta-encoded `hadith_ids` (`narrator_hadiths_zstd`) decode lazily on demand and release cleanly on `trim_hadith_session`.

5. **SQLite Page Compaction:**
   - Built with `PRAGMA page_size = 4096` and `VACUUM` (`journal_mode = DELETE`) for zero WAL sidecar files.

---

## 3. Rebuilding & Verified Benchmarks

### Rebuild Command
```bash
node scripts/rust-cli.mjs run --release --bin build_hadith_db -- --source "./hadith-master" --out "./hadith.db" --also-zst
```

### Verified Results (`dbstat` & Round-Trip Audit)
- **100% SHA-1 Round-Trip Audit:** `68,560` hadiths (`hadithTxt` + `Matn` + chains + chapters + takhreej), `18,861` narrators, and `16,465` chapters round-tripped cleanly in `0.73s`.
- **Database Footprint:** `hadith.db` = **14.45 MB** (`15,155,200` bytes, down from `42.49 MB` in v1 and `33.34 MB` in v2); `hadith.db.zst` = **13.73 MB**.
- **Query + Selective Decode Latency:**
  - `الاعمال بالنيات` (2 hits): `0.27 ms` search + `0.86 ms` decode = **`1.13 ms`**
  - `بني الاسلام علي خمس` (17 hits): `0.31 ms` search + `3.53 ms` decode = **`3.83 ms`**
  - `الحلال بين` (23 hits): `0.19 ms` search + `5.37 ms` decode = **`5.56 ms`**
  - `الله قال رسول` (38,921 hits): `3.74 ms` search + `4.64 ms` decode = **`8.38 ms`**
