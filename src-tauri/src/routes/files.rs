use crate::db::connection::{get_kv_in_db, set_kv_in_db};
use crate::error::{ApiResult, AppError};
use crate::media::{
    get_file_extension, get_media_mime_type, parse_byte_range, stream_file_range_body,
    ByteRangeResult,
};
use crate::state::{system_time_iso, AppState};
use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use flate2::read::ZlibDecoder;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW_FILES: u32 = 0x0800_0000;

const SEARCH_ROOTS_KV_KEY: &str = "external_file_search_roots";
const MAX_REMEMBERED_ROOTS: usize = 25;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/files/browse", post(browse_external_files))
        .route("/api/files/inspect", post(inspect_external_file))
        .route("/api/files/resolve-dropped", post(resolve_dropped_file))
        .route("/api/files/open", post(open_external_file))
        .route("/api/files/open-url", post(open_external_url))
        .route("/api/files/reveal", post(reveal_external_file))
        .route("/api/files/library", get(list_workbench_file_library))
        .route("/api/files/library/standalone", post(add_standalone_library_files))
        .route(
            "/api/files/library/standalone/remove",
            post(remove_standalone_library_file),
        )
        .route(
            "/api/files/stream",
            get(stream_external_file).head(stream_external_file),
        )
}

fn clean_input_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return None;
    }
    Some(PathBuf::from(trimmed))
}

fn file_stream_mime_type(filename: &str) -> String {
    let ext = get_file_extension(filename);
    match ext.as_str() {
        "pdf" => "application/pdf".to_string(),
        "txt" | "log" | "csv" => "text/plain; charset=utf-8".to_string(),
        "md" => "text/markdown; charset=utf-8".to_string(),
        "json" => "application/json; charset=utf-8".to_string(),
        "html" | "htm" => "text/html; charset=utf-8".to_string(),
        "xml" => "application/xml; charset=utf-8".to_string(),
        _ => get_media_mime_type(filename, Some("application/octet-stream")),
    }
}

/// Scans ASCII / Latin1 PDF header + trailer slices quickly for `/Type /Pages ... /Count N`.
fn floor_char_boundary_idx(s: &str, max_idx: usize) -> usize {
    let mut end = max_idx.min(s.len());
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    end
}

pub fn extract_pdf_page_count_from_bytes(bytes: &[u8]) -> Option<u32> {
    if bytes.len() < 16 {
        return None;
    }
    let text = String::from_utf8_lossy(bytes);
    let mut best_count: Option<u32> = None;

    // Look for "/Pages" objects containing "/Count <number>"
    let mut search_idx = 0usize;
    while let Some(rel) = text[search_idx..].find("/Pages") {
        let abs = search_idx + rel;
        let next_byte = text.as_bytes().get(abs + 6).copied().unwrap_or(b' ');
        // Ensure token boundary (/Pages not /PagesSomething)
        if !next_byte.is_ascii_alphanumeric() {
            let win_end = floor_char_boundary_idx(&text, abs + 420);
            let slice = &text[abs..win_end];
            if let Some(count_rel) = slice.find("/Count") {
                let after = slice[count_rel + 6..].trim_start();
                let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Ok(n) = digits.parse::<u32>() {
                    if n > 0 && n < 500_000 {
                        best_count = Some(best_count.map_or(n, |cur| cur.max(n)));
                    }
                }
            }
        }
        search_idx = abs + 6;
    }

    if best_count.is_some() {
        return best_count;
    }

    // Check FlateDecode-compressed object streams (/ObjStm) for /Type /Pages ... /Count N
    let mut scan_from = 0usize;
    let mut streams_checked = 0usize;
    while streams_checked < 48 {
        let Some(rel) = find_subslice(&bytes[scan_from..], b"stream") else {
            break;
        };
        let s_idx = scan_from + rel;
        let mut data_start = s_idx + 6;
        if bytes.get(data_start) == Some(&b'\r') {
            data_start += 1;
        }
        if bytes.get(data_start) == Some(&b'\n') {
            data_start += 1;
        } else {
            scan_from = s_idx + 6;
            continue;
        }
        let Some(end_rel) = find_subslice(&bytes[data_start..], b"endstream") else {
            break;
        };
        let stream_slice = &bytes[data_start..data_start + end_rel];
        scan_from = data_start + end_rel + 9;
        streams_checked += 1;

        if stream_slice.len() > 512 * 1024 || stream_slice.len() < 4 {
            continue;
        }
        // Only try zlib decode if nearby dictionary header looks compressed (0x78 zlib header)
        if stream_slice[0] != 0x78 {
            continue;
        }
        let mut decoder = ZlibDecoder::new(stream_slice);
        let mut inflated = Vec::new();
        if decoder.take(512 * 1024).read_to_end(&mut inflated).is_ok() && !inflated.is_empty() {
            let inf_txt = String::from_utf8_lossy(&inflated);
            let mut sub_idx = 0usize;
            while let Some(pr) = inf_txt[sub_idx..].find("/Pages") {
                let p_abs = sub_idx + pr;
                let nb = inf_txt.as_bytes().get(p_abs + 6).copied().unwrap_or(b' ');
                if !nb.is_ascii_alphanumeric() {
                    let w_end = floor_char_boundary_idx(&inf_txt, p_abs + 420);
                    let slice = &inf_txt[p_abs..w_end];
                    if let Some(cr) = slice.find("/Count") {
                        let after = slice[cr + 6..].trim_start();
                        let digits: String =
                            after.chars().take_while(|c| c.is_ascii_digit()).collect();
                        if let Ok(n) = digits.parse::<u32>() {
                            if n > 0 && n < 500_000 {
                                best_count = Some(best_count.map_or(n, |cur| cur.max(n)));
                            }
                        }
                    }
                }
                sub_idx = p_abs + 6;
            }
            if best_count.is_some() {
                return best_count;
            }
        }
    }

    // Fallback: count leaf "/Type /Page" tokens if small linear uncompressed PDF
    let mut leaf_pages: u32 = 0;
    let mut idx = 0usize;
    while let Some(rel) = text[idx..].find("/Type") {
        let abs = idx + rel;
        let rest = text[abs + 5..].trim_start();
        if let Some(after_page) = rest.strip_prefix("/Page") {
            let next_ch = after_page.chars().next().unwrap_or(' ');
            if !next_ch.is_ascii_alphabetic() {
                leaf_pages = leaf_pages.saturating_add(1);
            }
        }
        idx = abs + 5;
    }

    if leaf_pages > 0 {
        Some(leaf_pages)
    } else {
        None
    }
}

