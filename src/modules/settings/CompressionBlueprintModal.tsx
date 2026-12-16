import React, { useEffect, useState } from 'react';
import { X, Copy, Check, Download, FileCode2 } from 'lucide-react';

export const COMPRESSION_BLUEPRINT_MARKDOWN = `# AlJami Complete Compression & Footprint Blueprint
(Technical specification so any AI or engineer can recreate every compression layer across \`hadith.db\`, \`aljami.db\`, frontend assets, and \`jami-al-masail.exe\` cleanly and losslessly.)

---

## 1. \`hadith.db\` Schema v3 (~33.34 MB -> 14.45 MB / \`15,147,008\` B)

Implementation: \`src-tauri/src/db/hadith_v3.rs\`, \`hadith_codec.rs\`, \`hadith.rs\`, \`src-tauri/src/bin/build_hadith_db.rs\`

### A. Schema & Bucket Layout (\`HADITH_V3_SCHEMA_VERSION = "3"\`)
Instead of storing per-row FTS5 trees (\`13.51 MB\`) and small 64-row text buckets, all 68,560 hadiths and 18,861 narrators live in 6 tables:
- \`meta (key PRIMARY KEY, value BLOB)\`: \`schema_version\`, \`books_zstd\`, \`chapters_zstd\`, \`hmeta_zstd\`, \`vdict_zstd\`, \`chain_vocab_zstd\`, \`narrator_meta_zstd\`, \`narrator_fts_zstd\`, \`narrator_hadiths_zstd\`, \`cii_meta_zstd\`, \`compression_stats\`.
- \`hadith_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)\`: **512 hadiths per bucket** (\`HADITH_V3_BUCKET_SIZE = 512\`).
- \`chain_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)\`: **512 rows per bucket**.
- \`narrator_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)\`: **512 narrators per bucket** (\`NARRATOR_V3_BUCKET_SIZE = 512\`).
- \`cii_buckets (bucket_id INTEGER PRIMARY KEY, data_zstd BLOB)\`: **256 inverted-index terms per bucket** (\`CII_TERMS_PER_BUCKET = 256\`).
- \`cii_hot (term_id INTEGER PRIMARY KEY, data_zstd BLOB)\`: dense roaring-style bitsets for high-frequency terms (\`df >= 1024\`, \`CII_HOT_DF_THRESHOLD\`).

### B. Lossless Arabic Text & Matn Transforms (\`pack_hadith_bucket_v3\`)
Each bucket packs parallel arrays with \`uvarint\` length tables for selective O(1) decoding of a single \`bucket_idx\`:
1. **Bijective 1-Byte Arabic Folding (\`arabic_fold\` / \`arabic_unfold\`):**
   - Greedily replaces 26 high-frequency verbatim Arabic phrases (\`FOLD_PHRASES\`, e.g. \`صلى الله عليه وسلم\`, \`رضي الله عنه\`, \`حدثنا \`, \`ال\`) with single bytes \`0xE6..=0xFF\`.
   - Maps Unicode Arabic range \`U+060C..=U+0671\` into single bytes \`0x80..=0xE5\`, keeping ASCII \`< 0x7F\` verbatim and escaping any other codepoint via \`0x7F\` + varint/UTF-8. Cuts 2-byte UTF-8 Arabic text nearly in half with 100% bijective SHA-1 identity.
2. **Matn Base Diff Against Full Text (\`encode_matn_base_diff\`):**
   - Stores only the delta/slice differences of consonantal \`matn_base\` relative to \`hadithTxt\` instead of duplicating the overlapping text twice.
3. **Vocalization Prediction Dictionary (\`VocalDict\`, max \`16,384\` entries) + Dense Diacritic Marks (\`encode_matn_marks_v3\`):**
   - Word-level prediction stores top frequent fully-vocalized forms in \`VocalDict\`; matched words emit 0 mark bytes (or dict index), and unmatched words emit compact stacked-harakat mark encodings.

### C. Chains & Narrators
- **Frequency-Ranked Chain Vocab (\`build_chain_vocab_and_rank\`):** Raw narrator IDs (sparse up to \`109k+\`) are remapped by frequency rank so top narrators encode as 1–2 byte \`uvarint\`s inside \`chain_buckets\`.
- **Columnar Narrators:** \`narrator_buckets\` uses columnar binary fields (no JSON keys), \`narrator_meta_zstd\` packs compact tuple metadata (\`id\`, tier byte, death years), \`narrator_fts_zstd\` holds normalized name strings, and \`narrator_hadiths_zstd\` stores delta-encoded dense \`doc_idx\` postings.

### D. Custom Compressed Inverted Index (\`CII-v3\` with Real BM25)
- Replaces SQLite \`hadiths_fts\` (\`13.51 MB\`) completely:
  - Per-document term-length bytes \`doclens_sanad\` & \`doclens_matn\` + \`avgdl_sanad\` / \`avgdl_matn\`.
  - Terms sorted lexicographically with **front-coding (prefix compression)** in 256-term \`cii_buckets\` plus field mask bit \`0x01\` (sanad) / \`0x02\` (matn).
  - High-frequency terms (\`df >= 1024\`) store 2 bitsets (\`2 * ceil(N/8)\` bytes) Zstd-compressed in \`cii_hot\` for microsecond bitwise AND intersections.
  - Real BM25 weights \`matn\` matches strictly higher than \`sanad\` matches.

---

## 2. \`aljami.db\` Compaction (\`884 KB -> 280 KiB\`, \`-67.6%\`)

Implementation: \`src-tauri/build.rs\`, \`src-tauri/src/db/compression.rs\`, \`connection.rs\`, \`masail.rs\`, \`quran.rs\`, \`snapshots.rs\`

1. **Deterministic TipTap Zstd Dictionary (\`AJZD2\\0\`):**
   - \`build.rs\` deterministically trains a \`6,144\`-byte Zstd dictionary (\`tiptap_dict.bin\`) from \`seed_vault/\` JSON files + synthetic TipTap scholarly JSON nodes (\`toggle\`, \`scholarlyQuote\`, \`callout\`, \`quranVerse\`, marks).
2. **Hybrid Zstd-11 Row Codec (\`MIN_COMPRESS_BYTES = 128\`):**
   - \`compress_str_to_sqlite_val\` tests both plain Zstd-11 (\`AJZS1\\0\`) and TipTap-dictionary Zstd-11 (\`AJZD2\\0\`) and writes whichever is smaller only if strictly smaller than raw UTF-8 \`TEXT\`.
   - Compressed columns: \`masail.content_json\`, \`masail.extra_json\`, \`masail.plain_text\`, \`snapshots.payload_json\`, \`quran_tadabbur.content_json\`, \`quran_tadabbur.plain_text\`, \`vibevault_file_versions.content\`, \`vibevault_snippets.code\`, and \`kv_store.value_json\` (\`WHERE key NOT LIKE 'meta\\_%' ESCAPE '\\'\`).
   - \`decode_sqlite_text_ref\` / \`decode_col\` transparently decode \`AJZD2\\0\`, \`AJZS1\\0\`, and legacy plain \`TEXT\`.
3. **Contentless FTS5 + Incremental Auto-Vacuum:**
   - \`masail_fts\` uses \`content='', contentless_delete=1, tokenize='unicode61'\` so FTS never duplicates raw text; \`masail_fts optimize\` merges FTS segments.
   - \`meta_compact_v4\` one-time migration sets \`PRAGMA auto_vacuum = INCREMENTAL\`, recompresses all eligible rows (including \`plain_text\`), optimizes FTS5, runs \`VACUUM\`, and truncates WAL.
   - Idle trim runs \`PRAGMA wal_checkpoint(PASSIVE)\`, \`PRAGMA incremental_vacuum(64)\`, \`PRAGMA shrink_memory\`, \`PRAGMA optimize\`.
   - Daily rolling auto-backups retain max 5 \`aljami_auto_*.db.zst\` files compressed at **Zstd level 15**.

---

## 3. Desktop Executable & Frontend (\`26.32 MiB -> 6.93 MiB\` / \`7,266,816\` B)

Implementation: \`src-tauri/build.rs\`, \`src-tauri/src/assets.rs\`, \`http_client.rs\`, \`Cargo.toml\`, \`.cargo/config.toml\`, \`tauri.conf.json\`, \`vite.config.ts\`

1. **Unified Solid Asset Pack (\`AJS1\`) — Replaces \`rust-embed\` + Tauri Duplicate \`frontendDist\`:**
   - \`tauri.conf.json\` points \`frontendDist\` to tiny \`tauri-dist-stub\` (\`index.html\`), stopping Tauri from embedding \`dist/\` a second time alongside Axum.
   - \`build.rs\` packs all \`dist/\` (excluding \`server.cjs\`, \`quran.json\`, duplicate \`sahabah/*.json\`) + \`seed_vault/\` into a single solid **Zstd level 22** stream (\`embedded_solid.pack\`, \`744,702\` B) indexed by offsets. \`assets::trim_asset_cache()\` drops the transient decoded buffer during idle memory trim.
2. **Custom Quran Binary Format (\`AJQK\` -> \`quran.qpk\`, \`2,497,761\` B -> \`300,778\` B, \`-88%\`):**
   - \`build.rs\` extracts the unique UTF-8 character alphabet LUT from \`public/quran/quran.json\` (< 255 distinct chars), encodes every ayah as 1-byte LUT indices separated by \`0xFF\`, prefixes \`uvarint\` surah metadata, and compresses with **Zstd-22**.
   - \`assets::decode_quran_json_bytes()\` reconstructs compact valid JSON at \`GET /quran/quran.json\` in ~12–25 ms.
3. **Native Windows WinHTTP & Crate Slimming:**
   - On Windows, \`http_client.rs\` calls Windows \`WinHttp.dll\` directly via \`windows-sys\`, removing \`reqwest\`, \`rustls\`, \`ring\`, and \`webpki-roots\` (\`~1.9 MB\` saved).
   - Replaced heavy helper crates (\`regex\`, \`chrono\`, \`mime_guess\`, \`rand\`, \`sha1\`, \`hex\`, Tauri \`dynamic-acl\` & \`devtools\`) with compact std/Win32 helpers, used \`zstd\` \`"thin"\`, \`flate2\` \`rust_backend\`, and trimmed \`tokio\` features (\`rt-multi-thread\`, \`macros\`, \`sync\`, \`time\`, \`net\`, \`signal\`).
   - Losslessly crushed \`src-tauri/icons/*.png\`.
4. **Compiler & SQLite C Flags:**
   - \`Cargo.toml\`: \`opt-level = "z"\`, \`lto = "fat"\`, \`codegen-units = 1\`, \`strip = true\`, \`panic = "abort"\`.
   - \`.cargo/config.toml\`: \`CFLAGS_x86_64_pc_windows_msvc = "/O1 -DZSTD_STRIP_ERROR_STRINGS=1"\` + \`LIBSQLITE3_FLAGS\` omitting FTS3, RTREE, STAT4, SOUNDEX, UTF-16, deprecated APIs, auth, explain, progress callbacks, extensions, and memstatus.
5. **Frontend Build Optimization (\`vite.config.ts\` & Lazy Splitting):**
   - Resolves unused optional \`jspdf\` imports (\`canvg\`, \`dompurify\`) to empty stubs (eliminating ~181 KB of dead JS chunks), sets \`target: 'es2022'\`, \`minify: 'oxc'\`, \`cssMinify: 'lightningcss'\`, and minifies \`dist/sahabah/{renderer.js,bridge.js,style.css}\` with \`esbuild\`.
   - Splits heavy code with \`React.lazy\` / dynamic \`import()\`: \`exporter.ts\`, \`docxExport.ts\`, \`pdfExport.ts\` (prefs isolated in \`pdfPrefs.ts\`), \`WorkbenchView\`, all secondary workspaces, and editor popovers (\`FindReplaceBar\`, \`QuranVersePopover\`, \`MasalaLinkPopover\`, \`BackupHistoryModal\`, \`AiResearchDrawer\`).
`;

