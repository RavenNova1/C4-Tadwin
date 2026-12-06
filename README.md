# جامع المسائل وحافظ الصحابة

An offline-first Arabic Islamic research workspace and companion knowledge base built with **Tauri v2**, **Rust** (`Axum` + `rusqlite` SQLite WAL + `Zstd`), and **React + TypeScript + TipTap**.

## Features

- **جامع المسائل (Research & Notes):** Rich RTL TipTap editor with Notion-style block controls (`+` / `⋮⋮` on both top-level blocks and nested blocks inside toggles), `[[wikilink]]` linking, hover previews, interactive knowledge graph, folder tree, tags, favorites, comfort reading mode (`القراءة المريحة`), persisted tabs & scroll positions (`Ctrl+Shift+T`, `Ctrl+1..9`), back/forward navigation (`Esc` / `Alt+Arrows`), and an optional AI Research Drawer (`LM Studio`, `Ollama`, or custom endpoint).
- **مكتبة الحديث النبوي (Offline 9-Book Hadith Library):** Search 68,560 hadiths and 18,861 narrators via a compact Schema v3 SQLite database (`hadith.db`, ~14.45 MB) featuring custom `CII-v3` BM25 ranking (`matn > sanad`), isnad chain analysis, narrator biographies/grades, and lossless Zstd + Arabic folding compression ([`docs/hadith-db-compression.md`](docs/hadith-db-compression.md)).
- **القرآن الكريم والتدبر (Quran Companion & Tadabbur):** Embedded packed mushaf (`quran.qpk` compiled from `public/quran/quran.json`), surah/page navigation, tashkeel toggle, and personal Tadabbur reflections stored in SQLite.
- **حافظ الصحابة والتابعين:** Embedded Sahabah & Tabi'in study and progress tracker backed by `aljami.db`.
- **الإشارات والقراءة (Bookmarks, Reading Logs & Local PDFs):** Track books, videos, and daily progress locally, with optional path-only linking to local PDF files (never copied or duplicated into the vault).
- **VibeVault & Built-in Compression Blueprint:** Lightweight snippet/file workspace in SQLite plus an in-app reference inside Settings documenting the exact compression architecture (`aljami.db`, `hadith.db`, `quran.qpk`, and the ~6.94 MB standalone Windows executable).
- **Full Data Ownership & Backups:** All personal data lives in a single SQLite database (`aljami.db`) plus `Attachments/`, with automatic rolling `.db` backups and ZIP export/restore.

---

## How First-Run Storage Works (`aljami.db`, `Attachments/`, and Optional `hadith.db`)

You do **not** need to set up any database manually before launching the desktop app (`jami-al-masail.exe`).

1. On first launch, the executable automatically locates or creates your vault directory, creates `Attachments/`, initializes `aljami.db` (SQLite with WAL + foreign keys + Zstd dictionary compression), and seeds starter settings, folders, a welcome note, and the bundled Sahabah/Tabi'in datasets from `seed_vault/`.
2. If `aljami.db` already exists, startup **never overwrites** your notes, folders, settings, attachments, or progress.
3. **Optional Hadith Library (`hadith.db`):** Because `hadith.db` (~14.45 MB) is distributed separately from git source, place `hadith.db` beside `jami-al-masail.exe` (or point to it inside **Settings -> الحديث**). You can also rebuild it from raw `hadith-master` CSVs using `build_hadith_db` (see [`docs/hadith-db-compression.md`](docs/hadith-db-compression.md)).

### Vault Location Resolution Order

1. `VAULT_PATH` environment variable (if set).
2. **Portable mode:** Create an empty `portable.flag` file (or place an existing `aljami.db`) in the same folder as `jami-al-masail.exe` — all data and `Attachments/` stay next to the executable.
3. Saved custom vault path (`.aljami-active-vault-path` beside the executable or in system app data).
4. Default location (`Desktop\AlJami_Vault`).

---

## Project Structure

```text
├── src/                  # React + TypeScript UI, TipTap editor, Quran, Hadith, Bookmarks & unit tests
├── public/               # Static assets, fonts, Quran & Sahabah data
├── seed_vault/           # Starter vault seed data embedded into standalone builds
├── server/               # Node/Express dev API & TypeScript SQLite vault tests
├── src-tauri/            # Tauri v2 + Rust desktop runtime, Axum API, SQLite & codec backend
├── docs/                 # Technical notes (hadith.db v3 compression specification)
├── scripts/              # Cross-platform test & MSVC-aware Rust build helpers
└── .github/workflows/    # GitHub Actions CI & Windows .exe release workflow
```

---

## Development Setup

### Prerequisites

- **Node.js** 20+ (22 recommended)
- **Rust** stable toolchain (`rustup`)
- **Windows:** Visual Studio Build Tools with C++ desktop workload (`MSVC x64`) and WebView2 Runtime (pre-installed on Windows 10/11)

### Common Commands

```bash
# Install JavaScript dependencies
npm install

# Type-check TypeScript
npm run lint

# Run all TypeScript unit & SQLite storage tests
npm test

# Run Rust unit tests (auto-detects MSVC on Windows)
npm run test:rust

# Run all typechecks + TypeScript + Rust tests
npm run test:all

# Launch Tauri desktop window in dev mode
npm run desktop:dev

# Run web dev server (Vite + Express backend)
npm run dev
```

---

## Building & Releasing the Windows `.exe`

### Local One-Command Build

```bash
npm run desktop:build
```

This builds the frontend into `dist/` and compiles the standalone executable (~6.94 MB) at:

```text
src-tauri/target/release/jami-al-masail.exe
```

### Automated GitHub Actions Releases

The repository includes [`.github/workflows/release.yml`](.github/workflows/release.yml), which verifies lint, TypeScript tests, Rust tests, and builds `jami-al-masail.exe` on `windows-latest`:

- **Manual build:** Open the **Actions** tab on GitHub -> select **Build & Release Windows Desktop App** -> click **Run workflow** to download `jami-al-masail.exe` from the workflow artifacts.
- **Tagged release:** Push a version tag (for example `git tag v2.0.0 && git push origin v2.0.0`) to automatically create a GitHub Release with `jami-al-masail.exe` attached. You can also attach `hadith.db` (or `hadith.db.zst`) directly to the GitHub Release assets if distributing a prebuilt Hadith database.

---

## License

Released into the public domain under [The Unlicense](LICENSE). Anyone is free to use, modify, distribute, or republish this project in whole or in part without restriction.
