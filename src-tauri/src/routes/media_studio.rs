use crate::db::connection::ensure_vault_subdirs;
use crate::error::{ApiResult, AppError};
use crate::routes::tilawa::{
    find_ffmpeg_executable, probe_audio_duration_sec, sanitize_clip_slug, TempDirGuard,
};
#[cfg(target_os = "windows")]
use crate::routes::tilawa::CREATE_NO_WINDOW_TILAWA;
use crate::state::{now_millis, AppState};
use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const ALLOWED_MEDIA_EXTS: &[&str] = &[
    "mp4", "m4v", "mov", "webm", "mkv", "avi", "wmv", "flv", "ts", "mpg", "mpeg", "3gp", "mp3",
    "wav", "m4a", "ogg", "opus", "aac", "flac", "wma",
];

const VIDEO_EXTS: &[&str] = &[
    "mp4", "m4v", "mov", "webm", "mkv", "avi", "wmv", "flv", "ts", "mpg", "mpeg", "3gp",
];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/media-studio/status", get(get_studio_status))
        .route("/api/media-studio/vault-media", get(list_vault_media))
        .route("/api/media-studio/probe", post(probe_media))
        .route("/api/media-studio/peaks", post(extract_media_peaks))
        .route("/api/media-studio/detect-silence", post(detect_media_silence))
        .route("/api/media-studio/process", post(process_media_studio))
}

fn encode_attachment_url_segment(name: &str) -> String {
    const SAFE: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    percent_encoding::utf8_percent_encode(name, SAFE).to_string()
}

fn ffprobe_for(ffmpeg_bin: &Path) -> PathBuf {
    if ffmpeg_bin
        .parent()
        .is_some_and(|p| !p.as_os_str().is_empty())
    {
        ffmpeg_bin.with_file_name(if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        })
    } else {
        PathBuf::from("ffprobe")
    }
}

fn extract_attachment_filename(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let without_query = trimmed.split('?').next().unwrap_or(trimmed);
    let path_part = if let Some(rest) = without_query.strip_prefix("http://") {
        let idx = rest.find('/')?;
        &rest[idx..]
    } else if let Some(rest) = without_query.strip_prefix("https://") {
        let idx = rest.find('/')?;
        &rest[idx..]
    } else {
        without_query
    };

    let raw_name = path_part
        .strip_prefix("/api/vault/attachments/")
        .or_else(|| path_part.strip_prefix("/api/attachments/"))?;

    let decoded = percent_encoding::percent_decode_str(raw_name)
        .decode_utf8()
        .ok()?
        .to_string();

    if decoded.is_empty()
        || decoded.contains('/')
        || decoded.contains('\\')
        || decoded.contains("..")
        || decoded.contains('\0')
    {
        return None;
    }
    Some(decoded)
}

fn resolve_media_source(vault_path: &Path, raw: &str) -> ApiResult<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::bad_request("مسار ملف الوسائط فارغ"));
    }

    if let Some(filename) = extract_attachment_filename(trimmed) {
        let target_vault = ensure_vault_subdirs(vault_path)?;
        let candidate = target_vault.join("Attachments").join(&filename);
        if !candidate.is_file() {
            return Err(AppError::not_found(format!(
                "الملف غير موجود داخل مرفقات الخزانة: {filename}"
            )));
        }
        return Ok(candidate);
    }

    // Disallow remote web URLs explicitly (cannot edit YouTube / remote links)
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Err(AppError::bad_request(
            "لا يمكن تعديل روابط الإنترنت أو يوتيوب — التحرير متاح للملفات المرفوعة والمحلية فقط",
        ));
    }

    let p = PathBuf::from(trimmed);
    if !p.is_file() {
        return Err(AppError::not_found("الملف المحلي غير موجود"));
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !ALLOWED_MEDIA_EXTS.contains(&ext.as_str()) {
        return Err(AppError::bad_request(format!(
            "صيغة الملف غير مدعومة للتحرير: .{ext}"
        )));
    }
    Ok(p)
}

#[derive(Default)]
struct MediaProbeInfo {
    duration_sec: f64,
    width: u32,
    height: u32,
    has_video: bool,
    has_audio: bool,
    video_codec: String,
    audio_codec: String,
}

