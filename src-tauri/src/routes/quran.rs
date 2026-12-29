use crate::db::connection::ensure_vault_subdirs;
use crate::db::quran::{get_tadabbur_in_db, list_summaries_in_db, normalize_surah_number, save_tadabbur_in_db};
use crate::error::{ApiResult, AppError};
use crate::state::{now_iso, AppState};
use axum::{
    body::Body,
    extract::{Path as AxumPath, State},
    http::{header, StatusCode},
    response::Response,
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/quran/tadabbur", get(list_tadabbur))
        .route(
            "/api/quran/tadabbur/:surah",
            get(get_tadabbur).post(save_tadabbur),
        )
        .route("/api/quran/tadabbur-pages/:surah", get(get_tadabbur_pages_meta))
        .route("/api/quran/tadabbur-page-image/:page", get(serve_tadabbur_page_image))
}

/// Exact Madinah Mushaf page ranges for «القرآن تدبر وعمل» across all 114 Surahs (pages 1..604).
const MUSHAF_SURAH_PAGE_RANGES: [(u16, u16); 114] = [
    (1, 1), (2, 49), (50, 76), (77, 106), (106, 127), (128, 150),
    (151, 176), (177, 186), (187, 207), (208, 221), (221, 235), (235, 248),
    (249, 255), (255, 261), (262, 267), (267, 281), (282, 293), (293, 304),
    (305, 312), (312, 321), (322, 331), (332, 341), (342, 349), (350, 359),
    (359, 366), (367, 376), (377, 385), (385, 396), (396, 404), (404, 410),
    (411, 414), (415, 417), (418, 427), (428, 434), (434, 440), (440, 445),
    (446, 452), (453, 458), (458, 467), (467, 476), (477, 482), (483, 489),
    (489, 495), (496, 498), (499, 502), (502, 506), (507, 510), (511, 515),
    (515, 517), (518, 520), (520, 523), (523, 525), (526, 528), (528, 531),
    (531, 534), (534, 537), (537, 541), (542, 545), (545, 548), (549, 551),
    (551, 552), (553, 554), (554, 555), (556, 557), (558, 559), (560, 561),
    (562, 564), (564, 566), (566, 568), (568, 570), (570, 571), (572, 573),
    (574, 575), (575, 577), (577, 578), (578, 580), (580, 581), (582, 583),
    (583, 584), (585, 586), (586, 586), (587, 587), (587, 589), (589, 590),
    (590, 590), (591, 591), (591, 592), (592, 593), (593, 594), (594, 595),
    (595, 595), (595, 596), (596, 596), (596, 597), (597, 597), (597, 598),
    (598, 598), (598, 599), (599, 599), (599, 600), (600, 600), (600, 600),
    (601, 601), (601, 601), (601, 601), (602, 602), (602, 602), (602, 602),
    (603, 603), (603, 603), (603, 603), (604, 604), (604, 604), (604, 604),
];

pub fn tadabbur_page_range_for_surah(surah: i64) -> Option<(u16, u16)> {
    if (1..=114).contains(&surah) {
        Some(MUSHAF_SURAH_PAGE_RANGES[(surah - 1) as usize])
    } else {
        None
    }
}

fn find_tadabbur_db_path(vault_path: &Path) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("tadabbur.db"));
        }
    }
    candidates.push(vault_path.join("tadabbur.db"));
    if let Some(desk) = dirs::desktop_dir() {
        candidates.push(desk.join("جامع المسائل وحافظ الصحابة").join("tadabbur.db"));
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn find_tadabbur_pages_dir(vault_path: &Path) -> Option<PathBuf> {
    let mut candidates = vec![vault_path.join("Tadabbur_Pages")];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("Tadabbur_Pages"));
        }
    }
    if let Some(desk) = dirs::desktop_dir() {
        candidates.push(desk.join("جامع المسائل وحافظ الصحابة").join("Tadabbur_Pages"));
    }
    candidates.into_iter().find(|p| p.is_dir())
}

fn query_tadabbur_pages_range_in_db(db_path: &Path, start: u16, end: u16) -> Option<Vec<u16>> {
    let conn = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    let mut stmt = conn
        .prepare("SELECT page_num FROM pages WHERE page_num BETWEEN ?1 AND ?2 ORDER BY page_num ASC")
        .ok()?;
    let rows = stmt
        .query_map(rusqlite::params![start as i64, end as i64], |r| r.get::<_, i64>(0))
        .ok()?;
    let mut pages = Vec::new();
    for p in rows.flatten() {
        if (1..=604).contains(&p) {
            pages.push(p as u16);
        }
    }
    Some(pages)
}

fn read_tadabbur_page_blob_from_db(db_path: &Path, page: u16) -> Option<(String, Vec<u8>)> {
    let conn = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    conn.query_row(
        "SELECT mime_type, data FROM pages WHERE page_num = ?1",
        rusqlite::params![page as i64],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)),
    )
    .ok()
}