pub fn extract_pdf_quick_page_count(path: &Path) -> Option<u32> {
    let mut f = fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len == 0 {
        return None;
    }

    const CHUNK: usize = 160 * 1024;
    if len <= (CHUNK as u64) * 2 {
        let mut buf = Vec::with_capacity(len as usize);
        if f.read_to_end(&mut buf).is_ok() {
            return extract_pdf_page_count_from_bytes(&buf);
        }
        return None;
    }

    let mut head = vec![0u8; CHUNK];
    let n1 = f.read(&mut head).ok()?;
    head.truncate(n1);
    if let Some(cnt) = extract_pdf_page_count_from_bytes(&head) {
        return Some(cnt);
    }

    let mut tail = vec![0u8; CHUNK];
    f.seek(SeekFrom::End(-(CHUNK as i64))).ok()?;
    let n2 = f.read(&mut tail).ok()?;
    tail.truncate(n2);
    extract_pdf_page_count_from_bytes(&tail)
}

fn build_file_info_json(path: &Path) -> Value {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    let ext = get_file_extension(&name);
    let is_pdf = ext == "pdf";
    let parent_dir = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let exists = path.exists() && path.is_file();
    let meta = if exists { fs::metadata(path).ok() } else { None };
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified_at = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .map(system_time_iso)
        .unwrap_or_default();
    let pdf_page_count = if exists && is_pdf {
        extract_pdf_quick_page_count(path)
    } else {
        None
    };

    json!({
        "exists": exists,
        "isFile": exists,
        "path": path.to_string_lossy().to_string(),
        "name": name,
        "extension": ext,
        "parentDir": parent_dir,
        "size": size,
        "modifiedAt": modified_at,
        "isPdf": is_pdf,
        "pdfPageCount": pdf_page_count,
    })
}

fn remember_search_root(state: &AppState, dir: &Path) {
    if !dir.is_dir() {
        return;
    }
    let dir_str = dir.to_string_lossy().to_string();
    if dir_str.trim().is_empty() {
        return;
    }
    let vault = state.get_vault_path();
    let _ = state.with_db(&vault, |db| {
        let mut roots: Vec<String> = match get_kv_in_db(db, SEARCH_ROOTS_KV_KEY)? {
            Some(Value::Array(arr)) => arr
                .into_iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect(),
            _ => Vec::new(),
        };
        roots.retain(|r| !r.eq_ignore_ascii_case(&dir_str));
        roots.insert(0, dir_str);
        roots.truncate(MAX_REMEMBERED_ROOTS);
        set_kv_in_db(db, SEARCH_ROOTS_KV_KEY, &json!(roots))?;
        Ok(())
    });
}

