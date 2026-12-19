# Quran Tadabbur & «القرآن تدبر وعمل» Pages Manual

> Guide to the **التدبر (Quran Tadabbur)** workspace, compact verse cards, extracted **«القرآن تدبر وعمل»** Mushaf pages, where files are stored, and how to expand to additional Surahs later.

---

## 1. Split Workspace & Offline Quran Dataset

- **114 Surahs / 6,236 Ayat Offline:** Loaded lazily from the embedded `quran.qpk` pack inside [`src-tauri/src/assets.rs`](../src-tauri/src/assets.rs) only when opening **التدبر** or inserting a verse.
- **Live Index Search:** Search across all Surah names, references (e.g., `البقرة 255`), or any Quranic phrase with automatic diacritic/hamza normalization (`normalizeQuranSearchText`).
- **Two Synchronized Panes ([QuranTadabburWorkspace.tsx](../src/modules/quran/QuranTadabburWorkspace.tsx)):**
  - **Reader Pane:** Compact Surah verses list (default font size `19`, Tashkeel toggle, jump-to-Ayah) **or** extracted **«القرآن تدبر وعمل»** pages where available.
  - **Tadabbur Editor Pane:** Uses the shared full-featured `DocumentEditor` (`variant="tadabbur"`), saving directly into SQLite table `quran_tadabbur` inside `aljami.db`.

---

## 2. Compact Verse Cards (`إدراج للتدبر`)

- Clicking **`إدراج للتدبر`** on any Ayah (or inserting via `/`) places an interactive [`QuranVerseNode`](../src/components/editor/QuranVerseNode.tsx) at the compact **`مصغّر (xs)`** size inside Tadabbur notes.
- Hovering any inserted verse card reveals controls to step size (`xs` / `sm` / `md` / `lg`), expand **السياق** (previous/next Ayah), toggle Tashkeel, or copy with citation.

---

## 3. How «القرآن تدبر وعمل» PDF Pages Were Extracted & Stored

Instead of embedding 43+ MB of book images inside the `.exe` or bloating `aljami.db`:

1. **Source Extraction (All `604` Mushaf Pages = Surahs `1–114`):**
   - Each page of `القرآن تدبر وعمل.pdf` (`617` total pages) contains a single full-page image.
   - PDF pages `11..614` match all **604 Madinah Mushaf pages** (Al-Fatihah through An-Nas) 1:1.
   - Pages were extracted in parallel with Python (`pypdf` + `Pillow`), resized cleanly to `1220px` width, and saved as compressed **WebP** (`quality=72`, **172.43 MB** total) named `001.webp` through `604.webp`.
   - Page ranges for every single Surah `1..114` (`MUSHAF_SURAH_PAGE_RANGES`) were extracted directly from the PDF bookmark outline inside [`src-tauri/src/routes/quran.rs`](../src-tauri/src/routes/quran.rs).

2. **Persistent Reader Memory:**
   - The Tadabbur workspace remembers your last opened Surah when switching tabs or restarting the app, plus each Surah's own reading mode (`text` vs `book_pages`), exact last Mushaf page number, and zoom percentage (`aljami_quran_book_pages_memory_v1`).

3. **Dynamic Folder Discovery (`find_tadabbur_pages_dir`):**
   - Paths are **not** locked to one hardcoded folder; the backend checks in priority order:
     1. `<Active Vault>/Tadabbur_Pages`
     2. `<Executable Folder>/Tadabbur_Pages`
     3. `<Desktop>/جامع المسائل وحافظ الصحابة/Tadabbur_Pages`
   - Served lazily per page via `/api/quran/tadabbur-page-image/:page` with immutable browser caching (`0` extra idle RAM in `SOLID_PACK`).
