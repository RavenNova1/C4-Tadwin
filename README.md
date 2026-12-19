# C4-Tadwin — جامع المسائل وحافظ الصحابة

An offline-first Arabic Islamic research workspace, scholarly editor, and companion knowledge suite engineered with **Tauri v2**, **Rust** (`Axum` + `rusqlite` SQLite WAL + `Zstd`), and **React 19 + TypeScript + TipTap**.

Everything runs from a **~7.35 MiB** (`7,709,696` bytes) standalone Windows executable with an embedded solid UI pack, packed Quran dataset, starter knowledge vault, custom binary compression codecs, bundled Arabic scholarly fonts, and an optional **14.45 MiB** offline 9-book Hadith library (`68,560` hadiths & `18,861` narrators).

---

## Table of Contents

- [System Architecture](#system-architecture)
- [First-Run Storage, Vault Resolution & Low-RAM Lifecycle](#first-run-storage-vault-resolution--low-ram-lifecycle)
- [Compression & Footprint Engineering](#compression--footprint-engineering)
  - [Footprint Overview](#footprint-overview)
  - [1. Hadith Library (`hadith.db` Schema v3 & `CII-v3`)](#1-hadith-library-hadithdb-schema-v3--cii-v3)
  - [2. Personal Vault (`aljami.db` Hybrid Dictionary Codec & FTS5)](#2-personal-vault-aljamidb-hybrid-dictionary-codec--fts5)
  - [3. Desktop Executable & Embedded Asset Packing (`AJS1` + `AJQK`)](#3-desktop-executable--embedded-asset-packing-ajs1--ajqk)
- [Workspaces & Recent Feature Highlights](#workspaces--recent-feature-highlights)
  - [Research Editor (`جامع المسائل`)](#research-editor-جامع-المسائل)
  - [Masala Draft Paper & Git-Style Snapshot Vault](#masala-draft-paper--git-style-snapshot-vault)
  - [SuperBold Connected Layer & Quick Ink Color Workflow](#superbold-connected-layer--quick-ink-color-workflow)
  - [Comfort Reading Mode (`القراءة المريحة`)](#comfort-reading-mode-القراءة-المريحة)
  - [9-Book Hadith Search, Matn Diff & Isnad Trees (`مكتبة الحديث النبوي`)](#9-book-hadith-search-matn-diff--isnad-trees-مكتبة-الحديث-النبوي)
  - [Tilawa Quran Memorization Studio (`تلاوة`)](#tilawa-quran-memorization-studio-تلاوة)
  - [Misc Suite: Calendar, Rich Scratchpad & Vector Drawing Board (`Misc`)](#misc-suite-calendar-rich-scratchpad--vector-drawing-board-misc)
  - [Library, Reading Queue, Finished Shelf & Local PDFs (`المكتبة والفواصل`)](#library-reading-queue-finished-shelf--local-pdfs-المكتبة-والفواصل)
  - [Quran & Tadabbur, Sahabah Tracker, Knowledge Graph, VibeVault & AI Copilot](#quran--tadabbur-sahabah-tracker-knowledge-graph-vibevault--ai-copilot)
- [Keyboard Shortcuts Reference](#keyboard-shortcuts-reference)
- [Project Structure](#project-structure)
- [Development Setup & Local Builds](#development-setup--local-builds)
- [GitHub Releases & Optional `hadith.db`](#github-releases--optional-hadithdb)
- [License](#license)

---

## System Architecture

The desktop binary hosts a minimal **Tauri v2** shell pointed at an embedded **Axum** HTTP server bound strictly to `127.0.0.1` (`PORT=3000` with automatic fallback to `PORT=0` and CORS restricted to trusted local origins). In browser/dev workflows (`npm run dev`), Vite + Express exposes the matching API contract (`server.ts`).

```mermaid
flowchart TB
    subgraph UI["Frontend WebView2 / Browser (React 19 + TypeScript + TipTap v3)"]
        Editor["Research Editor (DocumentEditor + ReadingLayout + SelectionBubbleMenu)"]
        Modules["Modules (Hadith + Tilawa + Quran + Sahabah + Graph + Bookmarks + VibeVault + Misc + Settings)"]
        LazyExp["Lazy Export & Media (DOCX + PDF Viewer + Printable HTML + Markdown + Range Streaming)"]
        Services["API Clients (vaultService + hubApi + aiService + fileApi + hostBridge)"]
    end

    subgraph Runtime["Tauri v2 Shell + Axum HTTP Server (src-tauri/src/lib.rs)"]
        Router["Axum Router (127.0.0.1 + Local Origin CORS + 64 MB Body Limit)"]
        Solid["Solid Asset Server (AJS1 Zstd-22 + AJQK quran.qpk Reconstructor)"]
        WinHttp["Native WinHTTP Client (WinHttp.dll -> LM Studio / Ollama / Gemini)"]
        Idle["Idle Memory Trimmer (120s inactivity -> SQLite + Asset Cache + K32EmptyWorkingSet)"]
    end

    subgraph Storage["Local Data Vault (No Cloud Lock-In)"]
        AlJami["aljami.db (SQLite WAL + AJZD2/AJZS1 Zstd-11/15 + Contentless FTS5 + Snapshot Deltas)"]
        Attach["Attachments/ (WebP Images, MP3/MP4 Streams, Tilawa_Audio Opus Clips)"]
        Backups["Backups/ (Rolling Daily aljami_auto_*.db.zst, Max 5 Retained)"]
        Hadith["hadith.db (Optional Read-Only Schema v3 + CII-v3 Session, 14.45 MiB)"]
    end

    UI -->|"HTTP REST + Range Requests"| Router
    Router --> Solid
    Router --> WinHttp
    Router --> AlJami
    Router --> Attach
    Router --> Backups
    Router --> Hadith
    Idle --> AlJami
    Idle --> Hadith
    Idle --> Solid
```

### Axum API Route Modules (`src-tauri/src/routes/`)

| Module | File | Responsibility |
| --- | --- | --- |
| Vault | `routes/vault.rs` | Masail CRUD, FTS5 search, tags, folders, backlinks, unlinked mentions, rename title sync, settings, delta snapshots, DB `VACUUM` + stats (`db-stats` / `optimize-db`), ZIP & `.db` export/restore/merge |
| Media | `routes/media.rs` | Image/WebP upload, attachment cleanup scan, HTTP byte-range streaming (`206 Partial Content`) for MP3/MP4/Opus media |
| Files | `routes/files.rs` | Pointer-only local PDF/document attachment linking, instant PDF page count extraction (`PdfReaderPanel`), byte-range local PDF streaming, and Workbench Files library |
| Tilawa | `routes/tilawa.rs` | Quran memorization multi-track clip library, FFmpeg/Opus audio compression outside `aljami.db`, surah/ayah clip metadata |
| Fonts | `routes/fonts.rs` | One-click verified Arabic TTF font download and local/system Windows font installation |
| Quran | `routes/quran.rs` | Per-surah Tadabbur notes CRUD & stats (`quran_tadabbur` table) |
| Hadith | `routes/hadith.rs` | Offline 9-book search, filtered BM25 queries, isnad/takhreej inspection, narrator lookup, runtime DB path switching |
| VibeVault | `routes/vibevault.rs` | Versioned files, snippets, folders, snapshot export/import |
| Hub | `routes/hub.rs` | Bookmarks, finished shelf, tiered reading queue, Sahabah/Tabi'in progress, Workbench state, split `misc_data` / `misc_drawings`, OpenGraph link preview |
| AI | `routes/ai.rs` | Resilient native `WinHttp.dll` streaming/non-streaming requests (LM Studio, Ollama, Gemini), SSRF guard, model discovery, `<think>` tag handling & redacted diagnostics |

---

## First-Run Storage, Vault Resolution & Low-RAM Lifecycle

Users do **not** need to configure any database before opening the executable. On startup (`resolve_initial_vault_path` & `seed_unified_vault_if_fresh`), the app resolves the vault folder, initializes SQLite tables safely, and seeds starter data **only if the vault is brand new**.

```mermaid
flowchart TD
    Start(["App Startup (tauri::Builder / start_runtime_services)"]) --> EnvCheck{"VAULT_PATH env set?"}
    EnvCheck -->|"Yes & safe"| UsePath["Use VAULT_PATH"]
    EnvCheck -->|"No"| PortCheck{"aljami.db or portable.flag beside .exe?"}
    PortCheck -->|"Yes"| UseExeDir["Use Executable Folder (Portable Mode)"]
    PortCheck -->|"No"| PtrCheck{".aljami-active-vault-path pointer exists?"}
    PtrCheck -->|"Yes"| UsePtr["Use Saved Custom Vault Path"]
    PtrCheck -->|"No"| UseDefault["Use Desktop/AlJami_Vault"]

    UsePath --> InitDirs["Ensure Attachments/ Exists & Open aljami.db (WAL)"]
    UseExeDir --> InitDirs
    UsePtr --> InitDirs
    UseDefault --> InitDirs

    InitDirs --> CheckFresh{"Existing Masail or Settings in aljami.db?"}
    CheckFresh -->|"Empty / Fresh"| Seed["Seed from Embedded seed_vault/ (welcome note, defaults, Sahabah & Tabiin JSON)"]
    CheckFresh -->|"Already Populated"| Preserve["Preserve User Notes & Run One-Time Schema/Compaction Migrations"]
    Seed --> AutoBak["Check & Create Daily Rolling Backup (aljami_auto_YYYY-MM-DD.db.zst, Zstd-15)"]
    Preserve --> AutoBak
```

### Idle Memory Reclamation (`trim_all_dbs` + `trim_process_working_set`)

After **120 seconds** without `/api/` activity (or manually from **Settings**), the backend shrinks process memory footprint automatically:

```mermaid
sequenceDiagram
    participant Activity as API Activity Tracker
    participant Timer as Background 20s Ticker
    participant SQLite as aljami.db & hadith.db
    participant Assets as Solid Pack Cache
    participant OS as Windows Kernel32

    Activity->>Activity: record_activity() resets timestamp on /api/*
    Timer->>Activity: Check elapsed >= 120,000 ms
    Timer->>SQLite: PRAGMA wal_checkpoint(PASSIVE)
    Timer->>SQLite: PRAGMA incremental_vacuum(64)
    Timer->>SQLite: PRAGMA shrink_memory + PRAGMA optimize
    Timer->>SQLite: trim_hadith_session() frees lazy narrator caches
    Timer->>Assets: trim_asset_cache() drops decompressed AJS1 buffer
    Timer->>OS: K32EmptyWorkingSet(GetCurrentProcess())
```

---

## Compression & Footprint Engineering

Every heavy layer across the Hadith dataset, personal SQLite vault, Mushaf JSON, frontend bundles, and Rust binary has a custom lossless compression pipeline (also inspectable live inside the app at **Settings -> الخزانة والضغط -> دليل وبنية الضغط** in [`CompressionBlueprintModal.tsx`](src/modules/settings/CompressionBlueprintModal.tsx)).

### Footprint Overview

| Artifact | Before Optimization | Current Production Footprint | Savings & Key Mechanism |
| --- | --- | --- | --- |
| **9-Book Hadith Database** (`hadith.db`) | `267.87 MB` raw CSVs (`33.34 MB` v2 / `42.49 MB` v1) | **`14.45 MiB`** (`15,147,008` B; `13.73 MB` `.db.zst`) | Schema v3 binary buckets + `arabic_fold` + `Matn` diff + `VocalDict` + `CII-v3` |
| **Hadith Text Payload Only** | `76.13 MB` raw text | **`7.71 MB`** (incl. `vdict_zstd`) | **`89.9%` saved** across `512`-row selective buckets |
| **Personal Vault DB** (`aljami.db`) | `884 KB` uncompressed + FTS table | **Auto-vacuumed + Zstd-11/15** (`VACUUM` button in Settings) | `AJZD2\0` TipTap dict + `AJZS1\0` Zstd-11/15 + contentless FTS5 + Git-style delta snapshots + integer-delta vectors |
| **Mushaf Asset** (`quran.json` -> `quran.qpk`) | `2,497,761` B (`~2.38 MiB`) | **`300,778` B** | **`-88.0%`** via `<255`-char `AJQK` LUT + Zstd-22 |
| **Desktop Binary** (`jami-al-masail.exe`) | `26.32 MiB` | **`~7.35 MiB`** (`7,709,696` B) | Built-in `AJS1` solid pack, WinHTTP, `opt-level="z"`, fat LTO, stubbed dead chunks |

---

### 1. Hadith Library (`hadith.db` Schema v3 & `CII-v3`)

Built from `hadith-master` (`data/nine_books_data.csv`, `data/neo4j/takhreej_data.csv`, `data/rawi_data.csv`, `data/narrators_data.csv`, and `narrators-utf8.csv`) using `build_hadith_db` (`src-tauri/src/bin/build_hadith_db.rs`, `hadith_codec.rs`, `hadith_v3.rs`, `hadith.rs`). Zero secondary SQLite B-tree indexes (`0` indexes); all `68,560` hadiths and `18,861` narrators live inside **6 compact tables**:

```mermaid
erDiagram
    meta {
        TEXT key PK "schema_version=3, books_zstd, chapters_zstd, hmeta_zstd, vdict_zstd, chain_vocab_zstd, narrator_meta_zstd, narrator_fts_zstd, narrator_hadiths_zstd, cii_meta_zstd"
        BLOB value "Zstd-19 packed global lookup tables"
    }
    hadith_buckets {
        INTEGER bucket_id PK "floor(doc_idx / 512)"
        BLOB data_zstd "512 hadiths packed with folded text + Matn diff + VocalDict marks"
    }
    chain_buckets {
        INTEGER bucket_id PK "floor(doc_idx / 512)"
        BLOB data_zstd "512 rows of frequency-ranked varint narrator chains"
    }
    narrator_buckets {
        INTEGER bucket_id PK "floor(narrator_idx / 512)"
        BLOB data_zstd "512 columnar binary narrator records"
    }
    cii_buckets {
        INTEGER bucket_id PK "floor(term_id / 256)"
        BLOB data_zstd "256 front-coded inverted index terms + column postings"
    }
    cii_hot {
        INTEGER term_id PK "df >= 1024 stopwords"
        BLOB data_zstd "2x ceil(N/8) Zstd-19 bitsets (sanad + matn)"
    }
```

#### Lossless Arabic & Bucket Encoding Pipeline (`pack_hadith_bucket_v3`)

```mermaid
flowchart LR
    Raw["Raw Row (hadithTxt, Matn, 1..24 Asaneed)"] --> Fold["arabic_fold(): 26 FOLD_PHRASES -> 0xE6..0xFF, U+060C..U+0671 -> 0x80..0xE5, 0x7F UTF-8 Escape"]
    Raw --> MatnDiff["encode_matn_base_diff(): Copy/Skip/Literal Delta of Matn vs hadithTxt"]
    Raw --> Vocab["VocalDict (top 16,384 words) + encode_matn_marks_v3(): Opcodes 0=plain, 1=top1, 2=top2, 3=nibble + 0x00 sparse fallback"]
    Raw --> Rank["build_chain_vocab_and_rank(): Remap 109k+ Narrator IDs by Corpus Frequency -> 1-2 byte uvarints"]

    Fold --> Bucket["512-Row Block with uvarint Selective TOC + Zstd Level 19"]
    MatnDiff --> Bucket
    Vocab --> Bucket
    Rank --> ChainBucket["chain_buckets (512 rows/block, 0.55 MB)"]
```

- **100% Round-Trip Verified**: All `68,560` hadiths (SHA-1 checked across decoded `hadithTxt`, `Matn`, chains, chapters, and takhreej), `18,861` narrators, and `16,465` chapters round-tripped cleanly in `0.73s` (`VACUUM`ed with `page_size = 4096` and `journal_mode = DELETE` so zero WAL sidecars ship with `hadith.db`).
- **Measured Offline Search + Selective Bucket Decode Latency**:
  - `الاعمال بالنيات` (`2` hits): `0.27 ms` search + `0.86 ms` decode = **`1.13 ms`**
  - `بني الاسلام علي خمس` (`17` hits): `0.31 ms` search + `3.53 ms` decode = **`3.83 ms`**
  - `الحلال بين` (`23` hits): `0.19 ms` search + `5.37 ms` decode = **`5.56 ms`**
  - `الله قال رسول` (`38,921` hits): `3.74 ms` search + `4.64 ms` decode = **`8.38 ms`**

---

### 2. Personal Vault (`aljami.db` Hybrid Dictionary Codec & FTS5)

Implemented in [`src-tauri/build.rs`](src-tauri/build.rs), [`compression.rs`](src-tauri/src/db/compression.rs), [`connection.rs`](src-tauri/src/db/connection.rs), [`masail.rs`](src-tauri/src/db/masail.rs), [`quran.rs`](src-tauri/src/db/quran.rs), and [`snapshots.rs`](src-tauri/src/db/snapshots.rs).

```mermaid
flowchart TD
    Write(["Text/JSON Payload >= MIN_COMPRESS_BYTES (128 B)"]) --> TestPlain["Compress with Plain Zstd-11 (Magic: AJZS1\\0)"]
    Write --> TestDict["Compress with Trained 6,144-byte TipTap Zstd-11 Dict (Magic: AJZD2\\0)"]
    TestPlain --> Pick{"Pick Strictly Smallest Representation"}
    TestDict --> Pick
    Write --> Pick
    Pick -->|"AJZD2 smaller"| StoreD["Store BLOB: AJZD2\\0 + payload"]
    Pick -->|"AJZS1 smaller"| StoreS["Store BLOB: AJZS1\\0 + payload"]
    Pick -->|"Raw UTF-8 smaller"| StoreRaw["Store Plain UTF-8 TEXT"]
```

```mermaid
erDiagram
    masail {
        TEXT id PK
        TEXT title
        TEXT plain_text "Compressed (AJZD2/AJZS1)"
        TEXT content_json "TipTap AST Compressed (AJZD2/AJZS1)"
        TEXT folder_id
        TEXT tags_json
        INTEGER is_favorite
        INTEGER is_archived
        INTEGER is_deleted
        INTEGER word_count
        TEXT extra_json "Compressed metadata & footnotes"
    }
    masail_fts {
        TEXT id PK "Contentless FTS5 UNINDEXED (content='', contentless_delete=1, unicode61)"
        TEXT title
        TEXT plain_text "Normalized Arabic + Footnotes (BM25 title-weighted)"
        TEXT tags_text
    }
    snapshots {
        TEXT backup_filename PK "snap_<masalaId>_<date>_<time>.json"
        TEXT masala_id
        TEXT reason "manual | pre_ai_edit | restore_safety"
        TEXT payload_json "Compressed keyframe or Git-style delta (AJZD2/AJZS1)"
    }
    quran_tadabbur {
        INTEGER surah_number PK
        TEXT surah_name
        TEXT plain_text "Compressed (AJZD2/AJZS1)"
        TEXT content_json "Compressed (AJZD2/AJZS1)"
    }
    vibevault_files {
        TEXT id PK
        TEXT name
        TEXT language
        TEXT folder_id
    }
    vibevault_file_versions {
        TEXT id PK
        TEXT file_id FK
        INTEGER version_number
        TEXT content "Compressed (AJZD2/AJZS1)"
    }
    vibevault_snippets {
        TEXT id PK
        TEXT title
        TEXT code "Compressed (AJZD2/AJZS1)"
    }
    kv_store {
        TEXT key PK "settings, folders, bookmarks, tilawa_data, misc_data, misc_drawings, sahabah, workbench"
        TEXT value_json "Compressed (Zstd-15 for misc/tilawa, Zstd-11/AJZD2 otherwise) where key NOT LIKE meta_%"
    }

    masail ||--o{ snapshots : "snapshots"
    vibevault_files ||--o{ vibevault_file_versions : "versions"
```

---

### 3. Desktop Executable & Embedded Asset Packing (`AJS1` + `AJQK`)

Instead of letting Tauri double-embed `dist/` alongside Axum or pulling in heavy crates (`reqwest`, `rustls`, `ring`, `regex`, `chrono`, `canvg`), both frontend bundling and Rust compilation are aggressively stripped down:

```mermaid
flowchart LR
    subgraph FrontendBuild["1. Frontend Build (vite.config.ts)"]
        Src["React 19 + TipTap + Tailwind CSS v4"] --> DeadStub["Stub unused jsPDF deps (canvg & dompurify -> -181 KB)"]
        DeadStub --> Min["es2022 + oxc + lightningcss + Lazy Workspaces & Popovers"]
        Min --> Dist["dist/ (excl. server.cjs & duplicate JSONs)"]
    end

    subgraph RustBuild["2. Compile-Time Asset Packing (src-tauri/build.rs)"]
        Dist --> SolidPack["embedded_solid.pack (AJS1 Header + u32 TOC + Single Zstd-22 Stream, 744,702 B)"]
        SeedVault["seed_vault/ Starter Data"] --> SolidPack
        QuranRaw["public/quran/quran.json (2,497,761 B)"] --> QuranPack["quran.qpk (AJQK: max 255-char UTF-8 LUT + 0xFF sep + Zstd-22 = 300,778 B, -88%)"]
        TrainSeed["seed_vault/ + Synthetic TipTap AST Nodes"] --> DictBin["tiptap_dict.bin (6,144-byte Zstd Dictionary)"]
    end

    subgraph Linking["3. Native Binary Linking (Cargo.toml + .cargo/config.toml)"]
        SolidPack --> Exe["jami-al-masail.exe (~7.35 MiB / 7,709,696 B)"]
        QuranPack --> Exe
        DictBin --> Exe
        NativeWin["WinHttp.dll + Kernel32 + WebView2"] --> Exe
        Flags["opt-level=z + fat LTO + strip=true + panic=abort + MSVC /O1 + Trimmed SQLite3"] --> Exe
    end
```

---

## Workspaces & Recent Feature Highlights

### Research Editor (`جامع المسائل`)

Built on **TipTap v3 / ProseMirror** with custom RTL scholarly extensions (`src/components/editor/extensions.tsx`):
- **Custom Scholarly Blocks**: Collapsible Toggles (`>` / `>>`, `toggleTitle` + `toggleBody`, nested blocks, expand/collapse all), Quranic Ayah blocks (`\آية`, offline `114` surahs / `6,236` ayat picker, Uthmani vs plain toggle, `xs..lg` sizing), Hadith Callout cards, Academic Quotes, Warning/Benefit callouts, Native Word-compatible Tables, Task checklists, Inline Footnotes (`Ctrl+Alt+F` with floating `[1]` hover cards and Footnotes drawer), Media blocks (`audioBlock`, `videoBlock`, YouTube embeds, timestamp bookmarks), and `[[Wikilink]]` / `![[Masala#Section]]` live section transclusion.
- **Shared Folder Placement (`secondaryFolderIds`) & Folder `انتهى` Section**: Link any Masala into multiple folders simultaneously, and mark completed Masail as **`انتهى`** so they sit neatly collapsed at the top of each folder without cluttering active research.
- **Full Markdown Paste & Native Chrome Links**: Paste Markdown snippets (from AI, `.md` files, or Manuals) cleanly formatted into any TipTap editor (`DocumentEditor`, `MasalaDraftPaper`, `MiscScratchpadView`), while external links open cleanly in your Windows default browser (Chrome).
- **Local File & Embedded PDF Pointers (`FilePointerNode.tsx` + `PdfReaderPanel.tsx`)**: Drag-and-drop PDFs and local documents directly into the editor to create clean lightweight pointer cards (never copying large PDFs into `aljami.db`), complete with persistent zoom/page state, total page readout (`routes/files.rs`), and an unobtrusive Workbench Files Library (`WorkbenchFilesLibrary.tsx`).
- **Word-Like & Notion-Style Ergonomics**:
  - Marginal `+` and `⋮⋮` block handles (`NotionBlockOverlay`) working cleanly on **both top-level blocks and nested blocks inside toggles** (light line selection highlight on handle click, copy/paste full toggles with contents intact, drop before/after/inside, duplicate, unwrap, convert block type).
  - Scoped `Ctrl+A` inside toggles (selects active toggle body first, then expands outward cleanly).
  - Visual section citation picker (`![[Masala#Section]]` in `SectionTransclusionNode.tsx`) that highlights matching sections across Masail.
  - Line/block movement (`Alt+Up` / `Alt+Down`) swapping even `hardBreak`-separated segments inside paragraphs.
  - RTL-aware right-margin click mapping (`resolvePaperClickTarget`), `;s` auto-expanding to `ﷺ`, Hijri/Gregorian `DateChip` insertion (`@`/`date`), Slash command palette (`/` or `\` with Arabic & English triggers), Split View side-by-side editing, compact layered window chrome with blended document tabs (`OpenTabsBar`), `Ctrl+Shift+T` restore closed tab, `Ctrl+1..9`, and persisted per-Masala scroll offsets.

---

### Masala Draft Paper & Git-Style Snapshot Vault

- **Dedicated Draft Paper (`MasalaDraftPaper.tsx`)**: Every Masala includes an embedded rich TipTap draft sheet (`مسودة`) supporting toggles, scholarly blocks, ink colors/highlights, and bidirectional pull/push with the main editor without cluttering the document itself.
- **Git-Style Incremental Snapshot Vault (`snapshotDelta.ts` + `snapshot_delta.rs` + `BackupHistoryModal.tsx`)**: Save manual or pre-AI checkpoints per Masala with full diff inspection, pin/rename/restore controls, and automatic incremental delta encoding so version history uses minimal storage even if intermediate keyframes are pruned.

---

### SuperBold Connected Layer & Quick Ink Color Workflow

Designed for fast, dignified classical manuscript-style emphasis while reading or researching:

1. **Connected SuperBold Highlight Layer (`Ctrl+Shift+B`)**:
   - The `B+` mark (`SuperBold` in `extensions.tsx`) applies a cohesive raised gold-tint emphasis layer that looks crisp alongside standard bold (`B`).
   - `buildSuperBoldBlockDecorations` monitors ProseMirror transactions and groups adjacent/consecutive `superBold` paragraphs into a **single unified continuous card** instead of stacking disconnected box borders on every line — while also exporting cleanly to HTML, Markdown, and DOCX.
2. **True Zero-Pink Dark Reds & Refined Scholarly Ink Palette (`EditorToolbar.tsx` & `SelectionBubbleMenu.tsx`)**:
   - Replaced harsh neon defaults and magenta-leaning maroons with **20 curated inks** (`4 × 5` grid in the main toolbar) and **15 quick-access inks** (`3 × 5` tray with live Arabic swatch names on hover in the selection bubble bar), featuring three true zero-pink reds:
     - **`#640E0E`** (*أحمر كبدي غامق* — Deep Oxblood)
     - **`#841313`** (*أحمر داكن — دم الغزال* — Rich Dark Crimson, default Quick Ink color)
     - **`#B52222`** (*أحمر حمرة — مخطوطات* — Traditional Manuscript Rubrication Red)
3. **1-Click & 1-Shortcut Quick Ink Coloring (`Alt+C`, customizable)**:
   - Highlight any line or phrase and press **`Alt+C`** (or click the colored dot beside `أ` in either toolbar or bubble menu) to apply your chosen ink immediately.

```mermaid
flowchart LR
    Select["Select Line or Text in Editor"] --> Trigger{"Press Alt+C (Arabic or English Keyboard Layout) or Click Quick Ink Dot"}
    Trigger --> CheckAll{"areAllSelectedTextRunsColored() == true?"}
    CheckAll -->|"No (Unstyled or Mixed)"| Apply["editor.chain().focus().setColor(quickInkColor).run()"]
    CheckAll -->|"Yes (Entire Selection Matches)"| ToggleOff["editor.chain().focus().unsetColor().run()"]
    Customize["Pin Any Swatch / Custom Hex + Record Any Shortcut"] -->|"Saved to aljami.db (settings)"| Trigger
```

- **Layout-Independent**: Shortcut matching inspects physical `event.code` (`e.g. KeyC`) so `Alt+C` works identically whether Windows input is set to **Arabic (`عربي`)** or **English (`ENG`)**.
- **Configurable Anywhere**: Pin any swatch or `<input type="color">` hex and record any custom shortcut (`Ctrl+Shift+C`, `Ctrl+Q`, `F4`, etc.) inside the Bubble Menu tray, Toolbar color popover, or **Settings -> سلوك المحرر والحواشي والقراءة** (`quickInkColor` / `quickInkShortcut`).

---

### Comfort Reading Mode (`القراءة المريحة`) & Warm Canvas Surface

- Normal Masail editing defaults to the soft parchment canvas warmth (`#F3ECE0`) from **القراءة المريحة**, customizable smoothly via the **خلفية المسائل الافتراضية** slider (`0%–100%`) and 5 paper tones (`pure-white`, `soft-cream`, `warm-cream`, `sepia`, `soft-stone`) inside Settings.
- Entering Reading / Focus Mode hides editing chrome cleanly, shows a live scroll progress bar and interactive Chapter/Toggle TOC (`ChaptersRoadmap` + `extractDocumentSections`), and inherits the **exact container width** (`customMaxWidthStyle` / `editorMaxWidth` / `fullWidthEditor` / `readingWidth`) configured for the editor (`ReadingLayout.tsx`) so line wrapping and eye tracking stay 1:1 between writing and reading.

---

### 9-Book Hadith Search, Matn Diff & Isnad Trees (`مكتبة الحديث النبوي`)

```mermaid
sequenceDiagram
    participant User as Researcher
    participant API as /api/hadith/search
    participant CII as CII-v3 Index (cii_hot + cii_buckets)
    participant Buckets as hadith_buckets + chain_buckets + narrators
    participant UI as HadithWorkspace & IsnadTreeCanvas

    User->>API: Query + Filters (Book, Narrator, Grade Tier)
    API->>CII: arabic_fold() query tokens -> Look up cii_hot / cii_buckets
    CII->>CII: Intersect postings + Pre-filter bitmasks before scoring
    CII->>CII: Score candidates with BM25 (matn 2.5x > sanad 1.0x)
    CII->>Buckets: Selective O(1) decode of top buckets (512 rows/block)
    Buckets-->>UI: Hadiths + Takhreej Cluster + Frequency-Decoded Chains
    UI->>UI: computeMatnWordDiff() highlights wording variants across 9 books
    UI->>UI: computeIsnadTreeLayout() renders RTL tree (Sahabah Right -> Compilers Left)
```

---

### Tilawa Quran Memorization Studio & QAudio Phone Sync (`تلاوة`)

- **3-Track Audacity-Style Surah Timeline (`TilawaWorkspace.tsx` + `TilawaTimeline.tsx` + `routes/tilawa/`)**: Map favorite recitation clips from any Sheikh/Qari onto each Surah's LTR ayah timeline (even with overlapping ranges across 3 tracks), zoomable with an extra **full-screen-width panorama timeline** below the workspace.
- **Internet Ayah Range & YouTube/Shorts Downloader + FFmpeg Opus**: Download exact ayah ranges or YouTube/Shorts clips (`yt-dlp`), trim start/end, label styles (**`مرتل`** / **`مجود`** / **`ذهبية ★`**), and compress to external **Opus Mono (`12–32 kbps`)** stored outside `aljami.db` (`Tilawa_Audio/`).
- **Seamless Playlist Stitching & Single/Chain Looping (`تكرار`)**: Chain non-contiguous clips across different reciters, configure per-clip repeats, or loop single clips / connected chains continuously.
- **Authenticated QAudio PHP Server & Android App Sync (`TilawaCloudModal.tsx` + `server/qaudio_php/`)**: Store your Server URL + secret API Token privately in `aljami.db`, select specific clips to upload or **`تحديث الكل`**, stitch connected chains straight to the server, and selectively delete server files — synced with an offline-first Media3 Android app.

---

### Misc Suite: Calendar, Rich Scratchpad & Vector Drawing Board (`Misc`)

Built under the `Misc` workspace (`src/modules/misc/`):
- **Layered Hijri + Gregorian Calendar (`MiscCalendarView.tsx`)**: Interactive RTL/LTR-aligned calendar grid with moonsighting offset calibration (`-2..+2` days), recurring Gregorian & Hijri events, Islamic white days & fasting markers, category filters, `.ics` export, and live event countdown strips.
- **Rich Formatted Scratchpad (`MiscScratchpadView.tsx`)**: Upgraded from plain text into a full TipTap scholarly scratchpad (Headings, Toggles, Callouts, Quotes, Tables, Task Checklists, MS Word ink/highlight palettes, Notion handles, format-preserving Find/Replace, auto-detected URLs sidebar, and `.txt` export) backward-compatible with legacy notes.
- **Vector Drawing Board (`MiscDrawingView.tsx`)**: Multi-board canvas featuring freehand pen, velocity-tapered calligraphy brush (`ريشة`), highlighter, shapes, arrows, text double-click edit, **8-point selection transform handles**, Z-order layer stack, opacity slider, fading laser pointer (`K`), WebP clipboard image paste/drop (`2400 px` cap routed to `Attachments/`), Fit-to-Content camera, and Transparent PNG / SVG export.
  - Stored using **Ramer–Douglas–Peucker curve simplification** (`rdpSimplifyPoints`), **integer-rounded delta coordinates (`dp`)**, stripped default fields, split `misc_drawings` storage, and **Zstd level 15** compression in `aljami.db`.

---

### Library, Reading Queue, Finished Shelf & Local PDFs (`المكتبة والفواصل`)

- **Books & Watch Playlists**: Track page/video progress cleanly inside nested folders, pin priority books, keep structured per-book reading notes, and view daily reading/watching activity logs.
- **Finished Section (`انتهى`)**: Dedicated shelf categorized into **كتب** (`books`), **ما دون العشر** (`under_ten`), **مقتطفات** (`excerpts`), and **مسموع** (`listened` — supporting both **Audio Books** and **YouTube Playlists** with optional external links) managed in `finishedBooksHelpers.ts`.
- **Tiered Reading Queue (`ReadingQueueView`)**: Stage upcoming books across priority tiers, drag-reorder across or within tiers, and promote a queued book straight into active reading in one click (`buildBookmarkFromQueueItem`).
- **Path-Only Local PDF Linking (`localPdfPath`) & Reader**: Link local PDF books directly without duplicating or bloating `Attachments/`, and view/jump pages smoothly via `PdfReaderPanel`.

---

### Quran & Tadabbur, Sahabah Tracker, Knowledge Graph, VibeVault & AI Copilot

- **Quran Companion & Tadabbur (`المصحف والتدبر`)**: Offline `quran.qpk` mushaf (`114` surahs, `6,236` ayat), split-pane resizable reader + Surah-scoped reflection notes persisted in `quran_tadabbur`, tashkeel toggle, and Surah/Ayah instant jump.
- **Sahabah & Tabi'in Tracker (`حافظ الصحابة`)**: Track progress across embedded Sahabah & Tabi'in biographies (`seed_vault/Sahabah/*.json` synced to `aljami.db`) plus custom RTL visual lineage trees (`SahabahTreeStudio`).
- **Knowledge Graph & Backlinks (`خريطة المعرفة`)**: Force-directed Arabic-normalized graph across folders, Masail, tags, and `[[wikilinks]]` with Local BFS depth filtering and 1-click unlinked-mention linking.
- **AI Research Drawer (`المساعد العلمي`)**: Disabled by default (`DEFAULT_AI_SETTINGS`); rebuilt for long-generation reliability over native `WinHttp.dll` (no premature 60s stalls), supporting **LM Studio** local models, **Ollama**, **Gemini API**, or OpenAI-compatible endpoints, dynamic model discovery, `<think>` stream separation, Shamela MCP citation helpers, XSS sanitization preserving TipTap nodes, and mandatory pre-AI disk snapshots (`pre_ai_edit`).
- **Offline Arabic Fonts, Manuals Hub & DB Maintenance (`routes/fonts.rs` + `ManualsHubTab.tsx` + `DbCompressionCard.tsx`)**: Install verified Arabic fonts, browse/copy/download formatted technical blueprints & docs inside **الإعدادات -> الأدلة والمخططات** (sourced directly from `Manuals/` and `README.md`), and recalculate real `aljami.db` + `WAL` size with 1-click `Zstd` + `VACUUM` reclamation.
- **VibeVault (`مخزن الشيفرات`)**: Nested file & snippet manager in SQLite with full version history, split/unified Git-style diff viewer, and snapshot export/import.
- **Multi-Format Exports & Data Ownership**: Export single Masail or multi-Masala compendiums to **Word (`.docx`)**, **Interactive Printable HTML / PDF**, **Markdown (`<details>` toggles + TOC teleport links)**, **Plain Text**, **JSON v2.0**, raw **`aljami.db`**, or cross-PC **`.zip`** backups.

---

## Keyboard Shortcuts Reference

| Shortcut | Action | Scope |
| --- | --- | --- |
| **`Alt + C`** *(Customizable)* | Apply or toggle your chosen Quick Ink Color on highlighted text/line | Active Editor Pane |
| **`Ctrl + Shift + B`** | Toggle **SuperBold** connected emphasis highlight layer | Active Editor Pane |
| **`Ctrl + B` / `I` / `U`** | Toggle Bold / Italic / Underline | Active Editor Pane |
| **`Ctrl + Alt + F`** | Insert academic footnote `[1]` at cursor and open Footnotes panel | Active Editor Pane |
| **`Alt + ↑` / `Alt + ↓`** | Move active line (`hardBreak` segment) or block up / down | Active Editor Pane |
| **`/`** or **`\`** | Open bilingual Slash Command palette (e.g. `\آية`, `\فائدة`, `\تاريخ`, `\جدول`) | Active Editor Pane |
| **`[[`** or **`![[`** | Trigger `[[Masala]]` wikilink or `![[Masala#Section]]` live transclusion picker | Active Editor Pane |
| **`;s`** *(after whitespace)* | Auto-expand immediately to `ﷺ` | Active Editor Pane |
| **`Ctrl + F`** | Open in-document Find & Replace bar | Active Editor Pane |
| **`Ctrl + S`** | Immediate flush/save to `aljami.db` | Active Editor Pane |
| **`Ctrl + K`** | Open global Spotlight search across all Masail, folders & sections | Global App |
| **`Ctrl + D`** | Create new quick draft Masala | Global App |
| **`Ctrl + \` (Backslash)** | Toggle left workspace sidebar | Global App |
| **`Ctrl + W` / `Ctrl + Shift + T`** | Close active Masala tab / Reopen last closed tab | Masail Tabs |
| **`Ctrl + 1..9`** | Switch directly to open tab `1..9` | Masail Tabs |
| **`Esc` / `Alt + ←` / `→`** | Navigate Masail history Back / Forward (or exit Comfort Reading Mode) | Navigation / Reading |

---

## Project Structure

```text
├── src/
│   ├── components/
│   │   ├── editor/       # TipTap DocumentEditor, MasalaDraftPaper, PdfReaderPanel, FilePointerNode, extensions, EditorToolbar, SelectionBubbleMenu, ReadingLayout
│   │   ├── sidebar/      # Collapsible folder tree, shared folders, compact square action dock, Masail drawer, tags & favorites
│   │   ├── tabs/         # Layered top window bar + OpenTabsBar & Split View workspace
│   │   ├── workbench/    # Multi-zone colored research workbench, checklists & WorkbenchFilesLibrary
│   │   ├── ai/           # AI Research Drawer & diagnostics
│   │   ├── export/ & import/
│   │   └── lightbox/
│   ├── modules/
│   │   ├── hadith/       # 9-Book search, Matn word diff, IsnadTreeCanvas, HadithSetupCard
│   │   ├── tilawa/       # Multi-track Surah memorization timeline & Opus clip studio
│   │   ├── quran/        # Mushaf reader & Surah Tadabbur split workspace
│   │   ├── sahabah/      # Sahabah/Tabi'in tracker & family lineage tree studio
│   │   ├── bookmarks/    # Books, Finished shelf, Watch Playlists, Tiered Reading Queue & Logs
│   │   ├── graph/        # Force-directed Knowledge Graph canvas
│   │   ├── vibevault/    # Versioned files & snippets manager + diff viewer
│   │   ├── misc/         # Layered Hijri/Gregorian Calendar, Rich Scratchpad & Vector Drawing Board
│   │   └── settings/     # Reworked Settings UI, Manuals Hub (`ManualsHubTab`), DB Size & VACUUM Card + Compression Blueprint Modal
│   ├── utils/            # Pure testable helpers + Node test runner specs
│   └── services/         # vaultService, hubApi, aiService, fileApi, vibeVaultService, hostBridge
├── Manuals/              # Project manuals & technical blueprints (`01_Compression_Blueprint.md`, `02_Hadith_DB_v3_Compression.md`)
├── src-tauri/
│   ├── build.rs          # Packs AJS1 solid dist/seed archive, AJQK quran.qpk, & trains 6 KB TipTap Zstd dict
│   ├── tauri.conf.json   # Tauri v2 frameless window config + stub frontendDist (avoids double asset embedding)
│   └── src/
│       ├── assets.rs     # In-memory AJS1 solid pack & AJQK quran.qpk decoder + cache trimmer
│       ├── http_client.rs# Native Windows WinHTTP client (WinHttp.dll via windows-sys)
│       ├── db/           # SQLite WAL, modular `masail/*`, AJZD2/AJZS1 compression, FTS5 v2, snapshot_delta, hadith_v3, CII-v3
│       ├── routes/       # Axum REST endpoints (`vault`, `media`, `files`, modular `tilawa/*`, `fonts`, `quran`, `hadith`, `vibevault`, `hub`, `ai`)
│       └── bin/          # Standalone `build_hadith_db` CLI builder
├── public/               # Fonts, icons, `public/quran/quran.json`, Sahabah web bundle
├── seed_vault/           # Clean first-run starter folders, welcome Masala, settings, Sahabah & Tabi'in data
├── server/               # Node/Express mirror backend + QAudio PHP sync scripts (`server/qaudio_php/`)
├── docs/                 # Deep technical spec (`hadith-db-compression.md`)
├── scripts/              # Cross-platform JS test runner (`run-tests.mjs`) & MSVC-aware Rust helper (`rust-cli.mjs`)
└── .github/workflows/    # GitHub Actions CI & Windows `.exe` Release pipeline (`release.yml`)
```

---

## Development Setup & Local Builds

### Prerequisites

- **Node.js** 20+ (22 recommended)
- **Rust** stable toolchain (`rustup`)
- **Windows:** Visual Studio Build Tools with C++ desktop workload (`MSVC x64`) and Microsoft Edge **WebView2 Runtime** (pre-installed on Windows 10/11)

### Commands

```bash
# Install dependencies
npm install

# Run TypeScript typecheck (`tsc --noEmit`)
npm run lint

# Run all Node/TypeScript unit & SQLite storage tests
npm test

# Run all Rust unit tests (auto-detects MSVC on Windows)
npm run test:rust

# Run full verification suite (lint + TypeScript tests + Rust tests)
npm run test:all

# Launch Tauri desktop window in dev mode
npm run desktop:dev

# Run web dev server (Vite + Express backend)
npm run dev

# Build production standalone Windows executable (~7.35 MiB)
# Output: src-tauri/target/release/jami-al-masail.exe
npm run desktop:build
```

### Rebuilding `hadith.db` From `hadith-master` CSVs

```bash
node scripts/rust-cli.mjs run --release --bin build_hadith_db -- --source "./hadith-master" --out "./hadith.db" --also-zst
```

---

## GitHub Releases & Optional `hadith.db`

Prebuilt Windows binaries and the optional `hadith.db` library are distributed via **[GitHub Releases](../../releases)** (built automatically on `v*` tags by [`.github/workflows/release.yml`](.github/workflows/release.yml)):

1. Download the standalone Windows `.exe` from the latest Release and run it anywhere (`aljami.db`, `Attachments/`, and `Backups/` are created automatically on first launch).
2. *(Optional)* Download **`hadith.db`** (`14.45 MiB`) from the Release assets and place it in the same folder as the `.exe` (or browse to it inside **الحديث النبوي / Settings**) to enable all `68,560` offline hadiths and `18,861` narrators.
3. *(Optional)* Create an empty file named `portable.flag` next to the `.exe` if you want all vault files stored alongside the executable instead of `Desktop\AlJami_Vault`.

---

## License

Released into the public domain under [The Unlicense](LICENSE). Anyone is free to copy, modify, publish, use, compile, sell, or distribute this software for any purpose without restriction.
