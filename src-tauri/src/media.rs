use crate::state::hex_encode_lower;
use axum::body::{Body, Bytes};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::Value;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tokio::sync::mpsc;

/// Standard RFC 3174 SHA-1 digest used for deterministic image attachment deduplication and Hadith verification.
pub fn sha1_digest(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity((data.len() + 9 + 63) & !63);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 80];
    for chunk in padded.chunks_exact(64) {
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

pub fn mime_to_image_ext(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/svg+xml" => "svg",
        _ => "png",
    }
}

pub fn get_file_extension(filename: &str) -> String {
    let base = filename.rsplit(['\\', '/']).next().unwrap_or("");
    let Some(dot_idx) = base.rfind('.') else {
        return String::new();
    };
    if dot_idx == 0 || dot_idx == base.len() - 1 {
        return String::new();
    }
    base[dot_idx + 1..].to_ascii_lowercase()
}

pub fn classify_media_file(filename: &str, content_type: &str) -> Option<&'static str> {
    let ext = get_file_extension(filename);
    if matches!(
        ext.as_str(),
        "mp3" | "m4a" | "wav" | "ogg" | "aac" | "flac" | "opus" | "weba"
    ) {
        return Some("audio");
    }
    if matches!(ext.as_str(), "mp4" | "webm" | "mov" | "m4v" | "ogv" | "mkv") {
        return Some("video");
    }
    let mime = content_type.trim().to_ascii_lowercase();
    if mime.starts_with("audio/") {
        return Some("audio");
    }
    if mime.starts_with("video/") {
        return Some("video");
    }
    None
}