fn load_remembered_search_roots(state: &AppState) -> Vec<PathBuf> {
    let vault = state.get_vault_path();
    state
        .with_db(&vault, |db| {
            let list = match get_kv_in_db(db, SEARCH_ROOTS_KV_KEY)? {
                Some(Value::Array(arr)) => arr
                    .into_iter()
                    .filter_map(|v| v.as_str().map(PathBuf::from))
                    .collect(),
                _ => Vec::new(),
            };
            Ok(list)
        })
        .unwrap_or_default()
}

fn should_skip_search_dir(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "node_modules"
            | ".git"
            | "target"
            | "windows"
            | "program files"
            | "program files (x86)"
            | "appdata"
            | "$recycle.bin"
            | "system volume information"
            | "programdata"
            | ".cargo"
            | ".rustup"
    )
}

fn build_candidate_roots(state: &AppState) -> Vec<(PathBuf, u8)> {
    let mut out: Vec<(PathBuf, u8)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    let mut push_root = |p: PathBuf, max_depth: u8| {
        if !p.is_dir() {
            return;
        }
        let key = p.to_string_lossy().to_ascii_lowercase();
        if seen.insert(key) {
            out.push((p, max_depth));
        }
    };

    // 1. User's previously linked directories (highest priority & ultra-fast)
    for r in load_remembered_search_roots(state) {
        push_root(r, 3);
    }

    // 2. Active vault
    push_root(state.get_vault_path(), 4);

    // 3. Common user folders & OneDrive mirrors
    if let Some(p) = dirs::desktop_dir() {
        push_root(p, 5);
    }
    if let Some(p) = dirs::download_dir() {
        push_root(p, 5);
    }
    if let Some(p) = dirs::document_dir() {
        push_root(p, 5);
    }
    if let Some(home) = dirs::home_dir() {
        let od = home.join("OneDrive");
        push_root(od.join("Desktop"), 5);
        push_root(od.join("Documents"), 5);
        push_root(od.join("سطح المكتب"), 5);
        push_root(od, 4);
    }
    if let Some(p) = dirs::picture_dir() {
        push_root(p, 4);
    }
    if let Some(p) = dirs::audio_dir() {
        push_root(p, 4);
    }
    if let Some(p) = dirs::video_dir() {
        push_root(p, 4);
    }
    if let Some(home) = dirs::home_dir() {
        push_root(home, 2);
    }

    // 4. Secondary fixed drives (e.g. D:\, E:\, F:\) up to 3 levels deep
    #[cfg(windows)]
    {
        for letter in b'D'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", letter as char));
            if root.is_dir() {
                push_root(root, 3);
            }
        }
    }

    out
}

fn find_matching_file_in_roots(
    roots: Vec<(PathBuf, u8)>,
    target_name: &str,
    target_size: u64,
    last_modified_ms: Option<i64>,
    budget: Duration,
) -> Option<PathBuf> {
    let target_lower = target_name.trim().to_lowercase();
    if target_lower.is_empty() {
        return None;
    }

    let started = Instant::now();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    let mut matches: Vec<(PathBuf, u64)> = Vec::new();

    for (root, max_depth) in roots {
        if started.elapsed() >= budget {
            break;
        }
        let mut queue: VecDeque<(PathBuf, u8)> = VecDeque::new();
        queue.push_back((root, 0));

        while let Some((dir, depth)) = queue.pop_front() {
            if started.elapsed() >= budget {
                break;
            }
            let dir_key = dir.to_string_lossy().to_ascii_lowercase();
            if !visited_dirs.insert(dir_key) {
                continue;
            }

            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for ent in entries.flatten() {
                if started.elapsed() >= budget {
                    break;
                }
                let fname = ent.file_name().to_string_lossy().to_string();
                let Ok(ft) = ent.file_type() else {
                    continue;
                };
                if ft.is_dir() {
                    if depth < max_depth && !should_skip_search_dir(&fname) {
                        queue.push_back((ent.path(), depth + 1));
                    }
                    continue;
                }
                if !ft.is_file() {
                    continue;
                }
                if fname.to_lowercase() != target_lower {
                    continue;
                }
                let Ok(meta) = ent.metadata() else {
                    continue;
                };
                if meta.len() != target_size {
                    continue;
                }
                let diff_ms = match (last_modified_ms, meta.modified().ok()) {
                    (Some(expected), Some(actual)) => {
                        let actual_ms = actual
                            .duration_since(SystemTime::UNIX_EPOCH)
                            .map(|d| d.as_millis() as i64)
                            .unwrap_or(0);
                        actual_ms.abs_diff(expected)
                    }
                    _ => u64::MAX / 2,
                };
                matches.push((ent.path(), diff_ms));
                if diff_ms <= 2_500 {
                    return Some(ent.path());
                }
            }
        }
    }

    matches.sort_by_key(|(_, diff)| *diff);
    matches.into_iter().next().map(|(p, _)| p)
}

