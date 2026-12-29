use crate::db::connection::{ensure_vault_subdirs, get_kv_in_db, set_kv_in_db, ALJAMI_DB_FILENAME};
use crate::db::vibevault::{
    add_file_version, build_unified_patch, create_file, create_folder, delete_file,
    delete_folder, delete_snippet, delete_version, duplicate_file, duplicate_snippet,
    export_snapshot, get_extension_for_language, get_snippet, get_version_with_file,
    import_snapshot_in_open_db, list_file_versions, list_files, list_folders, list_snippets,
    patch_snippet, rename_folder, save_snippet, update_file, update_version,
};
use crate::error::{ApiResult, AppError};
use crate::state::{now_iso, AppState};
use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/vibevault/config", get(get_config).post(save_config))
        .route("/api/vibevault/folders", get(get_folders).post(post_folder))
        .route(
            "/api/vibevault/folders/:id",
            patch(patch_folder).delete(remove_folder),
        )
        .route("/api/vibevault/files", get(get_files).post(post_file))
        .route(
            "/api/vibevault/files/:id",
            patch(patch_file).delete(remove_file),
        )
        .route("/api/vibevault/files/:id/duplicate", post(dup_file))
        .route(
            "/api/vibevault/files/:id/versions",
            get(get_versions).post(post_version),
        )
        .route(
            "/api/vibevault/versions/:versionId",
            patch(patch_ver).delete(remove_ver),
        )
        .route("/api/vibevault/versions/:versionId/export", get(export_ver))
        .route("/api/vibevault/diff/unified-patch", post(unified_patch))
        .route(
            "/api/vibevault/snippets",
            get(get_snippets).post(post_snippet),
        )
        .route(
            "/api/vibevault/snippets/:id",
            patch(patch_snip).delete(remove_snip),
        )
        .route("/api/vibevault/snippets/:id/duplicate", post(dup_snip))
        .route("/api/vibevault/snippets/:id/export", get(export_snip))
        .route("/api/vibevault/stats", get(get_stats))
        .route("/api/vibevault/export-json", get(export_json))
        .route("/api/vibevault/import-json", post(import_json))
}

