use crate::db::connection::ensure_vault_subdirs;
use crate::db::hadith::{
    build_isnad_tree, build_status_json, close_hadith_session, get_configured_hadith_path,
    get_hadith_detail, get_narrator_detail, prepare_hadith_db_from_user_path,
    resolve_hadith_db_candidate, search_hadiths, search_narrators, set_configured_hadith_path,
    with_hadith_session, HadithSearchParams, HadithTreeParams,
};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use axum::{
    extract::{Path as AxumPath, Query, State},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/hadith/status", get(hadith_status))
        .route("/api/hadith/set-path", post(set_hadith_path))
        .route("/api/hadith/browse", post(browse_hadith_file))
        .route("/api/hadith/search", get(search_hadiths_route))
        .route("/api/hadith/tree", post(build_hadith_tree_route))
        .route("/api/hadith/detail/:id", get(hadith_detail_route))
        .route("/api/hadith/narrators/search", get(search_narrators_route))
        .route("/api/hadith/narrator/:id", get(narrator_detail_route))
}

fn resolve_active_db_path(state: &AppState) -> ApiResult<Option<(std::path::PathBuf, std::path::PathBuf)>> {
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());
    let configured = state.with_db(&target, |db| Ok(get_configured_hadith_path(db)))?;
    let resolved = resolve_hadith_db_candidate(&target, configured.as_deref());
    Ok(resolved.map(|dbp| (target, dbp)))
}

async fn hadith_status(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());
    let configured = state.with_db(&target, |db| Ok(get_configured_hadith_path(db)))?;
    let resolved = resolve_hadith_db_candidate(&target, configured.as_deref());
    let payload = match resolved {
        Some(db_path) => with_hadith_session(&state.hadith_db, &db_path, |session| {
            Ok(build_status_json(Some(session), &target))
        })?,
        None => build_status_json(None, &target),
    };
    Ok(Json(payload))
}

async fn set_hadith_path(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let raw_path = body
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("مسار ملف hadith.db مطلوب"))?;

    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());

    let prepared_db = prepare_hadith_db_from_user_path(raw_path, &target)?;
    let prepared_str = prepared_db.to_string_lossy().to_string();

    close_hadith_session(&state.hadith_db);
    state.with_db(&target, |db| {
        set_configured_hadith_path(db, &target, &prepared_str)
    })?;

    let status = with_hadith_session(&state.hadith_db, &prepared_db, |session| {
        Ok(build_status_json(Some(session), &target))
    })?;

    Ok(Json(json!({
        "success": true,
        "status": status,
    })))
}

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

async fn browse_hadith_file() -> ApiResult<Json<Value>> {
    #[cfg(target_os = "windows")]
    {
        let output = tokio::task::spawn_blocking(|| {
            let ps_script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'اختيار قاعدة بيانات الحديث (hadith.db أو hadith.db.zst)'
$dlg.Filter = 'Hadith Database (*.db;*.zst)|*.db;*.zst|All Files (*.*)|*.*'
$dlg.CheckFileExists = $true
if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $dlg.FileName
}
$owner.Dispose()
"#;
            std::process::Command::new("powershell")
                .args(["-NoProfile", "-Sta", "-Command", ps_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        })
        .await
        .map_err(|e| AppError::internal(format!("Browse task failed: {e}")))?
        .map_err(|e| AppError::internal(format!("تعذر فتح نافذة اختيار الملف: {e}")))?;

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            return Ok(Json(json!({ "cancelled": true, "path": Value::Null })));
        }
        return Ok(Json(json!({ "cancelled": false, "path": selected })));
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err(AppError::bad_request(
            "يرجى إدخال مسار ملف hadith.db يدوياً على هذا النظام",
        ))
    }
}

#[derive(Deserialize)]
struct HadithSearchQuery {
    q: Option<String>,
    scope: Option<String>,
    books: Option<String>,
    #[serde(rename = "rawiId")]
    rawi_id: Option<u32>,
    #[serde(rename = "gradeFilter")]
    grade_filter: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
}