async fn browse_external_files(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    #[cfg(target_os = "windows")]
    {
        let title = body
            .get("title")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("اختيار ملف أو كتاب للربط المباشر (دون نسخ)")
            .replace('\'', "''");
        let multiple = body
            .get("multiple")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let filter_preset = body
            .get("filterPreset")
            .and_then(|v| v.as_str())
            .unwrap_or("all");

        let filter_str = match filter_preset {
            "pdf" => "PDF Documents (*.pdf)|*.pdf|All Files (*.*)|*.*",
            "docs" => "Documents (*.pdf;*.doc;*.docx;*.txt;*.md;*.epub;*.pptx;*.xlsx)|*.pdf;*.doc;*.docx;*.txt;*.md;*.epub;*.pptx;*.xlsx|All Files (*.*)|*.*",
            "media" => "Audio & Video (*.mp3;*.m4a;*.wav;*.ogg;*.flac;*.aac;*.opus;*.mp4;*.webm;*.mkv;*.mov)|*.mp3;*.m4a;*.wav;*.ogg;*.flac;*.aac;*.opus;*.mp4;*.webm;*.mkv;*.mov|Audio Only (*.mp3;*.m4a;*.wav;*.ogg;*.flac;*.aac;*.opus)|*.mp3;*.m4a;*.wav;*.ogg;*.flac;*.aac;*.opus|Video Only (*.mp4;*.webm;*.mkv;*.mov)|*.mp4;*.webm;*.mkv;*.mov|All Files (*.*)|*.*",
            _ => "All Files (*.*)|*.*|PDF Documents (*.pdf)|*.pdf|Documents (*.docx;*.doc;*.txt;*.md;*.epub)|*.docx;*.doc;*.txt;*.md;*.epub|Media & Images (*.mp3;*.mp4;*.png;*.jpg)|*.mp3;*.mp4;*.png;*.jpg",
        };

        let multi_flag = if multiple { "$true" } else { "$false" };
        let hint_name = body
            .get("initialFileName")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().replace('\'', "''"))
            .unwrap_or_default();

        let ps_script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '{title}'
$dlg.Filter = '{filter_str}'
$dlg.Multiselect = {multi_flag}
$dlg.CheckFileExists = $true
if ('{hint_name}' -ne '') {{ $dlg.FileName = '{hint_name}' }}
try {{
    if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {{
        foreach ($f in $dlg.FileNames) {{
            Write-Output $f
        }}
    }}
}} finally {{
    $owner.Dispose()
}}
"#
        );

        let output = tokio::task::spawn_blocking(move || {
            std::process::Command::new("powershell")
                .args(["-NoProfile", "-Sta", "-Command", &ps_script])
                .creation_flags(CREATE_NO_WINDOW_FILES)
                .output()
        })
        .await
        .map_err(|e| AppError::internal(format!("Browse dialog task failed: {e}")))?
        .map_err(|e| AppError::internal(format!("تعذر فتح نافذة اختيار الملف: {e}")))?;

        let raw_stdout = String::from_utf8_lossy(&output.stdout);
        let paths: Vec<PathBuf> = raw_stdout
            .lines()
            .filter_map(clean_input_path)
            .filter(|p| p.exists() && p.is_file())
            .collect();

        if paths.is_empty() {
            return Ok(Json(json!({ "cancelled": true, "files": [] })));
        }

        let mut file_infos = Vec::with_capacity(paths.len());
        for p in &paths {
            if let Some(parent) = p.parent() {
                remember_search_root(&state, parent);
            }
            file_infos.push(build_file_info_json(p));
        }

        Ok(Json(json!({
            "cancelled": false,
            "files": file_infos,
        })))
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&state, &body);
        Err(AppError::bad_request("يرجى لصق مسار الملف يدوياً على هذا النظام"))
    }
}

async fn inspect_external_file(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let raw = body.get("path").and_then(|v| v.as_str()).unwrap_or("");
    let Some(candidate) = clean_input_path(raw) else {
        return Err(AppError::bad_request("مسار الملف مطلوب"));
    };
    let info = tokio::task::spawn_blocking(move || build_file_info_json(&candidate))
        .await
        .map_err(|e| AppError::internal(format!("Inspect failed: {e}")))?;
    Ok(Json(json!({ "success": true, "file": info })))
}

