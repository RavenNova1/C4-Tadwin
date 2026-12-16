use axum::{
    extract::Path,
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::path::{Path as FsPath, PathBuf};
use std::time::Duration;

use crate::http_client::HttpClient;
use crate::state::AppState;

struct FontFileSpec {
    filename: &'static str,
    url: &'static str,
    weight: &'static str,
    win_reg_name: &'static str,
}

struct FontSpec {
    id: &'static str,
    files: &'static [FontFileSpec],
}

const DOWNLOADABLE_FONTS: &[FontSpec] = &[
    FontSpec {
        id: "Amiri",
        files: &[
            FontFileSpec {
                filename: "Amiri-Regular.ttf",
                url: "https://raw.githubusercontent.com/google/fonts/main/ofl/amiri/Amiri-Regular.ttf",
                weight: "400",
                win_reg_name: "Amiri Regular (TrueType)",
            },
            FontFileSpec {
                filename: "Amiri-Bold.ttf",
                url: "https://raw.githubusercontent.com/google/fonts/main/ofl/amiri/Amiri-Bold.ttf",
                weight: "700",
                win_reg_name: "Amiri Bold (TrueType)",
            },
        ],
    },
    FontSpec {
        id: "Cairo",
        files: &[FontFileSpec {
            filename: "Cairo.ttf",
            url: "https://raw.githubusercontent.com/google/fonts/main/ofl/cairo/Cairo%5Bslnt%2Cwght%5D.ttf",
            weight: "100 900",
            win_reg_name: "Cairo (TrueType)",
        }],
    },
    FontSpec {
        id: "Scheherazade New",
        files: &[
            FontFileSpec {
                filename: "ScheherazadeNew-Regular.ttf",
                url: "https://raw.githubusercontent.com/google/fonts/main/ofl/scheherazadenew/ScheherazadeNew-Regular.ttf",
                weight: "400",
                win_reg_name: "Scheherazade New Regular (TrueType)",
            },
            FontFileSpec {
                filename: "ScheherazadeNew-Bold.ttf",
                url: "https://raw.githubusercontent.com/google/fonts/main/ofl/scheherazadenew/ScheherazadeNew-Bold.ttf",
                weight: "700",
                win_reg_name: "Scheherazade New Bold (TrueType)",
            },
        ],
    },
    FontSpec {
        id: "Noto Naskh Arabic",
        files: &[FontFileSpec {
            filename: "NotoNaskhArabic.ttf",
            url: "https://raw.githubusercontent.com/google/fonts/main/ofl/notonaskharabic/NotoNaskhArabic%5Bwght%5D.ttf",
            weight: "100 900",
            win_reg_name: "Noto Naskh Arabic (TrueType)",
        }],
    },
    FontSpec {
        id: "Tajawal",
        files: &[
            FontFileSpec {
                filename: "Tajawal-Regular.ttf",
                url: "https://raw.githubusercontent.com/google/fonts/main/ofl/tajawal/Tajawal-Regular.ttf",
                weight: "400",
                win_reg_name: "Tajawal Regular (TrueType)",
            },
            FontFileSpec {
                filename: "Tajawal-Bold.ttf",
                url: "https://raw.githubusercontent.com/google/fonts/main/ofl/tajawal/Tajawal-Bold.ttf",
                weight: "700",
                win_reg_name: "Tajawal Bold (TrueType)",
            },
        ],
    },
    FontSpec {
        id: "Readex Pro",
        files: &[FontFileSpec {
            filename: "ReadexPro.ttf",
            url: "https://raw.githubusercontent.com/google/fonts/main/ofl/readexpro/ReadexPro%5BHEXP%2Cwght%5D.ttf",
            weight: "100 900",
            win_reg_name: "Readex Pro (TrueType)",
        }],
    },
];

const SYSTEM_BUILTIN_FONTS: &[&str] = &["Traditional Arabic", "Segoe UI Arabic"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFileStatus {
    pub filename: String,
    pub weight: String,
    pub url_path: String,
    pub available: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontStatusItem {
    pub id: String,
    pub builtin: bool,
    pub installed_windows: bool,
    pub files: Vec<FontFileStatus>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadFontRequest {
    pub font_id: String,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/fonts/status", get(get_fonts_status))
        .route("/api/fonts/download", post(download_font))
        .route("/api/fonts/file/:filename", get(serve_font_file))
}

fn find_font_spec(font_id: &str) -> Option<&'static FontSpec> {
    DOWNLOADABLE_FONTS.iter().find(|f| f.id == font_id)
}

fn is_valid_ttf_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < 12 {
        return false;
    }
    matches!(
        &bytes[0..4],
        [0x00, 0x01, 0x00, 0x00] | b"OTTO" | b"ttcf" | b"true"
    )
}

fn is_safe_font_filename(filename: &str) -> bool {
    !filename.is_empty()
        && filename.ends_with(".ttf")
        && !filename.contains('/')
        && !filename.contains('\\')
        && !filename.contains("..")
        && DOWNLOADABLE_FONTS
            .iter()
            .any(|spec| spec.files.iter().any(|f| f.filename == filename))
}

fn windows_user_fonts_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .map(|p| PathBuf::from(p).join("Microsoft").join("Windows").join("Fonts"))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

fn find_windows_font_file(filename: &str) -> Option<PathBuf> {
    if let Some(user_dir) = windows_user_fonts_dir() {
        let p = user_dir.join(filename);
        if p.is_file() {
            return Some(p);
        }
    }
    #[cfg(windows)]
    {
        if let Some(windir) = std::env::var_os("WINDIR") {
            let p = PathBuf::from(windir).join("Fonts").join(filename);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn is_windows_font_present(filename: &str) -> bool {
    find_windows_font_file(filename).is_some()
}

#[cfg(windows)]
fn register_font_in_windows_hkcu(dest: &FsPath, reg_name: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let dest_str = dest.to_string_lossy().to_string();
    let out = std::process::Command::new("reg")
        .args([
            "add",
            r"HKCU\Software\Microsoft\Windows NT\CurrentVersion\Fonts",
            "/v",
            reg_name,
            "/t",
            "REG_SZ",
            "/d",
            &dest_str,
            "/f",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("run reg.exe: {e}"))?;

    if !out.status.success() {
        return Err(format!(
            "reg.exe failed: {}",
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
fn register_font_in_windows_hkcu(_dest: &FsPath, _reg_name: &str) -> Result<(), String> {
    Ok(())
}

fn build_font_status(spec: &FontSpec) -> FontStatusItem {
    let mut all_win = true;
    let mut files = Vec::with_capacity(spec.files.len());

    for f in spec.files {
        let in_win = is_windows_font_present(f.filename);
        if !in_win {
            all_win = false;
        }
        files.push(FontFileStatus {
            filename: f.filename.to_string(),
            weight: f.weight.to_string(),
            url_path: format!("/api/fonts/file/{}", f.filename),
            available: in_win,
        });
    }

    FontStatusItem {
        id: spec.id.to_string(),
        builtin: false,
        installed_windows: all_win,
        files,
    }
}

async fn get_fonts_status() -> impl IntoResponse {
    let mut list = Vec::with_capacity(DOWNLOADABLE_FONTS.len() + SYSTEM_BUILTIN_FONTS.len());

    for spec in DOWNLOADABLE_FONTS {
        list.push(build_font_status(spec));
    }
    for &builtin_id in SYSTEM_BUILTIN_FONTS {
        list.push(FontStatusItem {
            id: builtin_id.to_string(),
            builtin: true,
            installed_windows: true,
            files: Vec::new(),
        });
    }

    Json(serde_json::json!({ "fonts": list }))
}

async fn download_font(Json(payload): Json<DownloadFontRequest>) -> impl IntoResponse {
    let font_id = payload.font_id.trim();
    let Some(spec) = find_font_spec(font_id) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "خط غير معروف أو غير مدعوم للتنزيل." })),
        )
            .into_response();
    };

    let Some(fonts_dir) = windows_user_fonts_dir() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "تعذر الوصول إلى مجلد خطوط ويندوز للمستخدم." })),
        )
            .into_response();
    };

    if let Err(e) = tokio::fs::create_dir_all(&fonts_dir).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": format!("تعذر إنشاء مجلد خطوط ويندوز: {e}") })),
        )
            .into_response();
    }

    let client = HttpClient::new(
        "AlJami-FontInstaller/2.0",
        true,
        Duration::from_secs(10),
        Duration::from_secs(45),
    );

    let mut windows_warnings: Vec<String> = Vec::new();

    for f in spec.files {
        let dest = fonts_dir.join(f.filename);
        let need_download = !dest.is_file();

        if need_download {
            let resp = match client.get(f.url).send().await {
                Ok(r) => r,
                Err(e) => {
                    return (
                        StatusCode::BAD_GATEWAY,
                        Json(serde_json::json!({
                            "error": format!("تعذر تنزيل {} — تحقق من اتصال الإنترنت ({e}).", f.filename)
                        })),
                    )
                        .into_response();
                }
            };

            if !resp.is_success() {
                return (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({
                        "error": format!("فشل خادم الخطوط برمز {} أثناء تنزيل {}.", resp.status(), f.filename)
                    })),
                )
                    .into_response();
            }

            let bytes = resp.bytes();
            if !is_valid_ttf_bytes(&bytes) {
                return (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({
                        "error": format!("الملف المنزّل {} ليس ملف خط TTF صالحاً.", f.filename)
                    })),
                )
                    .into_response();
            }

            let tmp = fonts_dir.join(format!("{}.tmp", f.filename));
            if let Err(e) = tokio::fs::write(&tmp, &bytes).await {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": format!("تعذر حفظ ملف الخط في ويندوز: {e}") })),
                )
                    .into_response();
            }
            if let Err(e) = tokio::fs::rename(&tmp, &dest).await {
                let _ = tokio::fs::remove_file(&tmp).await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": format!("تعذر إتمام حفظ الخط في ويندوز: {e}") })),
                )
                    .into_response();
            }
        }

        if let Err(e) = register_font_in_windows_hkcu(&dest, f.win_reg_name) {
            windows_warnings.push(e);
        }
    }

    let status = build_font_status(spec);
    Json(serde_json::json!({
        "success": true,
        "font": status,
        "windowsWarnings": windows_warnings,
    }))
    .into_response()
}