async fn search_hadiths_route(
    State(state): State<AppState>,
    Query(q): Query<HadithSearchQuery>,
) -> ApiResult<Json<Value>> {
    let Some((_, db_path)) = resolve_active_db_path(&state)? else {
        return Ok(Json(json!({
            "available": false,
            "elapsedMs": 0,
            "totalMatched": 0,
            "items": [],
        })));
    };

    let book_ids: Vec<i64> = q
        .books
        .unwrap_or_default()
        .split(',')
        .filter_map(|s| s.trim().parse::<i64>().ok())
        .collect();

    let params = HadithSearchParams {
        query: q.q.unwrap_or_default(),
        scope: q.scope.unwrap_or_else(|| "all".to_string()),
        book_ids,
        rawi_id: q.rawi_id,
        grade_filter: q.grade_filter.unwrap_or_else(|| "all".to_string()),
        limit: q.limit.unwrap_or(30),
        offset: q.offset.unwrap_or(0),
    };

    let payload = with_hadith_session(&state.hadith_db, &db_path, |session| {
        search_hadiths(session, &params)
    })?;
    Ok(Json(payload))
}

async fn hadith_detail_route(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<u32>,
) -> ApiResult<Json<Value>> {
    let Some((_, db_path)) = resolve_active_db_path(&state)? else {
        return Err(AppError::not_found("قاعدة بيانات الحديث غير متوفرة حالياً"));
    };
    let payload = with_hadith_session(&state.hadith_db, &db_path, |session| {
        get_hadith_detail(session, id)
    })?;
    Ok(Json(payload))
}

#[derive(Deserialize)]
struct NarratorSearchQuery {
    q: Option<String>,
    tier: Option<u8>,
    limit: Option<usize>,
    offset: Option<usize>,
}

async fn search_narrators_route(
    State(state): State<AppState>,
    Query(q): Query<NarratorSearchQuery>,
) -> ApiResult<Json<Value>> {
    let Some((_, db_path)) = resolve_active_db_path(&state)? else {
        return Ok(Json(json!({ "elapsedMs": 0, "totalMatched": 0, "items": [] })));
    };
    let payload = with_hadith_session(&state.hadith_db, &db_path, |session| {
        search_narrators(
            session,
            q.q.as_deref().unwrap_or(""),
            q.tier,
            q.limit.unwrap_or(40),
            q.offset.unwrap_or(0),
        )
    })?;
    Ok(Json(payload))
}

async fn narrator_detail_route(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<u32>,
) -> ApiResult<Json<Value>> {
    let Some((_, db_path)) = resolve_active_db_path(&state)? else {
        return Err(AppError::not_found("قاعدة بيانات الحديث غير متوفرة حالياً"));
    };
    let payload = with_hadith_session(&state.hadith_db, &db_path, |session| {
        get_narrator_detail(session, id)
    })?;
    Ok(Json(payload))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HadithTreeBody {
    mode: Option<String>,
    hadith_id: Option<u32>,
    q: Option<String>,
    scope: Option<String>,
    books: Option<Vec<i64>>,
    rawi_id: Option<u32>,
    grade_filter: Option<String>,
    max_hadiths: Option<usize>,
}

async fn build_hadith_tree_route(
    State(state): State<AppState>,
    Json(body): Json<HadithTreeBody>,
) -> ApiResult<Json<Value>> {
    let Some((_, db_path)) = resolve_active_db_path(&state)? else {
        return Err(AppError::not_found("قاعدة بيانات الحديث غير متوفرة حالياً"));
    };
    let params = HadithTreeParams {
        mode: body.mode.unwrap_or_else(|| "takhreej".to_string()),
        hadith_id: body.hadith_id,
        query: body.q.unwrap_or_default(),
        scope: body.scope.unwrap_or_else(|| "all".to_string()),
        book_ids: body.books.unwrap_or_default(),
        rawi_id: body.rawi_id,
        grade_filter: body.grade_filter.unwrap_or_else(|| "all".to_string()),
        max_hadiths: body.max_hadiths.unwrap_or(60),
    };
    let payload = with_hadith_session(&state.hadith_db, &db_path, |session| {
        build_isnad_tree(session, &params)
    })?;
    Ok(Json(payload))
}
