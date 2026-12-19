mod audio;
mod cloud;

use crate::db::connection::{ensure_vault_subdirs, get_kv_in_db, set_kv_in_db};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

pub(super) struct TempDirGuard(pub(super) PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
pub(super) const CREATE_NO_WINDOW_TILAWA: u32 = 0x0800_0000;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/tilawa/data", get(get_tilawa_data).post(save_tilawa_data))
        .route("/api/tilawa/ffmpeg-status", get(audio::get_ffmpeg_status))
        .route("/api/tilawa/reciters", get(audio::get_reciter_presets))
        .route("/api/tilawa/download-ayah-range", post(audio::download_ayah_range))
        .route("/api/tilawa/download-youtube", post(audio::download_youtube_audio))
        .route(
            "/api/tilawa/cloud-config",
            get(cloud::get_cloud_config).post(cloud::save_cloud_config),
        )
        .route("/api/tilawa/cloud-test", post(cloud::cloud_test_connection))
        .route("/api/tilawa/cloud-list", post(cloud::cloud_list_items))
        .route("/api/tilawa/cloud-upload-clip", post(cloud::cloud_upload_clip))
        .route("/api/tilawa/cloud-upload-chain", post(cloud::cloud_upload_chain))
        .route("/api/tilawa/cloud-delete", post(cloud::cloud_delete_item))
        .route("/api/tilawa/compress", post(audio::compress_clip_to_opus))
        .route("/api/tilawa/stitch-opus", post(audio::stitch_clips_to_opus))
        .route("/api/tilawa/player-state", post(set_tilawa_player_state))
}


