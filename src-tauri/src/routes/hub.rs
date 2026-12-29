use crate::db::connection::{ensure_vault_subdirs, get_kv_in_db, set_kv_in_db};
use crate::db::snapshots::get_seed_json;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    routing::{get, post},
    Json, Router,
};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use url::Url;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/sahabah/data", get(get_sahabah_data).post(save_sahabah_data))
        .route("/api/sahabah/trees", get(get_sahabah_trees).post(save_sahabah_trees))
        .route("/api/bookmarks/data", get(get_bookmarks_data).post(save_bookmarks_data))
        .route("/api/misc/data", get(get_misc_data).post(save_misc_data))
        .route("/api/bookmarks/config", get(get_bookmarks_config).post(save_bookmarks_config))
        .route("/api/bookmarks/browse-pdf", post(browse_bookmark_pdf))
        .route("/api/bookmarks/open-pdf", post(open_bookmark_pdf))
        .route("/api/link-preview", get(link_preview))
}

#[derive(Deserialize)]
struct SahabahQuery {
    section: Option<String>,
}

async fn get_sahabah_data(
    State(state): State<AppState>,
    Query(q): Query<SahabahQuery>,
) -> ApiResult<Json<Value>> {
    let section = if q.section.as_deref() == Some("tabiin") {
        "tabiin"
    } else {
        "sahabah"
    };
    let filename = if section == "tabiin" {
        "Sahabah/tabiin_data.json"
    } else {
        "Sahabah/sahabah_data.json"
    };

    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, section))?;

    if let Some(val) = stored {
        if val.get("groups").and_then(|v| v.as_array()).is_some() {
            return Ok(Json(val));
        }
    }

    if let Some(seed_val) = get_seed_json(filename) {
        return Ok(Json(seed_val));
    }

    Ok(Json(json!({ "groups": [], "stats": {} })))
}

async fn save_sahabah_data(
    State(state): State<AppState>,
    Query(q): Query<SahabahQuery>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let section = if q.section.as_deref() == Some("tabiin") {
        "tabiin"
    } else {
        "sahabah"
    };
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, section, &body))?;
    Ok(Json(json!({ "success": true })))
}

fn default_sahabah_trees_payload() -> Value {
    let now = crate::state::now_iso();
    json!({
        "activeTreeId": "tree_seed_zaid_harithah",
        "trees": [
            {
                "id": "tree_seed_zaid_harithah",
                "title": "أسرة زيد بن حارثة رضي الله عنه",
                "description": "نموذج تطبيقي للشجرة (أم أيمن وزيد بن حارثة وأبناؤهما) — يمكنك التعديل عليه أو إضافة شجرات جديدة",
                "nodes": [
                    {
                        "id": "n_umm_ayman",
                        "name": "أم أيمن",
                        "aliases": ["بركة بنت ثعلبة", "بركة", "أم أيمن الحبشية"],
                        "role": "sahabiyah",
                        "note": "حاضنة النبي ﷺ",
                        "x": 230,
                        "y": 110
                    },
                    {
                        "id": "n_zaid",
                        "name": "زيد بن حارثة",
                        "aliases": ["زيد", "حب رسول الله"],
                        "role": "sahabi",
                        "note": "حب رسول الله ﷺ",
                        "x": 570,
                        "y": 110
                    },
                    {
                        "id": "n_ayman",
                        "name": "أيمن بن عبيد",
                        "aliases": ["أيمن", "أيمن بن أم أيمن"],
                        "role": "sahabi",
                        "note": "ابن أم أيمن وأخو أسامة لأمه",
                        "x": 210,
                        "y": 320
                    },
                    {
                        "id": "n_usama",
                        "name": "أسامة بن زيد",
                        "aliases": ["أسامة", "الحب بن الحب"],
                        "role": "sahabi",
                        "note": "الحب بن الحب رضي الله عنه",
                        "x": 570,
                        "y": 320
                    }
                ],
                "edges": [
                    {
                        "id": "e_umm_zaid",
                        "fromId": "n_umm_ayman",
                        "toId": "n_zaid",
                        "relation": "spouse",
                        "label": "زوج / زوجة"
                    },
                    {
                        "id": "e_umm_ayman",
                        "fromId": "n_umm_ayman",
                        "toId": "n_ayman",
                        "relation": "parent_child",
                        "label": "أم ← ابن"
                    },
                    {
                        "id": "e_umm_usama",
                        "fromId": "n_umm_ayman",
                        "toId": "n_usama",
                        "relation": "parent_child",
                        "label": "أم ← ابن"
                    },
                    {
                        "id": "e_zaid_usama",
                        "fromId": "n_zaid",
                        "toId": "n_usama",
                        "relation": "parent_child",
                        "label": "أب ← ابن"
                    }
                ],
                "stats": {
                    "quizzesCompleted": 0,
                    "bestScore": 0,
                    "totalAnswered": 0,
                    "correctAnswers": 0
                },
                "createdAt": now,
                "updatedAt": now
            }
        ],
        "stats": {}
    })
}

