# `hadith.db` Lossless Compression & Schema Specification (v3)

This document records how the offline Hadith database (`hadith.db`, schema version `3`) is built once from `hadith-master` (`267.87 MB` raw) into a compact, query-ready SQLite database (**14.45 MB** on disk, or **13.73 MB** as `hadith.db.zst`) with **zero data loss**, full BM25 column ranking (`matn 2.5 > sanad 1.0`), and sub-millisecond to few-millisecond offline search.

---

## 1. Source Datasets Merged (Zero Loss)

| File | Contribution Preserved |
| --- | --- |
| `data/nine_books_data.csv` | All `68,560` hadiths across the 9 canonical books (`BookID`, chapter `title`, all `1..24` parallel `asaneed` chains per hadith, full `hadithTxt`, separated `Matn`) |
| `data/neo4j/takhreej_data.csv` | All `66,505` nine-book takhreej cluster links (`takhreej_group_id`) |
| `data/rawi_data.csv` | Full narrator biographies (`shuhrah`, `laqab`, `kunyah`, `nasab`, `place_iqama`, `selat_karaba`, `aqeedah`, `date_birth`, `date_death`, `place_birth`, `place_death`, `place_travel`, `date_travel`, `tabaqah`, `grade_ibn_hajar`, `grade_thahabi`) |
| `data/narrators_data.csv` & `narrators-utf8.csv` | Merged to reach all `18,861` unique narrators, adding fallback `grade`, numeric `birth_num` / `death_num` Hijri years, and structured `places` arrays for teacher–student overlap checks |

---

## 2. Schema v3 & Compression Techniques

Implemented in [`hadith_codec.rs`](../src-tauri/src/db/hadith_codec.rs), [`hadith_v3.rs`](../src-tauri/src/db/hadith_v3.rs), [`build_hadith_db.rs`](../src-tauri/src/bin/build_hadith_db.rs), and [`hadith.rs`](../src-tauri/src/db/hadith.rs):

1. **Bijective 1-Byte Arabic Folding + `Matn` Copy/Patch Diff + Word Vocalization Prediction (`hadith_buckets`, 512 rows/block):**
   - `arabic_fold` folds Arabic Unicode (`U+060C..U+0671`) and 26 frequent phrases into single bytes (`0x80..0xFF`), preserving ASCII and escaping any other UTF-8 codepoint bijectively via `0x7F`.
   - `encode_matn_base_diff` encodes each unadorned `Matn` as a substring slice or copy/skip/literal diff against `hadithTxt` in the same row instead of storing duplicate Arabic text.
   - `VocalDict` (`vdict_zstd`, up to `16,384` frequent words) stores top-1 and top-2 vocalizations per Arabic base word so `encode_matn_marks_v3` emits single-byte prediction opcodes (`0=plain, 1=top1, 2=top2, 3=nibble fallback`), with a full sparse fallback (`0x00`) for any edge case.
   - Selective TOC lengths inside each 512-row bucket let queries decode just the requested `bucket_idx` without unfolding the remaining 511 rows—shrinking **76.13 MB raw text down to 7.71 MB (`89.9%` saved, including `vdict_zstd`)**.
2. **Custom Compressed Inverted Index (`CII-v3`: `cii_buckets`, `cii_hot`, `cii_meta_zstd`):**
   - Replaces SQLite `FTS5` (whose `detail=column` mode returned `-0.0` for `bm25()`) with front-coded 256-term Zstd-19 buckets (`cii_buckets`, `2.80 MB`), `u64`-intersected Zstd-19 bitset pairs for high-frequency stopwords (`df >= 1024` in `cii_hot`, `1.44 MB`), and 1-byte per-column quantized document lengths inside `cii_meta_zstd`.
   - Restores genuine length-normalized **BM25 (`matn 2.5 > sanad 1.0`)** and filters by book/narrator/strength **before** ranking (eliminating candidate truncation).
3. **Frequency-Ranked Isnad Chains (`chain_buckets`, 512 rows/block) & Global Hadith Metadata (`hmeta_zstd`):**
   - Active narrator IDs are remapped by corpus frequency (`chain_vocab_zstd`) so common narrators fit in 1 varint byte inside `chain_buckets` (`0.55 MB`).
   - Sorted `hadiths.id`, delta `chapter_id`, `takhreej_group_id`, and 4-bit packed `worst_tier` nibbles live in `meta.hmeta_zstd`, alongside `books_zstd` and `chapters_zstd` (`16,465` strings), eliminating SQLite B-trees and secondary indexes (`0` indexes).
4. **Columnar Binary Narrators & Packed Index (`narrator_buckets`, `narrator_meta_zstd`, `narrator_fts_zstd`, `narrator_hadiths_zstd`):**
   - `NarratorRecord` fields are folded with `arabic_fold` and grouped column-by-column in 512-row Zstd-19 buckets (`0.70 MB`), removing all JSON syntax overhead.
   - Narrator search strings and dense delta-encoded `hadith_ids` (`narrator_hadiths_zstd`) are lazily decoded in `HadithDbSession` and released by `trim_hadith_session`.
5. **Compaction:**
   - Built with `PRAGMA page_size = 4096` and `VACUUM` (`journal_mode = DELETE`) for zero WAL sidecars.

---

## 3. Rebuilding & Verified Results

Command:

```bash
node scripts/rust-cli.mjs run --release --bin build_hadith_db -- --source "./hadith-master" --out "./hadith.db" --also-zst
```

Verified measurements on Schema v3 (`dbstat` & build benchmark):
- **100% Round-Trip Audit:** `68,560` hadiths (SHA-1 verified on decoded `hadithTxt` + `Matn` + exact chains/chapters/takhreej), `18,861` narrators, and `16,465` chapters round-tripped cleanly in `0.73s`.
- **Sizes:** `hadith.db` = **14.45 MB** (`15,155,200` bytes, down from `42.49 MB` in v1 and `33.34 MB` in v2); `hadith.db.zst` = **13.73 MB**.
  - Payload Zstd (`hadith_buckets` + `vdict_zstd`): **7.71 MB** (`89.9%` saved vs `76.13 MB` raw text).
- **Query + Selective Decode Latency:**
  - `الاعمال بالنيات` (2 hits): `0.27 ms` search + `0.86 ms` decode = `1.13 ms`
  - `بني الاسلام علي خمس` (17 hits): `0.31 ms` search + `3.53 ms` decode = `3.83 ms`
  - `الحلال بين` (23 hits): `0.19 ms` search + `5.37 ms` decode = `5.56 ms`
  - `الله قال رسول` (38,921 hits): `3.74 ms` search + `4.64 ms` decode = `8.38 ms`