interface CompressionBlueprintModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CompressionBlueprintModal: React.FC<CompressionBlueprintModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(COMPRESSION_BLUEPRINT_MARKDOWN);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = COMPRESSION_BLUEPRINT_MARKDOWN;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleDownload = () => {
    const blob = new Blob([COMPRESSION_BLUEPRINT_MARKDOWN], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aljami_compression_blueprint.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="compression-blueprint-title"
    >
      <div
        className="w-full max-w-4xl max-h-[86vh] rounded-2xl bg-[#F5F2EB] border border-[#CFC8BB] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#E9E5DC] border-b border-[#CFC8BB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileCode2 className="w-4 h-4 text-stone-600 shrink-0" />
            <h3 id="compression-blueprint-title" className="text-sm font-bold text-stone-900 truncate">
              دليل وبنية الضغط الكاملة (لإعادة الإنشاء بواسطة الذكاء الاصطناعي)
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تنزيل .md</span>
            </button>
            <button
              type="button"
              data-testid="copy-compression-blueprint-btn"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'تم النسخ!' : 'نسخ الدليل للذكاء الاصطناعي'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق الدليل"
              className="p-1.5 rounded-lg text-stone-600 hover:text-stone-800 hover:bg-[#DAD3C6]/60 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-2.5 bg-[#F5F2EB] border-b border-[#D5CEC2] text-xs text-stone-600">
          يحتوي هذا المستند على كافة تفاصيل الخوارزميات، المعادلات، الصيغ الثنائية، وإعدادات البناء المستخدمة لضغط{' '}
          <code dir="ltr" className="text-stone-800 font-mono bg-[#E3DDD2] px-1 py-0.5 rounded">hadith.db</code> و{' '}
          <code dir="ltr" className="text-stone-800 font-mono bg-[#E3DDD2] px-1 py-0.5 rounded">aljami.db</code> والملف التنفيذي{' '}
          <code dir="ltr" className="text-stone-800 font-mono bg-[#E3DDD2] px-1 py-0.5 rounded">.exe</code>.
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#E9E5DC] custom-scrollbar">
          <pre
            dir="ltr"
            className="text-left text-xs leading-relaxed font-mono text-stone-800 whitespace-pre-wrap break-words select-all bg-[#F5F2EB] border border-[#CFC8BB] rounded-xl p-4"
          >
            {COMPRESSION_BLUEPRINT_MARKDOWN}
          </pre>
        </div>
      </div>
    </div>
  );
};