pub fn get_media_mime_type(filename: &str, fallback: Option<&str>) -> String {
    let ext = get_file_extension(filename);
    let mapped = match ext.as_str() {
        "mp3" => Some("audio/mpeg"),
        "m4a" => Some("audio/mp4"),
        "wav" => Some("audio/wav"),
        "ogg" => Some("audio/ogg"),
        "aac" => Some("audio/aac"),
        "flac" => Some("audio/flac"),
        "opus" => Some("audio/ogg"),
        "weba" => Some("audio/webm"),
        "mp4" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "mov" => Some("video/quicktime"),
        "m4v" => Some("video/mp4"),
        "ogv" => Some("video/ogg"),
        "mkv" => Some("video/x-matroska"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    };
    if let Some(m) = mapped {
        return m.to_string();
    }
    if let Some(fb) = fallback {
        let trimmed = fb.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    "application/octet-stream".to_string()
}

pub fn build_safe_media_filename(
    kind: &str,
    original_name: &str,
    timestamp_ms: u64,
    hex_hash: &str,
) -> String {
    let base_name = original_name.rsplit(['\\', '/']).next().unwrap_or("");
    let ext = {
        let e = get_file_extension(base_name);
        if e.is_empty() {
            if kind == "audio" {
                "mp3".to_string()
            } else {
                "mp4".to_string()
            }
        } else {
            e
        }
    };
    let raw_stem = match base_name.rfind('.') {
        Some(idx) if idx > 0 => &base_name[..idx],
        _ => base_name,
    };
    let mut cleaned_stem: String = raw_stem
        .chars()
        .filter(|&c| {
            ('\u{0600}'..='\u{06FF}').contains(&c)
                || c.is_ascii_alphanumeric()
                || matches!(c, '.' | '_' | ' ' | '-')
        })
        .map(|c| if c == ' ' { '_' } else { c })
        .collect();
    while cleaned_stem.starts_with('.') {
        cleaned_stem.remove(0);
    }
    let cleaned_stem: String = cleaned_stem.chars().take(64).collect();
    let prefix = if kind == "audio" { "aud" } else { "vid" };
    let safe_stem = if cleaned_stem.is_empty() {
        if kind == "audio" {
            "audio".to_string()
        } else {
            "video".to_string()
        }
    } else {
        cleaned_stem
    };
    let safe_hash: String = hex_hash
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .take(8)
        .collect();
    let safe_hash = if safe_hash.is_empty() {
        "0000".to_string()
    } else {
        safe_hash
    };
    format!("{prefix}_{timestamp_ms}_{safe_hash}_{safe_stem}.{ext}")
}

pub fn get_display_media_title(filename: &str, fallback: &str) -> String {
    let base = filename.rsplit(['\\', '/']).next().unwrap_or(filename);
    // Strip ^(aud|vid|img)_\d+_[a-f0-9]+_
    let without_prefix = if let Some(rest) = strip_media_prefix(base) {
        rest
    } else {
        base
    };
    let without_ext = match without_prefix.rfind('.') {
        Some(idx) if idx > 0 => &without_prefix[..idx],
        _ => without_prefix,
    };
    let readable = without_ext.replace('_', " ").trim().to_string();
    if readable.is_empty() {
        fallback.to_string()
    } else {
        readable
    }
}

fn strip_media_prefix(base: &str) -> Option<&str> {
    let lower = base.to_ascii_lowercase();
    if !(lower.starts_with("aud_") || lower.starts_with("vid_") || lower.starts_with("img_")) {
        return None;
    }
    let rest = &base[4..];
    let idx1 = rest.find('_')?;
    if idx1 == 0 || !rest[..idx1].chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let rest2 = &rest[idx1 + 1..];
    let idx2 = rest2.find('_')?;
    if idx2 == 0 || !rest2[..idx2].chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(&rest2[idx2 + 1..])
}

pub enum ByteRangeResult {
    Full,
    Partial { start: u64, end: u64, chunk_size: u64 },
    Unsatisfiable,
}

pub fn parse_byte_range(range_header: Option<&str>, file_size: u64) -> ByteRangeResult {
    if file_size == 0 {
        return ByteRangeResult::Full;
    }
    let Some(raw) = range_header else {
        return ByteRangeResult::Full;
    };
    let trimmed = raw.trim();
    if !trimmed.to_ascii_lowercase().starts_with("bytes=") {
        return ByteRangeResult::Full;
    }
    let first_spec = trimmed[6..].split(',').next().unwrap_or("").trim();
    let Some(dash_idx) = first_spec.find('-') else {
        return ByteRangeResult::Unsatisfiable;
    };
    let start_str = first_spec[..dash_idx].trim();
    let end_str = first_spec[dash_idx + 1..].trim();

    if start_str.is_empty() && !end_str.is_empty() {
        let Ok(suffix_len) = end_str.parse::<u64>() else {
            return ByteRangeResult::Unsatisfiable;
        };
        if suffix_len == 0 {
            return ByteRangeResult::Unsatisfiable;
        }
        let start = file_size.saturating_sub(suffix_len);
        let end = file_size - 1;
        return ByteRangeResult::Partial {
            start,
            end,
            chunk_size: end - start + 1,
        };
    }

    if !start_str.is_empty() {
        let Ok(start) = start_str.parse::<u64>() else {
            return ByteRangeResult::Unsatisfiable;
        };
        if start >= file_size {
            return ByteRangeResult::Unsatisfiable;
        }
        let mut end = if end_str.is_empty() {
            file_size - 1
        } else {
            match end_str.parse::<u64>() {
                Ok(e) => e,
                Err(_) => return ByteRangeResult::Unsatisfiable,
            }
        };
        if end >= file_size {
            end = file_size - 1;
        }
        if end < start {
            return ByteRangeResult::Unsatisfiable;
        }
        return ByteRangeResult::Partial {
            start,
            end,
            chunk_size: end - start + 1,
        };
    }

    ByteRangeResult::Unsatisfiable
}

pub fn extract_base64_images_from_doc(content: &mut Value, attachments_dir: &Path) -> usize {
    let mut created = Vec::new();
    extract_base64_images_from_doc_tracked(content, attachments_dir, &mut created)
}

/// Extracts base64 images and records ONLY newly created file paths so callers can remove orphans if DB commit fails.
pub fn extract_base64_images_from_doc_tracked(
    content: &mut Value,
    attachments_dir: &Path,
    created_files: &mut Vec<PathBuf>,
) -> usize {
    let mut extracted = 0;
    walk_extract(content, attachments_dir, &mut extracted, created_files);
    extracted
}

fn walk_extract(
    node: &mut Value,
    attachments_dir: &Path,
    extracted: &mut usize,
    created_files: &mut Vec<PathBuf>,
) {
    match node {
        Value::Array(arr) => {
            for item in arr.iter_mut() {
                walk_extract(item, attachments_dir, extracted, created_files);
            }
        }
        Value::Object(map) => {
            let is_image = map.get("type").and_then(|v| v.as_str()) == Some("image");
            if is_image {
                if let Some(attrs) = map.get_mut("attrs").and_then(|v| v.as_object_mut()) {
                    if let Some(src) = attrs.get("src").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                        if let Some((filename, created_path)) = try_save_data_uri_image_tracked(&src, attachments_dir) {
                            if let Some(p) = created_path {
                                created_files.push(p);
                            }
                            attrs.insert(
                                "src".to_string(),
                                Value::String(format!("/api/attachments/{filename}")),
                            );
                            *extracted += 1;
                        }
                    }
                }
            }
            if let Some(children) = map.get_mut("content") {
                walk_extract(children, attachments_dir, extracted, created_files);
            }
        }
        _ => {}
    }
}

pub fn detect_image_ext_from_bytes(bytes: &[u8], fallback_filename: Option<&str>) -> String {
    if bytes.len() >= 8 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return "png".to_string();
    }
    if bytes.len() >= 3 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return "jpg".to_string();
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return "gif".to_string();
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "webp".to_string();
    }
    if bytes.len() >= 2 && bytes.starts_with(b"BM") {
        return "bmp".to_string();
    }
    if let Ok(head) = std::str::from_utf8(&bytes[..bytes.len().min(256)]) {
        let trimmed = head.trim_start().to_ascii_lowercase();
        if trimmed.starts_with("<svg") || (trimmed.starts_with("<?xml") && trimmed.contains("<svg")) {
            return "svg".to_string();
        }
    }
    if let Some(fname) = fallback_filename {
        if let Some(ext) = fname.rsplit('.').next() {
            let clean = ext.trim().to_ascii_lowercase();
            if matches!(
                clean.as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" | "avif" | "ico"
            ) {
                return if clean == "jpeg" { "jpg".to_string() } else { clean };
            }
        }
    }
    "png".to_string()
}