pub(super) fn ensure_tilawa_audio_dir(vault_path: &Path) -> ApiResult<PathBuf> {
    let dir = vault_path.join("Tilawa_Audio");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub(super) fn find_ffmpeg_executable() -> Option<PathBuf> {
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


pub(super) fn probe_audio_duration_sec(ffmpeg_bin: &Path, audio_path: &Path) -> Option<f64> {
    let ffprobe_bin = if ffmpeg_bin.parent().is_some_and(|p| !p.as_os_str().is_empty()) {
        ffmpeg_bin.with_file_name(if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" })
    } else {
        PathBuf::from("ffprobe")
    };
    let mut cmd = Command::new(&ffprobe_bin);
    cmd.args([
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
    ])
    .arg(audio_path);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout);
    s.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v > 0.0)
}


pub(super) fn encode_opus_from_input(
    ffmpeg_bin: &Path,
    input_arg: &str,
    out_path: &Path,
    bitrate: u32,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
    is_concat_list: bool,
) -> ApiResult<()> {
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args(["-hide_banner", "-loglevel", "error"]);
    if is_concat_list {
        cmd.args(["-f", "concat", "-safe", "0"]);
    } else {
        if let Some(ss) = trim_start_sec.filter(|v| v.is_finite() && *v > 0.0) {
            cmd.arg("-ss").arg(format!("{ss:.3}"));
        }
        if let Some(end) = trim_end_sec.filter(|v| v.is_finite() && *v > 0.05) {
            let start_val = trim_start_sec.filter(|v| v.is_finite() && *v > 0.0).unwrap_or(0.0);
            if end > start_val + 0.05 {
                cmd.arg("-t").arg(format!("{:.3}", end - start_val));
            }
        }
    }
    cmd.arg("-i")
        .arg(input_arg)
        .args([
            "-vn",
            "-ac",
            "1",
            "-ar",
            "24000",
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
        .arg(out_path);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
    let output = cmd
        .output()
        .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg: {e}")))?;

    if !output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let tail: String = stderr
            .chars()
            .rev()
            .take(280)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        return Err(AppError::internal(format!("فشل تحويل الصوت إلى Opus: {tail}")));
    }
    Ok(())
}

pub(super) fn sanitize_clip_slug(raw: &str) -> String {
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

pub(super) fn clamp_opus_bitrate(raw: Option<u32>) -> u32 {
    match raw.unwrap_or(24) {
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

async fn set_tilawa_player_state(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let has_clip = body.get("hasClip").and_then(|v| v.as_bool()).unwrap_or(false);
    let is_playing = body.get("isPlaying").and_then(|v| v.as_bool()).unwrap_or(false);
    let has_next = body.get("hasNext").and_then(|v| v.as_bool()).unwrap_or(false);
    let title = body
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(160)
        .collect::<String>();
    crate::taskbar_controls::set_media_state(
        crate::main_window_ref(),
        crate::taskbar_controls::TaskbarMediaState {
            has_clip,
            is_playing: has_clip && is_playing,
            has_next: has_clip && has_next,
            title,
        },
    );
    Ok(Json(json!({ "ok": true })))
}


#[cfg(test)]
mod tests {
    use super::audio::{extract_mp3quran_ayah_window_ms, find_reciter_preset, match_archive_surah_mp3, validate_youtube_url};
    use super::cloud::{build_multipart_upload_body, build_qaudio_action_url, normalize_qaudio_api_url};
    use super::{
        clamp_opus_bitrate,
        sanitize_clip_slug,
    };
    use serde_json::json;

    #[test]
    fn cloud_sync_url_and_multipart_helpers_format_cleanly() {
        assert_eq!(
            normalize_qaudio_api_url("https://raven.yabalashoffers.com/Qaudio/").unwrap(),
            "https://raven.yabalashoffers.com/Qaudio/api.php"
        );
        assert_eq!(
            normalize_qaudio_api_url("https://raven.yabalashoffers.com/Qaudio/api.php").unwrap(),
            "https://raven.yabalashoffers.com/Qaudio/api.php"
        );
        assert!(normalize_qaudio_api_url("http://example.com/Qaudio/").is_err());
        assert_eq!(
            build_qaudio_action_url("https://raven.yabalashoffers.com/Qaudio/api.php", "upload"),
            "https://raven.yabalashoffers.com/Qaudio/api.php?action=upload"
        );

        let body = build_multipart_upload_body(
            "----B1",
            r#"{"id":"c1"}"#,
            "audio",
            "c1.opus",
            "audio/ogg",
            b"OggS",
        );
        let body_str = String::from_utf8_lossy(&body);
        assert!(body_str.contains("name=\"meta\""));
        assert!(body_str.contains("name=\"audio\"; filename=\"c1.opus\""));
        assert!(body_str.contains("OggS"));
        assert!(body_str.contains("----B1--"));
    }

    #[test]
    fn clamp_opus_bitrate_and_slug_sanitize_cleanly() {
        assert_eq!(clamp_opus_bitrate(None), 24);
        assert_eq!(clamp_opus_bitrate(Some(10)), 12);
        assert_eq!(clamp_opus_bitrate(Some(16)), 16);
        assert_eq!(clamp_opus_bitrate(Some(24)), 24);
        assert_eq!(clamp_opus_bitrate(Some(64)), 32);

        assert_eq!(sanitize_clip_slug("clip-04_100-110"), "clip-04_100-110");
        assert!(!sanitize_clip_slug("../../etc/passwd").contains(".."));
    }

    #[test]
    fn youtube_url_validation_allows_youtube_and_blocks_unsafe() {
        assert!(validate_youtube_url("https://www.youtube.com/watch?v=abc123").is_ok());
        assert!(validate_youtube_url("https://youtube.com/shorts/xyz789?si=1").is_ok());
        assert!(validate_youtube_url("https://youtu.be/xyz789").is_ok());

        assert!(validate_youtube_url("-o flag-injection").is_err());
        assert!(validate_youtube_url("file:///etc/passwd").is_err());
        assert!(validate_youtube_url("https://evil.example.com/watch?v=1").is_err());
    }

    #[test]
    fn reciter_presets_and_timing_parsers_resolve_cleanly() {
        assert!(find_reciter_preset("husary_murattal").is_some());
        assert!(find_reciter_preset("banna_mujawwad").is_some());
        assert!(find_reciter_preset("unknown_reciter").is_none());

        let timings = vec![
            json!({ "ayah": 135, "start_time": 9211130, "end_time": 9319260 }),
            json!({ "ayah": 140, "start_time": 9555414, "end_time": 9638930 }),
        ];
        assert_eq!(
            extract_mp3quran_ayah_window_ms(&timings, 135, 140).unwrap(),
            (9211130, 9638930)
        );

        let files = vec![
            json!({ "name": "03.آل عمران.mp3" }),
            json!({ "name": "004.النساء.mp3" }),
        ];
        assert_eq!(
            match_archive_surah_mp3(&files, 3),
            Some("03.آل عمران.mp3".to_string())
        );
        assert_eq!(
            match_archive_surah_mp3(&files, 4),
            Some("004.النساء.mp3".to_string())
        );
    }
}
