use crate::db::connection::ensure_vault_subdirs;
use crate::error::{ApiResult, AppError};
use crate::media::{
    build_safe_media_filename, classify_media_file, get_display_media_title, get_media_mime_type,
    parse_byte_range, ByteRangeResult,
};
use crate::state::{now_millis, random_u32, system_time_iso, AppState};
use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/vault/upload-image", post(upload_image))
        .route("/api/vault/upload-media", post(upload_media))
        .route("/api/vault/upload-media-chunk", post(upload_media_chunk))
        .route("/api/vault/media-files", get(list_media_files))
        .route("/api/vault/attachments/audit", get(audit_attachments))
        .route(
            "/api/vault/attachments/:filename",
            delete(delete_attachment),
        )
        .route(
            "/api/attachments/:filename",
            get(serve_attachment).head(serve_attachment),
        )
}

fn rand_hex8() -> String {
    let r = random_u32();
    format!("{r:08x}")
}

fn encode_uri_component(raw: &str) -> String {
    utf8_percent_encode(raw, NON_ALPHANUMERIC).to_string()
}

async fn upload_image(State(state): State<AppState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let Some(base64_data) = body.get("base64Data").and_then(|v| v.as_str()) else {
        return Err(AppError::bad_request("No image data provided"));
    };
    let raw_b64 = base64_data.split(";base64,").nth(1).unwrap_or(base64_data);
    let clean_b64: String = raw_b64.chars().filter(|c| !c.is_whitespace()).collect();
    let buffer = BASE64
        .decode(clean_b64.as_bytes())
        .map_err(|_| AppError::bad_request("Invalid base64 image payload"))?;

    let ts = now_millis();
    let hash = rand_hex8();
    let safe_filename = match body.get("filename").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        Some(f) => {
            let cleaned: String = f
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
                .collect();
            format!("img_{ts}_{hash}_{cleaned}")
        }
        None => format!("img_{ts}_{hash}.png"),
    };

    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let target_dir = target.join("Attachments");
    fs::create_dir_all(&target_dir)?;
    let target_path = target_dir.join(&safe_filename);
    fs::write(&target_path, buffer)?;

    Ok(Json(json!({
        "success": true,
        "url": format!("/api/attachments/{safe_filename}"),
        "filename": safe_filename,
        "fullPath": target_path.to_string_lossy(),
    })))
}

#[derive(Deserialize)]
struct UploadMediaQuery {
    filename: Option<String>,
}

