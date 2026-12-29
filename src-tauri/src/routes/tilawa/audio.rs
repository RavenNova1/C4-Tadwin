use super::{
    clamp_opus_bitrate, encode_opus_from_input, ensure_tilawa_audio_dir,
    find_ffmpeg_executable, probe_audio_duration_sec, sanitize_clip_slug, TempDirGuard,
};
#[cfg(target_os = "windows")]
use super::CREATE_NO_WINDOW_TILAWA;
use crate::db::connection::ensure_vault_subdirs;
use crate::error::{ApiResult, AppError};
use crate::http_client::HttpClient;
use crate::state::AppState;
use axum::{extract::State, Json};
use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use url::Url;

pub(super) const ARCHIVE_PATH_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}')
    .add(b'%');


static YT_DLP_BIN_CACHE: OnceLock<Mutex<Option<Option<PathBuf>>>> = OnceLock::new();

fn probe_yt_dlp_executable() -> Option<PathBuf> {
    if let Ok(status) = {
        let mut cmd = Command::new("yt-dlp");
        cmd.arg("--version");
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        cmd.output()
    } {
        if status.status.success() {
            return Some(PathBuf::from("yt-dlp"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut candidates: Vec<PathBuf> = vec![
            PathBuf::from(r"C:\yt-dlp\yt-dlp.exe"),
            PathBuf::from(r"C:\ffmpeg\bin\yt-dlp.exe"),
        ];
        if let Some(local) = dirs::data_local_dir() {
            let py_base = local.join("Programs").join("Python");
            if let Ok(rd) = fs::read_dir(&py_base) {
                for entry in rd.flatten() {
                    candidates.push(entry.path().join("Scripts").join("yt-dlp.exe"));
                }
            }
        }
        if let Some(roaming) = dirs::data_dir() {
            let py_base = roaming.join("Python");
            if let Ok(rd) = fs::read_dir(&py_base) {
                for entry in rd.flatten() {
                    candidates.push(entry.path().join("Scripts").join("yt-dlp.exe"));
                }
            }
        }
        for p in candidates {
            if p.exists() && p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn find_yt_dlp_executable() -> Option<PathBuf> {
    let cache = YT_DLP_BIN_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some(Some(ref cached)) = *guard {
            if cached.as_os_str() == "yt-dlp" || cached.is_file() {
                return Some(cached.clone());
            }
        }
    }
    let found = probe_yt_dlp_executable();
    if found.is_some() {
        if let Ok(mut guard) = cache.lock() {
            *guard = Some(found.clone());
        }
    }
    found
}


#[derive(Clone, Copy)]
pub(super) enum ReciterSource {
    EveryAyah { folder: &'static str },
    Mp3QuranTimed { read_id: u32, server_base: &'static str },
    ArchiveSurah { item_id: &'static str },
}

#[derive(Clone, Copy)]
pub(super) struct ReciterPreset {
    pub(super) id: &'static str,
    pub(super) reciter_name: &'static str,
    pub(super) label: &'static str,
    pub(super) style_badge: &'static str,
    pub(super) supports_exact_ayat: bool,
    pub(super) source: ReciterSource,
}

const RECITER_PRESETS: &[ReciterPreset] = &[
    ReciterPreset {
        id: "husary_murattal",
        reciter_name: "محمود خليل الحصري",
        label: "محمود خليل الحصري — مرتل (عادي)",
        style_badge: "آيات دقيقة • مرتل",
        supports_exact_ayat: true,
        source: ReciterSource::EveryAyah { folder: "Husary_128kbps" },
    },
    ReciterPreset {
        id: "husary_mujawwad",
        reciter_name: "محمود خليل الحصري (مجود)",
        label: "محمود خليل الحصري — مجود",
        style_badge: "آيات دقيقة • مجود",
        supports_exact_ayat: true,
        source: ReciterSource::EveryAyah { folder: "Husary_128kbps_Mujawwad" },
    },
    ReciterPreset {
        id: "minshawi_mujawwad",
        reciter_name: "محمد صديق المنشاوي (مجود)",
        label: "محمد صديق المنشاوي — مجود",
        style_badge: "آيات دقيقة • مجود",
        supports_exact_ayat: true,
        source: ReciterSource::EveryAyah { folder: "Minshawy_Mujawwad_192kbps" },
    },
    ReciterPreset {
        id: "minshawi_murattal",
        reciter_name: "محمد صديق المنشاوي",
        label: "محمد صديق المنشاوي — مرتل",
        style_badge: "آيات دقيقة • مرتل",
        supports_exact_ayat: true,
        source: ReciterSource::EveryAyah { folder: "Minshawy_Murattal_128kbps" },
    },
    ReciterPreset {
        id: "abdulbasit_mujawwad",
        reciter_name: "عبد الباسط عبد الصمد (مجود)",
        label: "عبد الباسط عبد الصمد — مجود",
        style_badge: "آيات دقيقة • مجود",
        supports_exact_ayat: true,
        source: ReciterSource::EveryAyah { folder: "Abdul_Basit_Mujawwad_128kbps" },
    },
    ReciterPreset {
        id: "banna_murattal",
        reciter_name: "محمود علي البنا",
        label: "محمود علي البنا — مرتل",
        style_badge: "آيات دقيقة • مرتل",
        supports_exact_ayat: true,
        source: ReciterSource::EveryAyah { folder: "mahmoud_ali_al_banna_32kbps" },
    },
    ReciterPreset {
        id: "banna_mujawwad",
        reciter_name: "محمود علي البنا (مجود)",
        label: "محمود علي البنا — مجود",
        style_badge: "آيات دقيقة • مجود",
        supports_exact_ayat: true,
        source: ReciterSource::Mp3QuranTimed {
            read_id: 122,
            server_base: "https://cdn.mp3quran.net/audio/mahmoud-banna/r2/",
        },
    },
    ReciterPreset {
        id: "husary_qasr_surah",
        reciter_name: "محمود خليل الحصري (بقصر المنفصل)",
        label: "محمود خليل الحصري — بقصر المنفصل (سورة كاملة للتقليم)",
        style_badge: "سورة كاملة • الأرشيف",
        supports_exact_ayat: false,
        source: ReciterSource::ArchiveSurah {
            item_id: "hossary-hafs-qasr-monassil.sawtalqaheera",
        },
    },
];

pub(super) fn find_reciter_preset(id: &str) -> Option<&'static ReciterPreset> {
    let key = id.trim();
    RECITER_PRESETS.iter().find(|p| p.id == key)
}

pub(super) fn validate_youtube_url(raw: &str) -> ApiResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') || trimmed.chars().any(|c| c.is_control()) {
        return Err(AppError::bad_request("يرجى إدخال رابط يوتيوب صالح"));
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| AppError::bad_request("صيغة رابط يوتيوب غير صالحة"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::bad_request("يُسمح بروابط HTTP/HTTPS فقط"));
    }
    let host = parsed
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = matches!(
        host.as_str(),
        "youtube.com"
            | "www.youtube.com"
            | "m.youtube.com"
            | "music.youtube.com"
            | "youtu.be"
            | "www.youtu.be"
            | "youtube-nocookie.com"
    );
    if !allowed {
        return Err(AppError::bad_request(
            "الرابط يجب أن يكون من موقع يوتيوب (youtube.com أو youtu.be)",
        ));
    }
    Ok(parsed.to_string())
}

pub(super) fn extract_mp3quran_ayah_window_ms(timings: &[Value], ayah_start: u32, ayah_end: u32) -> ApiResult<(u64, u64)> {
    let start_ms = timings
        .iter()
        .find(|item| item.get("ayah").and_then(|v| v.as_u64()) == Some(ayah_start as u64))
        .and_then(|item| item.get("start_time").and_then(|v| v.as_u64()))
        .ok_or_else(|| {
            AppError::not_found(format!("لم يتم العثور على توقيت بداية الآية {ayah_start}"))
        })?;
    let end_ms = timings
        .iter()
        .find(|item| item.get("ayah").and_then(|v| v.as_u64()) == Some(ayah_end as u64))
        .and_then(|item| item.get("end_time").and_then(|v| v.as_u64()))
        .ok_or_else(|| {
            AppError::not_found(format!("لم يتم العثور على توقيت نهاية الآية {ayah_end}"))
        })?;
    if end_ms <= start_ms {
        return Err(AppError::bad_request("نطاق التوقيت المستخرج للآيات غير صالح"));
    }
    Ok((start_ms, end_ms))
}

pub(super) fn match_archive_surah_mp3(files: &[Value], surah_number: u32) -> Option<String> {
    for f in files {
        let Some(name) = f.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        if !name.to_ascii_lowercase().ends_with(".mp3") || name.contains('/') {
            continue;
        }
        let digits: String = name.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() {
            continue;
        }
        if let Ok(parsed_num) = digits.parse::<u32>() {
            if parsed_num == surah_number {
                return Some(name.to_string());
            }
        }
    }
    None
}


pub(super) async fn get_ffmpeg_status(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target)?;
    let (ffmpeg, ytdlp) = tokio::task::spawn_blocking(|| {
        (find_ffmpeg_executable(), find_yt_dlp_executable())
    })
    .await
    .map_err(|e| AppError::internal(format!("Tool check failed: {e}")))?;

    Ok(Json(json!({
        "available": ffmpeg.is_some(),
        "path": ffmpeg.map(|p| p.to_string_lossy().to_string()),
        "ytDlpAvailable": ytdlp.is_some(),
        "ytDlpPath": ytdlp.map(|p| p.to_string_lossy().to_string()),
        "audioDir": audio_dir.to_string_lossy().to_string(),
        "defaultBitrateKbps": 24
    })))
}

pub(super) async fn get_reciter_presets() -> Json<Value> {
    let items: Vec<Value> = RECITER_PRESETS
        .iter()
        .map(|p| {
            json!({
                "id": p.id,
                "reciterName": p.reciter_name,
                "label": p.label,
                "styleBadge": p.style_badge,
                "supportsExactAyat": p.supports_exact_ayat,
            })
        })
        .collect();
    Json(json!({ "reciters": items }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DownloadAyahRangeRequest {
    reciter_id: String,
    surah_number: u32,
    ayah_start: u32,
    ayah_end: u32,
    bitrate_kbps: Option<u32>,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
}

pub(super) async fn download_ayah_range(
    State(state): State<AppState>,
    Json(req): Json<DownloadAyahRangeRequest>,
) -> ApiResult<Json<Value>> {
    let preset = find_reciter_preset(&req.reciter_id)
        .ok_or_else(|| AppError::bad_request("القارئ المحدد غير معروف"))?;

    if !(1..=114).contains(&req.surah_number) {
        return Err(AppError::bad_request("رقم السورة غير صالح"));
    }
    if req.ayah_start == 0 || req.ayah_end < req.ayah_start {
        return Err(AppError::bad_request("نطاق الآيات غير صالح"));
    }

    let Some(ffmpeg_bin) = tokio::task::spawn_blocking(find_ffmpeg_executable)
        .await
        .map_err(|e| AppError::internal(format!("FFmpeg probe error: {e}")))?
    else {
        return Err(AppError::bad_request(
            "أداة FFmpeg غير موجودة على النظام لضغط الصوت إلى Opus",
        ));
    };

    let target_vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target_vault)?;
    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let out_name = format!(
        "{}_s{:03}_{:03}-{:03}_{bitrate}k_{ts_ms}.opus",
        sanitize_clip_slug(preset.id),
        req.surah_number,
        req.ayah_start,
        req.ayah_end
    );
    let out_path = audio_dir.join(&out_name);
    let client = HttpClient::new(
        "AlJami-Tilawa/1.0",
        true,
        Duration::from_secs(12),
        Duration::from_secs(60),
    );

    match preset.source {
        ReciterSource::EveryAyah { folder } => {
            let count = req.ayah_end - req.ayah_start + 1;
            if count > 45 {
                return Err(AppError::bad_request(
                    "الحد الأقصى للتنزيل دفعة واحدة هو 45 آية — قسّم المقطع إلى دفعتين أو أكثر",
                ));
            }
            let tmp_dir = std::env::temp_dir().join(format!("aljami_ea_{ts_ms}"));
            fs::create_dir_all(&tmp_dir)?;
            let _guard = TempDirGuard(tmp_dir.clone());

            let sem = Arc::new(Semaphore::new(4));
            let mut set = JoinSet::new();
            for ayah in req.ayah_start..=req.ayah_end {
                let c = client.clone();
                let s_permit = sem.clone();
                let url = format!(
                    "https://everyayah.com/data/{folder}/{:03}{:03}.mp3",
                    req.surah_number, ayah
                );
                let file_dst = tmp_dir.join(format!("{ayah:04}.mp3"));
                set.spawn(async move {
                    let _permit = s_permit
                        .acquire_owned()
                        .await
                        .map_err(|_| AppError::internal("Downloader cancelled"))?;
                    let resp = c
                        .get(&url)
                        .timeout(Duration::from_secs(30))
                        .send()
                        .await
                        .map_err(|e| AppError::internal(format!("تعذر تحميل الآية {ayah}: {e}")))?;
                    if !resp.is_success() {
                        return Err(AppError::bad_request(format!(
                            "تعذر جلب الآية {ayah} من الخادم (HTTP {})",
                            resp.status()
                        )));
                    }
                    let bytes = resp.bytes();
                    if bytes.len() < 256 {
                        return Err(AppError::internal(format!(
                            "ملف الآية {ayah} المحمّل غير مكتمل أو فارغ"
                        )));
                    }
                    fs::write(&file_dst, &bytes)?;
                    Ok::<u32, AppError>(ayah)
                });
            }

            while let Some(joined) = set.join_next().await {
                match joined {
                    Ok(Ok(_)) => {}
                    Ok(Err(e)) => return Err(e),
                    Err(e) => return Err(AppError::internal(format!("Download task error: {e}"))),
                }
            }

            let mut concat_lines = Vec::with_capacity(count as usize);
            for ayah in req.ayah_start..=req.ayah_end {
                let p = tmp_dir.join(format!("{ayah:04}.mp3"));
                let norm = p.to_string_lossy().replace('\\', "/").replace('\'', "'\\''");
                concat_lines.push(format!("file '{norm}'"));
            }
            let concat_path = tmp_dir.join("concat.txt");
            fs::write(&concat_path, concat_lines.join("\n"))?;

            let concat_str = concat_path.to_string_lossy().to_string();
            let out_clone = out_path.clone();
            let ff_clone = ffmpeg_bin.clone();
            tokio::task::spawn_blocking(move || {
                encode_opus_from_input(&ff_clone, &concat_str, &out_clone, bitrate, None, None, true)
            })
            .await
            .map_err(|e| AppError::internal(format!("Encode task failed: {e}")))??;
        }
        ReciterSource::Mp3QuranTimed {
            read_id,
            server_base,
        } => {
            let timing_url = format!(
                "https://www.mp3quran.net/api/v3/ayat_timing?surah={}&read={read_id}",
                req.surah_number
            );
            let resp = client
                .get(&timing_url)
                .timeout(Duration::from_secs(20))
                .send()
                .await
                .map_err(|e| AppError::internal(format!("تعذر جلب توقيت الآيات: {e}")))?;
            if !resp.is_success() {
                return Err(AppError::internal(format!(
                    "تعذر جلب توقيت الآيات من MP3Quran (HTTP {})",
                    resp.status()
                )));
            }
            let timings: Vec<Value> = resp
                .json()
                .map_err(|e| AppError::internal(format!("صيغة توقيت الآيات غير صالحة: {e}")))?;
            let (start_ms, end_ms) =
                extract_mp3quran_ayah_window_ms(&timings, req.ayah_start, req.ayah_end)?;

            let audio_url = format!("{server_base}{:03}.mp3", req.surah_number);
            let start_sec = Some(start_ms as f64 / 1000.0);
            let end_sec = Some(end_ms as f64 / 1000.0);
            let out_clone = out_path.clone();
            let ff_clone = ffmpeg_bin.clone();
            tokio::task::spawn_blocking(move || {
                encode_opus_from_input(
                    &ff_clone,
                    &audio_url,
                    &out_clone,
                    bitrate,
                    start_sec,
                    end_sec,
                    false,
                )
            })
            .await
            .map_err(|e| AppError::internal(format!("Encode task failed: {e}")))??;
        }
        ReciterSource::ArchiveSurah { item_id } => {
            let meta_url = format!("https://archive.org/metadata/{item_id}");
            let resp = client
                .get(&meta_url)
                .timeout(Duration::from_secs(20))
                .send()
                .await
                .map_err(|e| AppError::internal(format!("تعذر الاتصال بـ Archive.org: {e}")))?;
            if !resp.is_success() {
                return Err(AppError::internal(format!(
                    "تعذر قراءة بيانات السورة من Archive.org (HTTP {})",
                    resp.status()
                )));
            }
            let meta: Value = resp
                .json()
                .map_err(|e| AppError::internal(format!("بيانات Archive.org غير صالحة: {e}")))?;
            let files = meta
                .get("files")
                .and_then(|v| v.as_array())
                .ok_or_else(|| AppError::not_found("قائمة ملفات السور غير متاحة"))?;
            let mp3_name = match_archive_surah_mp3(files, req.surah_number).ok_or_else(|| {
                AppError::not_found(format!(
                    "لم يُعثر على ملف السورة رقم {} في أرشيف القارئ",
                    req.surah_number
                ))
            })?;
            let encoded_file = utf8_percent_encode(&mp3_name, ARCHIVE_PATH_ENCODE_SET).to_string();
            let audio_url = format!("https://archive.org/download/{item_id}/{encoded_file}");

            let out_clone = out_path.clone();
            let ff_clone = ffmpeg_bin.clone();
            let t_start = req.trim_start_sec;
            let t_end = req.trim_end_sec;
            tokio::task::spawn_blocking(move || {
                encode_opus_from_input(&ff_clone, &audio_url, &out_clone, bitrate, t_start, t_end, false)
            })
            .await
            .map_err(|e| AppError::internal(format!("Encode task failed: {e}")))??;
        }
    }

    let compressed_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    let out_clone = out_path.clone();
    let ff_clone = ffmpeg_bin.clone();
    let duration_sec = tokio::task::spawn_blocking(move || probe_audio_duration_sec(&ff_clone, &out_clone))
        .await
        .ok()
        .flatten();

    Ok(Json(json!({
        "success": true,
        "file": {
            "path": out_path.to_string_lossy().to_string(),
            "name": out_name,
            "extension": "opus",
            "size": compressed_size,
        },
        "reciter": preset.reciter_name,
        "supportsExactAyat": preset.supports_exact_ayat,
        "bitrateKbps": bitrate,
        "compressedSize": compressed_size,
        "durationSec": duration_sec,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DownloadYoutubeRequest {
    url: String,
    surah_number: u32,
    ayah_start: u32,
    ayah_end: u32,
    bitrate_kbps: Option<u32>,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
}

pub(super) async fn download_youtube_audio(
    State(state): State<AppState>,
    Json(req): Json<DownloadYoutubeRequest>,
) -> ApiResult<Json<Value>> {
    if !(1..=114).contains(&req.surah_number) {
        return Err(AppError::bad_request("رقم السورة غير صالح"));
    }
    if req.ayah_start == 0 || req.ayah_end < req.ayah_start {
        return Err(AppError::bad_request("نطاق الآيات غير صالح"));
    }
    let clean_url = validate_youtube_url(&req.url)?;

    let (ffmpeg_opt, ytdlp_opt) = tokio::task::spawn_blocking(|| {
        (find_ffmpeg_executable(), find_yt_dlp_executable())
    })
    .await
    .map_err(|e| AppError::internal(format!("Tool probe error: {e}")))?;

    let ffmpeg_bin = ffmpeg_opt.ok_or_else(|| {
        AppError::bad_request("أداة FFmpeg غير موجودة على النظام لضغط الصوت إلى Opus")
    })?;
    let ytdlp_bin = ytdlp_opt.ok_or_else(|| {
        AppError::bad_request("أداة yt-dlp غير موجودة على النظام لتنزيل صوت يوتيوب")
    })?;

    let target_vault = ensure_vault_subdirs(&state.get_vault_path())?;
    let audio_dir = ensure_tilawa_audio_dir(&target_vault)?;
    let bitrate = clamp_opus_bitrate(req.bitrate_kbps);
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let tmp_dir = std::env::temp_dir().join(format!("aljami_yt_{ts_ms}"));
    fs::create_dir_all(&tmp_dir)?;
    let _guard = TempDirGuard(tmp_dir.clone());

    let out_tmpl = tmp_dir.join("yt_%(id)s.%(ext)s").to_string_lossy().to_string();
    let ffmpeg_dir_opt = ffmpeg_bin
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.to_path_buf());

    let dl_result = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&ytdlp_bin);
        cmd.args([
            "--no-playlist",
            "--no-warnings",
            "--no-simulate",
            "--encoding",
            "utf-8",
            "--print",
            "title",
            "--print",
            "after_move:filepath",
            "-f",
            "bestaudio/best",
            "-o",
            &out_tmpl,
        ]);
        if let Some(ref fdir) = ffmpeg_dir_opt {
            cmd.arg("--ffmpeg-location").arg(fdir);
        }
        cmd.arg("--").arg(&clean_url);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW_TILAWA);
        cmd.output()
    })
    .await
    .map_err(|e| AppError::internal(format!("YouTube task failed: {e}")))?
    .map_err(|e| AppError::internal(format!("تعذر تشغيل yt-dlp: {e}")))?;

    if !dl_result.status.success() {
        let stderr = String::from_utf8_lossy(&dl_result.stderr);
        let tail: String = stderr
            .chars()
            .rev()
            .take(320)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        return Err(AppError::internal(format!("تعذر تنزيل الصوت من يوتيوب: {tail}")));
    }

    let stdout_str = String::from_utf8_lossy(&dl_result.stdout);
    let mut lines: Vec<&str> = stdout_str
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();
    let downloaded_path = lines
        .pop()
        .map(PathBuf::from)
        .filter(|p| p.exists() && p.is_file())
        .or_else(|| {
            fs::read_dir(&tmp_dir)
                .ok()?
                .flatten()
                .map(|e| e.path())
                .find(|p| p.is_file())
        })
        .ok_or_else(|| AppError::internal("لم يُعثر على الملف الصوتي بعد التحميل"))?;
    let video_title = lines.join(" - ");

    let out_name = format!(
        "yt_s{:03}_{:03}-{:03}_{bitrate}k_{ts_ms}.opus",
        req.surah_number, req.ayah_start, req.ayah_end
    );
    let out_path = audio_dir.join(&out_name);
    let dl_str = downloaded_path.to_string_lossy().to_string();
    let out_clone = out_path.clone();
    let ff_clone = ffmpeg_bin.clone();
    let t_start = req.trim_start_sec;
    let t_end = req.trim_end_sec;

    tokio::task::spawn_blocking(move || {
        encode_opus_from_input(&ff_clone, &dl_str, &out_clone, bitrate, t_start, t_end, false)
    })
    .await
    .map_err(|e| AppError::internal(format!("Opus encode failed: {e}")))??;

    let compressed_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    let out_clone2 = out_path.clone();
    let ff_clone2 = ffmpeg_bin.clone();
    let duration_sec = tokio::task::spawn_blocking(move || probe_audio_duration_sec(&ff_clone2, &out_clone2))
        .await
        .ok()
        .flatten();

    Ok(Json(json!({
        "success": true,
        "file": {
            "path": out_path.to_string_lossy().to_string(),
            "name": out_name,
            "extension": "opus",
            "size": compressed_size,
        },
        "videoTitle": video_title,
        "bitrateKbps": bitrate,
        "compressedSize": compressed_size,
        "durationSec": duration_sec,
        "appliedTrim": t_start.is_some() || t_end.is_some(),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CompressClipRequest {
    source_path: String,
    bitrate_kbps: Option<u32>,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
    clip_id: Option<String>,
}

pub(super) async fn compress_clip_to_opus(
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
pub(super) struct StitchInputSegment {
    pub(super) file_path: String,
    pub(super) trim_start_sec: Option<f64>,
    pub(super) trim_end_sec: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StitchOpusRequest {
    name: Option<String>,
    bitrate_kbps: Option<u32>,
    segments: Vec<StitchInputSegment>,
}

pub(super) async fn stitch_clips_to_opus(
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

