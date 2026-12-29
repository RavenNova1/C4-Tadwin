use crate::db::connection::{
    ensure_vault_subdirs, get_kv_in_db, merge_settings_in_db, resolve_safe_vault_path,
    set_kv_in_db, write_persisted_vault_path_pointer, ALJAMI_DB_FILENAME,
};
use crate::db::masail::{
    create_masala_backup_with_opts, delete_masala_backup_in_db, delete_masala_in_db,
    get_backlinks_for_masala_in_db, get_masala_backup_in_db, get_masala_in_db,
    link_unlinked_mention_in_db, list_all_snapshots_in_db, list_masala_backups_in_db,
    list_masail_in_db, restore_masala_backup_in_db, restore_masala_in_db, save_masala_in_db,
    search_masail_in_db, update_masala_backup_meta_in_db,
};
use crate::db::snapshots::{
    apply_vault_import_payload, build_complete_vault_snapshot, build_zip_backup_bytes,
    ensure_daily_auto_backup, get_vault_counts, import_zip_archive_bytes, import_zip_archive_path,
    list_auto_backups, restore_auto_backup, seed_unified_vault_if_fresh,
};
use crate::error::{ApiResult, AppError};
use crate::state::{local_ymd_hms_now, local_ymd_now, now_iso, AppState};
use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
    http::{header, StatusCode},
    response::Response,
    routing::{get, post},
    Json, Router,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/health", get(health_check))
        .route("/api/vault/trim-memory", post(trim_memory))
        .route("/api/vault/status", get(vault_status))
        .route("/api/vault/masail", get(list_masail).post(save_masala))
        .route("/api/vault/search", get(search_masail))
        .route(
            "/api/vault/masail/:id",
            get(get_masala).delete(delete_masala),
        )
        .route("/api/vault/masail/:id/restore", post(restore_masala))
        .route(
            "/api/vault/masail/:id/create-backup",
            post(create_masala_backup),
        )
        .route("/api/vault/masail/:id/backups", get(list_masala_backups))
        .route(
            "/api/vault/masail/:id/backups/:filename",
            get(get_masala_backup)
                .patch(update_masala_backup)
                .delete(delete_masala_backup),
        )
        .route("/api/vault/snapshots", get(list_all_snapshots))
        .route(
            "/api/vault/draft-scratchpad",
            get(get_draft_scratchpad).post(save_draft_scratchpad),
        )
        .route(
            "/api/vault/masail/:id/restore-backup",
            post(restore_masala_backup),
        )
        .route("/api/vault/masail/:id/backlinks", get(get_masala_backlinks))
        .route("/api/vault/masail/:id/link-mention", post(link_mention))
        .route("/api/vault/folders", get(get_folders).post(save_folders))
        .route("/api/vault/settings", get(get_settings).post(save_settings))
        .route("/api/vault/switch-path", post(switch_path))
        .route("/api/vault/backup", post(create_vault_zip_backup))
        .route("/api/vault/export-full-json", get(export_full_json))
        .route(
            "/api/vault/download-backup/:filename",
            get(download_backup_file),
        )
        .route("/api/vault/import", post(import_vault_json))
        .route("/api/vault/import-zip", post(import_vault_zip))
        .route(
            "/api/vault/import-zip-raw",
            post(import_vault_zip_raw).layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024 * 1024)),
        )
        .route("/api/vault/open-folder", post(open_vault_folder))
        .route("/api/vault/auto-backups", get(get_auto_backups))
        .route("/api/vault/auto-backups/run", post(run_auto_backup))
        .route("/api/vault/auto-backups/restore", post(post_restore_auto_backup))
        .route("/api/vault/db-stats", get(get_db_stats))
        .route("/api/vault/optimize-db", post(optimize_db))
        .route(
            "/api/backup/universal",
            get(download_universal_zip_backup).post(create_universal_backup),
        )
}

async fn health_check() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "time": now_iso(),
        "runtime": "rust-tauri",
        "storageEngine": "sqlite"
    }))
}

async fn trim_memory(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let trimmed = state.trim_all_dbs();
    state.mark_trimmed();
    crate::trim_process_working_set();
    Ok(Json(json!({
        "success": true,
        "trimmedDatabases": trimmed,
        "gcTriggered": true
    })))
}