async fn resolve_dropped_file(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let file_name = body
        .get("fileName")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let file_size = body.get("fileSize").and_then(|v| v.as_u64()).unwrap_or(0);
    let last_modified_ms = body.get("lastModifiedMs").and_then(|v| v.as_i64());

    if file_name.is_empty() {
        return Err(AppError::bad_request("اسم الملف مطلوب"));
    }

    let roots = build_candidate_roots(&state);
    let state_clone = state.clone();
    let matched = tokio::task::spawn_blocking(move || {
        find_matching_file_in_roots(
            roots,
            &file_name,
            file_size,
            last_modified_ms,
            Duration::from_millis(750),
        )
    })
    .await
    .map_err(|e| AppError::internal(format!("Drop resolve failed: {e}")))?;

    match matched {
        Some(path) => {
            if let Some(parent) = path.parent() {
                remember_search_root(&state_clone, parent);
            }
            let info = build_file_info_json(&path);
            Ok(Json(json!({ "resolved": true, "file": info })))
        }
        None => Ok(Json(json!({ "resolved": false }))),
    }
}

async fn open_external_file(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let raw = body.get("path").and_then(|v| v.as_str()).unwrap_or("");
    let Some(candidate) = clean_input_path(raw) else {
        return Err(AppError::bad_request("مسار الملف مطلوب"));
    };
    if !candidate.exists() || !candidate.is_file() {
        return Err(AppError::not_found(
            "الملف غير موجود في المسار المحدد (ربما نُقل أو أُعيدت تسميته)",
        ));
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&candidate)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح الملف: {e}")))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&candidate)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح الملف: {e}")))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&candidate)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح الملف: {e}")))?;
    }

    Ok(Json(json!({
        "success": true,
        "path": candidate.to_string_lossy().to_string(),
    })))
}

fn validate_external_web_url(raw: &str) -> ApiResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 || trimmed.chars().any(|c| c.is_control()) {
        return Err(AppError::bad_request("الرابط غير صالح"));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| AppError::bad_request("صيغة الرابط غير صالحة"))?;
    let scheme = parsed.scheme().to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(AppError::bad_request("يُسمح بفتح روابط http و https فقط"));
    }
    Ok(parsed.to_string())
}

async fn open_external_url(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let raw = body.get("url").and_then(|v| v.as_str()).unwrap_or("");
    let clean_url = validate_external_web_url(raw)?;

    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("rundll32.exe");
        cmd.args(["url.dll,FileProtocolHandler", &clean_url])
            .creation_flags(CREATE_NO_WINDOW_FILES);
        cmd.spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح الرابط في المتصفح: {e}")))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&clean_url)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح الرابط في المتصفح: {e}")))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&clean_url)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح الرابط في المتصفح: {e}")))?;
    }

    Ok(Json(json!({ "success": true, "url": clean_url })))
}

async fn reveal_external_file(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let raw = body.get("path").and_then(|v| v.as_str()).unwrap_or("");
    let Some(candidate) = clean_input_path(raw) else {
        return Err(AppError::bad_request("مسار الملف مطلوب"));
    };
    if !candidate.exists() {
        if let Some(parent) = candidate.parent().filter(|p| p.is_dir()) {
            #[cfg(target_os = "windows")]
            {
                std::process::Command::new("explorer.exe")
                    .arg(parent)
                    .spawn()
                    .map_err(|e| AppError::internal(format!("تعذر فتح المجلد: {e}")))?;
                return Ok(Json(json!({ "success": true, "revealedParent": true })));
            }
        }
        return Err(AppError::not_found("المسار غير موجود على الجهاز"));
    }

    #[cfg(target_os = "windows")]
    {
        let clean_str = candidate.to_string_lossy().replace('"', "");
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{clean_str}\""))
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح مستكشف الملفات: {e}")))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &candidate.to_string_lossy()])
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر إظهار الملف: {e}")))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(parent) = candidate.parent() {
            std::process::Command::new("xdg-open")
                .arg(parent)
                .spawn()
                .map_err(|e| AppError::internal(format!("تعذر فتح المجلد: {e}")))?;
        }
    }

    Ok(Json(json!({ "success": true })))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

const STANDALONE_LIBRARY_KV_KEY: &str = "workbench_standalone_files";

fn is_picture_or_video_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "svg"
            | "bmp"
            | "ico"
            | "mp4"
            | "webm"
            | "mov"
            | "m4v"
            | "ogv"
            | "mkv"
            | "avi"
    )
}