async fn get_tadabbur_pages_meta(
    State(state): State<AppState>,
    AxumPath(surah): AxumPath<i64>,
) -> ApiResult<Json<Value>> {
    let num = normalize_surah_number(surah)?;
    let Some((start, end)) = tadabbur_page_range_for_surah(num) else {
        return Ok(Json(json!({
            "available": false,
            "surahNumber": num,
            "pageStart": Value::Null,
            "pageEnd": Value::Null,
            "pages": [],
        })));
    };

    let vp = state.get_vault_path();
    if let Some(db_path) = find_tadabbur_db_path(&vp) {
        if let Some(pages) = query_tadabbur_pages_range_in_db(&db_path, start, end) {
            return Ok(Json(json!({
                "available": !pages.is_empty(),
                "source": "db",
                "surahNumber": num,
                "pageStart": start,
                "pageEnd": end,
                "pages": pages,
            })));
        }
    }

    let Some(dir) = find_tadabbur_pages_dir(&vp) else {
        return Ok(Json(json!({
            "available": false,
            "surahNumber": num,
            "pageStart": start,
            "pageEnd": end,
            "pages": [],
        })));
    };

    let mut pages = Vec::new();
    for p in start..=end {
        if dir.join(format!("{p:03}.avif")).is_file() || dir.join(format!("{p:03}.webp")).is_file() {
            pages.push(p);
        }
    }

    Ok(Json(json!({
        "available": !pages.is_empty(),
        "source": "folder",
        "surahNumber": num,
        "pageStart": start,
        "pageEnd": end,
        "pages": pages,
    })))
}

async fn serve_tadabbur_page_image(
    State(state): State<AppState>,
    AxumPath(page): AxumPath<u16>,
) -> ApiResult<Response> {
    if page == 0 || page > 604 {
        return Err(AppError::bad_request("رقم الصفحة غير صالح"));
    }
    let vp = state.get_vault_path();

    // Prefer single compressed tadabbur.db (right next to the exe, like hadith.db)
    if let Some(db_path) = find_tadabbur_db_path(&vp) {
        if let Some((mime_type, bytes)) = read_tadabbur_page_blob_from_db(&db_path, page) {
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime_type)
                .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                .body(Body::from(bytes))
                .map_err(|e| AppError::internal(format!("Failed to build image response: {e}")));
        }
    }

    // Fallback to loose Tadabbur_Pages/*.avif or *.webp
    let dir = find_tadabbur_pages_dir(&vp)
        .ok_or_else(|| AppError::not_found("ملف tadabbur.db أو مجلد صفحات التدبر غير موجود"))?;
    let avif_path = dir.join(format!("{page:03}.avif"));
    let webp_path = dir.join(format!("{page:03}.webp"));
    let (fpath, mime) = if avif_path.is_file() {
        (avif_path, "image/avif")
    } else if webp_path.is_file() {
        (webp_path, "image/webp")
    } else {
        return Err(AppError::not_found("صورة الصفحة غير موجودة"));
    };
    let bytes = fs::read(&fpath)?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .body(Body::from(bytes))
        .map_err(|e| AppError::internal(format!("Failed to build image response: {e}")))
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
    let _guard = state.settings_write_lock.lock().await;
    let num = normalize_surah_number(surah)?;
    let vp = state.get_vault_path();
    let target = ensure_vault_subdirs(&vp)?;
    state.set_vault_path(target.clone());

    let surah_name = body.get("surahName").and_then(|v| v.as_str());
    let plain_text = body.get("plainText").and_then(|v| v.as_str());
    let mut clean_content = body.get("content").cloned();
    let mut created_files = Vec::new();
    if let Some(ref mut c) = clean_content {
        if c.is_object() {
            crate::media::extract_base64_images_from_doc_tracked(
                c,
                &target.join("Attachments"),
                &mut created_files,
            );
        }
    }

    let save_res = state.with_db(&target, |db| {
        save_tadabbur_in_db(db, num, surah_name, clean_content.as_ref(), plain_text)
    });
    let saved = match save_res {
        Ok(s) => s,
        Err(e) => {
            for p in created_files {
                let _ = std::fs::remove_file(p);
            }
            return Err(e);
        }
    };
    Ok(Json(json!({ "success": true, "item": saved })))
}

#[cfg(test)]
mod tests {
    use super::tadabbur_page_range_for_surah;

    #[test]
    fn maps_surah_to_tadabbur_book_pages() {
        assert_eq!(tadabbur_page_range_for_surah(1), Some((1, 1)));
        assert_eq!(tadabbur_page_range_for_surah(2), Some((2, 49)));
        assert_eq!(tadabbur_page_range_for_surah(4), Some((77, 106)));
        assert_eq!(tadabbur_page_range_for_surah(6), Some((128, 150)));
        assert_eq!(tadabbur_page_range_for_surah(7), Some((151, 176)));
        assert_eq!(tadabbur_page_range_for_surah(18), Some((293, 304)));
        assert_eq!(tadabbur_page_range_for_surah(114), Some((604, 604)));
        assert_eq!(tadabbur_page_range_for_surah(0), None);
        assert_eq!(tadabbur_page_range_for_surah(115), None);
    }
}