async fn vault_status(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());
    seed_unified_vault_if_fresh(&state, &target)?;

    let counts = get_vault_counts(&state, &target)?;
    let folders_count = state
        .with_db(&target, |db| {
            let f = get_kv_in_db(db, "folders")?
                .and_then(|v| v.as_array().map(|a| a.len()))
                .unwrap_or(0);
            Ok(f)
        })
        .unwrap_or(0);
    let auto_backups = list_auto_backups(&target);
    let last_auto = auto_backups
        .first()
        .and_then(|b| b.get("filename"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    Ok(Json(json!({
        "online": true,
        "storageEngine": "sqlite",
        "dbFile": ALJAMI_DB_FILENAME,
        "vaultPath": target.to_string_lossy().to_string(),
        "counts": counts,
        "masailCount": counts.get("masail").and_then(|v| v.as_i64()).unwrap_or(0),
        "foldersCount": folders_count,
        "attachmentsCount": counts.get("attachments").and_then(|v| v.as_i64()).unwrap_or(0),
        "backupsCount": counts.get("backups").and_then(|v| v.as_i64()).unwrap_or(0),
        "snapshotsCount": counts.get("snapshots").and_then(|v| v.as_i64()).unwrap_or(0),
        "autoBackupsCount": auto_backups.len(),
        "lastAutoBackupFilename": last_auto,
    })))
}

#[derive(Deserialize)]
struct MasailListQuery {
    summary: Option<String>,
}

async fn list_masail(
    State(state): State<AppState>,
    Query(q): Query<MasailListQuery>,
) -> ApiResult<Json<Value>> {
    let summary_only = matches!(q.summary.as_deref(), Some("1" | "true" | "yes"));
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.set_vault_path(target.clone());
    let masail = state.with_db(&target, |db| list_masail_in_db(db, summary_only))?;
    Ok(Json(Value::Array(masail)))
}

async fn save_masala(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.set_vault_path(target.clone());
    let att_dir = target.join("Attachments");
    let masala = state.with_db(&target, |db| save_masala_in_db(db, &body, &att_dir))?;
    Ok(Json(json!({ "success": true, "masala": masala })))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
    #[serde(rename = "includeArchived")]
    include_archived: Option<String>,
}

async fn search_masail(
    State(state): State<AppState>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<Response> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.set_vault_path(target.clone());
    let include_archived = matches!(q.include_archived.as_deref(), Some("1" | "true"));
    let query_str = q.q.unwrap_or_default();
    let t0 = std::time::Instant::now();
    let results = state.with_db(&target, |db| {
        search_masail_in_db(db, &query_str, include_archived)
    })?;
    let elapsed_ms = format!("{:.2}", t0.elapsed().as_secs_f64() * 1000.0);
    let body_bytes = serde_json::to_vec(&Value::Array(results))
        .map_err(|e| AppError::internal(e.to_string()))?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .header("X-Search-Elapsed-Ms", elapsed_ms)
        .body(Body::from(body_bytes))
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn get_masala(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let masala = state.with_db(&target, |db| get_masala_in_db(db, &id))?;
    match masala {
        Some(m) => Ok(Json(m)),
        None => Err(AppError::not_found("المسألة المطلوبة غير موجودة")),
    }
}

#[derive(Deserialize)]
struct DeleteMasalaQuery {
    permanent: Option<String>,
}

async fn delete_masala(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<DeleteMasalaQuery>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let permanent = matches!(q.permanent.as_deref(), Some("1" | "true"));
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let (found, was_perm, masala) =
        state.with_db(&target, |db| delete_masala_in_db(db, &id, permanent))?;
    if !found {
        return Err(AppError::not_found("المسألة غير موجودة للحذف"));
    }
    Ok(Json(json!({
        "success": true,
        "permanent": was_perm,
        "masala": masala
    })))
}

async fn restore_masala(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let restored = state.with_db(&target, |db| restore_masala_in_db(db, &id))?;
    match restored {
        Some(m) => Ok(Json(json!({ "success": true, "masala": m }))),
        None => Err(AppError::not_found("المسألة غير موجودة للاستعادة")),
    }
}

async fn create_masala_backup(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    body_opt: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let body = body_opt.map(|b| b.0).unwrap_or_else(|| json!({}));
    let reason = body.get("reason").and_then(|v| v.as_str());
    let label = body.get("label").and_then(|v| v.as_str());
    let pinned = body.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false);
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let res = state.with_db(&target, |db| {
        create_masala_backup_with_opts(db, &id, reason, label, pinned)
    })?;
    Ok(Json(res))
}

async fn list_masala_backups(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let backups = state.with_db(&target, |db| list_masala_backups_in_db(db, &id))?;
    Ok(Json(json!({ "backups": backups })))
}

async fn list_all_snapshots(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let snapshots = state.with_db(&target, |db| list_all_snapshots_in_db(db, 200))?;
    Ok(Json(json!({ "snapshots": snapshots })))
}

async fn get_masala_backup(
    State(state): State<AppState>,
    AxumPath((id, filename)): AxumPath<(String, String)>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let res = state.with_db(&target, |db| get_masala_backup_in_db(db, &id, &filename))?;
    Ok(Json(res))
}

async fn update_masala_backup(
    State(state): State<AppState>,
    AxumPath((id, filename)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let label_opt = body.get("label").map(|v| v.as_str());
    let pinned_opt = body.get("pinned").and_then(|v| v.as_bool());
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let res = state.with_db(&target, |db| {
        update_masala_backup_meta_in_db(db, &id, &filename, label_opt, pinned_opt)
    })?;
    Ok(Json(res))
}

async fn delete_masala_backup(
    State(state): State<AppState>,
    AxumPath((id, filename)): AxumPath<(String, String)>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let res = state.with_db(&target, |db| delete_masala_backup_in_db(db, &id, &filename))?;
    Ok(Json(res))
}

async fn get_draft_scratchpad(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let val = state.with_db(&target, |db| get_kv_in_db(db, "global_draft_scratchpad"))?;
    Ok(Json(val.unwrap_or_else(|| json!({ "doc": null, "plainText": "" }))))
}

async fn save_draft_scratchpad(
    State(state): State<AppState>,
    Json(mut body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let att_dir = target.join("Attachments");
    let mut created_files = Vec::new();
    if let Some(doc_val) = body.get_mut("doc") {
        crate::media::extract_base64_images_from_doc_tracked(
            doc_val,
            &att_dir,
            &mut created_files,
        );
    }
    if let Err(e) = state.with_db(&target, |db| set_kv_in_db(db, "global_draft_scratchpad", &body)) {
        for p in created_files {
            let _ = fs::remove_file(p);
        }
        return Err(e);
    }
    Ok(Json(json!({ "success": true })))
}

async fn restore_masala_backup(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let filename = body
        .get("backupFilename")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::bad_request("اسم ملف النسخة الاحتياطية مطلوب"))?;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let masala =
        state.with_db(&target, |db| restore_masala_backup_in_db(db, &id, filename))?;
    Ok(Json(json!({ "success": true, "masala": masala })))
}

async fn get_masala_backlinks(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let res = state.with_db(&target, |db| get_backlinks_for_masala_in_db(db, &id))?;
    match res {
        Some(v) => Ok(Json(v)),
        None => Err(AppError::not_found("المسألة غير موجودة")),
    }
}

async fn link_mention(
    State(state): State<AppState>,
    AxumPath(target_id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let source_id = body
        .get("sourceMasalaId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::bad_request("معرّف المسألة المصدر (sourceMasalaId) مطلوب"))?;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let res = state.with_db(&target, |db| {
        link_unlinked_mention_in_db(db, source_id, &target_id)
    })?;
    match res {
        Some((changed, source_masala)) => Ok(Json(json!({
            "success": true,
            "changed": changed,
            "sourceMasala": source_masala
        }))),
        None => Err(AppError::not_found("تعذر العثور على إحدى المسألتين للربط")),
    }
}

async fn get_folders(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let folders = state.with_db(&target, |db| {
        Ok(get_kv_in_db(db, "folders")?
            .filter(|v| v.is_array())
            .unwrap_or_else(|| json!([])))
    })?;
    Ok(Json(folders))
}

async fn save_folders(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let folders = if body.is_array() {
        body
    } else if let Some(arr) = body.get("folders").filter(|v| v.is_array()) {
        arr.clone()
    } else {
        return Err(AppError::bad_request("صيغة المجلدات غير صالحة"));
    };
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, "folders", &folders))?;
    Ok(Json(json!({ "success": true, "folders": folders })))
}

