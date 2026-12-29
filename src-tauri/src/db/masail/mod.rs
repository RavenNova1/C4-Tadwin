mod backlinks;
mod backups;
mod crud_fts;

pub use backlinks::*;
pub use backups::*;
pub use crud_fts::*;

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;
    use crate::db::connection::{ensure_fts_v2_migrated, initialize_schema};

    #[test]
    fn normalize_arabic_handles_hamza_tashkeel_ta_marbuta() {
        assert_eq!(
            normalize_arabic_for_fts("أَحْمَدُ المسألةُ الكُبْرَى — إِبْراهِيمُ"),
            "احمد المساله الكبري — ابراهيم"
        );
    }

    #[test]
    fn contentless_fts5_matches_normalized_arabic_and_avoids_duplicate_content() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();

        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m1",
                "title": "حكمُ المسألةِ الكبرى",
                "plainText": "ذكرَ الإمامُ أَحْمَدُ بن حنبلٍ في روايةٍ",
                "tags": ["فقه", "أصول"]
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        // Confirm content='' table stores zero duplicate rows in masail_fts_content
        let fts_content_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM masail_fts_content", [], |r| r.get(0))
            .unwrap_or(0);
        assert_eq!(fts_content_count, 0);

        // Search without hamza, tashkeel, or ta marbuta -> hits via FTS5!
        let hits = search_masail_in_db(&conn, "مساله احمد اصول", false).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["id"], "m1");

        // Deleting permanently removes FTS row cleanly via contentless_delete=1
        let (deleted, _, _) = delete_masala_in_db(&mut conn, "m1", true).unwrap();
        assert!(deleted);
        let after_del = search_masail_in_db(&conn, "احمد", false).unwrap();
        assert!(after_del.is_empty());
    }

    #[test]
    fn migrates_legacy_duplicated_fts_table_to_contentless_v2() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE masail (
              id TEXT PRIMARY KEY,
              title TEXT NOT NULL DEFAULT '',
              plain_text TEXT NOT NULL DEFAULT '',
              content_json TEXT,
              folder_id TEXT,
              tags_json TEXT NOT NULL DEFAULT '[]',
              is_favorite INTEGER NOT NULL DEFAULT 0,
              is_archived INTEGER NOT NULL DEFAULT 0,
              is_deleted INTEGER NOT NULL DEFAULT 0,
              deleted_at TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              last_edited_at TEXT,
              word_count INTEGER NOT NULL DEFAULT 0,
              extra_json TEXT
            );
            CREATE TABLE kv_store (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
            CREATE VIRTUAL TABLE masail_fts USING fts5(id, title, plain_text, tags_text, tokenize='unicode61');
            INSERT INTO masail (id, title, plain_text, tags_json, created_at, updated_at)
              VALUES ('legacy1', 'أصول الفقه', 'الإمام الشافعي رحمه الله', '[\"أصول\"]', '2026-01-01', '2026-01-01');
            INSERT INTO masail_fts (id, title, plain_text, tags_text) VALUES ('legacy1', 'أصول الفقه', 'الإمام الشافعي رحمه الله', 'أصول');",
        )
        .unwrap();

        let migrated = ensure_fts_v2_migrated(&mut conn).unwrap();
        assert!(migrated);

        let hits = search_masail_in_db(&conn, "اصول الشافعي", false).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["id"], "legacy1");
    }

    #[test]
    fn fts5_bm25_ranks_title_above_body_indexes_footnotes_and_extracts_highlight_snippet() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();

        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_body",
                "title": "باب عام في المعاملات",
                "plainText": "ذكر مسألة البيع بالتقسيط وفي آخرها إشارة عابرة للاستحسان.",
                "updatedAt": "2026-11-30T10:00:00Z",
                "content": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                { "type": "text", "text": "مقدمة" },
                                { "type": "footnote", "attrs": { "id": "fn1", "note": "انظر بدائع الصنائع في الحاشية" } }
                            ]
                        }
                    ]
                }
            }),
        )
        .unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_title",
                "title": "تحقيق قاعدة الاستحسان عند المالكية والحنفية",
                "plainText": "مبحث محرر في حجية هذه القاعدة وضوابطها الشرعية عند الأصوليين.",
                "updatedAt": "2026-11-29T10:00:00Z"
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        // Title match must rank first via BM25 even though m_body has a newer updatedAt
        let hits = search_masail_in_db(&conn, "الاستحسان", false).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0]["id"], "m_title");
        assert!(hits[0]["matchHighlight"]["match"].as_str().unwrap().contains("الاستحسان"));

        // Footnote contents must be indexed automatically inside masail_fts
        let fn_hits = search_masail_in_db(&conn, "بدائع الصنائع", false).unwrap();
        assert_eq!(fn_hits.len(), 1);
        assert_eq!(fn_hits[0]["id"], "m_body");
    }

    #[test]
    fn compresses_plain_text_and_supports_fallback_search_and_auto_vacuum() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();
        let auto_vac: i64 = conn
            .query_row("PRAGMA auto_vacuum", [], |r| r.get(0))
            .unwrap();
        assert_eq!(auto_vac, 2, "fresh DBs must default to auto_vacuum = INCREMENTAL");

        let long_body = "هذا نص محرر طويل في تحقيق مسألة فقهية نفيسة في باب الطهارة والصلاة، ويتضمن ذكر أقوال الأئمة الأربعة مع الترجيح والأدلة الواضحة.".repeat(3);
        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_comp",
                "title": "مسألة مضغوطة النص",
                "plainText": long_body,
                "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": &long_body }] }] },
                "updatedAt": "2026-12-01T10:00:00Z"
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        let stored_type: String = conn
            .query_row(
                "SELECT typeof(plain_text) FROM masail WHERE id = 'm_comp'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored_type, "blob");

        let loaded = get_masala_in_db(&conn, "m_comp").unwrap().unwrap();
        assert_eq!(loaded["plainText"], long_body);

        // Infix substring forces FTS5 miss and exercises Rust-decoded fallback scan
        let fallback_hits = search_masail_in_db(&conn, "الأربع", false).unwrap();
        assert_eq!(fallback_hits.len(), 1);
        assert_eq!(fallback_hits[0]["id"], "m_comp");
    }

    #[test]
    fn wiki_link_and_snapshot_filename_parsers_work() {
        let mut links = Vec::new();
        for_each_wiki_link(
            "انظر [[باب الطهارة]] و[[باب الصلاة]] ولا تقبل [[\n]] أو [[]]",
            |t| links.push(t.to_string()),
        );
        assert_eq!(links, vec!["باب الطهارة", "باب الصلاة"]);

        assert!(is_valid_snapshot_filename(
            "snap_note_1_2026-12-02_07-15-00-123_a1b2c3d4.json",
            "note_1"
        ));
        assert!(is_valid_snapshot_filename(
            "snap_note_1_2026-12-02_07-15-00.json",
            "note_1"
        ));
        assert!(!is_valid_snapshot_filename(
            "snap_note_1_../evil.json",
            "note_1"
        ));
        assert!(!is_valid_snapshot_filename(
            "snap_other_2026-12-02_07-15-00.json",
            "note_1"
        ));
    }

    #[test]
    fn snapshot_vault_supports_preview_pin_rename_delete_and_pre_restore_guard() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();

        let tx = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx,
            &json!({
                "id": "m_snap_1",
                "title": "الأصل الأول",
                "plainText": "فقرة أولى مهمة في المسألة",
                "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "فقرة أولى مهمة في المسألة" }] }] },
                "updatedAt": "2026-12-09T01:00:00Z"
            }),
        )
        .unwrap();
        tx.commit().unwrap();

        let snap = create_masala_backup_with_opts(
            &conn,
            "m_snap_1",
            Some("manual"),
            Some("نسخة مبدئية"),
            false,
        )
        .unwrap();
        let fname = snap["backupFilename"].as_str().unwrap().to_string();

        // Update metadata (rename & pin)
        update_masala_backup_meta_in_db(
            &conn,
            "m_snap_1",
            &fname,
            Some(Some("نسخة محققة ومثبتة")),
            Some(true),
        )
        .unwrap();

        // Pinned snapshot cannot be deleted directly
        assert!(delete_masala_backup_in_db(&conn, "m_snap_1", &fname).is_err());

        // Preview full payload without mutating live masala
        let detail = get_masala_backup_in_db(&conn, "m_snap_1", &fname).unwrap();
        assert_eq!(detail["summary"]["pinned"], true);
        assert_eq!(detail["summary"]["label"], "نسخة محققة ومثبتة");
        assert_eq!(detail["masala"]["plainText"], "فقرة أولى مهمة في المسألة");

        // Mutate live masala, then restore -> automatically saves pre_restore checkpoint
        let tx2 = conn.transaction().unwrap();
        upsert_masala_in_open_db(
            &tx2,
            &json!({
                "id": "m_snap_1",
                "title": "تعديل عارض",
                "plainText": "تم مسح الفقرة خطأً",
                "content": { "type": "doc", "content": [] },
                "updatedAt": "2026-12-09T02:00:00Z"
            }),
        )
        .unwrap();
        tx2.commit().unwrap();

        let restored = restore_masala_backup_in_db(&mut conn, "m_snap_1", &fname).unwrap();
        assert_eq!(restored["plainText"], "فقرة أولى مهمة في المسألة");

        let all_for_masala = list_masala_backups_in_db(&conn, "m_snap_1").unwrap();
        assert!(all_for_masala.iter().any(|s| s["reason"] == "pre_restore"));
        let all_vault = list_all_snapshots_in_db(&conn, 50).unwrap();
        assert!(!all_vault.is_empty());

        // Unpin then delete safely
        update_masala_backup_meta_in_db(&conn, "m_snap_1", &fname, None, Some(false)).unwrap();
        delete_masala_backup_in_db(&conn, "m_snap_1", &fname).unwrap();
    }

    #[test]
    fn save_masala_auto_guards_before_large_draft_shrink() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_schema(&conn).unwrap();
        let temp_dir = std::env::temp_dir().join("jami_test_draft_guard");
        let _ = std::fs::create_dir_all(&temp_dir);

        let long_draft = "فائدة مهمة في دلائل النبوة ".repeat(15);
        save_masala_in_db(
            &mut conn,
            &json!({
                "id": "m_draft_guard_1",
                "title": "مسألة اختبار حماية المسودة",
                "plainText": "متن المسألة",
                "content": { "type": "doc", "content": [] },
                "draftPlainText": long_draft,
                "draftContent": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": long_draft }] }] },
                "draftWordCount": 75,
                "hasDraft": true
            }),
            &temp_dir,
        )
        .unwrap();

        // Now simulate a wipe of draft content -> must save an auto_guard snapshot FIRST
        save_masala_in_db(
            &mut conn,
            &json!({
                "id": "m_draft_guard_1",
                "draftPlainText": "",
                "draftContent": serde_json::Value::Null,
                "draftWordCount": 0,
                "hasDraft": false
            }),
            &temp_dir,
        )
        .unwrap();

        let snaps = list_masala_backups_in_db(&conn, "m_draft_guard_1").unwrap();
        assert!(!snaps.is_empty(), "expected protective snapshot before draft shrink");
        let snap_fname = snaps[0]["backupFilename"].as_str().unwrap();
        let snap_res = get_masala_backup_in_db(&conn, "m_draft_guard_1", snap_fname).unwrap();
        let snap_doc = &snap_res["masala"];
        assert_eq!(snap_doc["hasDraft"], true);
        assert_eq!(snap_doc["draftWordCount"], 75);
        assert!(snap_doc["draftPlainText"]
            .as_str()
            .unwrap()
            .contains("فائدة مهمة في دلائل النبوة"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