async fn serve_font_file(Path(filename): Path<String>) -> impl IntoResponse {
    if !is_safe_font_filename(&filename) {
        return StatusCode::NOT_FOUND.into_response();
    }

    let Some(path) = find_windows_font_file(&filename) else {
        return StatusCode::NOT_FOUND.into_response();
    };

    match tokio::fs::read(&path).await {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "font/ttf"),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_font_specs_and_ttf_headers() {
        assert!(find_font_spec("Amiri").is_some());
        assert!(find_font_spec("Cairo").is_some());
        assert!(find_font_spec("Scheherazade New").is_some());
        assert!(find_font_spec("Noto Naskh Arabic").is_some());
        assert!(find_font_spec("Tajawal").is_some());
        assert!(find_font_spec("Readex Pro").is_some());
        assert!(find_font_spec("UnknownFont").is_none());

        assert!(is_safe_font_filename("Amiri-Regular.ttf"));
        assert!(!is_safe_font_filename("../Amiri-Regular.ttf"));
        assert!(!is_safe_font_filename("evil.exe"));

        assert!(is_valid_ttf_bytes(b"\x00\x01\x00\x00rest_of_font_data"));
        assert!(is_valid_ttf_bytes(b"OTTOrest_of_font_data"));
        assert!(!is_valid_ttf_bytes(b"<html>not a font</html>"));
    }
}
