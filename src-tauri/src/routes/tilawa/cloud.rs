use super::audio::StitchInputSegment;
use super::{
    clamp_opus_bitrate, encode_opus_from_input, find_ffmpeg_executable,
    probe_audio_duration_sec, sanitize_clip_slug, TempDirGuard,
};
#[cfg(target_os = "windows")]
use super::CREATE_NO_WINDOW_TILAWA;
use crate::db::connection::{ensure_vault_subdirs, get_kv_in_db, set_kv_in_db};
use crate::error::{ApiResult, AppError};
use crate::http_client::HttpClient;
use crate::state::AppState;
use axum::{extract::State, Json};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use url::Url;

pub(super) fn normalize_qaudio_api_url(raw: &str) -> ApiResult<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(AppError::bad_request("يرجى إدخال رابط سيرفر Qaudio"));
    }
    let with_script = if trimmed.ends_with(".php") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/api.php")
    };
    let parsed = Url::parse(&with_script)
        .map_err(|_| AppError::bad_request("رابط السيرفر غير صالح"))?;
    let scheme = parsed.scheme();
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let is_local = matches!(host.as_str(), "localhost" | "127.0.0.1");
    if scheme != "https" && !(scheme == "http" && is_local) {
        return Err(AppError::bad_request(
            "يجب استخدام HTTPS لرابط السيرفر (مثلاً https://raven.yabalashoffers.com/Qaudio/api.php)",
        ));
    }
    Ok(parsed.to_string())
}

pub(super) fn build_qaudio_action_url(api_url: &str, action: &str) -> String {
    let sep = if api_url.contains('?') { '&' } else { '?' };
    format!("{api_url}{sep}action={action}")
}

pub(super) fn build_multipart_upload_body(
    boundary: &str,
    meta_json: &str,
    file_field_name: &str,
    upload_filename: &str,
    file_mime: &str,
    file_bytes: &[u8],
) -> Vec<u8> {
    let mut body = Vec::with_capacity(file_bytes.len() + meta_json.len() + 512);
    let safe_filename: String = upload_filename
        .chars()
        .map(|c| if c == '"' || c == '\r' || c == '\n' { '_' } else { c })
        .collect();

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"meta\"\r\n");
    body.extend_from_slice(b"Content-Type: application/json; charset=utf-8\r\n\r\n");
    body.extend_from_slice(meta_json.as_bytes());
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"{file_field_name}\"; filename=\"{safe_filename}\"\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(format!("Content-Type: {file_mime}\r\n\r\n").as_bytes());
    body.extend_from_slice(file_bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

fn load_saved_cloud_config(state: &AppState) -> ApiResult<(String, String)> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, "tilawa_cloud_config"))?;
    let obj = stored.unwrap_or_else(|| json!({}));
    let url = obj
        .get("serverUrl")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let token = obj
        .get("apiToken")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    Ok((url, token))
}

fn load_sync_ledger(state: &AppState) -> ApiResult<serde_json::Map<String, Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, "tilawa_cloud_sync_ledger"))?;
    Ok(stored
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default())
}

fn upsert_sync_ledger_entry(
    state: &AppState,
    clip_id: &str,
    entry: Value,
) -> ApiResult<()> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let key_id = clip_id.to_string();
    state.with_db(&target, |db| {
        let mut map = get_kv_in_db(db, "tilawa_cloud_sync_ledger")?
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        map.insert(key_id.clone(), entry.clone());
        set_kv_in_db(db, "tilawa_cloud_sync_ledger", &Value::Object(map))
    })
}

fn remove_sync_ledger_entry(state: &AppState, clip_id: &str) -> ApiResult<()> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let key_id = clip_id.to_string();
    state.with_db(&target, |db| {
        let mut map = get_kv_in_db(db, "tilawa_cloud_sync_ledger")?
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        if map.remove(&key_id).is_some() {
            set_kv_in_db(db, "tilawa_cloud_sync_ledger", &Value::Object(map))?;
        }
        Ok(())
    })
}