fn probe_media_detailed(ffmpeg_bin: &Path, path: &Path) -> MediaProbeInfo {
    let mut info = MediaProbeInfo::default();
    let ffprobe_bin = ffprobe_for(ffmpeg_bin);
    let mut cmd = Command::new(&ffprobe_bin);
    cmd.args([
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
    ])
    .arg(path);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);

    if let Ok(out) = cmd.output() {
        if out.status.success() {
            if let Ok(val) = serde_json::from_slice::<Value>(&out.stdout) {
                if let Some(d_str) = val
                    .get("format")
                    .and_then(|f| f.get("duration"))
                    .and_then(|d| d.as_str())
                {
                    if let Ok(d) = d_str.parse::<f64>() {
                        if d.is_finite() && d > 0.0 {
                            info.duration_sec = d;
                        }
                    }
                }
                if let Some(streams) = val.get("streams").and_then(|s| s.as_array()) {
                    for s in streams {
                        let codec_type = s.get("codec_type").and_then(|v| v.as_str()).unwrap_or("");
                        let codec_name = s
                            .get("codec_name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if codec_type == "video" {
                            // Ignore embedded cover art streams (attached_pic)
                            let is_attached_pic = s
                                .get("disposition")
                                .and_then(|d| d.get("attached_pic"))
                                .and_then(|v| v.as_i64())
                                == Some(1);
                            if !is_attached_pic && !info.has_video {
                                info.has_video = true;
                                info.video_codec = codec_name;
                                info.width =
                                    s.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                                info.height =
                                    s.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                            }
                        } else if codec_type == "audio" && !info.has_audio {
                            info.has_audio = true;
                            info.audio_codec = codec_name;
                        }
                    }
                }
            }
        }
    }

    if info.duration_sec <= 0.0 {
        if let Some(d) = probe_audio_duration_sec(ffmpeg_bin, path) {
            info.duration_sec = d;
        }
    }
    info
}

async fn get_studio_status() -> Json<Value> {
    let bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .ok()
        .flatten();
    Json(json!({
        "available": bin.is_some(),
        "ffmpegPath": bin.map(|p| p.to_string_lossy().to_string()),
    }))
}