async fn get_sahabah_trees(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, "sahabah_trees"))?;
    if let Some(val) = stored {
        if val.get("trees").and_then(|v| v.as_array()).is_some() {
            return Ok(Json(val));
        }
    }
    Ok(Json(default_sahabah_trees_payload()))
}

async fn save_sahabah_trees(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, "sahabah_trees", &body))?;
    Ok(Json(json!({ "success": true })))
}

async fn get_bookmarks_data(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, "bookmarks"))?;
    Ok(Json(
        stored.unwrap_or_else(|| json!({ "bookmarks": {}, "logs": [] })),
    ))
}

async fn save_bookmarks_data(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, "bookmarks", &body))?;
    Ok(Json(json!({ "success": true })))
}

async fn get_misc_data(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let (mut stored, drawings) = state.with_db(&target, |db| {
        let base = get_kv_in_db(db, "misc_data")?.unwrap_or_else(|| json!({ "version": 1 }));
        let draw = get_kv_in_db(db, "misc_drawings")?;
        Ok((base, draw))
    })?;
    if let Some(draw_arr) = drawings.filter(|v| v.is_array()) {
        if let Some(obj) = stored.as_object_mut() {
            obj.insert("drawings".to_string(), draw_arr);
        }
    }
    Ok(Json(stored))
}

async fn save_misc_data(
    State(state): State<AppState>,
    Json(mut body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let drawings_opt = body.as_object_mut().and_then(|o| o.remove("drawings"));
    state.with_db(&target, |db| {
        if let Some(ref drawings_val) = drawings_opt {
            let unchanged = get_kv_in_db(db, "misc_drawings")?
                .as_ref()
                .is_some_and(|cur| cur == drawings_val);
            if !unchanged {
                set_kv_in_db(db, "misc_drawings", drawings_val)?;
            }
        }
        set_kv_in_db(db, "misc_data", &body)
    })?;
    Ok(Json(json!({ "success": true })))
}

async fn get_bookmarks_config(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    let stored = state.with_db(&target, |db| get_kv_in_db(db, "bookmarks_config"))?;
    Ok(Json(stored.unwrap_or_else(|| json!({}))))
}

async fn save_bookmarks_config(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let _guard = state.settings_write_lock.lock().await;
    let target = ensure_vault_subdirs(&state.get_vault_path())?;
    state.with_db(&target, |db| set_kv_in_db(db, "bookmarks_config", &body))?;
    Ok(Json(json!({ "success": true })))
}

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW_HUB: u32 = 0x0800_0000;

async fn browse_bookmark_pdf() -> ApiResult<Json<Value>> {
    #[cfg(target_os = "windows")]
    {
        let output = tokio::task::spawn_blocking(|| {
            let ps_script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'اختيار كتاب PDF للربط المرجعي (دون نسخ)'
$dlg.Filter = 'PDF Files (*.pdf)|*.pdf|All Files (*.*)|*.*'
$dlg.CheckFileExists = $true
try {
    if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        Write-Output $dlg.FileName
    }
} finally {
    $owner.Dispose()
}
"#;
            std::process::Command::new("powershell")
                .args(["-NoProfile", "-Sta", "-Command", ps_script])
                .creation_flags(CREATE_NO_WINDOW_HUB)
                .output()
        })
        .await
        .map_err(|e| AppError::internal(format!("Browse PDF task failed: {e}")))?
        .map_err(|e| AppError::internal(format!("تعذر فتح نافذة اختيار ملف PDF: {e}")))?;

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            return Ok(Json(json!({ "cancelled": true, "path": Value::Null })));
        }
        return Ok(Json(json!({ "cancelled": false, "path": selected })));
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err(AppError::bad_request("يرجى لصق مسار ملف PDF يدوياً على هذا النظام"))
    }
}