pub(super) async fn get_cloud_config(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let (url, token) = load_saved_cloud_config(&state)?;
    let ledger = load_sync_ledger(&state).unwrap_or_default();
    Ok(Json(json!({
        "serverUrl": url,
        "apiToken": token,
        "configured": !url.is_empty() && !token.is_empty(),
        "ledger": Value::Object(ledger),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SaveCloudConfigRequest {
    server_url: String,
    api_token: String,
}

pub(super) async fn save_cloud_config(
    State(state): State<AppState>,
    Json(req): Json<SaveCloudConfigRequest>,
) -> ApiResult<Json<Value>> {
    let trimmed_url = req.server_url.trim();
    let normalized_url = if trimmed_url.is_empty() {
        String::new()
    } else {
        normalize_qaudio_api_url(trimmed_url)?
    };
    let clean_token = req.api_token.trim().to_string();
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let payload = json!({
        "serverUrl": normalized_url,
        "apiToken": clean_token,
    });
    state.with_db(&target, |db| set_kv_in_db(db, "tilawa_cloud_config", &payload))?;
    Ok(Json(json!({
        "ok": true,
        "serverUrl": normalized_url,
        "configured": !normalized_url.is_empty() && !clean_token.is_empty(),
    })))
}

fn translate_qaudio_http_error(status: u16, body: &str) -> AppError {
    if let Ok(val) = serde_json::from_str::<Value>(body) {
        if let Some(msg) = val.get("error").and_then(|v| v.as_str()) {
            if status == 401 {
                return AppError::bad_request("رمز API (Token) غير صحيح — تأكد من مطابقته لملف config.php");
            }
            if status == 500 && msg.contains("not configured") {
                return AppError::bad_request(
                    "لم يتم تعيين QAUDIO_API_TOKEN داخل ملف config.php على السيرفر بعد",
                );
            }
            return AppError::internal(format!("خطأ من السيرفر (HTTP {status}): {msg}"));
        }
    }
    match status {
        401 | 403 => AppError::bad_request("رُفض الوصول (401/403) — تحقق من API Token أو Cloudflare"),
        404 => AppError::not_found("لم يُعثر على api.php في هذا الرابط (404) — ارفع ملفات Qaudio للسيرفر أولاً"),
        413 => AppError::bad_request("حجم الملف أكبر من حد الرفع في السيرفر (413)"),
        _ => AppError::internal(format!("استجابة غير متوقعة من السيرفر (HTTP {status})")),
    }
}

fn resolve_cloud_credentials(
    state: &AppState,
    override_url: Option<&str>,
    override_token: Option<&str>,
) -> ApiResult<(String, String)> {
    let (saved_url, saved_token) = load_saved_cloud_config(state)?;
    let raw_url = override_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&saved_url);
    let raw_token = override_token
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&saved_token);

    if raw_url.is_empty() {
        return Err(AppError::bad_request("يرجى إدخال رابط سيرفر Qaudio أولاً"));
    }
    if raw_token.is_empty() {
        return Err(AppError::bad_request("يرجى إدخال رمز API السري أولاً"));
    }
    let clean_url = normalize_qaudio_api_url(raw_url)?;
    Ok((clean_url, raw_token.to_string()))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct CloudAuthOverride {
    server_url: Option<String>,
    api_token: Option<String>,
}

pub(super) async fn cloud_test_connection(
    State(state): State<AppState>,
    body: Option<Json<CloudAuthOverride>>,
) -> ApiResult<Json<Value>> {
    let over = body.map(|b| b.0).unwrap_or_default();
    let (api_url, token) = resolve_cloud_credentials(
        &state,
        over.server_url.as_deref(),
        over.api_token.as_deref(),
    )?;
    let client = HttpClient::new(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AlJami-Tilawa/2.0",
        true,
        Duration::from_secs(12),
        Duration::from_secs(20),
    );
    let ping_url = build_qaudio_action_url(&api_url, "ping");
    let resp = client
        .get(&ping_url)
        .header("X-Api-Key", &token)
        .send()
        .await
        .map_err(|e| AppError::internal(format!("تعذر الاتصال بالسيرفر: {e}")))?;
    let status = resp.status();
    let text = resp.text();
    if !(200..300).contains(&status) {
        return Err(translate_qaudio_http_error(status, &text));
    }
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|_| AppError::internal("استجابة السيرفر ليست JSON صالحاً"))?;
    Ok(Json(parsed))
}

pub(super) async fn cloud_list_items(
    State(state): State<AppState>,
    body: Option<Json<CloudAuthOverride>>,
) -> ApiResult<Json<Value>> {
    let over = body.map(|b| b.0).unwrap_or_default();
    let (api_url, token) = resolve_cloud_credentials(
        &state,
        over.server_url.as_deref(),
        over.api_token.as_deref(),
    )?;
    let client = HttpClient::new(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AlJami-Tilawa/2.0",
        true,
        Duration::from_secs(12),
        Duration::from_secs(25),
    );
    let list_url = build_qaudio_action_url(&api_url, "list");
    let resp = client
        .get(&list_url)
        .header("X-Api-Key", &token)
        .send()
        .await
        .map_err(|e| AppError::internal(format!("تعذر جلب قائمة السيرفر: {e}")))?;
    let status = resp.status();
    let text = resp.text();
    if !(200..300).contains(&status) {
        return Err(translate_qaudio_http_error(status, &text));
    }
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|_| AppError::internal("قائمة السيرفر ليست JSON صالحاً"))?;
    Ok(Json(parsed))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CloudUploadClipRequest {
    id: String,
    surah_number: u32,
    surah_name: Option<String>,
    ayah_start: u32,
    ayah_end: u32,
    reciter: Option<String>,
    title: Option<String>,
    note: Option<String>,
    track_index: Option<u32>,
    track_label: Option<String>,
    track_purpose: Option<String>,
    track_color: Option<String>,
    hifz_status: Option<String>,
    recitation_style: Option<String>,
    color: Option<String>,
    file_path: String,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
    bitrate_kbps: Option<u32>,
    is_full_surah: Option<bool>,
}

async fn upload_opus_file_to_qaudio(
    api_url: &str,
    token: &str,
    opus_path: &Path,
    upload_name: &str,
    meta: Value,
) -> ApiResult<Value> {
    let bytes = fs::read(opus_path)?;
    let boundary = format!(
        "----AlJamiBoundary{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let meta_str = serde_json::to_string(&meta)
        .map_err(|e| AppError::internal(format!("Metadata JSON error: {e}")))?;
    let body = build_multipart_upload_body(
        &boundary,
        &meta_str,
        "audio",
        upload_name,
        "audio/ogg",
        &bytes,
    );
    let ct = format!("multipart/form-data; boundary={boundary}");
    let upload_url = build_qaudio_action_url(api_url, "upload");
    let client = HttpClient::new(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AlJami-Tilawa/2.0",
        true,
        Duration::from_secs(15),
        Duration::from_secs(180),
    );
    let resp = client
        .post(&upload_url)
        .header("X-Api-Key", token)
        .raw_body(body, &ct)
        .timeout(Duration::from_secs(180))
        .send()
        .await
        .map_err(|e| AppError::internal(format!("فشل رفع الملف للسيرفر: {e}")))?;
    let status = resp.status();
    let text = resp.text();
    if !(200..300).contains(&status) {
        return Err(translate_qaudio_http_error(status, &text));
    }
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|_| AppError::internal("استجابة الرفع من السيرفر غير صالحة"))?;
    Ok(parsed)
}

pub(super) async fn cloud_upload_clip(
    State(state): State<AppState>,
    Json(req): Json<CloudUploadClipRequest>,
) -> ApiResult<Json<Value>> {
    let (api_url, token) = resolve_cloud_credentials(&state, None, None)?;
    let raw_src = req.file_path.trim().trim_matches(|c| c == '"' || c == '\'');
    if raw_src.is_empty() {
        return Err(AppError::bad_request("مسار ملف التلاوة غير محدد"));
    }
    let src_path = PathBuf::from(raw_src);
    if !src_path.exists() || !src_path.is_file() {
        return Err(AppError::not_found("الملف الصوتي غير موجود على الجهاز"));
    }

    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);
    let needs_trim = req.trim_start_sec.is_some_and(|v| v > 0.05)
        || req.trim_end_sec.is_some_and(|v| v > 0.1);
    let is_already_opus = src_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("opus"));

    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let tmp_dir = std::env::temp_dir().join(format!("aljami_up_{ts_ms}"));
    let _guard = TempDirGuard(tmp_dir.clone());

    let ffmpeg_opt = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .ok()
        .flatten();

    let (upload_path, final_ext) = if is_already_opus && !needs_trim {
        (src_path.clone(), "opus".to_string())
    } else if let Some(ref ff) = ffmpeg_opt {
        fs::create_dir_all(&tmp_dir)?;
        let encoded_path = tmp_dir.join(format!("{}.opus", sanitize_clip_slug(&req.id)));
        let src_str = src_path.to_string_lossy().to_string();
        let enc_clone = encoded_path.clone();
        let ff_clone = ff.clone();
        let t_s = req.trim_start_sec;
        let t_e = req.trim_end_sec;
        tokio::task::spawn_blocking(move || {
            encode_opus_from_input(&ff_clone, &src_str, &enc_clone, bitrate, t_s, t_e, false)
        })
        .await
        .map_err(|e| AppError::internal(format!("Encode join error: {e}")))??;
        (encoded_path, "opus".to_string())
    } else {
        let ext = src_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp3")
            .to_ascii_lowercase();
        (src_path.clone(), ext)
    };

    let duration_sec = if let Some(ff) = ffmpeg_opt {
        let up_clone = upload_path.clone();
        tokio::task::spawn_blocking(move || probe_audio_duration_sec(&ff, &up_clone))
            .await
            .ok()
            .flatten()
    } else {
        None
    };

    let slug = sanitize_clip_slug(&req.id);
    let upload_name = format!("{slug}.{final_ext}");
    let clean_style = match req.recitation_style.as_deref().map(str::trim) {
        Some("murattal") => "murattal",
        Some("mujawwad") => "mujawwad",
        Some("gold") => "gold",
        _ => "",
    };

    let meta = json!({
        "id": slug,
        "kind": "clip",
        "surahNumber": req.surah_number,
        "surahName": req.surah_name.unwrap_or_default(),
        "ayahStart": req.ayah_start,
        "ayahEnd": req.ayah_end,
        "isFullSurah": req.is_full_surah.unwrap_or(false),
        "reciter": req.reciter.unwrap_or_else(|| "قارئ غير محدد".to_string()),
        "title": req.title.unwrap_or_default(),
        "note": req.note.unwrap_or_default(),
        "trackIndex": req.track_index.unwrap_or(0),
        "trackLabel": req.track_label.unwrap_or_default(),
        "trackPurpose": match req.track_purpose.as_deref().map(str::trim) {
            Some("self_voice") => "self_voice",
            _ => "standard",
        },
        "trackColor": req.track_color.unwrap_or_default(),
        "hifzStatus": req.hifz_status.unwrap_or_else(|| "memorizing".to_string()),
        "recitationStyle": clean_style,
        "color": req.color.unwrap_or_else(|| "emerald".to_string()),
        "durationSec": duration_sec,
        "bitrateKbps": bitrate,
        "extension": final_ext,
    });

    let raw_file_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
    let trim_start = req.trim_start_sec;
    let trim_end = req.trim_end_sec;

    let res = upload_opus_file_to_qaudio(&api_url, &token, &upload_path, &upload_name, meta).await?;
    let server_sha = res
        .get("item")
        .and_then(|it| it.get("sha256"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let ledger_entry = json!({
        "serverSha256": server_sha,
        "filePath": raw_src,
        "fileSize": raw_file_size,
        "trimStartSec": trim_start,
        "trimEndSec": trim_end,
        "uploadedAt": res
            .get("item")
            .and_then(|it| it.get("uploadedAt"))
            .and_then(|v| v.as_str())
            .unwrap_or(""),
    });
    let _ = upsert_sync_ledger_entry(&state, &slug, ledger_entry.clone());

    let mut out = res;
    if let Some(obj) = out.as_object_mut() {
        obj.insert("ledgerEntry".to_string(), ledger_entry);
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CloudChainSegmentMeta {
    reciter: Option<String>,
    ayah_start: Option<u32>,
    ayah_end: Option<u32>,
    surah_name: Option<String>,
    repeat: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CloudUploadChainRequest {
    chain_id: Option<String>,
    name: Option<String>,
    surah_number: u32,
    surah_name: Option<String>,
    ayah_start: u32,
    ayah_end: u32,
    reciter: Option<String>,
    recitation_style: Option<String>,
    bitrate_kbps: Option<u32>,
    segments: Vec<StitchInputSegment>,
    segments_summary: Option<Vec<CloudChainSegmentMeta>>,
}

pub(super) async fn cloud_upload_chain(
    State(state): State<AppState>,
    Json(req): Json<CloudUploadChainRequest>,
) -> ApiResult<Json<Value>> {
    if req.segments.is_empty() {
        return Err(AppError::bad_request("السلسلة فارغة — أضف مقاطع أولاً"));
    }
    let (api_url, token) = resolve_cloud_credentials(&state, None, None)?;
    let Some(ffmpeg_bin) = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
    else {
        return Err(AppError::bad_request(
            "أداة FFmpeg غير موجودة لدمج السلسلة وضغطها إلى Opus",
        ));
    };

    for seg in &req.segments {
        let p = PathBuf::from(seg.file_path.trim());
        if !p.exists() || !p.is_file() {
            return Err(AppError::not_found(format!(
                "ملف غير موجود: {}",
                seg.file_path
            )));
        }
    }

    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let chain_id = sanitize_clip_slug(
        req.chain_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&format!("chain_{ts_ms}")),
    );
    let tmp_dir = std::env::temp_dir().join(format!("aljami_upchain_{ts_ms}"));
    fs::create_dir_all(&tmp_dir)?;
    let _guard = TempDirGuard(tmp_dir.clone());

    let out_name = format!("{chain_id}.opus");
    let out_path = tmp_dir.join(&out_name);
    let out_clone = out_path.clone();
    let ff_clone = ffmpeg_bin.clone();
    let segments = req.segments;

    if segments.len() == 1 {
        let seg = &segments[0];
        let s_str = seg.file_path.trim().to_string();
        let t_s = seg.trim_start_sec;
        let t_e = seg.trim_end_sec;
        tokio::task::spawn_blocking(move || {
            encode_opus_from_input(&ff_clone, &s_str, &out_clone, bitrate, t_s, t_e, false)
        })
        .await
        .map_err(|e| AppError::internal(format!("Encode failed: {e}")))??;
    } else {
        let ffmpeg_output = tokio::task::spawn_blocking(move || {
            let mut cmd = Command::new(&ff_clone);
            let mut filter_parts: Vec<String> = Vec::with_capacity(segments.len());
            let mut concat_inputs = String::new();

            for (idx, seg) in segments.iter().enumerate() {
                cmd.arg("-i").arg(seg.file_path.trim());
                let mut trim_args: Vec<String> = Vec::new();
                if let Some(s) = seg.trim_start_sec.filter(|v| v.is_finite() && *v > 0.05) {
                    trim_args.push(format!("start={s:.3}"));
                }
                if let Some(e) = seg.trim_end_sec.filter(|v| v.is_finite() && *v > 0.1) {
                    let s = seg.trim_start_sec.unwrap_or(0.0);
                    if e > s + 0.1 {
                        trim_args.push(format!("end={e:.3}"));
                    }
                }
                let atrim = if trim_args.is_empty() {
                    "anull".to_string()
                } else {
                    format!("atrim={},asetpts=PTS-STARTPTS", trim_args.join(":"))
                };
                filter_parts.push(format!(
                    "[{idx}:a]{atrim},aresample=24000,aformat=channel_layouts=mono[a{idx}]"
                ));
                concat_inputs.push_str(&format!("[a{idx}]"));
            }

            let n = segments.len();
            let filter_complex = format!(
                "{};{}concat=n={n}:v=0:a=1[outa]",
                filter_parts.join(";"),
                concat_inputs
            );

            cmd.args(["-hide_banner", "-loglevel", "error"])
                .arg("-filter_complex")
                .arg(filter_complex)
                .args([
                    "-map",
                    "[outa]",
                    "-c:a",
                    "libopus",
                    "-b:a",
                    &format!("{bitrate}k"),
                    "-vbr",
                    "on",
                    "-application",
                    "audio",
                    "-y",
                ])
                .arg(&out_clone);

            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
            cmd.output()
        })
        .await
        .map_err(|e| AppError::internal(format!("فشل تشغيل الدمج: {e}")))?
        .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg: {e}")))?;

        if !ffmpeg_output.status.success() || !out_path.exists() {
            let stderr = String::from_utf8_lossy(&ffmpeg_output.stderr);
            let tail: String = stderr
                .chars()
                .rev()
                .take(280)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            return Err(AppError::internal(format!("فشل دمج المقاطع: {tail}")));
        }
    }

    let up_clone = out_path.clone();
    let duration_sec = tokio::task::spawn_blocking(move || probe_audio_duration_sec(&ffmpeg_bin, &up_clone))
        .await
        .ok()
        .flatten();

    let summary_json: Vec<Value> = req
        .segments_summary
        .unwrap_or_default()
        .into_iter()
        .map(|s| {
            json!({
                "reciter": s.reciter.unwrap_or_default(),
                "ayahStart": s.ayah_start.unwrap_or(1),
                "ayahEnd": s.ayah_end.unwrap_or(1),
                "surahName": s.surah_name.unwrap_or_default(),
                "repeat": s.repeat.unwrap_or(1),
            })
        })
        .collect();

    let clean_chain_style = match req.recitation_style.as_deref().map(str::trim) {
        Some("murattal") => "murattal",
        Some("mujawwad") => "mujawwad",
        Some("gold") => "gold",
        _ => "",
    };

    let meta = json!({
        "id": chain_id,
        "kind": "merged_chain",
        "surahNumber": req.surah_number,
        "surahName": req.surah_name.unwrap_or_default(),
        "ayahStart": req.ayah_start,
        "ayahEnd": req.ayah_end,
        "isFullSurah": false,
        "reciter": req.reciter.unwrap_or_else(|| "سلسلة قرّاء".to_string()),
        "title": req.name.unwrap_or_else(|| "سلسلة متصلة مدمجة".to_string()),
        "note": "",
        "trackIndex": 0,
        "hifzStatus": "memorizing",
        "recitationStyle": clean_chain_style,
        "color": "amber",
        "durationSec": duration_sec,
        "bitrateKbps": bitrate,
        "extension": "opus",
        "segmentsSummary": summary_json,
    });

    let res = upload_opus_file_to_qaudio(&api_url, &token, &out_path, &out_name, meta).await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub(super) struct CloudDeleteRequest {
    id: String,
}

pub(super) async fn cloud_delete_item(
    State(state): State<AppState>,
    Json(req): Json<CloudDeleteRequest>,
) -> ApiResult<Json<Value>> {
    let (api_url, token) = resolve_cloud_credentials(&state, None, None)?;
    let clean_id = sanitize_clip_slug(&req.id);
    if clean_id.is_empty() {
        return Err(AppError::bad_request("معرّف المقطع غير صالح"));
    }
    let client = HttpClient::new(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AlJami-Tilawa/2.0",
        true,
        Duration::from_secs(12),
        Duration::from_secs(20),
    );
    let del_url = build_qaudio_action_url(&api_url, "delete");
    let resp = client
        .post(&del_url)
        .header("X-Api-Key", &token)
        .json(&json!({ "id": clean_id }))
        .send()
        .await
        .map_err(|e| AppError::internal(format!("تعذر حذف المقطع من السيرفر: {e}")))?;
    let status = resp.status();
    let text = resp.text();
    if !(200..300).contains(&status) {
        return Err(translate_qaudio_http_error(status, &text));
    }
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|_| AppError::internal("استجابة الحذف من السيرفر غير صالحة"))?;
    let _ = remove_sync_ledger_entry(&state, &clean_id);
    Ok(Json(parsed))
}

