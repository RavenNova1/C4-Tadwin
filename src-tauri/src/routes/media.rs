use crate::db::connection::ensure_vault_subdirs;
use crate::error::{ApiResult, AppError};
use crate::media::{
    build_safe_media_filename, classify_media_file, detect_image_ext_from_bytes,
    get_display_media_title, get_media_mime_type, parse_byte_range, sha1_digest,
    stream_file_range_body, ByteRangeResult,
};
use crate::state::{hex_encode_lower, now_millis, random_u32, system_time_iso, AppState};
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
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/vault/upload-image", post(upload_image))
        .route("/api/vault/upload-media", post(upload_media))
        .route("/api/vault/upload-media-chunk", post(upload_media_chunk))
        .route("/api/vault/media-files", get(list_media_files))
        .route("/api/vault/attachments/audit", get(audit_attachments))
        .route("/api/vault/attachments/delete-item", post(delete_audit_item))
        .route("/api/vault/attachments/images", get(list_image_attachments))
        .route(
            "/api/vault/attachments/replace-optimized",
            post(replace_optimized_attachment),
        )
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
    let _guard = state.settings_write_lock.lock().await;
    let Some(base64_data) = body.get("base64Data").and_then(|v| v.as_str()) else {
        return Err(AppError::bad_request("No image data provided"));
    };
    let raw_b64 = base64_data.split(";base64,").nth(1).unwrap_or(base64_data);
    let clean_b64: String = raw_b64.chars().filter(|c| !c.is_whitespace()).collect();
    let buffer = BASE64
        .decode(clean_b64.as_bytes())
        .map_err(|_| AppError::bad_request("Invalid base64 image payload"))?;
    if buffer.is_empty() {
        return Err(AppError::bad_request("Empty image payload"));
    }

    let hint_name = body.get("filename").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
    let ext = detect_image_ext_from_bytes(&buffer, hint_name);
    let digest = sha1_digest(&buffer);
    let hash_hex = hex_encode_lower(&digest);
    let short_hash = &hash_hex[..12.min(hash_hex.len())];
    let safe_filename = format!("img_hash_{short_hash}.{ext}");

    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let target_dir = target.join("Attachments");
    fs::create_dir_all(&target_dir)?;
    let target_path = target_dir.join(&safe_filename);
    let deduplicated = target_path.exists();
    if !deduplicated {
        fs::write(&target_path, &buffer)?;
    }

    Ok(Json(json!({
        "success": true,
        "url": format!("/api/attachments/{safe_filename}"),
        "filename": safe_filename,
        "fullPath": target_path.to_string_lossy(),
        "deduplicated": deduplicated,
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
    let _guard = state.settings_write_lock.lock().await;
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
    let _guard = state.settings_write_lock.lock().await;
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

    let chunk_part_path = target_dir.join(format!(".upload_{upload_id}_{chunk_idx}.part"));
    fs::write(&chunk_part_path, &bytes)?;

    if chunk_idx < total_chunks - 1 {
        return Ok(Json(json!({
            "success": true,
            "done": false,
            "chunkIndex": chunk_idx,
            "totalChunks": total_chunks,
        })));
    }

    let assembled_path = target_dir.join(format!(".upload_{upload_id}.part"));
    {
        let mut out_file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&assembled_path)?;
        for idx in 0..total_chunks {
            let p = target_dir.join(format!(".upload_{upload_id}_{idx}.part"));
            if !p.is_file() {
                drop(out_file);
                let _ = fs::remove_file(&assembled_path);
                return Err(AppError::bad_request(format!(
                    "الجزء رقم {} من الملف مفقود.",
                    idx + 1
                )));
            }
            let mut src = fs::File::open(&p)?;
            std::io::copy(&mut src, &mut out_file)?;
        }
    }
    for idx in 0..total_chunks {
        let _ = fs::remove_file(target_dir.join(format!(".upload_{upload_id}_{idx}.part")));
    }

    let meta = fs::metadata(&assembled_path)?;
    if meta.len() == 0 {
        let _ = fs::remove_file(&assembled_path);
        return Err(AppError::bad_request("الملف المحدد فارغ."));
    }

    let safe_filename = build_safe_media_filename(kind, raw_filename, now_millis(), &rand_hex8());
    let final_path = target_dir.join(&safe_filename);
    fs::rename(&assembled_path, &final_path)?;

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

fn collect_tilawa_files_recursive(
    base: &Path,
    dir: &Path,
    out: &mut Vec<(String, String, u64, String)>,
) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for ent in rd.filter_map(|e| e.ok()) {
        let name = ent.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = ent.path();
        let Ok(meta) = ent.metadata() else { continue };
        if meta.is_dir() {
            collect_tilawa_files_recursive(base, &path, out);
            continue;
        }
        if !meta.is_file() {
            continue;
        }
        let Ok(rel) = path.strip_prefix(base) else { continue };
        let rel_norm = rel.to_string_lossy().replace('\\', "/");
        let modified_at = meta
            .modified()
            .ok()
            .map(system_time_iso)
            .unwrap_or_default();
        out.push((name, rel_norm, meta.len(), modified_at));
    }
}

fn collect_tilawa_clip_refs(raw_json: &str, path_refs: &mut HashSet<String>, name_refs: &mut HashSet<String>) {
    let Ok(val) = serde_json::from_str::<Value>(raw_json) else { return };
    let Some(clips) = val.get("clips").and_then(|v| v.as_array()) else { return };
    for clip in clips {
        if let Some(fp) = clip.get("filePath").and_then(|v| v.as_str()) {
            let norm = fp.trim().replace('\\', "/").to_ascii_lowercase();
            if !norm.is_empty() {
                path_refs.insert(norm.clone());
                if let Some(fname) = Path::new(&norm).file_name().and_then(|s| s.to_str()) {
                    let clean = fname.trim();
                    if !clean.is_empty() {
                        name_refs.insert(clean.to_string());
                    }
                }
            }
        }
        if let Some(fnm) = clip.get("fileName").and_then(|v| v.as_str()) {
            let clean = fnm.trim().to_ascii_lowercase();
            if !clean.is_empty() {
                name_refs.insert(clean);
            }
        }
    }
}

async fn audit_attachments(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let att_dir = target.join("Attachments");
    let tilawa_dir = target.join("Tilawa_Audio");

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

    let mut tilawa_files: Vec<(String, String, u64, String)> = Vec::new();
    if tilawa_dir.exists() {
        collect_tilawa_files_recursive(&tilawa_dir, &tilawa_dir, &mut tilawa_files);
    }

    let (
        active_refs,
        active_blobs,
        trash_refs,
        trash_blobs,
        snapshot_refs,
        snapshot_blobs,
        tilawa_path_refs,
        tilawa_name_refs,
    ) = state.with_db(&target, |db| {
        let mut active_refs = HashSet::new();
        let mut trash_refs = HashSet::new();
        let mut snapshot_refs = HashSet::new();
        let mut active_blobs: Vec<String> = Vec::new();
        let mut trash_blobs: Vec<String> = Vec::new();
        let mut snapshot_blobs: Vec<String> = Vec::new();
        let mut tilawa_path_refs = HashSet::new();
        let mut tilawa_name_refs = HashSet::new();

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

        if let Ok(mut stmt) = db.prepare("SELECT key, value_json FROM kv_store") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    crate::db::compression::decode_col(r, 1)?,
                ))
            }) {
                for (key, maybe_txt) in rows.flatten() {
                    let Some(txt) = maybe_txt.filter(|s| !s.is_empty()) else {
                        continue;
                    };
                    if key == "tilawa" {
                        collect_tilawa_clip_refs(&txt, &mut tilawa_path_refs, &mut tilawa_name_refs);
                    }
                    // Do not let stale sync-ledger entries mask deleted Tilawa audio files
                    if key != "tilawa_cloud_sync_ledger" {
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
            tilawa_path_refs,
            tilawa_name_refs,
        ))
    })?;

    let mut total_size: u64 = 0;
    let mut unused_size: u64 = 0;
    let mut used_count: usize = 0;
    let mut attachments_unused_count: usize = 0;
    let mut tilawa_unused_count: usize = 0;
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

        attachments_unused_count += 1;
        unused_size = unused_size.saturating_add(*size);
        unused_files.push(json!({
            "filename": filename,
            "relativePath": filename,
            "source": "attachments",
            "kind": kind,
            "mimeType": get_media_mime_type(filename, None),
            "size": size,
            "modifiedAt": modified_at,
            "url": format!("/api/attachments/{encoded}"),
            "inTrashOnly": in_trash_only,
            "inSnapshots": in_snapshots,
        }));
    }

    for (filename, rel_path, size, modified_at) in &tilawa_files {
        total_size = total_size.saturating_add(*size);
        let full_path = tilawa_dir.join(rel_path);
        let full_norm = full_path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
        let name_lower = filename.to_ascii_lowercase();
        let encoded_name = encode_uri_component(filename);

        let used_in_tilawa =
            tilawa_path_refs.contains(&full_norm) || tilawa_name_refs.contains(&name_lower);
        let used_in_active_notes =
            !used_in_tilawa && is_file_referenced(filename, &encoded_name, &active_refs, &active_blobs);
        if used_in_tilawa || used_in_active_notes {
            used_count += 1;
            continue;
        }

        let in_trash_only =
            is_file_referenced(filename, &encoded_name, &trash_refs, &trash_blobs);
        let in_snapshots =
            is_file_referenced(filename, &encoded_name, &snapshot_refs, &snapshot_blobs);
        let kind = classify_attachment_kind(filename);
        let stream_url = format!(
            "/api/files/stream?path={}",
            encode_uri_component(&full_path.to_string_lossy())
        );

        tilawa_unused_count += 1;
        unused_size = unused_size.saturating_add(*size);
        unused_files.push(json!({
            "filename": filename,
            "relativePath": rel_path,
            "source": "tilawa",
            "kind": kind,
            "mimeType": get_media_mime_type(filename, None),
            "size": size,
            "modifiedAt": modified_at,
            "url": stream_url,
            "inTrashOnly": in_trash_only,
            "inSnapshots": in_snapshots,
        }));
    }

    // Sort largest first so big cleanup candidates stand out
    unused_files.sort_by(|a, b| {
        let sa = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let sb = b.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        sb.cmp(&sa)
    });

    Ok(Json(json!({
        "success": true,
        "totalCount": disk_files.len() + tilawa_files.len(),
        "totalSize": total_size,
        "usedCount": used_count,
        "unusedCount": unused_files.len(),
        "unusedSize": unused_size,
        "attachmentsUnusedCount": attachments_unused_count,
        "tilawaUnusedCount": tilawa_unused_count,
        "unusedFiles": unused_files,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteAuditItemRequest {
    source: String,
    relative_path: String,
}

async fn delete_audit_item(
    State(state): State<AppState>,
    Json(req): Json<DeleteAuditItemRequest>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let base_dir = match req.source.trim() {
        "attachments" => state.get_vault_path().join("Attachments"),
        "tilawa" => state.get_vault_path().join("Tilawa_Audio"),
        _ => return Err(AppError::bad_request("مصدر الملف غير صالح.")),
    };
    let clean_rel = req.relative_path.trim().replace('\\', "/");
    if clean_rel.is_empty()
        || clean_rel.starts_with('/')
        || clean_rel.split('/').any(|seg| seg.is_empty() || seg == "." || seg == ".." || seg.starts_with('.'))
    {
        return Err(AppError::bad_request("مسار الملف غير صالح."));
    }
    let file_path = base_dir.join(&clean_rel);
    if !file_path.exists() || !file_path.is_file() {
        return Err(AppError::not_found("لم يتم العثور على هذا الملف."));
    }
    let canon_base = fs::canonicalize(&base_dir)?;
    let canon_file = fs::canonicalize(&file_path)?;
    if !canon_file.starts_with(&canon_base) {
        return Err(AppError::bad_request("مسار الملف خارج المجلد المسموح."));
    }
    let freed_bytes = fs::metadata(&canon_file).map(|m| m.len()).unwrap_or(0);
    fs::remove_file(&canon_file)?;

    Ok(Json(json!({
        "success": true,
        "filename": Path::new(&clean_rel).file_name().and_then(|s| s.to_str()).unwrap_or(&clean_rel),
        "relativePath": clean_rel,
        "source": req.source,
        "freedBytes": freed_bytes,
    })))
}

async fn list_image_attachments(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let att_dir = target.join("Attachments");
    let mut images = Vec::new();
    if att_dir.exists() {
        if let Ok(rd) = fs::read_dir(&att_dir) {
            for ent in rd.filter_map(|e| e.ok()) {
                let name = ent.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || classify_attachment_kind(&name) != "image" {
                    continue;
                }
                let Ok(meta) = ent.metadata() else { continue };
                if !meta.is_file() {
                    continue;
                }
                images.push(json!({
                    "filename": name,
                    "size": meta.len(),
                    "mimeType": get_media_mime_type(&name, None),
                    "url": format!("/api/attachments/{}", encode_uri_component(&name)),
                }));
            }
        }
    }
    images.sort_by(|a, b| {
        let sa = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let sb = b.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        sb.cmp(&sa)
    });
    Ok(Json(json!({ "success": true, "images": images })))
}

fn replace_attachment_ref_in_text(
    raw: &str,
    old_name: &str,
    old_enc: &str,
    new_name: &str,
    new_enc: &str,
) -> Option<String> {
    if !raw.contains(old_name) && (old_enc == old_name || !raw.contains(old_enc)) {
        return None;
    }
    let mut out = raw.to_string();
    if old_enc != new_enc {
        out = out.replace(
            &format!("/api/attachments/{old_enc}"),
            &format!("/api/attachments/{new_enc}"),
        );
    }
    if old_name != new_name {
        out = out.replace(old_name, new_name);
    }
    if out != raw { Some(out) } else { None }
}

async fn replace_optimized_attachment(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let old_filename = body
        .get("oldFilename")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::bad_request("oldFilename required"))?;
    if old_filename.contains('/') || old_filename.contains('\\') || old_filename.contains("..") {
        return Err(AppError::forbidden("Invalid oldFilename"));
    }
    let Some(base64_data) = body.get("base64Data").and_then(|v| v.as_str()) else {
        return Err(AppError::bad_request("No optimized image data provided"));
    };
    let raw_b64 = base64_data.split(";base64,").nth(1).unwrap_or(base64_data);
    let clean_b64: String = raw_b64.chars().filter(|c| !c.is_whitespace()).collect();
    let new_bytes = BASE64
        .decode(clean_b64.as_bytes())
        .map_err(|_| AppError::bad_request("Invalid base64 optimized payload"))?;
    if new_bytes.is_empty() {
        return Err(AppError::bad_request("Empty optimized payload"));
    }

    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let att_dir = target.join("Attachments");
    let canonical_base = fs::canonicalize(&att_dir)?;
    let old_path = att_dir.join(old_filename);
    let Ok(canonical_old) = fs::canonicalize(&old_path) else {
        return Err(AppError::not_found("Original attachment not found"));
    };
    if !canonical_old.starts_with(&canonical_base) || !canonical_old.is_file() {
        return Err(AppError::forbidden("Forbidden attachment path"));
    }
    let old_size = fs::metadata(&canonical_old)?.len();
    let new_size = new_bytes.len() as u64;
    if new_size >= old_size {
        return Ok(Json(json!({
            "success": true,
            "skipped": true,
            "oldFilename": old_filename,
            "newFilename": old_filename,
            "oldSize": old_size,
            "newSize": old_size,
            "savedBytes": 0,
            "updatedRows": 0,
        })));
    }

    let ext = detect_image_ext_from_bytes(&new_bytes, Some("optimized.webp"));
    let digest = sha1_digest(&new_bytes);
    let hash_hex = hex_encode_lower(&digest);
    let short_hash = &hash_hex[..12.min(hash_hex.len())];
    let new_filename = format!("img_hash_{short_hash}.{ext}");
    let new_path = att_dir.join(&new_filename);
    if !new_path.exists() {
        fs::write(&new_path, &new_bytes)?;
    }

    let old_enc = encode_uri_component(old_filename);
    let new_enc = encode_uri_component(&new_filename);
    let old_name_owned = old_filename.to_string();
    let new_name_owned = new_filename.clone();

    let updated_rows = state.with_db(&target, |db| {
        let tx = db.transaction()?;
        let mut touched = 0usize;

        let m_updates: Vec<(String, Option<String>, Option<String>, Option<String>)> = {
            let mut stmt = tx.prepare("SELECT id, content_json, extra_json, summary_json FROM masail")?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    crate::db::compression::decode_col(r, 1)?,
                    crate::db::compression::decode_col(r, 2)?,
                    crate::db::compression::decode_col(r, 3)?,
                ))
            })?;
            rows.filter_map(|r| r.ok())
                .filter_map(|(id, c, e, s)| {
                    let nc = c.as_deref().and_then(|v| replace_attachment_ref_in_text(v, &old_name_owned, &old_enc, &new_name_owned, &new_enc));
                    let ne = e.as_deref().and_then(|v| replace_attachment_ref_in_text(v, &old_name_owned, &old_enc, &new_name_owned, &new_enc));
                    let ns = s.as_deref().and_then(|v| replace_attachment_ref_in_text(v, &old_name_owned, &old_enc, &new_name_owned, &new_enc));
                    if nc.is_some() || ne.is_some() || ns.is_some() {
                        Some((id, nc, ne, ns))
                    } else {
                        None
                    }
                })
                .collect()
        };
        for (id, nc, ne, ns) in m_updates {
            if let Some(v) = nc {
                let sv = crate::db::compression::compress_str_to_sqlite_val(&v);
                tx.execute("UPDATE masail SET content_json = ?1 WHERE id = ?2", rusqlite::params![sv, id])?;
            }
            if let Some(v) = ne {
                let sv = crate::db::compression::compress_str_to_sqlite_val(&v);
                tx.execute("UPDATE masail SET extra_json = ?1 WHERE id = ?2", rusqlite::params![sv, id])?;
            }
            if let Some(v) = ns {
                let sv = crate::db::compression::compress_str_to_sqlite_val(&v);
                tx.execute("UPDATE masail SET summary_json = ?1 WHERE id = ?2", rusqlite::params![sv, id])?;
            }
            touched += 1;
        }

        let q_updates: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT surah_number, content_json FROM quran_tadabbur")?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, crate::db::compression::decode_col(r, 1)?)))?;
            rows.filter_map(|r| r.ok())
                .filter_map(|(num, c)| {
                    c.as_deref()
                        .and_then(|v| replace_attachment_ref_in_text(v, &old_name_owned, &old_enc, &new_name_owned, &new_enc))
                        .map(|nv| (num, nv))
                })
                .collect()
        };
        for (num, nv) in q_updates {
            let sv = crate::db::compression::compress_str_to_sqlite_val(&nv);
            tx.execute("UPDATE quran_tadabbur SET content_json = ?1 WHERE surah_number = ?2", rusqlite::params![sv, num])?;
            touched += 1;
        }

        let kv_updates: Vec<(String, String)> = {
            let mut stmt = tx.prepare("SELECT key, value_json FROM kv_store WHERE key NOT LIKE 'meta\\_%' ESCAPE '\\'")?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, crate::db::compression::decode_col(r, 1)?)))?;
            rows.filter_map(|r| r.ok())
                .filter_map(|(k, v)| {
                    v.as_deref()
                        .and_then(|raw| replace_attachment_ref_in_text(raw, &old_name_owned, &old_enc, &new_name_owned, &new_enc))
                        .map(|nv| (k, nv))
                })
                .collect()
        };
        for (k, nv) in kv_updates {
            let sv = crate::db::compression::compress_str_to_sqlite_val(&nv);
            tx.execute("UPDATE kv_store SET value_json = ?1 WHERE key = ?2", rusqlite::params![sv, k])?;
            touched += 1;
        }

        let s_updates: Vec<(String, String)> = {
            let mut stmt = tx.prepare("SELECT backup_filename, payload_json FROM snapshots")?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, crate::db::compression::decode_col(r, 1)?)))?;
            rows.filter_map(|r| r.ok())
                .filter_map(|(bf, p)| {
                    p.as_deref()
                        .and_then(|raw| replace_attachment_ref_in_text(raw, &old_name_owned, &old_enc, &new_name_owned, &new_enc))
                        .map(|nv| (bf, nv))
                })
                .collect()
        };
        for (bf, nv) in s_updates {
            let sv = crate::db::compression::compress_str_to_sqlite_val(&nv);
            let stored = crate::db::masail::sqlite_val_byte_len(&sv);
            tx.execute(
                "UPDATE snapshots SET payload_json = ?1, stored_size = ?2 WHERE backup_filename = ?3",
                rusqlite::params![sv, stored, bf],
            )?;
            touched += 1;
        }

        tx.commit()?;
        Ok(touched)
    })?;

    if new_filename != old_filename && canonical_old.exists() {
        let _ = fs::remove_file(&canonical_old);
    }

    Ok(Json(json!({
        "success": true,
        "skipped": false,
        "oldFilename": old_filename,
        "newFilename": new_filename,
        "oldSize": old_size,
        "newSize": new_size,
        "savedBytes": old_size.saturating_sub(new_size),
        "updatedRows": updated_rows,
    })))
}