async fn get_settings(State(state): State<AppState>) -> ApiResult<([(header::HeaderName, &'static str); 1], Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let (exists, settings) = state.with_db(&target, |db| {
        let (exists, merged) = merge_settings_in_db(db, &target, None, false)?;
        if !exists {
            set_kv_in_db(db, "settings", &merged)?;
        }
        Ok((exists, merged))
    })?;
    let persisted_flag = if exists { "1" } else { "0" };
    Ok((
        [(
            header::HeaderName::from_static("x-settings-persisted"),
            persisted_flag,
        )],
        Json(settings),
    ))
}

async fn save_settings(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let incoming = if let Some(s) = body.get("settings").filter(|v| v.is_object()) {
        s.clone()
    } else {
        body
    };
    let merged = state.with_db(&target, |db| {
        let (_, merged) = merge_settings_in_db(db, &target, Some(&incoming), false)?;
        set_kv_in_db(db, "settings", &merged)?;
        Ok(merged)
    })?;
    Ok(Json(json!({ "success": true, "settings": merged })))
}

async fn switch_path(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let requested = body
        .get("vaultPath")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("مسار الخزنة الجديد مطلوب"))?;

    let resolved = resolve_safe_vault_path(Some(requested));
    let next_target = ensure_vault_subdirs(&resolved)?;

    let current = state.get_vault_path();
    if current != next_target {
        state.close_vault_db(&current);
        crate::db::hadith::close_hadith_session(&state.hadith_db);
    }

    state.set_vault_path(next_target.clone());
    seed_unified_vault_if_fresh(&state, &next_target)?;
    write_persisted_vault_path_pointer(&next_target);

    let (settings, folders, masail) = state.with_db(&next_target, |db| {
        let (_, next_set) = merge_settings_in_db(
            db,
            &next_target,
            Some(&json!({ "vaultPath": next_target.to_string_lossy().to_string() })),
            false,
        )?;
        set_kv_in_db(db, "settings", &next_set)?;
        let f = get_kv_in_db(db, "folders")?
            .filter(|v| v.is_array())
            .unwrap_or_else(|| json!([]));
        let m = list_masail_in_db(db, true)?;
        Ok((next_set, f, m))
    })?;

    let counts = get_vault_counts(&state, &next_target)?;
    Ok(Json(json!({
        "success": true,
        "vaultPath": next_target.to_string_lossy().to_string(),
        "counts": counts,
        "settings": settings,
        "folders": folders,
        "masail": masail
    })))
}

