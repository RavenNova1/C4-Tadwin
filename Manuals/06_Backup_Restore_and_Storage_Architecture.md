# Backup, Restore & Vault Storage Architecture Manual

> Explains how **جامع المسائل وحافظ الصحابة** organizes databases, portable mode, rolling Zstd backups, external media paths, and migrating cleanly to a new PC.

---

## 1. Vault Folder Layout (Portable & Desktop Mode)

When `portable.flag` exists next to the `.exe` (the standard Desktop release setup), the **Vault Root** resolves directly to the `.exe` directory so the entire application + databases travel together cleanly:

```text
جامع المسائل وحافظ الصحابة/
  ├─ جامع المسائل وحافظ الصحابة.exe   (Tauri + Axum + Embedded Solid UI Pack + Quran Pack)
  ├─ portable.flag                     (Enables self-contained portable directory resolution)
  ├─ aljami.db                         (All Masail, folders, settings, Tadabbur notes, Sahabah, Library, Misc, VibeVault, Tilawa metadata)
  ├─ hadith.db                         (Read-only Schema v3 Nine Books database — 14.45 MB)
  ├─ Attachments/                      (Images, audio/video drops stored outside SQLite)
  ├─ Tilawa_Audio/                     (Ultra-compressed .opus recitations)
  ├─ Tadabbur_Pages/                   (Extracted .webp Mushaf Tadabbur pages 001..150)
  └─ Backups/                          (Rolling daily compressed DB backups + per-Masala safety snapshots)
```

---

## 2. Database & Backup Layers

1. **Atomic Save + Git-Style Delta Snapshots:**
   - Every edit saves atomically to SQLite `aljami.db` (WAL mode + `AJZD2` Zstd dictionary compression).
   - Manual/auto per-Masala snapshots store full keyframes + Zstd deltas ([`snapshot_delta.rs`](../src-tauri/src/db/snapshot_delta.rs)) so revision history stays tiny.
2. **Rolling Auto DB Backups (`Backups/`):**
   - Controlled in **Settings -> Storage & Backups** (`maxAutoBackups` default `5`).
   - Restoring creates a pre-restore safety snapshot first so no current work is ever lost.
3. **Database Maintenance Tools (Settings):**
   - **إعادة حساب الحجم وضغط قاعدة البيانات (`VACUUM` + `Optimize DB`):** Reclaims freed SQLite pages (`freelist_count`), shrinks stale `aljami.db` sizes, and reports exact pre/post savings.
   - **فحص المرفقات غير المستخدمة:** Audits `Attachments/` for orphaned images not referenced by any Masala so unused files can be cleaned safely.

---

## 3. External Files Rule (PDFs & Audio)

- **Library & Document PDFs:** Always stored by **local file path reference** (`openBookmarkPdf`), **never** duplicated into `.db` or `Attachments/`. Moving a book PDF on disk requires updating only its path in Library/Bookmark settings.
- **Tadabbur Book Pages (`Tadabbur_Pages/`) & Audio (`Tilawa_Audio/`):** Stored as separate folders beside `aljami.db` so database size remains small and backups stay fast.

---

## 4. Moving to a New Windows PC

1. Copy the entire folder (`جامع المسائل وحافظ الصحابة/`) preserving `portable.flag`, `aljami.db`, `hadith.db`, `Attachments/`, `Tilawa_Audio/`, `Tadabbur_Pages/`, and `Backups/`.
2. Launch `جامع المسائل وحافظ الصحابة.exe` — all Masail, Tilawa timelines, Tadabbur pages, Library finished books, custom Azkar, and AI/Cloud settings load immediately with zero re-setup.
3. *(Optional)* Only reinstall FFmpeg / `yt-dlp` on the new PC if you plan to download or re-encode new Tilawa clips (`C:\ffmpeg\bin\ffmpeg.exe` or `PATH`).