async fn delete_attachment(
    State(state): State<AppState>,
    AxumPath(filename): AxumPath<String>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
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
            if chunk_size <= 256 * 1024 {
                let buf = tokio::task::spawn_blocking(move || -> ApiResult<Vec<u8>> {
                    let mut f = fs::File::open(&canonical_file)?;
                    f.seek(SeekFrom::Start(start))?;
                    let limited = f.take(chunk_size);
                    let mut out = Vec::with_capacity(chunk_size as usize);
                    std::io::copy(&mut std::io::BufReader::new(limited), &mut out)?;
                    Ok(out)
                })
                .await
                .map_err(|e| AppError::internal(format!("Media read failed: {e}")))??;
                Ok((StatusCode::PARTIAL_CONTENT, resp_headers, Body::from(buf)).into_response())
            } else {
                let body = stream_file_range_body(canonical_file, start, chunk_size);
                Ok((StatusCode::PARTIAL_CONTENT, resp_headers, body).into_response())
            }
        }
        ByteRangeResult::Full => {
            resp_headers.insert(
                header::CONTENT_LENGTH,
                file_size.to_string().parse().unwrap(),
            );
            if method == Method::HEAD {
                return Ok((StatusCode::OK, resp_headers, Body::empty()).into_response());
            }
            if file_size <= 256 * 1024 {
                let buf = tokio::task::spawn_blocking(move || fs::read(&canonical_file))
                    .await
                    .map_err(|e| AppError::internal(format!("Media read failed: {e}")))??;
                Ok((StatusCode::OK, resp_headers, Body::from(buf)).into_response())
            } else {
                let body = stream_file_range_body(canonical_file, 0, file_size);
                Ok((StatusCode::OK, resp_headers, body).into_response())
            }
        }
    }
}