async fn list_vault_media(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let att_dir = vault.join("Attachments");
    let items = tokio::task::spawn_blocking(move || -> Vec<Value> {
        let mut out = Vec::new();
        let Ok(rd) = fs::read_dir(&att_dir) else {
            return out;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !ALLOWED_MEDIA_EXTS.contains(&ext.as_str()) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let encoded = encode_attachment_url_segment(&name);
            let is_video = VIDEO_EXTS.contains(&ext.as_str());
            out.push(json!({
                "fileName": name,
                "url": format!("/api/attachments/{encoded}"),
                "size": meta.len(),
                "extension": ext,
                "kind": if is_video { "video" } else { "audio" },
            }));
        }
        out.sort_by(|a, b| {
            let sa = a.get("fileName").and_then(|v| v.as_str()).unwrap_or("");
            let sb = b.get("fileName").and_then(|v| v.as_str()).unwrap_or("");
            sa.cmp(sb)
        });
        out
    })
    .await
    .map_err(|e| AppError::internal(format!("Vault media scan error: {e}")))?;

    Ok(Json(json!({ "success": true, "items": items })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProbeRequest {
    source: String,
}

async fn probe_media(
    State(state): State<AppState>,
    Json(req): Json<ProbeRequest>,
) -> ApiResult<Json<Value>> {
    let vault = state.get_vault_path();
    let src = resolve_media_source(&vault, &req.source)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير متوفرة"))?;

    let src_clone = src.clone();
    let (info, size) = tokio::task::spawn_blocking(move || {
        let info = probe_media_detailed(&ffmpeg_bin, &src_clone);
        let size = fs::metadata(&src_clone).map(|m| m.len()).unwrap_or(0);
        (info, size)
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))?;

    let file_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    Ok(Json(json!({
        "success": true,
        "fileName": file_name,
        "extension": ext,
        "fileSize": size,
        "durationSec": info.duration_sec,
        "width": info.width,
        "height": info.height,
        "hasVideo": info.has_video,
        "hasAudio": info.has_audio,
        "videoCodec": info.video_codec,
        "audioCodec": info.audio_codec,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PeaksRequest {
    source: String,
    buckets: Option<usize>,
}

async fn extract_media_peaks(
    State(state): State<AppState>,
    Json(req): Json<PeaksRequest>,
) -> ApiResult<Json<Value>> {
    let vault = state.get_vault_path();
    let src = resolve_media_source(&vault, &req.source)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير متوفرة لقراءة الموجة الصوتية"))?;

    let target_buckets = req.buckets.unwrap_or(320).clamp(64, 1000);
    let src_clone = src.clone();

    let (peaks, duration_sec) = tokio::task::spawn_blocking(move || -> ApiResult<(Vec<f32>, f64)> {
        let probed = probe_audio_duration_sec(&ffmpeg_bin, &src_clone);
        let mut cmd = Command::new(&ffmpeg_bin);
        cmd.args(["-hide_banner", "-loglevel", "error"])
            .arg("-i")
            .arg(&src_clone)
            .args(["-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        let mut child = cmd
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg لتحليل الصوت: {e}")))?;

        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::internal("تعذر فتح مجرى إخراج ffmpeg"))?;

        let expected_samples = probed
            .filter(|v| *v > 0.05)
            .map(|d| (d * 8000.0) as usize)
            .unwrap_or(0);
        let sub_buckets = (target_buckets * 4).max(target_buckets);
        let use_direct = expected_samples >= sub_buckets * 2;
        let mut buf = [0u8; 16384];
        let mut carry: Option<u8> = None;
        let mut total_samples: usize = 0;

        let mut bucket_max = vec![0.0f32; sub_buckets];
        let mut bucket_sum_sq = vec![0.0f64; sub_buckets];
        let mut bucket_count = vec![0u64; sub_buckets];

        let mut fb_max: Vec<f32> = Vec::new();
        let mut fb_sum: Vec<f64> = Vec::new();
        let mut fb_cnt: Vec<u64> = Vec::new();
        let mut cur_max = 0.0f32;
        let mut cur_sum = 0.0f64;
        let mut cur_cnt = 0u64;

        let mut push_sample = |s_val: f32, idx_total: usize| {
            let abs = s_val.abs();
            let sq = (s_val as f64) * (s_val as f64);
            if use_direct {
                let bi = ((idx_total.saturating_mul(sub_buckets)) / expected_samples.max(1))
                    .min(sub_buckets - 1);
                if abs > bucket_max[bi] {
                    bucket_max[bi] = abs;
                }
                bucket_sum_sq[bi] += sq;
                bucket_count[bi] += 1;
            } else {
                if abs > cur_max {
                    cur_max = abs;
                }
                cur_sum += sq;
                cur_cnt += 1;
                if cur_cnt >= 400 {
                    fb_max.push(cur_max);
                    fb_sum.push(cur_sum);
                    fb_cnt.push(cur_cnt);
                    cur_max = 0.0;
                    cur_sum = 0.0;
                    cur_cnt = 0;
                }
            }
        };

        loop {
            let n = stdout
                .read(&mut buf)
                .map_err(|e| AppError::internal(format!("تعذر قراءة بيانات ffmpeg: {e}")))?;
            if n == 0 {
                break;
            }
            let mut idx = 0usize;
            if let Some(prev) = carry.take() {
                let sample = i16::from_le_bytes([prev, buf[0]]) as f32 / 32768.0;
                push_sample(sample, total_samples);
                total_samples += 1;
                idx = 1;
            }
            while idx + 1 < n {
                let sample = i16::from_le_bytes([buf[idx], buf[idx + 1]]) as f32 / 32768.0;
                push_sample(sample, total_samples);
                total_samples += 1;
                idx += 2;
            }
            if idx < n {
                carry = Some(buf[idx]);
            }
        }
        if !use_direct && cur_cnt > 0 {
            fb_max.push(cur_max);
            fb_sum.push(cur_sum);
            fb_cnt.push(cur_cnt);
        }

        let _ = child.wait();
        let final_dur = probed
            .filter(|v| *v > 0.05)
            .unwrap_or(total_samples as f64 / 8000.0);

        if total_samples == 0 {
            return Ok((vec![0.05; target_buckets], final_dur));
        }

        let mut raw_peaks = Vec::with_capacity(target_buckets);
        let mut max_peak = 0.001f32;
        if use_direct {
            let group = sub_buckets / target_buckets;
            for b in 0..target_buckets {
                let start = b * group;
                let end = if b == target_buckets - 1 {
                    sub_buckets
                } else {
                    start + group
                };
                let mut lmax = 0.0f32;
                let mut ssq = 0.0f64;
                let mut cnt = 0u64;
                for i in start..end {
                    if bucket_max[i] > lmax {
                        lmax = bucket_max[i];
                    }
                    ssq += bucket_sum_sq[i];
                    cnt += bucket_count[i];
                }
                let rms = (ssq / (cnt.max(1) as f64)).sqrt() as f32;
                let blended = lmax * 0.55 + rms * 0.45;
                if blended > max_peak {
                    max_peak = blended;
                }
                raw_peaks.push(blended);
            }
        } else {
            let len = fb_cnt.len().max(1);
            for b in 0..target_buckets {
                let start = (b * len) / target_buckets;
                let end = (((b + 1) * len) / target_buckets).max(start + 1).min(len);
                let mut lmax = 0.0f32;
                let mut ssq = 0.0f64;
                let mut cnt = 0u64;
                for i in start..end {
                    if let Some(&m) = fb_max.get(i) {
                        if m > lmax {
                            lmax = m;
                        }
                        ssq += fb_sum[i];
                        cnt += fb_cnt[i];
                    }
                }
                let rms = (ssq / (cnt.max(1) as f64)).sqrt() as f32;
                let blended = lmax * 0.55 + rms * 0.45;
                if blended > max_peak {
                    max_peak = blended;
                }
                raw_peaks.push(blended);
            }
        }

        let norm = raw_peaks
            .into_iter()
            .map(|v| ((v / max_peak).clamp(0.0, 1.0) * 1000.0).round() / 1000.0)
            .collect();
        Ok((norm, final_dur))
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))??;

    Ok(Json(json!({
        "success": true,
        "durationSec": duration_sec,
        "peaks": peaks,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DetectSilenceRequest {
    source: String,
    noise_db: Option<f64>,
    min_duration_sec: Option<f64>,
}

async fn detect_media_silence(
    State(state): State<AppState>,
    Json(req): Json<DetectSilenceRequest>,
) -> ApiResult<Json<Value>> {
    let vault = state.get_vault_path();
    let src = resolve_media_source(&vault, &req.source)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير متوفرة"))?;

    let noise_db = req.noise_db.unwrap_or(-38.0).clamp(-65.0, -15.0);
    let min_dur = req.min_duration_sec.unwrap_or(1.5).clamp(0.3, 15.0);

    let intervals = tokio::task::spawn_blocking(move || -> ApiResult<Vec<Value>> {
        let mut cmd = Command::new(&ffmpeg_bin);
        cmd.args(["-hide_banner", "-nostats"])
            .arg("-i")
            .arg(&src)
            .args([
                "-vn",
                "-af",
                &format!("silencedetect=noise={noise_db:.1}dB:d={min_dur:.2}"),
                "-f",
                "null",
                "-",
            ]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        let out = cmd
            .output()
            .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg لاكتشاف الصمت: {e}")))?;
        let stderr = String::from_utf8_lossy(&out.stderr);
        Ok(parse_silencedetect_stderr(&stderr))
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))??;

    Ok(Json(json!({ "success": true, "silences": intervals })))
}

fn parse_silencedetect_stderr(stderr: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let mut cur_start: Option<f64> = None;
    for line in stderr.lines() {
        if let Some(pos) = line.find("silence_start:") {
            let num = line[pos + "silence_start:".len()..]
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<f64>().ok());
            if let Some(s) = num {
                cur_start = Some(s.max(0.0));
            }
        } else if let Some(pos) = line.find("silence_end:") {
            let rest = &line[pos + "silence_end:".len()..];
            let end_val = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<f64>().ok());
            if let (Some(start), Some(end)) = (cur_start.take(), end_val) {
                if end > start + 0.05 {
                    out.push(json!({
                        "startSec": (start * 100.0).round() / 100.0,
                        "endSec": (end * 100.0).round() / 100.0,
                        "durationSec": ((end - start) * 100.0).round() / 100.0,
                    }));
                }
            }
        }
    }
    out
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StudioSegment {
    source: String,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProcessMediaRequest {
    segments: Vec<StudioSegment>,
    /// "video_mp4" | "audio_opus" | "audio_mp3" | "audio_m4a"
    output_format: String,
    /// "vault" | "export"
    save_mode: String,
    /// Optional custom filename stem
    output_name: Option<String>,
    /// Optional destination directory for save_mode == "export" (defaults to Downloads)
    export_dir: Option<String>,
    /// Attempt fast lossless stream copy when single segment & no filters
    fast_copy: Option<bool>,
    /// Max height (0 = original, 1080, 720, 480)
    max_height: Option<u32>,
    /// H.264 CRF quality (18..32, default 23)
    crf: Option<u32>,
    /// Video rotation degrees (0, 90, 180, 270)
    rotation_deg: Option<u32>,
    /// Mute audio track when exporting video
    mute_audio: Option<bool>,
    /// Audio bitrate kbps (for opus/mp3/m4a exports)
    audio_bitrate_kbps: Option<u32>,
    /// Audio polish options
    normalize: Option<bool>,
    denoise: Option<bool>,
    gain_db: Option<f64>,
    speed: Option<f64>,
    fade_in_sec: Option<f64>,
    fade_out_sec: Option<f64>,
}

fn build_atempo_chain(speed: f64) -> Vec<String> {
    let mut rem = speed.clamp(0.5, 2.0);
    let mut parts = Vec::new();
    while rem > 2.0 {
        parts.push("atempo=2.0".to_string());
        rem /= 2.0;
    }
    while rem < 0.5 {
        parts.push("atempo=0.5".to_string());
        rem /= 0.5;
    }
    if (rem - 1.0).abs() > 0.005 {
        parts.push(format!("atempo={rem:.4}"));
    }
    parts
}

fn build_video_transform_filters(max_height: u32, rotation_deg: u32, speed: f64) -> Vec<String> {
    let mut filters = Vec::new();
    match rotation_deg {
        90 => filters.push("transpose=1".to_string()),
        180 => {
            filters.push("transpose=1".to_string());
            filters.push("transpose=1".to_string());
        }
        270 => filters.push("transpose=2".to_string()),
        _ => {}
    }
    if max_height > 0 {
        filters.push(format!(
            "scale=-2:'min({max_height},ih)':force_original_aspect_ratio=decrease"
        ));
    }
    // Ensure even dimensions for yuv420p H.264
    filters.push("scale=trunc(iw/2)*2:trunc(ih/2)*2".to_string());
    if (speed - 1.0).abs() > 0.005 {
        filters.push(format!("setpts=PTS/{speed:.4}"));
    }
    filters
}

fn unique_output_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let clean = sanitize_clip_slug(stem);
    let base = if clean.is_empty() {
        format!("edited_{}", now_millis())
    } else {
        clean
    };
    let candidate = dir.join(format!("{base}.{ext}"));
    if !candidate.exists() {
        return candidate;
    }
    let ts = now_millis() % 1_000_000;
    dir.join(format!("{base}_{ts}.{ext}"))
}

async fn process_media_studio(
    State(state): State<AppState>,
    Json(req): Json<ProcessMediaRequest>,
) -> ApiResult<Json<Value>> {
    if req.segments.is_empty() {
        return Err(AppError::bad_request("أضف مقطعاً واحداً على الأقل قبل التصدير"));
    }
    if req.segments.len() > 60 {
        return Err(AppError::bad_request("الحد الأقصى 60 مقطعاً في عملية دمج واحدة"));
    }

    let vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let mut resolved_segments: Vec<(PathBuf, Option<f64>, Option<f64>)> = Vec::with_capacity(req.segments.len());
    for seg in &req.segments {
        let p = resolve_media_source(&vault, &seg.source)?;
        let s = seg.start_sec.filter(|v| v.is_finite() && *v >= 0.0);
        let e = seg.end_sec.filter(|v| v.is_finite() && *v > 0.0);
        if let (Some(sv), Some(ev)) = (s, e) {
            if ev <= sv + 0.05 {
                return Err(AppError::bad_request("نهاية المقطع يجب أن تكون بعد بدايته"));
            }
        }
        resolved_segments.push((p, s, e));
    }

    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير متوفرة لمعالجة الفيديو والصوت"))?;

    let output_fmt = req.output_format.trim().to_ascii_lowercase();
    let is_video_out = output_fmt == "video_mp4";
    let ext = match output_fmt.as_str() {
        "video_mp4" => "mp4",
        "audio_opus" => "opus",
        "audio_mp3" => "mp3",
        "audio_m4a" => "m4a",
        _ => return Err(AppError::bad_request("صيغة التصدير غير مدعومة")),
    };

    let save_mode = req.save_mode.trim().to_ascii_lowercase();
    let dest_dir = if save_mode == "export" {
        if let Some(ref custom) = req.export_dir {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                if p.is_dir() {
                    p
                } else {
                    return Err(AppError::bad_request("مجلد الحفظ المحدد غير موجود"));
                }
            } else {
                dirs::download_dir().unwrap_or_else(|| vault.clone())
            }
        } else {
            dirs::download_dir().unwrap_or_else(|| vault.clone())
        }
    } else {
        vault.join("Attachments")
    };
    fs::create_dir_all(&dest_dir)?;

    let stem_default = resolved_segments[0]
        .0
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("media");
    let chosen_stem = req
        .output_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{stem_default}_edited"));

    let max_height = req.max_height.unwrap_or(0);
    let crf = req.crf.unwrap_or(23).clamp(18, 32);
    let rotation_deg = match req.rotation_deg.unwrap_or(0) {
        90 => 90,
        180 => 180,
        270 => 270,
        _ => 0,
    };
    let mute_audio = req.mute_audio.unwrap_or(false);
    let audio_br = req.audio_bitrate_kbps.unwrap_or(if ext == "opus" { 32 } else { 96 }).clamp(16, 256);
    let normalize = req.normalize.unwrap_or(false);
    let denoise = req.denoise.unwrap_or(false);
    let gain_db = req.gain_db.unwrap_or(0.0).clamp(-18.0, 18.0);
    let speed = req.speed.unwrap_or(1.0).clamp(0.5, 2.0);
    let fade_in = req.fade_in_sec.unwrap_or(0.0).clamp(0.0, 15.0);
    let fade_out = req.fade_out_sec.unwrap_or(0.0).clamp(0.0, 15.0);
    let want_fast_copy = req.fast_copy.unwrap_or(false);

    let has_polish = normalize
        || denoise
        || gain_db.abs() > 0.1
        || (speed - 1.0).abs() > 0.01
        || fade_in > 0.05
        || fade_out > 0.05
        || rotation_deg != 0
        || max_height > 0
        || mute_audio;

    let out_path = unique_output_path(&dest_dir, &chosen_stem, ext);
    let out_clone = out_path.clone();

    let (final_probe, final_size) = tokio::task::spawn_blocking(move || -> ApiResult<(MediaProbeInfo, u64)> {
        let tmp_dir = std::env::temp_dir().join(format!("aljami_studio_{}", now_millis()));
        fs::create_dir_all(&tmp_dir)?;
        let _guard = TempDirGuard(tmp_dir.clone());

        let can_fast_copy = is_video_out
            && want_fast_copy
            && resolved_segments.len() == 1
            && !has_polish;

        if can_fast_copy {
            let (ref src, s_opt, e_opt) = resolved_segments[0];
            let mut cmd = Command::new(&ffmpeg_bin);
            cmd.args(["-y", "-hide_banner", "-loglevel", "error"]);
            if let Some(s) = s_opt {
                cmd.args(["-ss", &format!("{s:.3}")]);
            }
            cmd.arg("-i").arg(src);
            if let Some(e) = e_opt {
                if let Some(s) = s_opt {
                    cmd.args(["-t", &format!("{:.3}", (e - s).max(0.1))]);
                } else {
                    cmd.args(["-to", &format!("{e:.3}")]);
                }
            }
            cmd.args(["-c", "copy", "-movflags", "+faststart"])
                .arg(&out_clone);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
            let out = cmd
                .output()
                .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg للقص السريع: {e}")))?;
            if !out.status.success() {
                let err_txt = String::from_utf8_lossy(&out.stderr);
                return Err(AppError::internal(format!(
                    "فشل القص السريع (جرّب إلغاء القص السريع للترميز الدقيق): {}",
                    err_txt.chars().take(240).collect::<String>()
                )));
            }
        } else {
            // Cut each segment to a clean normalized intermediate chunk, then concat safely
            let first_probe = probe_media_detailed(&ffmpeg_bin, &resolved_segments[0].0);
            let target_w = if is_video_out {
                let base_w = if first_probe.width > 0 { first_probe.width } else { 1280 };
                let base_h = if first_probe.height > 0 { first_probe.height } else { 720 };
                let (rw, rh) = if rotation_deg == 90 || rotation_deg == 270 {
                    (base_h, base_w)
                } else {
                    (base_w, base_h)
                };
                if max_height > 0 && rh > max_height {
                    let scaled = ((rw as f64) * (max_height as f64 / rh as f64)).round() as u32;
                    ((scaled / 2) * 2).max(16)
                } else {
                    ((rw / 2) * 2).max(16)
                }
            } else {
                0
            };
            let target_h = if is_video_out {
                let base_w = if first_probe.width > 0 { first_probe.width } else { 1280 };
                let base_h = if first_probe.height > 0 { first_probe.height } else { 720 };
                let (_, rh) = if rotation_deg == 90 || rotation_deg == 270 {
                    (base_h, base_w)
                } else {
                    (base_w, base_h)
                };
                if max_height > 0 && rh > max_height {
                    ((max_height / 2) * 2).max(16)
                } else {
                    ((rh / 2) * 2).max(16)
                }
            } else {
                0
            };

            let mut part_paths: Vec<PathBuf> = Vec::with_capacity(resolved_segments.len());
            let mut total_dur = 0.0f64;

            for (idx, (src, s_opt, e_opt)) in resolved_segments.iter().enumerate() {
                let p_info = probe_media_detailed(&ffmpeg_bin, src);
                let part_ext = if is_video_out { "mp4" } else { "wav" };
                let part_path = tmp_dir.join(format!("seg_{idx:03}.{part_ext}"));

                let mut cmd = Command::new(&ffmpeg_bin);
                cmd.args(["-y", "-hide_banner", "-loglevel", "error"]);
                if let Some(s) = *s_opt {
                    cmd.args(["-ss", &format!("{s:.3}")]);
                }
                cmd.arg("-i").arg(src);
                if let Some(e) = *e_opt {
                    let s_val = s_opt.unwrap_or(0.0);
                    cmd.args(["-t", &format!("{:.3}", (e - s_val).max(0.1))]);
                }

                if is_video_out {
                    if !p_info.has_video {
                        return Err(AppError::bad_request(
                            "أحد المقاطع المختارة لا يحتوي على فيديو — استخدم وضع استخراج الصوت فقط أو أزل المقطع الصوتي",
                        ));
                    }
                    let mut v_filters = build_video_transform_filters(0, rotation_deg, 1.0);
                    v_filters.push(format!(
                        "scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
                    ));
                    cmd.args(["-vf", &v_filters.join(",")]);
                    cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", &crf.to_string(), "-pix_fmt", "yuv420p"]);

                    if mute_audio {
                        cmd.arg("-an");
                    } else if p_info.has_audio {
                        cmd.args(["-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2"]);
                    } else {
                        // Add silent audio track so concat never fails when mixing silent & voiced clips
                        cmd.args(["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"]);
                        cmd.args(["-shortest", "-c:a", "aac", "-b:a", "128k"]);
                    }
                    cmd.args(["-movflags", "+faststart"]);
                } else {
                    if !p_info.has_audio {
                        return Err(AppError::bad_request(
                            "أحد المقاطع المختارة لا يحتوي على مسار صوتي",
                        ));
                    }
                    cmd.args(["-vn", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le"]);
                }

                cmd.arg(&part_path);
                #[cfg(target_os = "windows")]
                cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
                let out = cmd
                    .output()
                    .map_err(|e| AppError::internal(format!("تعذر معالجة المقطع رقم {}: {e}", idx + 1)))?;
                if !out.status.success() {
                    let err_txt = String::from_utf8_lossy(&out.stderr);
                    return Err(AppError::internal(format!(
                        "فشل قص المقطع رقم {}: {}",
                        idx + 1,
                        err_txt.chars().take(240).collect::<String>()
                    )));
                }
                if let Some(d) = probe_audio_duration_sec(&ffmpeg_bin, &part_path) {
                    total_dur += d;
                }
                part_paths.push(part_path);
            }

            // Build concat list file
            let list_path = tmp_dir.join("concat.txt");
            let mut list_content = String::new();
            for p in &part_paths {
                let escaped = p.to_string_lossy().replace('\'', "'\\''");
                list_content.push_str(&format!("file '{escaped}'\n"));
            }
            fs::write(&list_path, list_content)?;

            // Final pass: concat + polish filters + requested output codec
            let mut cmd = Command::new(&ffmpeg_bin);
            cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0"])
                .arg("-i")
                .arg(&list_path);

            let eff_dur = if speed > 0.1 { total_dur / speed } else { total_dur };
            let mut a_filters: Vec<String> = Vec::new();
            if denoise {
                a_filters.push("afftdn=nf=-25".to_string());
            }
            if normalize {
                a_filters.push("loudnorm=I=-16:TP=-1.5:LRA=11".to_string());
            }
            if gain_db.abs() > 0.1 {
                a_filters.push(format!("volume={gain_db:.1}dB"));
            }
            a_filters.extend(build_atempo_chain(speed));
            if fade_in > 0.05 {
                a_filters.push(format!("afade=t=in:st=0:d={fade_in:.2}"));
            }
            if fade_out > 0.05 && eff_dur > fade_out + 0.1 {
                a_filters.push(format!(
                    "afade=t=out:st={:.2}:d={fade_out:.2}",
                    eff_dur - fade_out
                ));
            }

            if is_video_out {
                let need_v_reencode = (speed - 1.0).abs() > 0.01 || fade_in > 0.05 || fade_out > 0.05;
                if need_v_reencode {
                    let mut v_filters: Vec<String> = Vec::new();
                    if (speed - 1.0).abs() > 0.01 {
                        v_filters.push(format!("setpts=PTS/{speed:.4}"));
                    }
                    if fade_in > 0.05 {
                        v_filters.push(format!("fade=t=in:st=0:d={fade_in:.2}"));
                    }
                    if fade_out > 0.05 && eff_dur > fade_out + 0.1 {
                        v_filters.push(format!(
                            "fade=t=out:st={:.2}:d={fade_out:.2}",
                            eff_dur - fade_out
                        ));
                    }
                    cmd.args(["-vf", &v_filters.join(",")]);
                    cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", &crf.to_string(), "-pix_fmt", "yuv420p"]);
                } else {
                    cmd.args(["-c:v", "copy"]);
                }

                if mute_audio {
                    cmd.arg("-an");
                } else if !a_filters.is_empty() {
                    cmd.args(["-af", &a_filters.join(",")]);
                    cmd.args(["-c:a", "aac", "-b:a", "128k"]);
                } else {
                    cmd.args(["-c:a", "copy"]);
                }
                cmd.args(["-movflags", "+faststart"]);
            } else {
                cmd.arg("-vn");
                if !a_filters.is_empty() {
                    cmd.args(["-af", &a_filters.join(",")]);
                }
                match ext {
                    "opus" => {
                        cmd.args([
                            "-c:a",
                            "libopus",
                            "-b:a",
                            &format!("{audio_br}k"),
                            "-application",
                            "voip",
                            "-vbr",
                            "on",
                        ]);
                    }
                    "mp3" => {
                        cmd.args(["-c:a", "libmp3lame", "-b:a", &format!("{audio_br}k")]);
                    }
                    "m4a" => {
                        cmd.args(["-c:a", "aac", "-b:a", &format!("{audio_br}k")]);
                    }
                    _ => {}
                }
            }

            cmd.arg(&out_clone);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
            let out = cmd
                .output()
                .map_err(|e| AppError::internal(format!("تعذر تجميع وتصدير الملف النهائي: {e}")))?;
            if !out.status.success() {
                let err_txt = String::from_utf8_lossy(&out.stderr);
                return Err(AppError::internal(format!(
                    "فشل التصدير النهائي: {}",
                    err_txt.chars().take(280).collect::<String>()
                )));
            }
        }

        let probe = probe_media_detailed(&ffmpeg_bin, &out_clone);
        let size = fs::metadata(&out_clone).map(|m| m.len()).unwrap_or(0);
        Ok((probe, size))
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))??;

    let file_name = out_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let encoded = encode_attachment_url_segment(&file_name);
    let vault_url = if save_mode == "export" {
        None
    } else {
        Some(format!("/api/attachments/{encoded}"))
    };

    Ok(Json(json!({
        "success": true,
        "saveMode": save_mode,
        "fileName": file_name,
        "extension": ext,
        "fileSize": final_size,
        "durationSec": final_probe.duration_sec,
        "width": final_probe.width,
        "height": final_probe.height,
        "hasVideo": final_probe.has_video,
        "hasAudio": final_probe.has_audio,
        "url": vault_url,
        "savedPath": out_path.to_string_lossy().to_string(),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_attachment_filename_validates_and_blocks_traversal() {
        assert_eq!(
            extract_attachment_filename("/api/vault/attachments/lecture.mp4").as_deref(),
            Some("lecture.mp4")
        );
        assert_eq!(
            extract_attachment_filename("http://127.0.0.1:4321/api/attachments/my%20video.mp4?v=1").as_deref(),
            Some("my video.mp4")
        );
        assert_eq!(extract_attachment_filename("/api/vault/attachments/../secret.db"), None);
        assert_eq!(extract_attachment_filename("https://www.youtube.com/watch?v=abc"), None);
    }

    #[test]
    fn parse_silencedetect_stderr_extracts_intervals() {
        let sample = "
[silencedetect @ 0x1] silence_start: 1.25
[silencedetect @ 0x1] silence_end: 4.75 | silence_duration: 3.5
[silencedetect @ 0x1] silence_start: 10.0
[silencedetect @ 0x1] silence_end: 12.2 | silence_duration: 2.2
";
        let res = parse_silencedetect_stderr(sample);
        assert_eq!(res.len(), 2);
        assert_eq!(res[0]["startSec"], json!(1.25));
        assert_eq!(res[0]["endSec"], json!(4.75));
        assert_eq!(res[1]["durationSec"], json!(2.2));
    }

    #[test]
    fn build_atempo_chain_handles_normal_and_extreme_speeds() {
        assert!(build_atempo_chain(1.0).is_empty());
        assert_eq!(build_atempo_chain(1.5), vec!["atempo=1.5000"]);
        assert_eq!(build_atempo_chain(0.5), vec!["atempo=0.5000"]);
    }
}
