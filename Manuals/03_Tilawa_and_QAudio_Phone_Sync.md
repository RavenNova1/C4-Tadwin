# Tilawa Studio & QAudio Phone Sync Manual

> Complete reference for the **Tilawa (تلاوة)** multi-track memorization timeline, ultra-compressed **Opus (`12–32 kbps`)** encoding via FFmpeg, internet / YouTube ingestion, and syncing to Android via the **QAudio** PHP backend.

---

## 1. Architecture & Storage Separation

- **Metadata in `aljami.db`:** All clip metadata, surah completion status, reciter history, stitch presets/queues, and QAudio sync ledger live inside SQLite `kv_store` (`tilawa_store_v1`, `tilawa_cloud_config`, `tilawa_cloud_sync_ledger`).
- **Audio Outside `.db` (`Tilawa_Audio/`):** Audio/video files are never stored inside `aljami.db`. Re-encoded `.opus` files live directly inside `<Vault>/Tilawa_Audio/`.
- **Supported Audio Encoding:** `libopus` (`12–32 kbps`, default `24 kbps`, mono `24000 Hz`, `-vbr on`) via [`src-tauri/src/routes/tilawa/audio.rs`](../src-tauri/src/routes/tilawa/audio.rs). At `24 kbps` Opus, both Murattal and reverberant Mujawwad recitations sound clear and natural (~180 KB/min).

---

## 2. Multi-Track Audacity-Style Timeline & Stitch Queue

1. **Three Horizontal Tracks (`Track 0..2`, `L -> R`):** Overlapping ayah ranges from multiple reciters sit neatly on separate tracks inside [TilawaTimeline.tsx](../src/modules/tilawa/TilawaTimeline.tsx), with both an interactive zoomable view and a full-width bottom timeline strip.
2. **Selection & Gap Detection:** Any uncovered verse spans (`فجوات متبقية`) appear below the ruler so you can click directly to fill them.
3. **Sequential Stitch Queue & `Loop / تكرار`:**
   - Add selected clips (even non-contiguous ayah ranges or different reciters) to the Stitch Queue.
   - Assign per-clip repeat counts (`x1..x20`) or infinite single-clip loop, plus overall queue looping.
   - Click **دمج Opus** (`/api/tilawa/stitch-opus`) to concatenate trimmed clips cleanly via FFmpeg into a single portable `.opus` file.

---

## 3. Internet Recitation & YouTube Ingestion

- **Ayah-Range Download (`/api/tilawa/download-ayah-range`):** Fetches per-ayah audio for built-in reciters (such as Al-Husary, Al-Minshawi, Abdul-Basit, Al-Banna) and stitches the range into compressed `.opus`.
- **YouTube / Shorts Download (`/api/tilawa/download-youtube`):** Uses `yt-dlp` + `ffmpeg` to extract audio, trim start/end if specified, compress to Opus, and save into `Tilawa_Audio/`.
- **Recitation Classification Labels:** Every clip can be tagged as:
  - `murattal` (**مرتل**)
  - `mujawwad` (**مجود**)
  - `gold` (**ذهبية ★**) — special memorable recitations.

---

## 4. QAudio Server Setup (`server/qaudio_php/`)

All PHP server files are located in [`server/qaudio_php/`](../server/qaudio_php/):
- `config.php` — define `QAUDIO_API_TOKEN`, `QAUDIO_AUDIO_DIR`, `QAUDIO_MANIFEST_PATH`, and `QAUDIO_LOCK_PATH`.
- `api.php` — handles authenticated `ping`, `list`, `download` (with HTTP `Range` support for mobile seeking), `upload` (single clip & `merged_chain`), and `delete`.
- `.htaccess` & `.user.ini` — protects storage directory listings and raises upload limits.

> [!IMPORTANT]
> Linux hosts are **case-sensitive**: upload to `/QAudio/` matching the exact capitalization used in your server URL (`https://raven.yabalashoffers.com/QAudio/api.php`), and set a strong `QAUDIO_API_TOKEN` inside `config.php` (never hardcoded in source code).

---

## 5. Accurate Sync Status (`محدَّث ✓` vs `تحديث`)

- When you upload via **مزامنة الهاتف (QAudio)** ([TilawaCloudModal.tsx](../src/modules/tilawa/TilawaCloudModal.tsx)), Rust records `{ serverSha256, filePath, fileSize, trimStartSec, trimEndSec }` inside `tilawa_cloud_sync_ledger`.
- [evaluateClipCloudSyncStatus](../src/utils/tilawaHelpers.ts) compares both live server metadata (`reciter`, `title`, `note`, `surahNumber`, `ayahStart`, `ayahEnd`, `recitationStyle`, `hifzStatus`, `trackIndex`, `isFullSurah`) AND audio/trim ledger diffs:
  - **`جديد`**: Not yet on server (button: `رفع`).
  - **`يحتاج تحديث`**: Differs from server copy, with exact reason shown (button: orange `تحديث`, included in **`تحديث الكل (N)`**).
  - **`محدَّث على السيرفر`**: 100% matching server copy (shows calm `محدَّث ✓` and removes unnecessary items from `تحديث الكل`).