async fn open_bookmark_pdf(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let raw = body
        .get("path")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_matches(|c| c == '"' || c == '\''))
        .unwrap_or("");
    if raw.is_empty() || raw.contains('\0') {
        return Err(AppError::bad_request("مسار ملف PDF مطلوب"));
    }
    let candidate = std::path::PathBuf::from(raw);
    let is_pdf = candidate
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !is_pdf {
        return Err(AppError::bad_request("المسار المحدد يجب أن يكون ملف PDF (.pdf)"));
    }
    if !candidate.exists() || !candidate.is_file() {
        return Err(AppError::not_found(
            "ملف PDF غير موجود في المسار المحدد (ربما نُقل أو حُذف)",
        ));
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&candidate)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح ملف PDF: {e}")))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&candidate)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح ملف PDF: {e}")))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&candidate)
            .spawn()
            .map_err(|e| AppError::internal(format!("تعذر فتح ملف PDF: {e}")))?;
    }

    Ok(Json(json!({
        "success": true,
        "path": candidate.to_string_lossy().to_string(),
    })))
}

#[derive(Deserialize)]
struct PreviewQuery {
    url: Option<String>,
}

fn is_public_preview_url(raw: &str) -> bool {
    let Ok(parsed) = Url::parse(raw) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let hl = host.to_ascii_lowercase();
    if !hl.contains('.')
        || hl == "localhost"
        || hl.ends_with(".local")
        || hl.ends_with(".internal")
        || hl.ends_with(".localhost")
        || hl.starts_with('[')
        || hl.contains(':')
    {
        return false;
    }
    if let Ok(ip) = hl.parse::<std::net::Ipv4Addr>() {
        let oct = ip.octets();
        if oct[0] == 0
            || oct[0] == 10
            || oct[0] == 127
            || (oct[0] == 169 && oct[1] == 254)
            || (oct[0] == 172 && (16..=31).contains(&oct[1]))
            || (oct[0] == 192 && oct[1] == 168)
            || (oct[0] == 100 && (64..=127).contains(&oct[1]))
        {
            return false;
        }
    }
    true
}

fn extract_youtube_video_id(parsed: &Url) -> Option<String> {
    let host = parsed
        .host_str()?
        .trim_start_matches("www.")
        .trim_start_matches("m.")
        .to_ascii_lowercase();
    let valid_id = |id: &str| -> bool {
        id.len() == 11 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    };
    if host == "youtu.be" {
        let seg = parsed.path_segments()?.find(|s| !s.is_empty())?;
        return if valid_id(seg) { Some(seg.to_string()) } else { None };
    }
    if matches!(
        host.as_str(),
        "youtube.com" | "youtube-nocookie.com" | "music.youtube.com"
    ) {
        if let Some((_, v)) = parsed.query_pairs().find(|(k, _)| k == "v") {
            if valid_id(&v) {
                return Some(v.to_string());
            }
        }
        let parts: Vec<&str> = parsed.path_segments()?.filter(|s| !s.is_empty()).collect();
        if parts.len() >= 2 && matches!(parts[0], "embed" | "shorts" | "live" | "v") {
            if valid_id(parts[1]) {
                return Some(parts[1].to_string());
            }
        }
    }
    None
}

fn decode_html_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Finds the first ASCII-case-insensitive match of an ASCII byte slice `needle` starting at `from`.
fn find_ascii_ci(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || haystack.len() < from + needle.len() {
        return None;
    }
    let last = haystack.len() - needle.len();
    for i in from..=last {
        let mut ok = true;
        for j in 0..needle.len() {
            if haystack[i + j].to_ascii_lowercase() != needle[j].to_ascii_lowercase() {
                ok = false;
                break;
            }
        }
        if ok {
            return Some(i);
        }
    }
    None
}

fn extract_tag_attr<'a>(tag: &'a str, key: &str) -> Option<&'a str> {
    let bytes = tag.as_bytes();
    let kbytes = key.as_bytes();
    let mut i = 0usize;
    while let Some(pos) = find_ascii_ci(bytes, kbytes, i) {
        let prev_ok = pos == 0 || bytes[pos - 1].is_ascii_whitespace();
        let after_key = pos + kbytes.len();
        if prev_ok && after_key < bytes.len() && bytes[after_key] == b'=' {
            let mut val_start = after_key + 1;
            while val_start < bytes.len() && bytes[val_start].is_ascii_whitespace() {
                val_start += 1;
            }
            if val_start < bytes.len() && (bytes[val_start] == b'"' || bytes[val_start] == b'\'') {
                let q = bytes[val_start];
                let inner_start = val_start + 1;
                if let Some(rel_end) = tag[inner_start..].find(q as char) {
                    return Some(&tag[inner_start..inner_start + rel_end]);
                }
            }
        }
        i = after_key;
    }
    None
}

