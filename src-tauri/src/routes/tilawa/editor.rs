use super::audio::{
    extract_mp3quran_ayah_window_ms, find_reciter_preset, match_archive_surah_mp3,
    ARCHIVE_PATH_ENCODE_SET, ReciterSource,
};
use super::{
    clamp_opus_bitrate, ensure_tilawa_audio_dir, find_ffmpeg_executable, probe_audio_duration_sec,
    sanitize_clip_slug, TempDirGuard,
};
#[cfg(target_os = "windows")]
use super::CREATE_NO_WINDOW_TILAWA;
use crate::db::connection::ensure_vault_subdirs;
use crate::error::{ApiResult, AppError};
use crate::http_client::HttpClient;
use crate::state::AppState;
use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, StatusCode},
    response::Response,
    Json,
};
use percent_encoding::utf8_percent_encode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TimeRange {
    pub(super) start_sec: f64,
    pub(super) end_sec: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SilenceSegment {
    pub(super) start_sec: f64,
    pub(super) end_sec: f64,
    pub(super) silence_dur: f64,
    pub(super) cut_start_sec: f64,
    pub(super) cut_end_sec: f64,
    pub(super) saved_sec: f64,
    pub(super) kind: &'static str,
}

/// Parses FFmpeg `silencedetect` stderr lines into `(start_sec, end_sec)` intervals.
pub(super) fn parse_ffmpeg_silencedetect(stderr: &str, total_duration_sec: f64) -> Vec<(f64, f64)> {
    let mut intervals = Vec::new();
    let mut pending_start: Option<f64> = None;

    for line in stderr.lines() {
        if let Some(pos) = line.find("silence_start:") {
            let tail = line[pos + "silence_start:".len()..].trim();
            let token = tail.split_whitespace().next().unwrap_or("");
            if let Ok(val) = token.parse::<f64>() {
                if val.is_finite() {
                    pending_start = Some(val.max(0.0));
                }
            }
        } else if let Some(pos) = line.find("silence_end:") {
            let tail = line[pos + "silence_end:".len()..].trim();
            let token = tail.split_whitespace().next().unwrap_or("");
            if let Ok(end_val) = token.parse::<f64>() {
                if end_val.is_finite() {
                    let start_val = pending_start.take().unwrap_or(0.0);
                    let clamped_end = if total_duration_sec > 0.0 {
                        end_val.min(total_duration_sec)
                    } else {
                        end_val
                    };
                    if clamped_end > start_val + 0.05 {
                        intervals.push((start_val, clamped_end));
                    }
                }
            }
        }
    }

    if let Some(open_start) = pending_start {
        if total_duration_sec > open_start + 0.05 {
            intervals.push((open_start, total_duration_sec));
        }
    }

    intervals
}

/// Computes gentle, non-harsh cut windows inside detected silences so madd, ghunnah,
/// breathing tails, and natural recitation rhythm remain intact.
pub(super) fn compute_gentle_silence_cuts(
    silences: &[(f64, f64)],
    total_duration_sec: f64,
    keep_pause_sec: f64,
) -> Vec<SilenceSegment> {
    let safe_keep = keep_pause_sec.clamp(0.15, 3.0);
    let lead_keep = (safe_keep * 0.35).clamp(0.08, 0.25);
    let trail_keep = (safe_keep * 0.45).clamp(0.12, 0.40);
    let mut out = Vec::new();

    for &(s, e) in silences {
        let start = s.max(0.0);
        let end = e.min(total_duration_sec).max(start);
        let silence_dur = end - start;
        if silence_dur <= 0.15 {
            continue;
        }

        let is_leading = start <= 0.08;
        let is_trailing = total_duration_sec > 0.0 && end >= total_duration_sec - 0.12;

        let (kind, cut_start, cut_end) = if is_leading && !is_trailing {
            ("leading", 0.0, (end - lead_keep).max(0.0))
        } else if is_trailing && !is_leading {
            ("trailing", (start + trail_keep).min(end), end)
        } else {
            let half = safe_keep * 0.5;
            ("middle", start + half, end - half)
        };

        let saved = cut_end - cut_start;
        if saved >= 0.20 {
            out.push(SilenceSegment {
                start_sec: (start * 1000.0).round() / 1000.0,
                end_sec: (end * 1000.0).round() / 1000.0,
                silence_dur: (silence_dur * 1000.0).round() / 1000.0,
                cut_start_sec: (cut_start * 1000.0).round() / 1000.0,
                cut_end_sec: (cut_end * 1000.0).round() / 1000.0,
                saved_sec: (saved * 1000.0).round() / 1000.0,
                kind,
            });
        }
    }

    out
}

/// Merges overlapping/adjacent cut intervals and inverts them into valid kept segments.
pub(super) fn invert_cut_ranges_to_keep_ranges(
    total_duration_sec: f64,
    cut_ranges: &[TimeRange],
) -> Vec<(f64, f64)> {
    if !total_duration_sec.is_finite() || total_duration_sec <= 0.05 {
        return Vec::new();
    }

    let mut normalized: Vec<(f64, f64)> = cut_ranges
        .iter()
        .filter(|r| r.start_sec.is_finite() && r.end_sec.is_finite())
        .map(|r| {
            let s = r.start_sec.max(0.0).min(total_duration_sec);
            let e = r.end_sec.max(0.0).min(total_duration_sec);
            if s <= e { (s, e) } else { (e, s) }
        })
        .filter(|&(s, e)| e - s >= 0.04)
        .collect();

    if normalized.is_empty() {
        return vec![(0.0, total_duration_sec)];
    }

    normalized.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.total_cmp(&b.1)));

    let mut merged: Vec<(f64, f64)> = Vec::with_capacity(normalized.len());
    for (s, e) in normalized {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 + 0.03 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }

    let mut keep = Vec::new();
    let mut cursor = 0.0f64;
    for (cs, ce) in merged {
        if cs - cursor >= 0.08 {
            keep.push((cursor, cs));
        }
        cursor = cursor.max(ce);
    }
    if total_duration_sec - cursor >= 0.08 {
        keep.push((cursor, total_duration_sec));
    }
    keep
}