async fn create_vault_zip_backup(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();
    let (filename, bytes_len, dest) = tokio::task::spawn_blocking(move || -> ApiResult<(String, usize, PathBuf)> {
        let backups_dir = target.join("Backups");
        fs::create_dir_all(&backups_dir)?;
        let bytes = build_zip_backup_bytes(&st, &target)?;
        let ts = local_ymd_hms_now();
        let filename = format!("aljami_backup_{ts}.zip");
        let dest = backups_dir.join(&filename);
        fs::write(&dest, &bytes)?;
        Ok((filename, bytes.len(), dest))
    })
    .await
    .map_err(|e| AppError::internal(format!("تعذر إنشاء النسخة الاحتياطية: {e}")))??;

    Ok(Json(json!({
        "success": true,
        "filename": filename,
        "bytes": bytes_len,
        "downloadUrl": format!("/api/vault/download-backup/{filename}"),
        "fullPath": dest.to_string_lossy().to_string()
    })))
}

async fn export_full_json(State(state): State<AppState>) -> ApiResult<Response> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let snapshot = build_complete_vault_snapshot(&state, &target, true)?;
    let body_bytes = serde_json::to_vec_pretty(&snapshot)
        .map_err(|e| AppError::internal(format!("تعذر تحويل البيانات إلى JSON: {e}")))?;

    let ts = local_ymd_now();
    let filename = format!("aljami_full_backup_{ts}.json");

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{filename}\""),
        )
        .body(Body::from(body_bytes))
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn download_backup_file(
    State(state): State<AppState>,
    AxumPath(filename): AxumPath<String>,
) -> ApiResult<Response> {
    if filename.is_empty()
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
        || filename.contains('\0')
    {
        return Err(AppError::forbidden("اسم الملف غير مسموح به"));
    }
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let file_path = target.join("Backups").join(&filename);
    if !file_path.is_file() {
        return Err(AppError::not_found("ملف النسخة الاحتياطية غير موجود"));
    }
    let file_len = fs::metadata(&file_path)?.len();
    let lower = filename.to_ascii_lowercase();
    let content_type = if lower.ends_with(".zip") {
        "application/zip"
    } else if lower.ends_with(".db") || lower.ends_with(".sqlite") {
        "application/x-sqlite3"
    } else if lower.ends_with(".zst") {
        "application/octet-stream"
    } else {
        "application/json; charset=utf-8"
    };

    let ascii_name: String = filename
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .collect();
    let encoded_name = percent_encoding::utf8_percent_encode(&filename, percent_encoding::NON_ALPHANUMERIC);

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, file_len.to_string())
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded_name}"),
        )
        .body(crate::media::stream_file_range_body(file_path, 0, file_len))
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn import_vault_json(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let replace = body.get("mode").and_then(|v| v.as_str()) == Some("replace");
    let payload = body.get("data").unwrap_or(&body).clone();
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();

    let (mc, fc, ac, sah, bk) = tokio::task::spawn_blocking(move || {
        apply_vault_import_payload(&st, &target, &payload, replace)
    })
    .await
    .map_err(|e| AppError::internal(format!("تعذر تنفيذ الاستيراد: {e}")))??;
    Ok(Json(json!({
        "success": true,
        "importedMasailCount": mc,
        "importedFoldersCount": fc,
        "importedAttachmentsCount": ac,
        "restoredSahabah": sah,
        "restoredBookmarks": bk,
        "message": format!("تم استيراد {mc} مسألة و{fc} مجلد بنجاح")
    })))
}