struct ChunkReceiverStream(mpsc::Receiver<Result<Bytes, std::io::Error>>);

impl futures_core::Stream for ChunkReceiverStream {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
}

/// Streams a byte range from disk in 64 KiB chunks so large videos/PDFs never allocate multi-MB buffers in RAM.
pub fn stream_file_range_body(path: PathBuf, start: u64, total_len: u64) -> Body {
    let (tx, rx) = mpsc::channel::<Result<Bytes, std::io::Error>>(4);
    tokio::task::spawn_blocking(move || {
        let mut f = match fs::File::open(&path) {
            Ok(file) => file,
            Err(err) => {
                let _ = tx.blocking_send(Err(err));
                return;
            }
        };
        if start > 0 {
            if let Err(err) = f.seek(SeekFrom::Start(start)) {
                let _ = tx.blocking_send(Err(err));
                return;
            }
        }
        let mut remaining = total_len;
        let mut buf = vec![0u8; 64 * 1024];
        while remaining > 0 {
            let to_read = (remaining as usize).min(buf.len());
            match f.read(&mut buf[..to_read]) {
                Ok(0) => break,
                Ok(n) => {
                    remaining = remaining.saturating_sub(n as u64);
                    if tx.blocking_send(Ok(Bytes::copy_from_slice(&buf[..n]))).is_err() {
                        break;
                    }
                }
                Err(err) => {
                    let _ = tx.blocking_send(Err(err));
                    break;
                }
            }
        }
    });
    Body::from_stream(ChunkReceiverStream(rx))
}

fn try_save_data_uri_image_tracked(src: &str, attachments_dir: &Path) -> Option<(String, Option<PathBuf>)> {
    if !src.starts_with("data:image/") {
        return None;
    }
    let semi_b64 = src.find(";base64,")?;
    let mime = &src[5..semi_b64];
    let b64_raw = &src[semi_b64 + 8..];
    let clean_b64: String = b64_raw.chars().filter(|c| !c.is_whitespace()).collect();
    let decoded = BASE64.decode(clean_b64.as_bytes()).ok()?;
    if decoded.is_empty() {
        return None;
    }
    let ext = mime_to_image_ext(mime);
    let digest = sha1_digest(&decoded);
    let hash_hex = hex_encode_lower(&digest);
    let short_hash = &hash_hex[..12.min(hash_hex.len())];
    let filename = format!("img_hash_{short_hash}.{ext}");
    if fs::create_dir_all(attachments_dir).is_err() {
        return None;
    }
    let target = attachments_dir.join(&filename);
    if target.exists() && fs::metadata(&target).map(|m| m.len() > 0).unwrap_or(false) {
        return Some((filename, None));
    }
    let tmp_name = format!(
        ".tmp_{filename}_{}_{}",
        std::process::id(),
        crate::state::random_u32()
    );
    let tmp_path = attachments_dir.join(tmp_name);
    let write_res = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::File::create(&tmp_path)?;
        f.write_all(&decoded)?;
        f.sync_all()?;
        Ok(())
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
        return None;
    }
    if fs::rename(&tmp_path, &target).is_err() {
        // Fallback when overwriting an existing 0-byte file on Windows
        let _ = fs::remove_file(&target);
        if fs::rename(&tmp_path, &target).is_err() {
            let _ = fs::remove_file(&tmp_path);
            return None;
        }
    }
    Some((filename, Some(target)))
}

#[cfg(test)]
mod tests {
    use super::sha1_digest;
    use crate::state::hex_encode_lower;

    #[test]
    fn sha1_digest_matches_nist_vectors() {
        assert_eq!(
            hex_encode_lower(&sha1_digest(b"")),
            "da39a3ee5e6b4b0d3255bfef95601890afd80709"
        );
        assert_eq!(
            hex_encode_lower(&sha1_digest(b"abc")),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
        assert_eq!(
            hex_encode_lower(&sha1_digest(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "84983e441c3bd26ebaae4aa1f95129e5e54670f1"
        );
    }
}