fn extract_title_tag(html: &str) -> String {
    let bytes = html.as_bytes();
    let Some(open_start) = find_ascii_ci(bytes, b"<title", 0) else {
        return String::new();
    };
    let Some(rel_gt) = html[open_start..].find('>') else {
        return String::new();
    };
    let content_start = open_start + rel_gt + 1;
    let Some(close_start) = find_ascii_ci(bytes, b"</title>", content_start) else {
        return String::new();
    };
    decode_html_entities(&html[content_start..close_start])
}

fn meta_content(html: &str, attr_name: &str, attr_value: &str) -> String {
    let bytes = html.as_bytes();
    let mut pos = 0usize;
    while let Some(tag_start) = find_ascii_ci(bytes, b"<meta", pos) {
        let after_meta = tag_start + 5;
        let Some(rel_gt) = html[after_meta..].find('>') else {
            break;
        };
        let tag_end = after_meta + rel_gt + 1;
        if bytes.get(after_meta).is_some_and(u8::is_ascii_whitespace) {
            let tag = &html[tag_start..tag_end];
            if let Some(val) = extract_tag_attr(tag, attr_name) {
                if val.eq_ignore_ascii_case(attr_value) {
                    if let Some(content) = extract_tag_attr(tag, "content") {
                        if !content.is_empty() {
                            return decode_html_entities(content);
                        }
                    }
                }
            }
        }
        pos = tag_end;
    }
    String::new()
}

