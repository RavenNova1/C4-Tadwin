# AlJami Complete Compression & Footprint Blueprint

> Complete technical specification so any engineer or AI assistant can understand, audit, or recreate every compression layer across `hadith.db`, `aljami.db`, frontend bundle splitting, and `jami-al-masail.exe` cleanly and losslessly.

---

## 1. `hadith.db` Schema v3 (~33.34 MB -> 14.45 MB / `15,155,200` B)

Implementation: `src-tauri/src/db/hadith_v3.rs`, `hadith_codec.rs`, `hadith.rs`, `src-tauri/src/bin/build_hadith_db.rs`

### A. Schema & Bucket Layout (`HADITH_V3_SCHEMA_VERSION = "3"`)
Instead of storing per-row FTS5 trees (`13.51 MB`) and small 64-row text buckets, all 68,560 hadiths and 18,861 narrators live in 6 tables:
- `meta (key PRIMARY KEY, value BLOB)`: `schema_version`, `books_zstd`, `chapters_zstd`, `hmeta_zstd`, `vdict_zstd`, `chain_vocab_zstd`, `narrator_meta_zstd`, `narrator_fts_zstd`, `narrator_hadiths_zstd`, `cii_meta_zstd`, `compression_stats`.
- `hadith_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)`: **512 hadiths per bucket** (`HADITH_V3_BUCKET_SIZE = 512`).
- `chain_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)`: **512 rows per bucket**.
- `narrator_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)`: **512 narrators per bucket** (`NARRATOR_V3_BUCKET_SIZE = 512`).
- `cii_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)`: **256 inverted-index terms per bucket** (`CII_TERMS_PER_BUCKET = 256`).
- `cii_hot (term_id INTEGER PRIMARY KEY, data_zstd BLOB)`: dense roaring-style bitsets for high-frequency terms (`df >= 1024`, `CII_HOT_DF_THRESHOLD`).

### B. Lossless Arabic Text & Matn Transforms (`pack_hadith_bucket_v3`)
Each bucket packs parallel arrays with `uvarint` length tables for selective O(1) decoding of a single `bucket_idx`:
1. **Bijective 1-Byte Arabic Folding (`arabic_fold` / `arabic_unfold`):**
   - Greedily replaces 26 high-frequency verbatim Arabic phrases (`FOLD_PHRASES`, e.g. `صلى الله عليه وسلم`, `رضي الله عنه`, `حدثنا `, `ال`) with single bytes `0xE6..=0xFF`.
   - Maps Unicode Arabic range `U+060C..=0x0671` into single bytes `0x80..0xE5`, keeping ASCII `< 0x7F` verbatim and escaping any other codepoint via `0x7F` + UTF-8. Cuts 2-byte UTF-8 Arabic text nearly in half with 100% bijective SHA-1 identity.
2. **Matn Base Diff Against Full Text (`encode_matn_base_diff`):**
   - Stores only the slice/delta differences of consonantal `matn_base` relative to `hadithTxt` instead of duplicating overlapping Arabic text twice.
3. **Vocalization Prediction Dictionary (`VocalDict`, max `16,384` entries) + Dense Diacritic Marks (`encode_matn_marks_v3`):**
   - Word-level prediction stores top frequent vocalized forms in `VocalDict`; matched words emit zero extra mark bytes, while unmatched words emit compact stacked-harakat mark encodings.

### C. Chains & Narrators
- **Frequency-Ranked Chain Vocab (`build_chain_vocab_and_rank`):** Raw narrator IDs are remapped by corpus frequency so top narrators encode as 1–2 byte `uvarint`s inside `chain_buckets`.
- **Columnar Narrators:** `narrator_buckets` uses columnar binary fields (zero JSON key overhead), `narrator_meta_zstd` packs compact tuple metadata (`id`, tier byte, death years), `narrator_fts_zstd` holds normalized name strings, and `narrator_hadiths_zstd` stores delta-encoded dense `doc_idx` postings.

### D. Custom Compressed Inverted Index (`CII-v3` with Real BM25)
- Replaces SQLite `hadiths_fts` (`13.51 MB`) completely:
  - Per-document term-length bytes `doclens_sanad` & `doclens_matn` + `avgdl_sanad` / `avgdl_matn`.
  - Terms sorted lexicographically with **front-coding (prefix compression)** in 256-term `cii_buckets` plus field mask bit `0x01` (sanad) / `0x02` (matn).
  - High-frequency terms (`df >= 1024`) store 2 bitsets Zstd-compressed in `cii_hot` for microsecond bitwise AND intersections.
  - Real BM25 weights `matn` matches (`2.5x`) strictly higher than `sanad` matches (`1.0x`).

---

## 2. `aljami.db` Compaction (`884 KB -> 280 KiB`, `-67.6%`)

Implementation: `src-tauri/build.rs`, `src-tauri/src/db/compression.rs`, `connection.rs`, `masail/{mod,crud_fts,backups,backlinks}.rs`, `quran.rs`, `snapshots.rs`

1. **Deterministic TipTap Zstd Dictionary (`AJZD2\0`):**
   - `build.rs` deterministically trains a `6,144`-byte Zstd dictionary (`tiptap_dict.bin`) from `seed_vault/` JSON files + synthetic TipTap scholarly JSON nodes (`toggle`, `scholarlyQuote`, `callout`, `quranVerse`, marks).