struct TempFileGuard(PathBuf);
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[derive(Deserialize)]
struct ImportZipRawQuery {
    mode: Option<String>,
}

async fn import_vault_zip_raw(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    Query(q): Query<ImportZipRawQuery>,
    body: Body,
) -> ApiResult<Json<Value>> {
    use tokio::io::AsyncWriteExt;
    const MAX_STREAM_BYTES: u64 = 2 * 1024 * 1024 * 1024;
    if let Some(cl) = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok())
    {
        if cl > MAX_STREAM_BYTES {
            return Err(AppError::bad_request("حجم الأرشيف يتجاوز الحد المسموح (2 GB)"));
        }
    }
    static STREAM_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = STREAM_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let replace = q.mode.as_deref() == Some("replace");
    let temp_path = std::env::temp_dir().join(format!(
        "aljami_import_stream_{}_{}_{}.bin",
        std::process::id(),
        crate::state::now_millis(),
        seq
    ));
    // Share ownership with spawn_blocking so disconnect never unlinks the file while Rust is reading it.
    let temp_guard = std::sync::Arc::new(TempFileGuard(temp_path.clone()));

    let total_bytes: u64 = {
        let mut file = tokio::fs::File::create(&temp_path).await?;
        let stream = body.into_data_stream();
        let mut pinned = std::pin::pin!(stream);
        let mut total: u64 = 0;

        loop {
            let next_item = std::future::poll_fn(|cx| {
                futures_core::Stream::poll_next(pinned.as_mut(), cx)
            })
            .await;
            let Some(chunk_res) = next_item else { break };
            let chunk = chunk_res
                .map_err(|e| AppError::bad_request(format!("فشل استقبال بيانات الأرشيف: {e}")))?;
            total = total.saturating_add(chunk.len() as u64);
            if total > MAX_STREAM_BYTES {
                return Err(AppError::bad_request("حجم الأرشيف يتجاوز الحد المسموح (2 GB)"));
            }
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
        file.sync_all().await?;
        total
    };

    if total_bytes == 0 {
        return Err(AppError::bad_request("ملف الأرشيف فارغ"));
    }

    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();
    let tg_for_task = temp_guard.clone();
    let (mc, fc, ac, sah, bk) = tokio::task::spawn_blocking(move || {
        let res = import_zip_archive_path(&st, &target, &tg_for_task.0, replace);
        drop(tg_for_task);
        res
    })
    .await
    .map_err(|e| AppError::internal(format!("تعذر استخراج الأرشيف: {e}")))??;

    Ok(Json(json!({
        "success": true,
        "importedMasailCount": mc,
        "importedFoldersCount": fc,
        "importedAttachmentsCount": ac,
        "restoredSahabah": sah,
        "restoredBookmarks": bk,
        "message": format!("تم استيراد الأرشيف: {mc} مسألة، {fc} مجلد، {ac} مرفق")
    })))
}

