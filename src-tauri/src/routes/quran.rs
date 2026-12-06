use crate::db::connection::ensure_vault_subdirs;
use crate::db::quran::{get_tadabbur_in_db, list_summaries_in_db, normalize_surah_number, save_tadabbur_in_db};
use crate::error::ApiResult;
use crate::media::extract_base64_images_from_doc;
use crate::state::{now_iso, AppState};
use axum::{
    extract::{Path as AxumPath, State},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/quran/tadabbur", get(list_tadabbur))
        .route(
            "/api/quran/tadabbur/:surah",
            get(get_tadabbur).post(save_tadabbur),
        )
}

async fn list_tadabbur(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());
    let items = state.with_db(&target, |db| list_summaries_in_db(db))?;
    Ok(Json(json!({ "items": items })))
}

async fn get_tadabbur(
    State(state): State<AppState>,
    AxumPath(surah): AxumPath<i64>,
) -> ApiResult<Json<Value>> {
    let num = normalize_surah_number(surah)?;
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());

    let existing = state.with_db(&target, |db| get_tadabbur_in_db(db, num))?;
    if let Some(rec) = existing {
        return Ok(Json(rec));
    }
    let now = now_iso();
    Ok(Json(json!({
        "surahNumber": num,
        "surahName": "",
        "plainText": "",
        "content": { "type": "doc", "content": [{ "type": "paragraph" }] },
        "wordCount": 0,
        "updatedAt": now,
        "lastEditedAt": now,
        "hasNotes": false,
    })))
}

async fn save_tadabbur(
    State(state): State<AppState>,
    AxumPath(surah): AxumPath<i64>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let num = normalize_surah_number(surah)?;
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());

    let surah_name = body.get("surahName").and_then(|v| v.as_str());
    let plain_text = body.get("plainText").and_then(|v| v.as_str());
    let mut clean_content = body.get("content").cloned();
    if let Some(ref mut c) = clean_content {
        if c.is_object() {
            extract_base64_images_from_doc(c, &target.join("Attachments"));
        }
    }

    let saved = state.with_db(&target, |db| {
        save_tadabbur_in_db(db, num, surah_name, clean_content.as_ref(), plain_text)
    })?;
    Ok(Json(json!({ "success": true, "item": saved })))
}