fn collect_external_files_from_ast(
    node: &Value,
    out: &mut Vec<Value>,
) {
    let Some(obj) = node.as_object() else {
        if let Some(arr) = node.as_array() {
            for item in arr {
                collect_external_files_from_ast(item, out);
            }
        }
        return;
    };
    if obj.get("type").and_then(|v| v.as_str()) == Some("externalFile") {
        if let Some(attrs) = obj.get("attrs") {
            out.push(attrs.clone());
        }
    }
    if let Some(content) = obj.get("content").and_then(|v| v.as_array()) {
        for child in content {
            collect_external_files_from_ast(child, out);
        }
    }
}

async fn list_workbench_file_library(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let vault = state.get_vault_path();
    let (masail_nodes, standalone_items) = state.with_db(&vault, |db| {
        let mut collected: Vec<(String, String, Value)> = Vec::new();
        if let Ok(mut stmt) = db.prepare(
            "SELECT id, title, content_json FROM masail WHERE is_deleted = 0 AND is_archived = 0",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    crate::db::compression::decode_col(r, 2)?,
                ))
            }) {
                for (masala_id, masala_title, maybe_json) in rows.flatten() {
                    let Some(raw) = maybe_json else {
                        continue;
                    };
                    if !raw.contains("externalFile") {
                        continue;
                    }
                    let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
                        continue;
                    };
                    let mut nodes = Vec::new();
                    collect_external_files_from_ast(&parsed, &mut nodes);
                    for attrs in nodes {
                        collected.push((masala_id.clone(), masala_title.clone(), attrs));
                    }
                }
            }
        }

        let standalone: Vec<Value> = match get_kv_in_db(db, STANDALONE_LIBRARY_KV_KEY)? {
            Some(Value::Array(arr)) => arr,
            _ => Vec::new(),
        };
        Ok((collected, standalone))
    })?;

    let items = tokio::task::spawn_blocking(move || {
        let mut by_key: HashMap<String, Value> = HashMap::new();
        let mut order: Vec<String> = Vec::new();

        let mut merge_entry = |attrs: &Value, masala_ref: Option<(String, String)>, is_standalone: bool| {
            let file_path = attrs
                .get("filePath")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let file_name = attrs
                .get("fileName")
                .and_then(|v| v.as_str())
                .unwrap_or("ملف")
                .trim()
                .to_string();
            let ext_raw = attrs
                .get("extension")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let ext = if ext_raw.is_empty() {
                get_file_extension(if file_path.is_empty() { &file_name } else { &file_path })
            } else {
                ext_raw.to_ascii_lowercase()
            };
            if is_picture_or_video_ext(&ext) {
                return;
            }
            if file_path.is_empty() && file_name.is_empty() {
                return;
            }

            let key = if !file_path.is_empty() {
                file_path.to_ascii_lowercase()
            } else {
                format!("name::{}", file_name.to_ascii_lowercase())
            };

            let display_name = attrs
                .get("displayName")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| file_name.clone());
            let file_size = attrs.get("fileSize").and_then(|v| v.as_u64()).unwrap_or(0);
            let target_page = attrs.get("targetPage").and_then(|v| v.as_u64());
            let stored_pages = attrs.get("pdfPageCount").and_then(|v| v.as_u64());
            let note = attrs
                .get("note")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();

            let mut parsed_bookmarks: Vec<Value> = Vec::new();
            if let Some(bm_val) = attrs.get("bookmarks") {
                if let Some(arr) = bm_val.as_array() {
                    parsed_bookmarks = arr.clone();
                } else if let Some(s) = bm_val.as_str() {
                    if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(s) {
                        parsed_bookmarks = arr;
                    }
                }
            }

            if !by_key.contains_key(&key) {
                order.push(key.clone());
                let candidate = PathBuf::from(&file_path);
                let exists = !file_path.is_empty() && candidate.exists() && candidate.is_file();
                let disk_size = if exists {
                    fs::metadata(&candidate).map(|m| m.len()).unwrap_or(file_size)
                } else {
                    file_size
                };
                let pdf_pages = if exists && ext == "pdf" {
                    stored_pages.or_else(|| extract_pdf_quick_page_count(&candidate).map(|n| n as u64))
                } else {
                    stored_pages
                };

                by_key.insert(
                    key.clone(),
                    json!({
                        "id": key,
                        "filePath": file_path,
                        "fileName": file_name,
                        "displayName": display_name,
                        "extension": ext,
                        "fileSize": disk_size,
                        "exists": exists,
                        "isPdf": ext == "pdf",
                        "pdfPageCount": pdf_pages,
                        "targetPage": target_page,
                        "note": note,
                        "isStandalone": is_standalone,
                        "bookmarks": parsed_bookmarks,
                        "masail": if let Some((mid, mt)) = masala_ref {
                            vec![json!({ "id": mid, "title": mt, "targetPage": target_page })]
                        } else {
                            vec![]
                        },
                    }),
                );
            } else if let Some(existing) = by_key.get_mut(&key) {
                if let Some(obj) = existing.as_object_mut() {
                    if is_standalone {
                        obj.insert("isStandalone".into(), json!(true));
                    }
                    if let Some((mid, mt)) = masala_ref {
                        if let Some(Value::Array(arr)) = obj.get_mut("masail") {
                            if !arr.iter().any(|x| x.get("id").and_then(|v| v.as_str()) == Some(mid.as_str())) {
                                arr.push(json!({ "id": mid, "title": mt, "targetPage": target_page }));
                            }
                        }
                    }
                    if !parsed_bookmarks.is_empty() {
                        if let Some(Value::Array(arr)) = obj.get_mut("bookmarks") {
                            for bm in parsed_bookmarks {
                                arr.push(bm);
                            }
                        }
                    }
                }
            }
        };

        for (mid, mtitle, attrs) in masail_nodes {
            merge_entry(&attrs, Some((mid, mtitle)), false);
        }
        for sa in standalone_items {
            merge_entry(&sa, None, true);
        }

        order
            .into_iter()
            .filter_map(|k| by_key.remove(&k))
            .collect::<Vec<Value>>()
    })
    .await
    .map_err(|e| AppError::internal(format!("Library scan failed: {e}")))?;

    Ok(Json(json!({ "success": true, "files": items })))
}