async fn import_vault_zip(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let replace = body.get("mode").and_then(|v| v.as_str()) == Some("replace");
    let b64 = body
        .get("base64Data")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::bad_request("بيانات الأرشيف المضغوط غير متوفرة"))?;
    let stripped = b64.split(";base64,").nth(1).unwrap_or(b64);
    let clean: String = stripped.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = BASE64
        .decode(clean.as_bytes())
        .map_err(|_| AppError::bad_request("صيغة Base64 للملف غير صالحة"))?;

    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();
    let (mc, fc, ac, sah, bk) = tokio::task::spawn_blocking(move || {
        import_zip_archive_bytes(&st, &target, &bytes, replace)
    })
    .await
    .map_err(|e| AppError::internal(format!("تعذر استخراج الأرشيف: {e}")))??;
    Ok(Json(json!({
        "success": true,
        "importedMasailCount": mc,
        "importedFoldersCount": fc,
        "importedAttachmentsCount": ac,
        "restoredSahabah": sah,
        "restoredBookmarks": bk,
        "message": format!("تم استيراد الأرشيف: {mc} مسألة، {fc} مجلد، {ac} مرفق")
    })))
}

fn sanitize_subpath(sub: &str) -> Option<PathBuf> {
    let clean = sub.trim().replace('\\', "/");
    if clean.is_empty() || clean == "/" || clean == "." {
        return Some(PathBuf::new());
    }
    if clean.contains("..") || clean.starts_with('/') || clean.contains(':') {
        return None;
    }
    let mut pb = PathBuf::new();
    for seg in clean.split('/').filter(|s| !s.is_empty() && *s != ".") {
        pb.push(seg);
    }
    Some(pb)
}