2. **Hybrid Zstd-11 Row Codec (`MIN_COMPRESS_BYTES = 128`):**
   - `compress_str_to_sqlite_val` tests both plain Zstd-11 (`AJZS1\0`) and TipTap-dictionary Zstd-11 (`AJZD2\0`) and writes whichever is smaller only if strictly smaller than raw UTF-8 `TEXT`.
   - Compressed columns: `masail.content_json`, `masail.extra_json`, `masail.plain_text`, `snapshots.payload_json`, `quran_tadabbur.content_json`, `quran_tadabbur.plain_text`, `vibevault_file_versions.content`, `vibevault_snippets.code`, and `kv_store.value_json` (`WHERE key NOT LIKE 'meta\_%' ESCAPE '\'`, covering `tilawa_data`, `misc_data`, `bookmarks_data`, `settings`, etc.).
   - `decode_sqlite_text_ref` / `decode_col` transparently decode `AJZD2\0`, `AJZS1\0`, and legacy plain `TEXT`.
3. **Contentless FTS5 + Incremental Auto-Vacuum & Size Recalculation:**
   - `masail_fts` uses `content='', contentless_delete=1, tokenize='unicode61'` so FTS never duplicates raw text; `masail_fts optimize` merges FTS segments.
   - `meta_compact_v4` sets `PRAGMA auto_vacuum = INCREMENTAL`, recompresses eligible rows, optimizes FTS5, runs `VACUUM`, and truncates WAL.
   - **Manual DB Recalculation (`POST /api/vault/db-optimize`):** Recompresses any uncompressed rows, runs `VACUUM` + WAL checkpoint, and reports exact reclaimed bytes in Settings.
   - Idle memory trim runs `PRAGMA wal_checkpoint(PASSIVE)`, `PRAGMA incremental_vacuum(64)`, `PRAGMA shrink_memory`, `PRAGMA optimize`.
   - Daily rolling auto-backups retain max 5 `aljami_auto_*.db.zst` files compressed at **Zstd level 15**.

---

## 3. External Media, Misc Drawings & Tilawa Audio Footprint

- **Tilawa Audio (`Tilawa_Audio/`):** Compressed externally via FFmpeg to **Opus Mono (`12–32 kbps`, VBR)** outside `aljami.db` (`~120–240 KB/min`), keeping SQLite lean even with hundreds of reciter clips or phone sync chains.
- **Vector Drawings (`misc_drawings`):** Stored with **Ramer–Douglas–Peucker curve simplification**, integer delta coordinates (`dp`), stripped defaults, and Zstd-15 compression in `aljami.db`.
- **Local Book PDFs (`localPdfPath`):** Linked by file path pointer rather than copied into `Attachments/`.

---

## 4. Desktop Executable & Frontend (`26.32 MiB -> ~7 MiB`)

Implementation: `src-tauri/build.rs`, `src-tauri/src/assets.rs`, `http_client.rs`, `Cargo.toml`, `.cargo/config.toml`, `tauri.conf.json`, `vite.config.ts`

1. **Unified Solid Asset Pack (`AJS1`) — Replaces `rust-embed` + Duplicate `frontendDist`:**
   - `tauri.conf.json` points `frontendDist` to tiny `tauri-dist-stub` (`index.html`), stopping Tauri from embedding `dist/` twice alongside Axum.
   - `build.rs` packs `dist/` + `seed_vault/` into a single solid **Zstd level 22** stream (`embedded_solid.pack`) indexed by offsets; `assets::trim_asset_cache()` releases transient decoded buffers during idle trim.
2. **Custom Quran Binary Format (`AJQK` -> `quran.qpk`, `2,497,761` B -> `300,778` B, `-88%`):**
   - Extracts unique UTF-8 character LUT from `public/quran/quran.json` (< 255 chars), encodes each ayah as 1-byte LUT indices + `uvarint` surah headers, compressed with **Zstd-22**, reconstructing valid JSON on demand in ~12–25 ms.
3. **Native Windows WinHTTP & Crate Slimming:**
   - On Windows, `http_client.rs` calls Windows `WinHttp.dll` directly via `windows-sys`, avoiding `reqwest`, `rustls`, `ring`, and `webpki-roots` (~1.9 MB saved).
   - Compiler & SQLite C flags: `opt-level = "z"`, `lto = "fat"`, `codegen-units = 1`, `strip = true`, `panic = "abort"`, MSVC `/O1 -DZSTD_STRIP_ERROR_STRINGS=1`, plus trimmed `libsqlite3` feature flags.
4. **Frontend Bundle Optimization (`vite.config.ts` & Lazy Splitting):**
   - Stubs unused optional `jspdf` dependencies (`canvg`, `dompurify`), uses `minify: 'oxc'` and `cssMinify: 'lightningcss'`.
   - Heavy secondary workspaces and closed-on-boot drawers/modals load on demand via `React.lazy`: `DocumentEditor` popovers/drawers (`MasalaDraftPaper`, `BackupHistoryModal`, `AiResearchDrawer`, `PdfReaderPanel`), `Sidebar` (`AzkarModal`), `Tilawa` (`TilawaClipModal`, `TilawaCloudModal`), `Bookmarks` (`BookmarkModals`, `BookmarkSettingsModal`, `ReadingQueueView`, `FinishedBooksView`), `Misc` tabs, `VibeVault` tabs, and `Settings` (`ManualsHubTab`, `CompressionBlueprintModal`).