fn validate_local_audio_path(raw: &str) -> ApiResult<PathBuf> {
    let trimmed = raw.trim().trim_matches(|c| c == '"' || c == '\'');
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(AppError::bad_request("مسار الملف الصوتي مطلوب"));
    }
    let path = PathBuf::from(trimmed);
    if !path.exists() || !path.is_file() {
        return Err(AppError::not_found("الملف الصوتي غير موجود في المسار المحدد"));
    }
    Ok(path)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PreviewAyahRangeQuery {
    reciter_id: String,
    surah: u32,
    ayah_start: u32,
    ayah_end: u32,
}

/// Streams a fast MP3 preview for the chosen reciter & ayah range BEFORE downloading/saving.
pub(super) async fn preview_ayah_range(
    Query(req): Query<PreviewAyahRangeQuery>,
) -> ApiResult<Response> {
    let preset = find_reciter_preset(&req.reciter_id)
        .ok_or_else(|| AppError::bad_request("القارئ المحدد غير معروف"))?;

    if !(1..=114).contains(&req.surah) {
        return Err(AppError::bad_request("رقم السورة غير صالح"));
    }
    if req.ayah_start == 0 || req.ayah_end < req.ayah_start {
        return Err(AppError::bad_request("نطاق الآيات غير صالح"));
    }

    let capped_end = req.ayah_end.min(req.ayah_start + 14);
    let client = HttpClient::new(
        "AlJami-Tilawa-Preview/1.0",
        true,
        Duration::from_secs(12),
        Duration::from_secs(45),
    );

    let mp3_bytes: Vec<u8> = match preset.source {
        ReciterSource::EveryAyah { folder } => {
            if capped_end == req.ayah_start {
                let url = format!(
                    "https://everyayah.com/data/{folder}/{:03}{:03}.mp3",
                    req.surah, req.ayah_start
                );
                let resp = client
                    .get(&url)
                    .timeout(Duration::from_secs(20))
                    .send()
                    .await
                    .map_err(|e| AppError::internal(format!("تعذر تحميل المعاينة: {e}")))?;
                if !resp.is_success() {
                    return Err(AppError::bad_request(format!(
                        "تعذر جلب معاينة الآية (HTTP {})",
                        resp.status()
                    )));
                }
                resp.bytes()
            } else {
                let ts_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                let tmp_dir = std::env::temp_dir().join(format!("aljami_prev_{ts_ms}"));
                fs::create_dir_all(&tmp_dir)?;
                let _guard = TempDirGuard(tmp_dir.clone());

                let sem = Arc::new(Semaphore::new(4));
                let mut set = JoinSet::new();
                for ayah in req.ayah_start..=capped_end {
                    let c = client.clone();
                    let permit_sem = sem.clone();
                    let url = format!(
                        "https://everyayah.com/data/{folder}/{:03}{:03}.mp3",
                        req.surah, ayah
                    );
                    let dst = tmp_dir.join(format!("{ayah:04}.mp3"));
                    set.spawn(async move {
                        let _permit = permit_sem
                            .acquire_owned()
                            .await
                            .map_err(|_| AppError::internal("Preview cancelled"))?;
                        let resp = c
                            .get(&url)
                            .timeout(Duration::from_secs(25))
                            .send()
                            .await
                            .map_err(|e| AppError::internal(format!("تعذر معاينة الآية {ayah}: {e}")))?;
                        if !resp.is_success() {
                            return Err(AppError::bad_request(format!(
                                "تعذر جلب الآية {ayah} (HTTP {})",
                                resp.status()
                            )));
                        }
                        let bytes = resp.bytes();
                        if bytes.len() < 256 {
                            return Err(AppError::internal(format!(
                                "ملف المعاينة للآية {ayah} غير مكتمل"
                            )));
                        }
                        fs::write(&dst, &bytes)?;
                        Ok::<u32, AppError>(ayah)
                    });
                }

                while let Some(res) = set.join_next().await {
                    match res {
                        Ok(Ok(_)) => {}
                        Ok(Err(e)) => return Err(e),
                        Err(e) => return Err(AppError::internal(format!("Preview task error: {e}"))),
                    }
                }

                if let Some(ffmpeg_bin) = tokio::task::spawn_blocking(find_ffmpeg_executable)
                    .await
                    .ok()
                    .flatten()
                {
                    let mut concat_lines = Vec::new();
                    for ayah in req.ayah_start..=capped_end {
                        let p = tmp_dir.join(format!("{ayah:04}.mp3"));
                        let norm = p.to_string_lossy().replace('\\', "/").replace('\'', "'\\''");
                        concat_lines.push(format!("file '{norm}'"));
                    }
                    let concat_txt = tmp_dir.join("concat.txt");
                    fs::write(&concat_txt, concat_lines.join("\n"))?;
                    let out_mp3 = tmp_dir.join("preview.mp3");
                    let out_mp3_c = out_mp3.clone();
                    let ok = tokio::task::spawn_blocking(move || {
                        let mut cmd = Command::new(&ffmpeg_bin);
                        cmd.args(["-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0"])
                            .arg("-i")
                            .arg(&concat_txt)
                            .args(["-c", "copy", "-y"])
                            .arg(&out_mp3_c);
                        #[cfg(target_os = "windows")]
                        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
                        cmd.status().map(|s| s.success()).unwrap_or(false)
                    })
                    .await
                    .unwrap_or(false);

                    if ok && out_mp3.exists() {
                        fs::read(&out_mp3)?
                    } else {
                        let mut merged = Vec::new();
                        for ayah in req.ayah_start..=capped_end {
                            let p = tmp_dir.join(format!("{ayah:04}.mp3"));
                            if let Ok(b) = fs::read(&p) {
                                merged.extend_from_slice(&b);
                            }
                        }
                        merged
                    }
                } else {
                    let mut merged = Vec::new();
                    for ayah in req.ayah_start..=capped_end {
                        let p = tmp_dir.join(format!("{ayah:04}.mp3"));
                        if let Ok(b) = fs::read(&p) {
                            merged.extend_from_slice(&b);
                        }
                    }
                    merged
                }
            }
        }
        ReciterSource::Mp3QuranTimed {
            read_id,
            server_base,
        } => {
            let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
                .await
                .ok()
                .flatten()
                .ok_or_else(|| AppError::bad_request("أداة FFmpeg مطلوبة لمعاينة هذا القارئ"))?;

            let timing_url = format!(
                "https://www.mp3quran.net/api/v3/ayat_timing?surah={}&read={read_id}",
                req.surah
            );
            let resp = client
                .get(&timing_url)
                .timeout(Duration::from_secs(20))
                .send()
                .await
                .map_err(|e| AppError::internal(format!("تعذر جلب توقيت الآيات: {e}")))?;
            if !resp.is_success() {
                return Err(AppError::internal(format!(
                    "تعذر جلب توقيت الآيات (HTTP {})",
                    resp.status()
                )));
            }
            let timings: Vec<Value> = resp
                .json()
                .map_err(|e| AppError::internal(format!("صيغة التوقيت غير صالحة: {e}")))?;
            let (start_ms, end_ms) =
                extract_mp3quran_ayah_window_ms(&timings, req.ayah_start, capped_end)?;
            let audio_url = format!("{server_base}{:03}.mp3", req.surah);
            let start_sec = start_ms as f64 / 1000.0;
            let dur_sec = ((end_ms - start_ms) as f64 / 1000.0).min(120.0);

            let ts_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let tmp_dir = std::env::temp_dir().join(format!("aljami_prev_mp3q_{ts_ms}"));
            fs::create_dir_all(&tmp_dir)?;
            let _guard = TempDirGuard(tmp_dir.clone());
            let out_mp3 = tmp_dir.join("preview.mp3");
            let out_mp3_c = out_mp3.clone();

            let status = tokio::task::spawn_blocking(move || {
                let mut cmd = Command::new(&ffmpeg_bin);
                cmd.args(["-hide_banner", "-loglevel", "error"])
                    .arg("-ss")
                    .arg(format!("{start_sec:.3}"))
                    .arg("-t")
                    .arg(format!("{dur_sec:.3}"))
                    .arg("-i")
                    .arg(&audio_url)
                    .args(["-vn", "-c:a", "copy", "-y"])
                    .arg(&out_mp3_c);
                #[cfg(target_os = "windows")]
                cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
                cmd.output()
            })
            .await
            .map_err(|e| AppError::internal(format!("Preview encode error: {e}")))?
            .map_err(|e| AppError::internal(format!("FFmpeg failed: {e}")))?;

            if !status.status.success() || !out_mp3.exists() {
                return Err(AppError::internal("تعذر تجهيز معاينة التلاوة لهذا القارئ"));
            }
            fs::read(&out_mp3)?
        }
        ReciterSource::ArchiveSurah { item_id } => {
            let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
                .await
                .ok()
                .flatten()
                .ok_or_else(|| AppError::bad_request("أداة FFmpeg مطلوبة لمعاينة هذا القارئ"))?;

            let meta_url = format!("https://archive.org/metadata/{item_id}");
            let resp = client
                .get(&meta_url)
                .timeout(Duration::from_secs(20))
                .send()
                .await
                .map_err(|e| AppError::internal(format!("تعذر الاتصال بـ Archive.org: {e}")))?;
            if !resp.is_success() {
                return Err(AppError::internal(format!(
                    "تعذر قراءة بيانات السورة (HTTP {})",
                    resp.status()
                )));
            }
            let meta: Value = resp
                .json()
                .map_err(|e| AppError::internal(format!("بيانات غير صالحة: {e}")))?;
            let files = meta
                .get("files")
                .and_then(|v| v.as_array())
                .ok_or_else(|| AppError::not_found("قائمة الملفات غير متاحة"))?;
            let mp3_name = match_archive_surah_mp3(files, req.surah).ok_or_else(|| {
                AppError::not_found("لم يُعثر على السورة في أرشيف القارئ")
            })?;
            let encoded_file = utf8_percent_encode(&mp3_name, ARCHIVE_PATH_ENCODE_SET).to_string();
            let audio_url = format!("https://archive.org/download/{item_id}/{encoded_file}");

            let ts_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let tmp_dir = std::env::temp_dir().join(format!("aljami_prev_arc_{ts_ms}"));
            fs::create_dir_all(&tmp_dir)?;
            let _guard = TempDirGuard(tmp_dir.clone());
            let out_mp3 = tmp_dir.join("preview.mp3");
            let out_mp3_c = out_mp3.clone();

            let status = tokio::task::spawn_blocking(move || {
                let mut cmd = Command::new(&ffmpeg_bin);
                cmd.args(["-hide_banner", "-loglevel", "error", "-t", "30"])
                    .arg("-i")
                    .arg(&audio_url)
                    .args(["-vn", "-c:a", "copy", "-y"])
                    .arg(&out_mp3_c);
                #[cfg(target_os = "windows")]
                cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
                cmd.output()
            })
            .await
            .map_err(|e| AppError::internal(format!("Preview task error: {e}")))?
            .map_err(|e| AppError::internal(format!("FFmpeg failed: {e}")))?;

            if !status.status.success() || !out_mp3.exists() {
                return Err(AppError::internal("تعذر جلب عينة من أرشيف القارئ"));
            }
            fs::read(&out_mp3)?
        }
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "audio/mpeg")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::CONTENT_LENGTH, mp3_bytes.len().to_string())
        .body(Body::from(mp3_bytes))
        .map_err(|e| AppError::internal(format!("Response build error: {e}")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct WaveformPeaksRequest {
    file_path: String,
    buckets: Option<usize>,
}

/// Decodes audio into compact normalized peak buckets (0.0..1.0) for the canvas waveform editor.
pub(super) async fn extract_waveform_peaks(
    Json(req): Json<WaveformPeaksRequest>,
) -> ApiResult<Json<Value>> {
    let src_path = validate_local_audio_path(&req.file_path)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير موجودة لقراءة الموجة الصوتية"))?;

    let target_buckets = req.buckets.unwrap_or(360).clamp(64, 1200);
    let src_clone = src_path.clone();

    let (peaks, duration_sec) = tokio::task::spawn_blocking(move || -> ApiResult<(Vec<f32>, f64)> {
        let probed = probe_audio_duration_sec(&ffmpeg_bin, &src_clone);
        let mut cmd = Command::new(&ffmpeg_bin);
        cmd.args(["-hide_banner", "-loglevel", "error"])
            .arg("-i")
            .arg(&src_clone)
            .args(["-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        let mut child = cmd
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg لتحليل الصوت: {e}")))?;

        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::internal("تعذر فتح مجرى إخراج ffmpeg"))?;

        // Stream 8kHz s16le PCM into bounded mini-chunks (~16 KB buffer instead of 57+ MB/hr stdout)
        use std::io::Read;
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

        // Fallback dynamic accumulator when duration couldn't be probed ahead of time
        let chunk_samples = 400usize; // 50ms chunks at 8kHz
        let mut fallback_max: Vec<f32> = Vec::new();
        let mut fallback_sum_sq: Vec<f64> = Vec::new();
        let mut fallback_count: Vec<u64> = Vec::new();
        let mut cur_fb_max = 0.0f32;
        let mut cur_fb_sum = 0.0f64;
        let mut cur_fb_cnt = 0u64;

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
                let abs = sample.abs();
                let sq = (sample as f64) * (sample as f64);
                if use_direct {
                    let b = (total_samples * sub_buckets) / expected_samples.max(1);
                    let bi = b.min(sub_buckets - 1);
                    if abs > bucket_max[bi] {
                        bucket_max[bi] = abs;
                    }
                    bucket_sum_sq[bi] += sq;
                    bucket_count[bi] += 1;
                } else {
                    if abs > cur_fb_max {
                        cur_fb_max = abs;
                    }
                    cur_fb_sum += sq;
                    cur_fb_cnt += 1;
                    if cur_fb_cnt as usize >= chunk_samples {
                        fallback_max.push(cur_fb_max);
                        fallback_sum_sq.push(cur_fb_sum);
                        fallback_count.push(cur_fb_cnt);
                        cur_fb_max = 0.0;
                        cur_fb_sum = 0.0;
                        cur_fb_cnt = 0;
                    }
                }
                total_samples += 1;
                idx = 1;
            }
            while idx + 1 < n {
                let sample = i16::from_le_bytes([buf[idx], buf[idx + 1]]) as f32 / 32768.0;
                let abs = sample.abs();
                let sq = (sample as f64) * (sample as f64);
                if use_direct {
                    let bi = ((total_samples.saturating_mul(sub_buckets)) / expected_samples.max(1))
                        .min(sub_buckets - 1);
                    if abs > bucket_max[bi] {
                        bucket_max[bi] = abs;
                    }
                    bucket_sum_sq[bi] += sq;
                    bucket_count[bi] += 1;
                } else {
                    if abs > cur_fb_max {
                        cur_fb_max = abs;
                    }
                    cur_fb_sum += sq;
                    cur_fb_cnt += 1;
                    if cur_fb_cnt as usize >= chunk_samples {
                        fallback_max.push(cur_fb_max);
                        fallback_sum_sq.push(cur_fb_sum);
                        fallback_count.push(cur_fb_cnt);
                        cur_fb_max = 0.0;
                        cur_fb_sum = 0.0;
                        cur_fb_cnt = 0;
                    }
                }
                total_samples += 1;
                idx += 2;
            }
            if idx < n {
                carry = Some(buf[idx]);
            }
        }
        if !use_direct && cur_fb_cnt > 0 {
            fallback_max.push(cur_fb_max);
            fallback_sum_sq.push(cur_fb_sum);
            fallback_count.push(cur_fb_cnt);
        }

        let status = child
            .wait()
            .map_err(|e| AppError::internal(format!("تعذر إنهاء ffmpeg: {e}")))?;
        if !status.success() {
            return Err(AppError::internal("تعذر فك تشفير الملف الصوتي لتحليل الموجة"));
        }

        if total_samples == 0 {
            return Ok((vec![0.0; target_buckets], probed.unwrap_or(0.0)));
        }

        let inferred_dur = total_samples as f64 / 8000.0;
        let final_dur = probed.filter(|v| *v > 0.05).unwrap_or(inferred_dur);

        let mut raw_peaks = Vec::with_capacity(target_buckets);
        let mut max_peak = 0.001f32;
        if use_direct {
            let group = sub_buckets / target_buckets;
            for b in 0..target_buckets {
                let start = b * group;
                let end = if b == target_buckets - 1 { sub_buckets } else { start + group };
                let mut local_max = 0.0f32;
                let mut sum_sq = 0.0f64;
                let mut cnt = 0u64;
                for i in start..end {
                    if bucket_max[i] > local_max {
                        local_max = bucket_max[i];
                    }
                    sum_sq += bucket_sum_sq[i];
                    cnt += bucket_count[i];
                }
                let rms = (sum_sq / (cnt.max(1) as f64)).sqrt() as f32;
                let blended = (local_max * 0.55) + (rms * 0.45);
                if blended > max_peak {
                    max_peak = blended;
                }
                raw_peaks.push(blended);
            }
        } else {
            let len = fallback_count.len().max(1);
            for b in 0..target_buckets {
                let start = (b * len) / target_buckets;
                let end = (((b + 1) * len) / target_buckets).max(start + 1).min(len);
                let mut local_max = 0.0f32;
                let mut sum_sq = 0.0f64;
                let mut cnt = 0u64;
                for i in start..end {
                    if let Some(&m) = fallback_max.get(i) {
                        if m > local_max {
                            local_max = m;
                        }
                        sum_sq += fallback_sum_sq[i];
                        cnt += fallback_count[i];
                    }
                }
                let rms = (sum_sq / (cnt.max(1) as f64)).sqrt() as f32;
                let blended = (local_max * 0.55) + (rms * 0.45);
                if blended > max_peak {
                    max_peak = blended;
                }
                raw_peaks.push(blended);
            }
        }

        let norm_peaks: Vec<f32> = raw_peaks
            .into_iter()
            .map(|v| {
                let scaled = (v / max_peak).clamp(0.0, 1.0);
                (scaled * 1000.0).round() / 1000.0
            })
            .collect();

        Ok((norm_peaks, final_dur))
    })
    .await
    .map_err(|e| AppError::internal(format!("Waveform task error: {e}")))??;

    Ok(Json(json!({
        "success": true,
        "durationSec": duration_sec,
        "buckets": peaks.len(),
        "peaks": peaks,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DetectSilenceRequest {
    file_path: String,
    noise_db: Option<f64>,
    min_duration_sec: Option<f64>,
    keep_pause_sec: Option<f64>,
}

/// Runs FFmpeg `silencedetect` and returns gentle, non-harsh suggested cuts.
pub(super) async fn detect_silence(
    Json(req): Json<DetectSilenceRequest>,
) -> ApiResult<Json<Value>> {
    let src_path = validate_local_audio_path(&req.file_path)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير موجودة لاكتشاف الصمت"))?;

    let noise_db = req.noise_db.unwrap_or(-40.0).clamp(-60.0, -18.0);
    let min_dur = req.min_duration_sec.unwrap_or(1.8).clamp(0.4, 8.0);
    let keep_pause = req.keep_pause_sec.unwrap_or(0.8).clamp(0.15, 3.0);
    let src_clone = src_path.clone();

    let (duration_sec, segments) =
        tokio::task::spawn_blocking(move || -> ApiResult<(f64, Vec<SilenceSegment>)> {
            let duration_sec = probe_audio_duration_sec(&ffmpeg_bin, &src_clone).unwrap_or(0.0);
            let mut cmd = Command::new(&ffmpeg_bin);
            cmd.args(["-hide_banner", "-nostats"])
                .arg("-i")
                .arg(&src_clone)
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
            let output = cmd
                .output()
                .map_err(|e| AppError::internal(format!("تعذر تشغيل silencedetect: {e}")))?;

            let stderr = String::from_utf8_lossy(&output.stderr);
            let raw_intervals = parse_ffmpeg_silencedetect(&stderr, duration_sec);
            let gentle = compute_gentle_silence_cuts(&raw_intervals, duration_sec, keep_pause);
            Ok((duration_sec, gentle))
        })
        .await
        .map_err(|e| AppError::internal(format!("Silence detect task error: {e}")))??;

    let total_silence_sec: f64 = segments.iter().map(|s| s.silence_dur).sum();
    let estimated_saved_sec: f64 = segments.iter().map(|s| s.saved_sec).sum();

    Ok(Json(json!({
        "success": true,
        "durationSec": duration_sec,
        "noiseDb": noise_db,
        "minDurationSec": min_dur,
        "keepPauseSec": keep_pause,
        "totalSilenceSec": (total_silence_sec * 1000.0).round() / 1000.0,
        "estimatedSavedSec": (estimated_saved_sec * 1000.0).round() / 1000.0,
        "segments": segments,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProcessAudioRequest {
    source_path: String,
    clip_id: Option<String>,
    output_label: Option<String>,
    bitrate_kbps: Option<u32>,
    cut_ranges: Vec<TimeRange>,
    fade_edge_ms: Option<u32>,
    fade_in_sec: Option<f64>,
    fade_out_sec: Option<f64>,
    gain_db: Option<f64>,
    speed: Option<f64>,
    normalize: Option<bool>,
    denoise: Option<bool>,
}

#[derive(Clone)]
struct EditRenderParams {
    bitrate: u32,
    cut_ranges: Vec<TimeRange>,
    fade_edge_sec: f64,
    fade_in_sec: f64,
    fade_out_sec: f64,
    gain_db: f64,
    speed: f64,
    normalize: bool,
    denoise: bool,
}

fn render_edited_opus_to_path(
    ffmpeg_bin: &PathBuf,
    src_path: &PathBuf,
    out_path: &PathBuf,
    params: &EditRenderParams,
    ts_ms: u128,
) -> ApiResult<(f64, usize, f64)> {
    let orig_dur = probe_audio_duration_sec(ffmpeg_bin, src_path)
        .ok_or_else(|| AppError::internal("تعذر قراءة مدة الملف الصوتي المصدر"))?;
    let keep_ranges = invert_cut_ranges_to_keep_ranges(orig_dur, &params.cut_ranges);
    if keep_ranges.is_empty() {
        return Err(AppError::bad_request("مناطق القص تحذف كامل المقطع — أبقِ جزءاً صالحاً للسمع"));
    }
    let projected_dur: f64 = keep_ranges.iter().map(|(s, e)| e - s).sum();
    if projected_dur < 0.25 {
        return Err(AppError::bad_request("المدة المتبقية قصيرة جداً بعد القص"));
    }

    let tmp_dir = std::env::temp_dir().join(format!("aljami_edit_{ts_ms}"));
    fs::create_dir_all(&tmp_dir)?;
    let _guard = TempDirGuard(tmp_dir.clone());

    let mut filter_lines: Vec<String> = Vec::new();
    let n = keep_ranges.len();
    let use_crossfade = params.fade_edge_sec >= 0.015 && n > 1 && n <= 48;

    for (i, &(s, e)) in keep_ranges.iter().enumerate() {
        let seg_dur = (e - s).max(0.05);
        let mut chain = format!(
            "[0:a]atrim=start={s:.3}:end={e:.3},asetpts=PTS-STARTPTS,aresample=24000,aformat=channel_layouts=mono"
        );
        if !use_crossfade && n > 1 && params.fade_edge_sec >= 0.01 {
            let mf = params.fade_edge_sec.min(seg_dur * 0.25).min(0.08);
            if i > 0 {
                chain.push_str(&format!(",afade=t=in:st=0:d={mf:.3}:curve=qsin"));
            }
            if i + 1 < n {
                let st_out = (seg_dur - mf).max(0.0);
                chain.push_str(&format!(",afade=t=out:st={st_out:.3}:d={mf:.3}:curve=qsin"));
            }
        }
        chain.push_str(&format!("[s{i}]"));
        filter_lines.push(chain);
    }

    let joined_label = if n == 1 {
        "s0".to_string()
    } else if use_crossfade {
        let mut prev = "s0".to_string();
        for i in 1..n {
            let out_lbl = format!("cf{i}");
            let left_dur = (keep_ranges[i - 1].1 - keep_ranges[i - 1].0).max(0.05);
            let right_dur = (keep_ranges[i].1 - keep_ranges[i].0).max(0.05);
            let cf_d = params.fade_edge_sec.min(left_dur * 0.3).min(right_dur * 0.3).max(0.01);
            filter_lines.push(format!(
                "[{prev}][s{i}]acrossfade=d={cf_d:.3}:c1=qsin:c2=qsin[{out_lbl}]"
            ));
            prev = out_lbl;
        }
        prev
    } else {
        let inputs: String = (0..n).map(|i| format!("[s{i}]")).collect();
        filter_lines.push(format!("{inputs}concat=n={n}:v=0:a=1[catout]"));
        "catout".to_string()
    };

    let mut post_filters: Vec<String> = Vec::new();
    if params.denoise {
        post_filters.push("highpass=f=80,afftdn=nf=-25".to_string());
    }
    if params.gain_db.abs() >= 0.1 {
        post_filters.push(format!("volume={:.1}dB", params.gain_db));
    }
    if params.normalize {
        post_filters.push("loudnorm=I=-16:TP=-1.5:LRA=11".to_string());
    }
    if (params.speed - 1.0).abs() >= 0.01 {
        post_filters.push(format!("atempo={:.3}", params.speed));
    }
    let est_final_dur = projected_dur / params.speed;
    if params.fade_in_sec >= 0.05 {
        let d = params.fade_in_sec.min(est_final_dur * 0.35);
        post_filters.push(format!("afade=t=in:st=0:d={d:.3}:curve=qsin"));
    }
    if params.fade_out_sec >= 0.05 {
        let d = params.fade_out_sec.min(est_final_dur * 0.35);
        let st = (est_final_dur - d).max(0.0);
        post_filters.push(format!("afade=t=out:st={st:.3}:d={d:.3}:curve=qsin"));
    }

    if post_filters.is_empty() {
        filter_lines.push(format!("[{joined_label}]anull[outa]"));
    } else {
        filter_lines.push(format!("[{joined_label}]{}[outa]", post_filters.join(",")));
    }

    let script_path = tmp_dir.join("filter.txt");
    fs::write(&script_path, filter_lines.join(";\n"))?;

    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args(["-hide_banner", "-loglevel", "error"])
        .arg("-i")
        .arg(src_path)
        .arg("-filter_complex_script")
        .arg(&script_path)
        .args([
            "-map",
            "[outa]",
            "-vn",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-c:a",
            "libopus",
            "-b:a",
            &format!("{}k", params.bitrate),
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
        .map_err(|e| AppError::internal(format!("تعذر تشغيل ffmpeg لمعالجة الصوت: {e}")))?;

    if !output.status.success() || !out_path.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let tail: String = stderr
            .chars()
            .rev()
            .take(360)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        return Err(AppError::internal(format!("فشل حفظ التعديلات الصوتية: {tail}")));
    }

    let measured_dur = probe_audio_duration_sec(ffmpeg_bin, out_path).unwrap_or(est_final_dur);
    Ok((orig_dur, n, measured_dur))
}

/// Renders the exact pending edits (cuts, silences, crossfades, denoise, normalize, gain, speed, fades)
/// to a temporary Opus preview stream without modifying or saving anything to Tilawa_Audio.
pub(super) async fn preview_processed_audio(
    Json(req): Json<ProcessAudioRequest>,
) -> ApiResult<Response> {
    let src_path = validate_local_audio_path(&req.source_path)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير موجودة لمعاينة المعالجة"))?;

    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let params = EditRenderParams {
        bitrate: clamp_opus_bitrate(req.bitrate_kbps),
        cut_ranges: req.cut_ranges,
        fade_edge_sec: (req.fade_edge_ms.unwrap_or(45).min(200) as f64) / 1000.0,
        fade_in_sec: req.fade_in_sec.unwrap_or(0.0).clamp(0.0, 5.0),
        fade_out_sec: req.fade_out_sec.unwrap_or(0.0).clamp(0.0, 5.0),
        gain_db: req.gain_db.unwrap_or(0.0).clamp(-12.0, 12.0),
        speed: req.speed.unwrap_or(1.0).clamp(0.5, 2.0),
        normalize: req.normalize.unwrap_or(false),
        denoise: req.denoise.unwrap_or(false),
    };

    let (bytes, orig_dur, new_dur) = tokio::task::spawn_blocking(move || -> ApiResult<(Vec<u8>, f64, f64)> {
        let tmp_dir = std::env::temp_dir().join(format!("aljami_prev_proc_{ts_ms}"));
        fs::create_dir_all(&tmp_dir)?;
        let _guard = TempDirGuard(tmp_dir.clone());
        let out_path = tmp_dir.join("preview.opus");
        let (orig_d, _, new_d) = render_edited_opus_to_path(&ffmpeg_bin, &src_path, &out_path, &params, ts_ms)?;
        let data = fs::read(&out_path)?;
        Ok((data, orig_d, new_d))
    })
    .await
    .map_err(|e| AppError::internal(format!("Preview render error: {e}")))??;

    let saved_sec = (orig_dur - new_dur).max(0.0);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "audio/ogg")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::CONTENT_LENGTH, bytes.len().to_string())
        .header("x-original-duration", format!("{orig_dur:.3}"))
        .header("x-new-duration", format!("{new_dur:.3}"))
        .header("x-saved-sec", format!("{saved_sec:.3}"))
        .body(Body::from(bytes))
        .map_err(|e| AppError::internal(format!("Response build error: {e}")))
}

/// Applies manual cuts, gentle silence removals, soft crossfade joins, optional loudness
/// normalization, noise reduction, fades, gain, and tempo — exporting a fresh Opus file.
pub(super) async fn process_audio_edits(
    State(state): State<AppState>,
    Json(req): Json<ProcessAudioRequest>,
) -> ApiResult<Json<Value>> {
    let src_path = validate_local_audio_path(&req.source_path)?;
    let ffmpeg_bin = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
        .ok_or_else(|| AppError::bad_request("أداة FFmpeg غير موجودة لمعالجة الصوت"))?;

    let original_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
    let target_vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target_vault)?;
    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);
    let slug = sanitize_clip_slug(req.clip_id.as_deref().unwrap_or("clip"));
    let label = sanitize_clip_slug(req.output_label.as_deref().unwrap_or("edit"));
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let out_name = format!("{slug}_{label}_{bitrate}k_{ts_ms}.opus");
    let out_path = audio_dir.join(&out_name);
    let removed_count = req.cut_ranges.len();

    let params = EditRenderParams {
        bitrate,
        cut_ranges: req.cut_ranges,
        fade_edge_sec: (req.fade_edge_ms.unwrap_or(45).min(200) as f64) / 1000.0,
        fade_in_sec: req.fade_in_sec.unwrap_or(0.0).clamp(0.0, 5.0),
        fade_out_sec: req.fade_out_sec.unwrap_or(0.0).clamp(0.0, 5.0),
        gain_db: req.gain_db.unwrap_or(0.0).clamp(-12.0, 12.0),
        speed: req.speed.unwrap_or(1.0).clamp(0.5, 2.0),
        normalize: req.normalize.unwrap_or(false),
        denoise: req.denoise.unwrap_or(false),
    };

    let src_clone = src_path.clone();
    let out_clone = out_path.clone();

    let (original_dur, kept_count, new_dur) = tokio::task::spawn_blocking(move || -> ApiResult<(f64, usize, f64)> {
        render_edited_opus_to_path(&ffmpeg_bin, &src_clone, &out_clone, &params, ts_ms)
    })
    .await
    .map_err(|e| AppError::internal(format!("Audio processing task error: {e}")))??;

    let compressed_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    let saved_sec = (original_dur - new_dur).max(0.0);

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
        "originalDurationSec": (original_dur * 1000.0).round() / 1000.0,
        "newDurationSec": (new_dur * 1000.0).round() / 1000.0,
        "savedSec": (saved_sec * 1000.0).round() / 1000.0,
        "keptSegmentsCount": kept_count,
        "removedRangesCount": removed_count,
        "bitrateKbps": bitrate,
    })))
}