async fn link_preview(
    State(state): State<AppState>,
    Query(q): Query<PreviewQuery>,
) -> ApiResult<Json<Value>> {
    let raw_url = q.url.unwrap_or_default().trim().to_string();
    if raw_url.is_empty() || !is_public_preview_url(&raw_url) {
        return Err(AppError::bad_request("رابط غير صالح للمعاينة"));
    }
    let Ok(parsed) = Url::parse(&raw_url) else {
        return Err(AppError::bad_request("رابط غير صالح للمعاينة"));
    };
    let host = parsed
        .host_str()
        .unwrap_or("")
        .trim_start_matches("www.")
        .to_string();
    let favicon = format!(
        "https://www.google.com/s2/favicons?domain={}&sz=64",
        utf8_percent_encode(&host, NON_ALPHANUMERIC)
    );
    let yt_id = extract_youtube_video_id(&parsed);
    let (provider, site_label, default_title, thumb) = if let Some(ref vid) = yt_id {
        (
            "youtube",
            "YouTube",
            format!("فيديو يوتيوب ({vid})"),
            format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg"),
        )
    } else {
        ("web", host.as_str(), host.clone(), String::new())
    };

    let fallback = json!({
        "url": parsed.to_string(),
        "title": default_title,
        "description": "",
        "image": thumb,
        "favicon": favicon,
        "siteName": site_label,
        "provider": provider,
    });

    if yt_id.is_some() {
        let oembed_url = format!(
            "https://www.youtube.com/oembed?url={}&format=json",
            utf8_percent_encode(parsed.as_str(), NON_ALPHANUMERIC)
        );
        if let Ok(resp) = state
            .http_client
            .get(oembed_url)
            .timeout(Duration::from_millis(3500))
            .send()
            .await
        {
            if resp.is_success() {
                if let Ok(data) = resp.json::<Value>() {
                    let title = data
                        .get("title")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&default_title)
                        .to_string();
                    let author = data
                        .get("author_name")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(|s| format!("القناة: {s}"))
                        .unwrap_or_default();
                    let img = data
                        .get("thumbnail_url")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&thumb)
                        .to_string();
                    return Ok(Json(json!({
                        "url": parsed.to_string(),
                        "title": title,
                        "description": author,
                        "image": img,
                        "favicon": favicon,
                        "siteName": "YouTube",
                        "provider": "youtube",
                    })));
                }
            }
        }
    }

    // Fetch with manual redirect validation & DNS IP check to block SSRF redirects
    let mut fetch_url = parsed.clone();
    let mut html_resp: Option<crate::http_client::HttpResponse> = None;
    for _hop in 0..3 {
        let host_port = format!(
            "{}:{}",
            fetch_url.host_str().unwrap_or(""),
            fetch_url.port_or_known_default().unwrap_or(80)
        );
        let Ok(addrs) = tokio::net::lookup_host(&host_port).await else {
            break;
        };
        let mut any_addr = false;
        let mut safe_all = true;
        for addr in addrs {
            any_addr = true;
            match addr.ip() {
                std::net::IpAddr::V4(ip) => {
                    let oct = ip.octets();
                    if ip.is_loopback()
                        || ip.is_private()
                        || ip.is_link_local()
                        || oct[0] == 0
                        || (oct[0] == 100 && (64..=127).contains(&oct[1]))
                    {
                        safe_all = false;
                        break;
                    }
                }
                std::net::IpAddr::V6(ip) => {
                    if ip.is_loopback() || ip.is_unspecified() {
                        safe_all = false;
                        break;
                    }
                }
            }
        }
        if !any_addr || !safe_all {
            break;
        }
        let Ok(resp) = state
            .http_client_no_redirect
            .get(fetch_url.as_str())
            .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
            .timeout(Duration::from_millis(3500))
            .max_body_bytes(320_000)
            .send()
            .await
        else {
            break;
        };
        if resp.is_redirection() {
            let Some(loc) = resp.header_location() else {
                break;
            };
            let Ok(next_url) = fetch_url.join(loc) else {
                break;
            };
            if !is_public_preview_url(next_url.as_str()) {
                break;
            }
            fetch_url = next_url;
            continue;
        }
        html_resp = Some(resp);
        break;
    }

    if let Some(resp) = html_resp {
        if resp.is_success() {
            let ct = resp.content_type().to_ascii_lowercase();
            let cl_ok = resp
                .content_length()
                .map(|len| len <= 2 * 1024 * 1024)
                .unwrap_or(true);
            if cl_ok && (ct.contains("text/html") || ct.contains("application/xhtml")) {
                let bytes = resp.bytes();
                {
                    let slice = &bytes[..bytes.len().min(320_000)];
                    let head = String::from_utf8_lossy(slice).into_owned();
                    let title_tag = extract_title_tag(&head);
                    let og_title = {
                        let t = meta_content(&head, "property", "og:title");
                        if t.is_empty() {
                            meta_content(&head, "name", "twitter:title")
                        } else {
                            t
                        }
                    };
                    let title: String = if !og_title.is_empty() {
                        og_title
                    } else if !title_tag.is_empty() {
                        title_tag
                    } else {
                        default_title.clone()
                    }
                    .chars()
                    .take(180)
                    .collect();

                    let desc = {
                        let d1 = meta_content(&head, "property", "og:description");
                        let d2 = if d1.is_empty() {
                            meta_content(&head, "name", "description")
                        } else {
                            d1
                        };
                        if d2.is_empty() {
                            meta_content(&head, "name", "twitter:description")
                        } else {
                            d2
                        }
                    }
                    .chars()
                    .take(260)
                    .collect::<String>();

                    let raw_img = {
                        let i1 = meta_content(&head, "property", "og:image");
                        let i2 = if i1.is_empty() {
                            meta_content(&head, "name", "twitter:image")
                        } else {
                            i1
                        };
                        if i2.is_empty() {
                            meta_content(&head, "name", "twitter:image:src")
                        } else {
                            i2
                        }
                    };
                    let image = parsed
                        .join(&raw_img)
                        .ok()
                        .filter(|_| !raw_img.is_empty())
                        .map(|u| u.to_string())
                        .unwrap_or_else(|| thumb.clone());

                    let site_name: String = {
                        let s = meta_content(&head, "property", "og:site_name");
                        if s.is_empty() { site_label.to_string() } else { s }
                    }
                    .chars()
                    .take(80)
                    .collect();

                    return Ok(Json(json!({
                        "url": parsed.to_string(),
                        "title": title,
                        "description": desc,
                        "image": image,
                        "favicon": favicon,
                        "siteName": site_name,
                        "provider": provider,
                    })));
                }
            }
        }
    }

    Ok(Json(fallback))
}

#[cfg(test)]
mod tests {
    use super::{extract_title_tag, meta_content};

    #[test]
    fn html_title_and_meta_extractors_decode_entities() {
        let html = r#"
            <html><head>
              <TITLE lang="ar">كتاب &laquo;التوحيد&raquo; &amp; شرحه</Title>
              <meta property="og:title" content='عنوان "مقتبس" &amp; مفهرس'>
              <meta content="وصف مختصر" name="description">
            </head></html>
        "#;
        assert!(extract_title_tag(html).contains("التوحيد"));
        assert!(extract_title_tag(html).contains("& شرحه"));
        assert_eq!(meta_content(html, "property", "og:title"), "عنوان \"مقتبس\" & مفهرس");
        assert_eq!(meta_content(html, "name", "description"), "وصف مختصر");
    }
}