fn sanitize_download_filename(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control()
                || matches!(c, '"' | '\\' | '/' | ':' | '*' | '?' | '<' | '>' | '|')
            {
                '_'
            } else if c.is_whitespace() {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn build_content_disposition_header(safe_name: &str, fallback_ascii: &str) -> header::HeaderValue {
    let ascii: String = safe_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let ascii_name = if ascii.trim_matches('_').is_empty() {
        fallback_ascii.to_string()
    } else {
        ascii
    };
    let encoded = percent_encoding::utf8_percent_encode(safe_name, percent_encoding::NON_ALPHANUMERIC);
    let raw = format!("attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded}");
    raw.parse()
        .unwrap_or_else(|_| header::HeaderValue::from_static("attachment"))
}

#[derive(Deserialize)]
struct FoldersQuery {
    kind: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FilesQuery {
    folder_id: Option<String>,
    include_archived: Option<String>,
    q: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnippetsQuery {
    folder_id: Option<String>,
    language: Option<String>,
    tag: Option<String>,
    include_archived: Option<String>,
    q: Option<String>,
}

async fn get_config(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let val = state.with_db(&target, |db| get_kv_in_db(db, "vibevault_config"))?;
    Ok(Json(
        val.unwrap_or_else(|| json!({ "theme": "dark", "accentColor": "blue" })),
    ))
}

async fn save_config(State(state): State<AppState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, "vibevault_config", &body))?;
    Ok(Json(json!({ "success": true })))
}

async fn get_folders(
    State(state): State<AppState>,
    Query(q): Query<FoldersQuery>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let kind_opt = match q.kind.as_deref() {
        Some("files") => Some("files"),
        Some("snippets") => Some("snippets"),
        _ => None,
    };
    let folders = state.with_db(&target, |db| list_folders(db, kind_opt))?;
    Ok(Json(json!({ "folders": folders })))
}

async fn post_folder(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let folder = state.with_db(&target, |db| {
        create_folder(
            db,
            body.get("name").and_then(|v| v.as_str()),
            body.get("kind").and_then(|v| v.as_str()),
            body.get("parentId").and_then(|v| v.as_str()),
        )
    })?;
    Ok((StatusCode::CREATED, Json(json!({ "folder": folder }))))
}

async fn patch_folder(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let parent_upd = if body.get("parentId").is_some() {
        Some(body.get("parentId").and_then(|v| v.as_str()))
    } else {
        None
    };
    let folder = state.with_db(&target, |db| {
        rename_folder(db, &id, body.get("name").and_then(|v| v.as_str()), parent_upd)
    })?;
    Ok(Json(json!({ "folder": folder })))
}

async fn remove_folder(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let deleted_ids = state.with_db(&target, |db| delete_folder(db, &id))?;
    Ok(Json(json!({ "success": true, "deletedIds": deleted_ids })))
}

async fn get_files(
    State(state): State<AppState>,
    Query(q): Query<FilesQuery>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let inc = matches!(q.include_archived.as_deref(), Some("1") | Some("true"));
    let files = state.with_db(&target, |db| {
        list_files(db, q.folder_id.as_deref(), inc, q.q.as_deref())
    })?;
    Ok(Json(json!({ "files": files })))
}

async fn post_file(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let created = state.with_db(&target, |db| {
        create_file(
            db,
            body.get("name").and_then(|v| v.as_str()),
            body.get("language").and_then(|v| v.as_str()),
            body.get("folderId").and_then(|v| v.as_str()),
            body.get("content").and_then(|v| v.as_str()),
            body.get("note").and_then(|v| v.as_str()),
            body.get("model").and_then(|v| v.as_str()),
        )
    })?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn patch_file(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let file = state.with_db(&target, |db| update_file(db, &id, &body))?;
    Ok(Json(json!({ "file": file })))
}

async fn dup_file(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let duplicated = state.with_db(&target, |db| duplicate_file(db, &id))?;
    Ok((StatusCode::CREATED, Json(duplicated)))
}

async fn remove_file(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let deleted = state.with_db(&target, |db| delete_file(db, &id))?;
    if !deleted {
        return Err(AppError::not_found("File not found"));
    }
    Ok(Json(json!({ "success": true })))
}

async fn get_versions(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let history = state.with_db(&target, |db| list_file_versions(db, &id))?;
    Ok(Json(history))
}

async fn post_version(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let version = state.with_db(&target, |db| {
        add_file_version(
            db,
            &id,
            body.get("content").and_then(|v| v.as_str()).unwrap_or(""),
            body.get("note").and_then(|v| v.as_str()),
            body.get("model").and_then(|v| v.as_str()),
        )
    })?;
    Ok((StatusCode::CREATED, Json(json!({ "version": version }))))
}

async fn patch_ver(
    State(state): State<AppState>,
    AxumPath(version_id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let version = state.with_db(&target, |db| {
        update_version(
            db,
            &version_id,
            body.get("note").and_then(|v| v.as_str()),
            body.get("model").and_then(|v| v.as_str()),
        )
    })?;
    Ok(Json(json!({ "version": version })))
}

async fn remove_ver(
    State(state): State<AppState>,
    AxumPath(version_id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let result = state.with_db(&target, |db| delete_version(db, &version_id))?;
    Ok(Json(result))
}

async fn export_ver(
    State(state): State<AppState>,
    AxumPath(version_id): AxumPath<String>,
) -> ApiResult<impl IntoResponse> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let found = state.with_db(&target, |db| get_version_with_file(db, &version_id))?;
    let Some((name, language, ver_num, content)) = found else {
        return Err(AppError::not_found("Version not found"));
    };
    let raw_name = match name.rfind('.') {
        Some(idx) if idx > 0 => format!("{}.v{}{}", &name[..idx], ver_num, &name[idx..]),
        _ => format!("{name}.v{ver_num}.{}", get_extension_for_language(&language)),
    };
    let safe_name = sanitize_download_filename(&raw_name, "version.txt");
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "text/plain; charset=utf-8".parse().unwrap());
    headers.insert(
        header::CONTENT_DISPOSITION,
        build_content_disposition_header(&safe_name, "version.txt"),
    );
    Ok((headers, content))
}

async fn unified_patch(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let file_name = body.get("fileName").and_then(|v| v.as_str()).unwrap_or("file.txt");
    let old_text = body.get("oldText").and_then(|v| v.as_str()).unwrap_or("");
    let new_text = body.get("newText").and_then(|v| v.as_str()).unwrap_or("");
    let old_label = body.get("oldLabel").and_then(|v| v.as_str()).unwrap_or("v1");
    let new_label = body.get("newLabel").and_then(|v| v.as_str()).unwrap_or("v2");
    let patch = build_unified_patch(file_name, old_label, new_label, old_text, new_text);
    Ok(Json(json!({ "patch": patch })))
}

async fn get_snippets(
    State(state): State<AppState>,
    Query(q): Query<SnippetsQuery>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let inc = matches!(q.include_archived.as_deref(), Some("1") | Some("true"));
    let snippets = state.with_db(&target, |db| {
        list_snippets(
            db,
            q.folder_id.as_deref(),
            q.language.as_deref(),
            q.tag.as_deref(),
            inc,
            q.q.as_deref(),
        )
    })?;
    Ok(Json(json!({ "snippets": snippets })))
}

async fn post_snippet(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let snippet = state.with_db(&target, |db| save_snippet(db, &body))?;
    Ok((StatusCode::CREATED, Json(json!({ "snippet": snippet }))))
}

async fn patch_snip(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let snippet = state.with_db(&target, |db| patch_snippet(db, &id, &body))?;
    Ok(Json(json!({ "snippet": snippet })))
}

async fn dup_snip(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let snippet = state.with_db(&target, |db| duplicate_snippet(db, &id))?;
    Ok((StatusCode::CREATED, Json(json!({ "snippet": snippet }))))
}

async fn remove_snip(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let deleted = state.with_db(&target, |db| delete_snippet(db, &id))?;
    if !deleted {
        return Err(AppError::not_found("Snippet not found"));
    }
    Ok(Json(json!({ "success": true })))
}

async fn export_snip(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<impl IntoResponse> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let Some(snippet) = state.with_db(&target, |db| get_snippet(db, &id))? else {
        return Err(AppError::not_found("Snippet not found"));
    };
    let title = snippet.get("title").and_then(|v| v.as_str()).unwrap_or("snippet");
    let lang = snippet.get("language").and_then(|v| v.as_str()).unwrap_or("text");
    let code = snippet.get("code").and_then(|v| v.as_str()).unwrap_or("");
    let ext = get_extension_for_language(lang);
    let safe_name = sanitize_download_filename(&format!("{title}.{ext}"), &format!("snippet.{ext}"));
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "text/plain; charset=utf-8".parse().unwrap());
    headers.insert(
        header::CONTENT_DISPOSITION,
        build_content_disposition_header(&safe_name, &format!("snippet.{ext}")),
    );
    Ok((headers, code.to_string()))
}

async fn get_stats(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let (folders_cnt, files_cnt, active_files, versions_cnt, snippets_cnt, active_snippets) =
        state.with_db(&target, |db| {
            let fc: i64 = db
                .query_row("SELECT COUNT(*) FROM vibevault_folders", [], |r| r.get(0))
                .unwrap_or(0);
            let fl: i64 = db
                .query_row("SELECT COUNT(*) FROM vibevault_files", [], |r| r.get(0))
                .unwrap_or(0);
            let afl: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM vibevault_files WHERE is_archived = 0",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let vc: i64 = db
                .query_row("SELECT COUNT(*) FROM vibevault_file_versions", [], |r| r.get(0))
                .unwrap_or(0);
            let sc: i64 = db
                .query_row("SELECT COUNT(*) FROM vibevault_snippets", [], |r| r.get(0))
                .unwrap_or(0);
            let asc: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM vibevault_snippets WHERE is_archived = 0",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            Ok((fc, fl, afl, vc, sc, asc))
        })?;
    Ok(Json(json!({
        "foldersCount": folders_cnt,
        "filesCount": files_cnt,
        "activeFilesCount": active_files,
        "versionsCount": versions_cnt,
        "snippetsCount": snippets_cnt,
        "activeSnippetsCount": active_snippets,
        "activeVaultPath": target.to_string_lossy(),
        "dbFile": ALJAMI_DB_FILENAME,
    })))
}

async fn export_json(State(state): State<AppState>) -> ApiResult<impl IntoResponse> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let (snap, cfg) = state.with_db(&target, |db| {
        let s = export_snapshot(db)?;
        let c = get_kv_in_db(db, "vibevault_config")?;
        Ok((s, c))
    })?;
    let date_part = crate::state::utc_ymd_now();
    let safe_name = sanitize_download_filename(&format!("vibevault-backup-{date_part}.json"), "vibevault-backup.json");
    let mut out = serde_json::Map::new();
    out.insert("format".into(), Value::String("vibevault-backup".to_string()));
    out.insert("version".into(), Value::String("1.2".to_string()));
    out.insert("exportedAt".into(), Value::String(now_iso()));
    if let Some(m) = snap.as_object() {
        for (k, v) in m {
            out.insert(k.clone(), v.clone());
        }
    }
    if let Some(c) = cfg {
        out.insert("config".into(), c);
    }
    let body = serde_json::to_string_pretty(&Value::Object(out)).unwrap_or_else(|_| "{}".to_string());
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "application/json; charset=utf-8".parse().unwrap());
    headers.insert(
        header::CONTENT_DISPOSITION,
        build_content_disposition_header(&safe_name, "vibevault-backup.json"),
    );
    Ok((headers, body))
}