async fn upload_media(
    State(state): State<AppState>,
    Query(q): Query<UploadMediaQuery>,
    headers: HeaderMap,
    bytes: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let raw_filename = q
        .filename
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("media");
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let Some(kind) = classify_media_file(raw_filename, content_type) else {
        return Err(AppError::bad_request(
            "صيغة الملف غير مدعومة. يدعم المحرر ملفات الصوت (MP3, M4A, WAV, OGG) والفيديو (MP4, WebM, MOV).",
        ));
    };
    if bytes.is_empty() {
        return Err(AppError::bad_request("الملف المحدد فارغ."));
    }

    let safe_filename = build_safe_media_filename(kind, raw_filename, now_millis(), &rand_hex8());
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let target_dir = target.join("Attachments");
    fs::create_dir_all(&target_dir)?;
    let target_path = target_dir.join(&safe_filename);
    fs::write(&target_path, &bytes)?;

    let mime_type = get_media_mime_type(&safe_filename, Some(content_type));
    let fallback_title = if kind == "audio" { "تسجيل صوتي" } else { "مقطع فيديو" };
    Ok(Json(json!({
        "success": true,
        "kind": kind,
        "filename": safe_filename,
        "title": get_display_media_title(&safe_filename, fallback_title),
        "url": format!("/api/attachments/{}", encode_uri_component(&safe_filename)),
        "mimeType": mime_type,
        "size": bytes.len(),
        "fullPath": target_path.to_string_lossy(),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadChunkQuery {
    upload_id: Option<String>,
    chunk_index: Option<i64>,
    total_chunks: Option<i64>,
    filename: Option<String>,
}

async fn upload_media_chunk(
    State(state): State<AppState>,
    Query(q): Query<UploadChunkQuery>,
    headers: HeaderMap,
    bytes: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let upload_id: String = q
        .upload_id
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        .take(64)
        .collect();
    let chunk_idx = q.chunk_index.unwrap_or(-1);
    let total_chunks = q.total_chunks.unwrap_or(0);
    let raw_filename = q
        .filename
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("media");
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let kind = classify_media_file(raw_filename, content_type).ok_or_else(|| {
        AppError::bad_request(
            "صيغة الملف غير مدعومة. يدعم المحرر ملفات الصوت (MP3, M4A, WAV, OGG) والفيديو (MP4, WebM, MOV, MKV).",
        )
    })?;

    if upload_id.is_empty() || chunk_idx < 0 || total_chunks <= 0 || chunk_idx >= total_chunks {
        return Err(AppError::bad_request("بيانات تقسيم الملف غير صالحة."));
    }

    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let target_dir = target.join("Attachments");
    fs::create_dir_all(&target_dir)?;
    let part_path = target_dir.join(format!(".upload_{upload_id}.part"));

    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(chunk_idx == 0)
        .append(chunk_idx > 0)
        .open(&part_path)?;
    file.write_all(&bytes)?;
    drop(file);

    if chunk_idx < total_chunks - 1 {
        return Ok(Json(json!({
            "success": true,
            "done": false,
            "chunkIndex": chunk_idx,
            "totalChunks": total_chunks,
        })));
    }

    let meta = fs::metadata(&part_path)?;
    if meta.len() == 0 {
        let _ = fs::remove_file(&part_path);
        return Err(AppError::bad_request("الملف المحدد فارغ."));
    }

    let safe_filename = build_safe_media_filename(kind, raw_filename, now_millis(), &rand_hex8());
    let final_path = target_dir.join(&safe_filename);
    fs::rename(&part_path, &final_path)?;

    // Prune stale abandoned `.upload_*.part` temp files older than 6 hours
    if let Ok(rd) = fs::read_dir(&target_dir) {
        let cutoff = std::time::SystemTime::now()
            .checked_sub(std::time::Duration::from_secs(6 * 3600));
        for ent in rd.filter_map(|e| e.ok()) {
            let nm = ent.file_name().to_string_lossy().to_string();
            if nm.starts_with(".upload_") && nm.ends_with(".part") {
                if let (Some(c), Ok(m)) = (cutoff, ent.metadata()) {
                    if m.modified().map(|t| t < c).unwrap_or(false) {
                        let _ = fs::remove_file(ent.path());
                    }
                }
            }
        }
    }

    let mime_type = get_media_mime_type(&safe_filename, Some(content_type));
    let fallback_title = if kind == "audio" { "تسجيل صوتي" } else { "مقطع فيديو" };
    Ok(Json(json!({
        "success": true,
        "done": true,
        "kind": kind,
        "filename": safe_filename,
        "title": get_display_media_title(&safe_filename, fallback_title),
        "url": format!("/api/attachments/{}", encode_uri_component(&safe_filename)),
        "mimeType": mime_type,
        "size": meta.len(),
        "fullPath": final_path.to_string_lossy(),
    })))
}

async fn list_media_files(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target_dir = state.get_vault_path().join("Attachments");
    if !target_dir.exists() {
        return Ok(Json(json!({ "files": [] })));
    }
    let mut media_files = Vec::new();
    if let Ok(rd) = fs::read_dir(&target_dir) {
        for ent in rd.filter_map(|e| e.ok()) {
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Some(kind) = classify_media_file(&name, "") else {
                continue;
            };
            let Ok(meta) = ent.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let modified_at = meta
                .modified()
                .ok()
                .map(system_time_iso)
                .unwrap_or_default();
            let fallback_title = if kind == "audio" { "تسجيل صوتي" } else { "مقطع فيديو" };
            media_files.push(json!({
                "filename": name,
                "title": get_display_media_title(&name, fallback_title),
                "url": format!("/api/attachments/{}", encode_uri_component(&name)),
                "kind": kind,
                "mimeType": get_media_mime_type(&name, None),
                "size": meta.len(),
                "modifiedAt": modified_at,
            }));
        }
    }
    media_files.sort_by(|a, b| {
        let ma = a.get("modifiedAt").and_then(|v| v.as_str()).unwrap_or("");
        let mb = b.get("modifiedAt").and_then(|v| v.as_str()).unwrap_or("");
        mb.cmp(ma)
    });
    Ok(Json(json!({ "files": media_files })))
}

fn classify_attachment_kind(filename: &str) -> &'static str {
    if let Some(kind) = classify_media_file(filename, "") {
        return kind;
    }
    let ext = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" | "avif"
    ) {
        return "image";
    }
    "other"
}

fn collect_attachment_refs_from_text(raw: &str, out: &mut HashSet<String>) {
    let lower = raw.to_ascii_lowercase();
    for needle in ["/api/attachments/", "attachments/", "attachments\\"] {
        let mut start = 0usize;
        while let Some(rel_idx) = lower[start..].find(needle) {
            let token_start = start + rel_idx + needle.len();
            let rest = &raw[token_start..];
            let token_len = rest
                .find(|c: char| {
                    matches!(c, '"' | '\'' | '\\' | '<' | '>' | '?' | '#' | '&' | ')' | ']')
                        || c.is_whitespace()
                })
                .unwrap_or(rest.len());
            let token = &rest[..token_len];
            if !token.is_empty() {
                let decoded = percent_encoding::percent_decode_str(token)
                    .decode_utf8_lossy()
                    .to_string();
                if let Some(fname) = Path::new(&decoded).file_name().and_then(|s| s.to_str()) {
                    let clean = fname.trim();
                    if !clean.is_empty() {
                        out.insert(clean.to_ascii_lowercase());
                    }
                }
            }
            start = token_start.min(raw.len());
            if token_len == 0 {
                start = (start + 1).min(raw.len());
            } else {
                start = (token_start + token_len).min(raw.len());
            }
        }
    }
}

fn is_file_referenced(
    filename: &str,
    encoded_non_alnum: &str,
    refs: &HashSet<String>,
    raw_blobs: &[String],
) -> bool {
    let lower = filename.to_ascii_lowercase();
    if refs.contains(&lower) {
        return true;
    }
    raw_blobs
        .iter()
        .any(|blob| blob.contains(filename) || blob.contains(encoded_non_alnum))
}

async fn audit_attachments(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let att_dir = target.join("Attachments");

    let mut disk_files: Vec<(String, u64, String)> = Vec::new();
    if att_dir.exists() {
        if let Ok(rd) = fs::read_dir(&att_dir) {
            for ent in rd.filter_map(|e| e.ok()) {
                let name = ent.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                let Ok(meta) = ent.metadata() else { continue };
                if !meta.is_file() {
                    continue;
                }
                let modified_at = meta
                    .modified()
                    .ok()
                    .map(system_time_iso)
                    .unwrap_or_default();
                disk_files.push((name, meta.len(), modified_at));
            }
        }
    }

    let (active_refs, active_blobs, trash_refs, trash_blobs, snapshot_refs, snapshot_blobs) =
        state.with_db(&target, |db| {
            let mut active_refs = HashSet::new();
            let mut trash_refs = HashSet::new();
            let mut snapshot_refs = HashSet::new();
            let mut active_blobs: Vec<String> = Vec::new();
            let mut trash_blobs: Vec<String> = Vec::new();
            let mut snapshot_blobs: Vec<String> = Vec::new();

            if let Ok(mut stmt) =
                db.prepare("SELECT content_json, extra_json, is_deleted FROM masail")
            {
                if let Ok(rows) = stmt.query_map([], |r| {
                    Ok((
                        crate::db::compression::decode_col(r, 0)?,
                        crate::db::compression::decode_col(r, 1)?,
                        r.get::<_, i64>(2)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        let is_deleted = row.2 != 0;
                        for maybe_txt in [row.0, row.1].into_iter().flatten() {
                            if maybe_txt.is_empty() {
                                continue;
                            }
                            if is_deleted {
                                collect_attachment_refs_from_text(&maybe_txt, &mut trash_refs);
                                trash_blobs.push(maybe_txt);
                            } else {
                                collect_attachment_refs_from_text(&maybe_txt, &mut active_refs);
                                active_blobs.push(maybe_txt);
                            }
                        }
                    }
                }
            }

            if let Ok(mut stmt) = db.prepare("SELECT content_json FROM quran_tadabbur") {
                if let Ok(rows) = stmt.query_map([], |r| crate::db::compression::decode_col(r, 0)) {
                    for maybe_txt in rows.flatten().flatten() {
                        if !maybe_txt.is_empty() {
                            collect_attachment_refs_from_text(&maybe_txt, &mut active_refs);
                            active_blobs.push(maybe_txt);
                        }
                    }
                }
            }

            if let Ok(mut stmt) = db.prepare("SELECT value_json FROM kv_store") {
                if let Ok(rows) = stmt.query_map([], |r| crate::db::compression::decode_col(r, 0)) {
                    for txt in rows.flatten().flatten() {
                        if !txt.is_empty() {
                            collect_attachment_refs_from_text(&txt, &mut active_refs);
                            active_blobs.push(txt);
                        }
                    }
                }
            }

            if let Ok(mut stmt) = db.prepare("SELECT payload_json FROM snapshots") {
                if let Ok(rows) = stmt.query_map([], |r| crate::db::compression::decode_col(r, 0)) {
                    for txt in rows.flatten().flatten() {
                        if !txt.is_empty() {
                            collect_attachment_refs_from_text(&txt, &mut snapshot_refs);
                            snapshot_blobs.push(txt);
                        }
                    }
                }
            }

            Ok((
                active_refs,
                active_blobs,
                trash_refs,
                trash_blobs,
                snapshot_refs,
                snapshot_blobs,
            ))
        })?;

    let mut total_size: u64 = 0;
    let mut unused_size: u64 = 0;
    let mut used_count: usize = 0;
    let mut unused_files: Vec<Value> = Vec::new();

    for (filename, size, modified_at) in &disk_files {
        total_size = total_size.saturating_add(*size);
        let encoded = encode_uri_component(filename);
        let used_in_active =
            is_file_referenced(filename, &encoded, &active_refs, &active_blobs);
        if used_in_active {
            used_count += 1;
            continue;
        }

        let in_trash_only =
            is_file_referenced(filename, &encoded, &trash_refs, &trash_blobs);
        let in_snapshots =
            is_file_referenced(filename, &encoded, &snapshot_refs, &snapshot_blobs);
        let kind = classify_attachment_kind(filename);

        unused_size = unused_size.saturating_add(*size);
        unused_files.push(json!({
            "filename": filename,
            "kind": kind,
            "mimeType": get_media_mime_type(filename, None),
            "size": size,
            "modifiedAt": modified_at,
            "url": format!("/api/attachments/{encoded}"),
            "inTrashOnly": in_trash_only,
            "inSnapshots": in_snapshots,
        }));
    }

    // Sort newest/largest prominently (largest first so big cleanup candidates stand out)
    unused_files.sort_by(|a, b| {
        let sa = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let sb = b.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        sb.cmp(&sa)
    });

    Ok(Json(json!({
        "success": true,
        "totalCount": disk_files.len(),
        "totalSize": total_size,
        "usedCount": used_count,
        "unusedCount": unused_files.len(),
        "unusedSize": unused_size,
        "unusedFiles": unused_files,
    })))
}

async fn delete_attachment(
    State(state): State<AppState>,
    AxumPath(filename): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let decoded = percent_encoding::percent_decode_str(&filename)
        .decode_utf8_lossy()
        .to_string();
    let safe_name = Path::new(&decoded)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    if safe_name.is_empty()
        || safe_name == "."
        || safe_name == ".."
        || safe_name.starts_with('.')
        || safe_name != decoded
    {
        return Err(AppError::bad_request("اسم المرفق غير صالح."));
    }

    let att_base = state.get_vault_path().join("Attachments");
    let file_path = att_base.join(&safe_name);
    if !file_path.exists() || !file_path.is_file() {
        return Err(AppError::not_found("لم يتم العثور على هذا المرفق."));
    }

    let canon_base = fs::canonicalize(&att_base)?;
    let canon_file = fs::canonicalize(&file_path)?;
    if !canon_file.starts_with(&canon_base) {
        return Err(AppError::bad_request("مسار المرفق خارج مجلد المرفقات المسموح."));
    }

    let freed_bytes = fs::metadata(&canon_file).map(|m| m.len()).unwrap_or(0);
    fs::remove_file(&canon_file)?;

    Ok(Json(json!({
        "success": true,
        "filename": safe_name,
        "freedBytes": freed_bytes,
    })))
}

async fn serve_attachment(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    AxumPath(filename): AxumPath<String>,
) -> ApiResult<impl IntoResponse> {
    let decoded = percent_encoding::percent_decode_str(&filename)
        .decode_utf8_lossy()
        .to_string();
    let safe_name = Path::new(&decoded)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    if safe_name.is_empty() || safe_name != decoded || safe_name.starts_with('.') || safe_name == ".." {
        return Err(AppError::bad_request("Invalid attachment name"));
    }

    let att_base = state.get_vault_path().join("Attachments");
    let canonical_base = fs::canonicalize(&att_base).unwrap_or_else(|_| att_base.clone());
    let file_path = att_base.join(&safe_name);
    let Ok(canonical_file) = fs::canonicalize(&file_path) else {
        return Err(AppError::not_found("Attachment not found"));
    };
    if !canonical_file.starts_with(&canonical_base) || !canonical_file.is_file() {
        return Err(AppError::forbidden("Forbidden attachment path"));
    }

    let meta = fs::metadata(&canonical_file)?;
    let file_size = meta.len();
    let mime = get_media_mime_type(&safe_name, None);
    let range_hdr = headers.get(header::RANGE).and_then(|v| v.to_str().ok());

    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
    resp_headers.insert(
        header::CACHE_CONTROL,
        "public, max-age=3600, no-transform".parse().unwrap(),
    );
    resp_headers.insert(header::CONTENT_TYPE, mime.parse().unwrap());

    match parse_byte_range(range_hdr, file_size) {
        ByteRangeResult::Unsatisfiable => {
            resp_headers.insert(
                header::CONTENT_RANGE,
                format!("bytes */{file_size}").parse().unwrap(),
            );
            Ok((StatusCode::RANGE_NOT_SATISFIABLE, resp_headers, Body::empty()).into_response())
        }
        ByteRangeResult::Partial {
            start,
            end,
            chunk_size,
        } => {
            resp_headers.insert(
                header::CONTENT_RANGE,
                format!("bytes {start}-{end}/{file_size}").parse().unwrap(),
            );
            resp_headers.insert(
                header::CONTENT_LENGTH,
                chunk_size.to_string().parse().unwrap(),
            );
            if method == Method::HEAD {
                return Ok((StatusCode::PARTIAL_CONTENT, resp_headers, Body::empty()).into_response());
            }
            let buf = tokio::task::spawn_blocking(move || -> ApiResult<Vec<u8>> {
                let mut f = fs::File::open(&canonical_file)?;
                f.seek(SeekFrom::Start(start))?;
                let limited = f.take(chunk_size);
                let mut out = Vec::with_capacity(chunk_size.min(8 * 1024 * 1024) as usize);
                std::io::copy(&mut std::io::BufReader::new(limited), &mut out)?;
                Ok(out)
            })
            .await
            .map_err(|e| AppError::internal(format!("Media read failed: {e}")))??;
            Ok((StatusCode::PARTIAL_CONTENT, resp_headers, Body::from(buf)).into_response())
        }
        ByteRangeResult::Full => {
            resp_headers.insert(
                header::CONTENT_LENGTH,
                file_size.to_string().parse().unwrap(),
            );
            if method == Method::HEAD {
                return Ok((StatusCode::OK, resp_headers, Body::empty()).into_response());
            }
            let buf = tokio::task::spawn_blocking(move || fs::read(&canonical_file))
                .await
                .map_err(|e| AppError::internal(format!("Media read failed: {e}")))??;
            Ok((StatusCode::OK, resp_headers, Body::from(buf)).into_response())
        }
    }
}