async fn add_standalone_library_files(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let incoming = body
        .get("files")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if incoming.is_empty() {
        return Err(AppError::bad_request("لم يتم تحديد ملفات"));
    }

    let vault = state.get_vault_path();
    state.with_db(&vault, |db| {
        let mut current: Vec<Value> = match get_kv_in_db(db, STANDALONE_LIBRARY_KV_KEY)? {
            Some(Value::Array(arr)) => arr,
            _ => Vec::new(),
        };
        for item in incoming {
            let p = item
                .get("path")
                .or_else(|| item.get("filePath"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if p.is_empty() {
                continue;
            }
            let ext = item
                .get("extension")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| get_file_extension(p));
            if is_picture_or_video_ext(&ext) {
                continue;
            }
            if let Some(parent) = Path::new(p).parent() {
                let _ = parent;
            }
            current.retain(|existing| {
                !existing
                    .get("filePath")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .eq_ignore_ascii_case(p)
            });
            current.insert(
                0,
                json!({
                    "filePath": p,
                    "fileName": item.get("name").or_else(|| item.get("fileName")).and_then(|v| v.as_str()).unwrap_or("ملف"),
                    "displayName": item.get("displayName").or_else(|| item.get("name")).and_then(|v| v.as_str()).unwrap_or("ملف"),
                    "extension": ext,
                    "fileSize": item.get("size").or_else(|| item.get("fileSize")).and_then(|v| v.as_u64()).unwrap_or(0),
                    "pdfPageCount": item.get("pdfPageCount").cloned().unwrap_or(Value::Null),
                }),
            );
        }
        set_kv_in_db(db, STANDALONE_LIBRARY_KV_KEY, &json!(current))?;
        Ok(())
    })?;

    Ok(Json(json!({ "success": true })))
}

async fn remove_standalone_library_file(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let target = body
        .get("filePath")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if target.is_empty() {
        return Err(AppError::bad_request("المسار مطلوب"));
    }
    let vault = state.get_vault_path();
    state.with_db(&vault, |db| {
        let mut current: Vec<Value> = match get_kv_in_db(db, STANDALONE_LIBRARY_KV_KEY)? {
            Some(Value::Array(arr)) => arr,
            _ => Vec::new(),
        };
        current.retain(|existing| {
            !existing
                .get("filePath")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .eq_ignore_ascii_case(&target)
        });
        set_kv_in_db(db, STANDALONE_LIBRARY_KV_KEY, &json!(current))?;
        Ok(())
    })?;
    Ok(Json(json!({ "success": true })))
}

#[derive(Deserialize)]
struct StreamFileQuery {
    path: Option<String>,
}

async fn stream_external_file(
    method: Method,
    headers: HeaderMap,
    Query(q): Query<StreamFileQuery>,
) -> ApiResult<impl IntoResponse> {
    let raw = q.path.as_deref().unwrap_or("");
    let Some(candidate) = clean_input_path(raw) else {
        return Err(AppError::bad_request("مسار الملف مطلوب"));
    };
    let Ok(canonical_file) = fs::canonicalize(&candidate) else {
        return Err(AppError::not_found("الملف غير موجود في المسار المحدد"));
    };
    if !canonical_file.is_file() {
        return Err(AppError::not_found("المسار ليس ملفاً صالحاً"));
    }

    let meta = fs::metadata(&canonical_file)?;
    let file_size = meta.len();
    let filename = canonical_file
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let mime = file_stream_mime_type(&filename);
    let encoded_name = utf8_percent_encode(&filename, NON_ALPHANUMERIC).to_string();
    let range_hdr = headers.get(header::RANGE).and_then(|v| v.to_str().ok());

    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
    resp_headers.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    resp_headers.insert(header::CONTENT_TYPE, mime.parse().unwrap());
    resp_headers.insert(
        header::CONTENT_DISPOSITION,
        format!("inline; filename*=UTF-8''{encoded_name}")
            .parse()
            .unwrap(),
    );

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
                .map_err(|e| AppError::internal(format!("File read failed: {e}")))??;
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
                    .map_err(|e| AppError::internal(format!("File read failed: {e}")))??;
                Ok((StatusCode::OK, resp_headers, Body::from(buf)).into_response())
            } else {
                let body = crate::media::stream_file_range_body(canonical_file, 0, file_size);
                Ok((StatusCode::OK, resp_headers, body).into_response())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        extract_pdf_page_count_from_bytes, find_matching_file_in_roots, is_picture_or_video_ext,
        validate_external_web_url,
    };
    use flate2::{write::ZlibEncoder, Compression};
    use std::fs;
    use std::io::Write;
    use std::time::Duration;

    #[test]
    fn extracts_pdf_page_count_from_pages_dictionary_compressed_objstm_or_leaf_pages() {
        let classic = b"%PDF-1.7\n1 0 obj\n<< /Type /Pages /Count 342 /Kids [2 0 R] >>\nendobj\n";
        assert_eq!(extract_pdf_page_count_from_bytes(classic), Some(342));

        // Multi-byte UTF-8 text near /Count must never panic on byte-slicing
        let mut utf8_pdf = b"%PDF-1.7\n".to_vec();
        utf8_pdf.extend_from_slice("بسم الله الرحمن الرحيم ".repeat(20).as_bytes());
        utf8_pdf.extend_from_slice(b"<< /Type /Pages /Count 19 /Kids [2 0 R] >>");
        assert_eq!(extract_pdf_page_count_from_bytes(&utf8_pdf), Some(19));

        let leaves = b"%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n";
        assert_eq!(extract_pdf_page_count_from_bytes(leaves), Some(2));

        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(b"<< /Type /Pages /Count 518 /Kids [4 0 R] >>")
            .unwrap();
        let compressed = enc.finish().unwrap();
        let mut pdf_bytes = Vec::from(&b"%PDF-1.6\n5 0 obj << /Type /ObjStm >>\nstream\n"[..]);
        pdf_bytes.extend_from_slice(&compressed);
        pdf_bytes.extend_from_slice(b"\nendstream\nendobj\n");
        assert_eq!(extract_pdf_page_count_from_bytes(&pdf_bytes), Some(518));

        assert!(is_picture_or_video_ext("PNG"));
        assert!(is_picture_or_video_ext("mp4"));
        assert!(!is_picture_or_video_ext("pdf"));
        assert!(!is_picture_or_video_ext("docx"));
    }

    #[test]
    fn resolves_dropped_file_by_exact_name_and_size() {
        let unique = format!(
            "aljami_drop_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let root = std::env::temp_dir().join(unique);
        let nested = root.join("مجلد الفقه");
        fs::create_dir_all(&nested).unwrap();
        let target = nested.join("كتاب التوحيد.pdf");
        let content = b"%PDF-1.4 sample payload";
        fs::write(&target, content).unwrap();

        let hit = find_matching_file_in_roots(
            vec![(root.clone(), 4)],
            "كتاب التوحيد.pdf",
            content.len() as u64,
            None,
            Duration::from_secs(2),
        );
        assert_eq!(hit, Some(target));

        let miss = find_matching_file_in_roots(
            vec![(root.clone(), 4)],
            "كتاب التوحيد.pdf",
            content.len() as u64 + 10,
            None,
            Duration::from_secs(2),
        );
        assert_eq!(miss, None);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validates_external_web_urls_safely() {
        assert_eq!(
            validate_external_web_url("https://www.youtube.com/watch?v=abc&t=10").unwrap(),
            "https://www.youtube.com/watch?v=abc&t=10"
        );
        assert!(validate_external_web_url("http://example.com").is_ok());
        assert!(validate_external_web_url("javascript:alert(1)").is_err());
        assert!(validate_external_web_url("file:///C:/Windows/System32/cmd.exe").is_err());
    }
}