async fn open_vault_folder(
    State(state): State<AppState>,
    body_opt: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let sub = body_opt
        .as_ref()
        .and_then(|b| b.0.get("subPath"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let rel = sanitize_subpath(sub)
        .ok_or_else(|| AppError::forbidden("المسار الفرعي المطلوب غير مسموح"))?;
    let resolved = if rel.as_os_str().is_empty() {
        target.clone()
    } else {
        let p = target.join(&rel);
        let _ = fs::create_dir_all(&p);
        p
    };

    if std::env::var("ALJAMI_NO_EXPLORER").as_deref() != Ok("1") {
        #[cfg(windows)]
        {
            let _ = Command::new("explorer.exe").arg(&resolved).spawn();
        }
    }

    Ok(Json(json!({
        "success": true,
        "path": resolved.to_string_lossy().to_string(),
        "target": resolved.to_string_lossy().to_string(),
        "message": format!("تم فتح المجلد: {}", resolved.display())
    })))
}

async fn get_auto_backups(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let backups = list_auto_backups(&target);
    Ok(Json(json!({ "backups": backups })))
}

async fn run_auto_backup(
    State(state): State<AppState>,
    body_opt: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let force = body_opt
        .as_ref()
        .and_then(|b| b.0.get("force"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();
    let res = tokio::task::spawn_blocking(move || ensure_daily_auto_backup(&st, &target, force))
        .await
        .map_err(|e| AppError::internal(format!("تعذر إنشاء النسخة التلقائية: {e}")))??;
    Ok(Json(res))
}

async fn post_restore_auto_backup(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let filename = body
        .get("filename")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::bad_request("اسم ملف النسخة التلقائية مطلوب"))?
        .to_string();
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();
    let res = tokio::task::spawn_blocking(move || restore_auto_backup(&st, &target, &filename))
        .await
        .map_err(|e| AppError::internal(format!("تعذر استعادة النسخة التلقائية: {e}")))??;
    Ok(Json(res))
}

async fn download_universal_zip_backup(State(state): State<AppState>) -> ApiResult<Response> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let bytes = build_zip_backup_bytes(&state, &target)?;
    let ts = local_ymd_hms_now();
    let filename = format!("aljami_universal_backup_{ts}.zip");

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/zip")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{filename}\""),
        )
        .body(Body::from(bytes))
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn create_universal_backup(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let st = state.clone();
    let (filename, raw_len, comp_len, dest) = tokio::task::spawn_blocking(move || -> ApiResult<(String, u64, u64, PathBuf)> {
        use std::io::Write;

        struct CountingWriter<W> {
            inner: W,
            bytes: u64,
        }
        impl<W: Write> Write for CountingWriter<W> {
            fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
                let n = self.inner.write(buf)?;
                self.bytes = self.bytes.saturating_add(n as u64);
                Ok(n)
            }
            fn flush(&mut self) -> std::io::Result<()> {
                self.inner.flush()
            }
        }

        let backups_dir = target.join("Backups");
        fs::create_dir_all(&backups_dir)?;

        let snapshot = build_complete_vault_snapshot(&st, &target, true)?;
        let ts = local_ymd_hms_now();
        let filename = format!("aljami_universal_backup_{ts}.json.zst");
        let dest = backups_dir.join(&filename);
        let tmp_dest = backups_dir.join(format!(".tmp_univ_{}_{}.json.zst", std::process::id(), ts));

        let write_res = (|| -> ApiResult<(u64, u64)> {
            let out_file = fs::File::create(&tmp_dest)?;
            let encoder = zstd::stream::write::Encoder::new(std::io::BufWriter::new(out_file), 15)
                .map_err(|e| AppError::internal(format!("تعذر تهيئة ضغط النسخة الشاملة: {e}")))?;
            let mut cw = CountingWriter {
                inner: encoder,
                bytes: 0,
            };
            serde_json::to_writer(&mut cw, &snapshot)
                .map_err(|e| AppError::internal(format!("تعذر إنشاء النسخة الشاملة: {e}")))?;
            let raw_bytes = cw.bytes;
            let buf_writer = cw
                .inner
                .finish()
                .map_err(|e| AppError::internal(format!("تعذر إنهاء ضغط النسخة الشاملة: {e}")))?;
            let file = buf_writer
                .into_inner()
                .map_err(|e| AppError::internal(format!("تعذر تفريغ بيانات النسخة الشاملة: {e}")))?;
            file.sync_all()?;
            drop(file);
            let comp_bytes = fs::metadata(&tmp_dest)?.len();
            fs::rename(&tmp_dest, &dest)?;
            Ok((raw_bytes, comp_bytes))
        })();

        if write_res.is_err() {
            let _ = fs::remove_file(&tmp_dest);
        }
        let (raw_len, comp_len) = write_res?;
        Ok((filename, raw_len, comp_len, dest))
    })
    .await
    .map_err(|e| AppError::internal(format!("تعذر إنشاء النسخة الشاملة: {e}")))??;

    Ok(Json(json!({
        "success": true,
        "filename": filename,
        "compressed": true,
        "rawBytes": raw_len,
        "bytes": comp_len,
        "downloadUrl": format!("/api/vault/download-backup/{filename}"),
        "fullPath": dest.to_string_lossy().to_string(),
    })))
}

async fn get_db_stats(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stats = state.with_db(&target, |db| {
        crate::db::compression::get_db_compression_stats(db, &target)
    })?;
    Ok(Json(stats))
}

async fn optimize_db(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let db_path = target.join(ALJAMI_DB_FILENAME);
    let wal_path = target.join("aljami.db-wal");
    let size_before = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0)
        + fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    let (rows_compressed, bytes_saved, stats) = state.with_db(&target, |db| {
        let (rows, saved) = crate::db::compression::compress_existing_rows_in_db(db, true)?;
        let st = crate::db::compression::get_db_compression_stats(db, &target)?;
        Ok((rows, saved, st))
    })?;
    let size_after = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0)
        + fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    Ok(Json(json!({
        "success": true,
        "rowsCompressed": rows_compressed,
        "bytesSaved": bytes_saved,
        "dbSizeBefore": size_before,
        "dbSizeAfter": size_after,
        "stats": stats,
    })))
}
