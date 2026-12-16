use crate::db::connection::{ensure_vault_subdirs, get_kv_in_db, set_kv_in_db};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW_TILAWA: u32 = 0x0800_0000;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/tilawa/data", get(get_tilawa_data).post(save_tilawa_data))
        .route("/api/tilawa/ffmpeg-status", get(get_ffmpeg_status))
        .route("/api/tilawa/compress", post(compress_clip_to_opus))
        .route("/api/tilawa/stitch-opus", post(stitch_clips_to_opus))
}

fn ensure_tilawa_audio_dir(vault_path: &Path) -> ApiResult<PathBuf> {
    let dir = vault_path.join("Tilawa_Audio");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn find_ffmpeg_executable() -> Option<PathBuf> {
    // Prefer standard PATH resolution first
    if let Ok(status) = {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-version");
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        cmd.output()
    } {
        if status.status.success() {
            return Some(PathBuf::from("ffmpeg"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let common_paths = [
            r"C:\ffmpeg\ffmpeg2\bin\ffmpeg.exe",
            r"C:\ffmpeg\bin\ffmpeg.exe",
            r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
        ];
        for candidate in common_paths {
            let p = PathBuf::from(candidate);
            if p.exists() && p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn sanitize_clip_slug(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        format!(
            "tilawa_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        )
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn clamp_opus_bitrate(raw: Option<u32>) -> u32 {
    match raw.unwrap_or(16) {
        0..=12 => 12,
        13..=16 => 16,
        17..=24 => 24,
        _ => 32,
    }
}

async fn get_tilawa_data(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, "tilawa_data"))?;
    Ok(Json(stored.unwrap_or_else(|| {
        json!({
            "version": 1,
            "clips": [],
            "presets": [],
            "surahMeta": {},
            "recentReciters": []
        })
    })))
}

async fn save_tilawa_data(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, "tilawa_data", &body))?;
    Ok(Json(json!({ "success": true })))
}

async fn get_ffmpeg_status(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target)?;
    let ffmpeg = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg check failed: {e}")))?;

    Ok(Json(json!({
        "available": ffmpeg.is_some(),
        "path": ffmpeg.map(|p| p.to_string_lossy().to_string()),
        "audioDir": audio_dir.to_string_lossy().to_string(),
        "defaultBitrateKbps": 16
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompressClipRequest {
    source_path: String,
    bitrate_kbps: Option<u32>,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
    clip_id: Option<String>,
}

async fn compress_clip_to_opus(
    State(state): State<AppState>,
    Json(req): Json<CompressClipRequest>,
) -> ApiResult<Json<Value>> {
    let Some(ffmpeg_bin) = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
    else {
        return Err(AppError::bad_request(
            "أداة FFmpeg غير موجودة على النظام لضغط الصوت إلى Opus",
        ));
    };

    let raw_src = req.source_path.trim().trim_matches(|c| c == '"' || c == '\'');
    if raw_src.is_empty() || raw_src.contains('\0') {
        return Err(AppError::bad_request("مسار الملف المصدر مطلوب"));
    }
    let src_path = PathBuf::from(raw_src);
    if !src_path.exists() || !src_path.is_file() {
        return Err(AppError::not_found("الملف المصدر غير موجود في المسار المحدد"));
    }
    let original_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);

    let target_vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target_vault)?;
    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);

    let slug = sanitize_clip_slug(req.clip_id.as_deref().unwrap_or("clip"));
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out_name = format!("{slug}_{bitrate}k_{ts_ms}.opus");
    let out_path = audio_dir.join(&out_name);

    let trim_start = req.trim_start_sec.filter(|v| v.is_finite() && *v > 0.05);
    let trim_end = req.trim_end_sec.filter(|v| v.is_finite() && *v > 0.1);
    let applied_trim = trim_start.is_some() || trim_end.is_some();

    let out_path_clone = out_path.clone();
    let src_clone = src_path.clone();

    let ffmpeg_output = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&ffmpeg_bin);
        if let Some(ss) = trim_start {
            cmd.arg("-ss").arg(format!("{ss:.3}"));
        }
        if let Some(end) = trim_end {
            let start_val = trim_start.unwrap_or(0.0);
            if end > start_val + 0.1 {
                let dur = end - start_val;
                cmd.arg("-t").arg(format!("{dur:.3}"));
            }
        }
        cmd.arg("-i")
            .arg(&src_clone)
            .arg("-vn")
            .arg("-ac")
            .arg("1")
            .arg("-ar")
            .arg("24000")
            .arg("-c:a")
            .arg("libopus")
            .arg("-b:a")
            .arg(format!("{bitrate}k"))
            .arg("-vbr")
            .arg("on")
            .arg("-application")
            .arg("audio")
            .arg("-y")
            .arg(&out_path_clone);

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        cmd.output()
    })
    .await
    .map_err(|e| AppError::internal(format!("فشل تشغيل مهمة الضغط: {e}")))?
    .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg: {e}")))?;

    if !ffmpeg_output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&ffmpeg_output.stderr);
        let tail: String = stderr.chars().rev().take(280).collect::<Vec<_>>().into_iter().rev().collect();
        return Err(AppError::internal(format!("فشل التحويل إلى Opus: {tail}")));
    }

    let compressed_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    Ok(Json(json!({
        "success": true,
        "file": {
            "path": out_path.to_string_lossy().to_string(),
            "name": out_name,
            "extension": "opus",
            "size": compressed_size,
        },
        "originalSize": original_size,
        "compressedSize": compressed_size,
        "bitrateKbps": bitrate,
        "appliedTrim": applied_trim,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StitchInputSegment {
    file_path: String,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StitchOpusRequest {
    name: Option<String>,
    bitrate_kbps: Option<u32>,
    segments: Vec<StitchInputSegment>,
}

async fn stitch_clips_to_opus(
    State(state): State<AppState>,
    Json(req): Json<StitchOpusRequest>,
) -> ApiResult<Json<Value>> {
    if req.segments.len() < 2 {
        return Err(AppError::bad_request(
            "يلزم اختيار مقطعين على الأقل للدمج في ملف واحد",
        ));
    }
    let Some(ffmpeg_bin) = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
    else {
        return Err(AppError::bad_request(
            "أداة FFmpeg غير موجودة على النظام لدمج المقاطع",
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

    let target_vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target_vault)?.join("Stitched");
    fs::create_dir_all(&audio_dir)?;

    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);
    let slug = sanitize_clip_slug(req.name.as_deref().unwrap_or("stitched_tilawa"));
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out_name = format!("{slug}_{bitrate}k_{ts_ms}.opus");
    let out_path = audio_dir.join(&out_name);
    let out_clone = out_path.clone();
    let segments = req.segments;

    let ffmpeg_output = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&ffmpeg_bin);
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

        cmd.arg("-filter_complex")
            .arg(filter_complex)
            .arg("-map")
            .arg("[outa]")
            .arg("-c:a")
            .arg("libopus")
            .arg("-b:a")
            .arg(format!("{bitrate}k"))
            .arg("-vbr")
            .arg("on")
            .arg("-application")
            .arg("audio")
            .arg("-y")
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
        let tail: String = stderr.chars().rev().take(280).collect::<Vec<_>>().into_iter().rev().collect();
        return Err(AppError::internal(format!("فشل دمج المقاطع: {tail}")));
    }

    let compressed_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    Ok(Json(json!({
        "success": true,
        "file": {
            "path": out_path.to_string_lossy().to_string(),
            "name": out_name,
            "extension": "opus",
            "size": compressed_size,
        },
        "compressedSize": compressed_size,
        "bitrateKbps": bitrate,
    })))
}

#[cfg(test)]
mod tests {
    use super::{clamp_opus_bitrate, sanitize_clip_slug};

    #[test]
    fn clamp_opus_bitrate_and_slug_sanitize_cleanly() {
        assert_eq!(clamp_opus_bitrate(None), 16);
        assert_eq!(clamp_opus_bitrate(Some(10)), 12);
        assert_eq!(clamp_opus_bitrate(Some(16)), 16);
        assert_eq!(clamp_opus_bitrate(Some(24)), 24);
        assert_eq!(clamp_opus_bitrate(Some(64)), 32);

        assert_eq!(sanitize_clip_slug("clip-04_100-110"), "clip-04_100-110");
        assert!(!sanitize_clip_slug("../../etc/passwd").contains(".."));
    }
}