async fn import_json(State(state): State<AppState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    if !body.is_object() {
        return Err(AppError::bad_request("Invalid VibeVault JSON payload"));
    }
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let replace = body.get("mode").and_then(|v| v.as_str()) == Some("replace");
    let mode_str = if replace { "replace" } else { "merge" };
    let payload = body
        .get("vibeVault")
        .filter(|v| v.is_object())
        .unwrap_or(&body);

    let summary = state.with_db(&target, |db| {
        let tx = db.transaction()?;
        let sum = import_snapshot_in_open_db(&tx, payload, replace)?;
        if let Some(cfg) = body.get("config").filter(|v| v.is_object()) {
            set_kv_in_db(&tx, "vibevault_config", cfg)?;
        }
        tx.commit()?;
        Ok(sum)
    })?;
    Ok(Json(json!({ "success": true, "mode": mode_str, "summary": summary })))
}

#[cfg(test)]
mod tests {
    use super::build_content_disposition_header;

    #[test]
    fn arabic_download_filename_never_panics_and_uses_rfc5987() {
        let hdr = build_content_disposition_header("مسألة_الفقه.ts", "snippet.ts");
        let s = hdr.to_str().unwrap();
        assert!(s.contains("filename*=UTF-8''"));
        assert!(s.is_ascii());
    }
}
