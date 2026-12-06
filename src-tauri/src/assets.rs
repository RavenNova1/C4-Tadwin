use std::sync::{Arc, Mutex, OnceLock};

static SOLID_PACK: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/embedded_solid.pack"));
static QURAN_PACK: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/quran.qpk"));

struct SolidEntry {
    kind: u8, // 0 = dist, 1 = seed
    path: &'static str,
    offset: usize,
    len: usize,
}

struct SolidIndex {
    raw_len: usize,
    payload: &'static [u8],
    entries: Vec<SolidEntry>,
}

fn read_u16_le(b: &[u8], off: &mut usize) -> Option<u16> {
    if *off + 2 > b.len() {
        return None;
    }
    let v = u16::from_le_bytes([b[*off], b[*off + 1]]);
    *off += 2;
    Some(v)
}

fn read_u32_le(b: &[u8], off: &mut usize) -> Option<u32> {
    if *off + 4 > b.len() {
        return None;
    }
    let v = u32::from_le_bytes([b[*off], b[*off + 1], b[*off + 2], b[*off + 3]]);
    *off += 4;
    Some(v)
}

fn solid_index() -> &'static SolidIndex {
    static CELL: OnceLock<SolidIndex> = OnceLock::new();
    CELL.get_or_init(|| {
        if SOLID_PACK.len() < 12 || &SOLID_PACK[..4] != b"AJS1" {
            return SolidIndex {
                raw_len: 0,
                payload: &[],
                entries: Vec::new(),
            };
        }
        let mut off = 4usize;
        let raw_len = read_u32_le(SOLID_PACK, &mut off).unwrap_or(0) as usize;
        let manifest_len = read_u32_le(SOLID_PACK, &mut off).unwrap_or(0) as usize;
        if off + manifest_len > SOLID_PACK.len() {
            return SolidIndex {
                raw_len: 0,
                payload: &[],
                entries: Vec::new(),
            };
        }
        let manifest = &SOLID_PACK[off..off + manifest_len];
        let payload = &SOLID_PACK[off + manifest_len..];

        let mut moff = 0usize;
        let count = read_u32_le(manifest, &mut moff).unwrap_or(0) as usize;
        let mut entries = Vec::with_capacity(count);
        for _ in 0..count {
            let Some(&kind) = manifest.get(moff) else { break };
            moff += 1;
            let Some(name_len) = read_u16_le(manifest, &mut moff).map(|v| v as usize) else { break };
            if moff + name_len > manifest.len() {
                break;
            }
            let Ok(path) = std::str::from_utf8(&manifest[moff..moff + name_len]) else { break };
            moff += name_len;
            let Some(offset) = read_u32_le(manifest, &mut moff).map(|v| v as usize) else { break };
            let Some(len) = read_u32_le(manifest, &mut moff).map(|v| v as usize) else { break };
            entries.push(SolidEntry {
                kind,
                path,
                offset,
                len,
            });
        }

        SolidIndex {
            raw_len,
            payload,
            entries,
        }
    })
}

static DECODED_SOLID_CACHE: OnceLock<Mutex<Option<Arc<Vec<u8>>>>> = OnceLock::new();

fn solid_cache_lock() -> &'static Mutex<Option<Arc<Vec<u8>>>> {
    DECODED_SOLID_CACHE.get_or_init(|| Mutex::new(None))
}

fn get_decoded_solid_buffer() -> Option<Arc<Vec<u8>>> {
    let idx = solid_index();
    if idx.payload.is_empty() {
        return None;
    }
    let lock = solid_cache_lock();
    if let Ok(guard) = lock.lock() {
        if let Some(ref arc) = *guard {
            return Some(arc.clone());
        }
    }
    let decoded = if idx.raw_len > 0 {
        zstd::bulk::decompress(idx.payload, idx.raw_len)
            .or_else(|_| zstd::stream::decode_all(idx.payload))
            .ok()?
    } else {
        zstd::stream::decode_all(idx.payload).ok()?
    };
    let arc = Arc::new(decoded);
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(arc.clone());
    }
    Some(arc)
}

/// Releases the cached decompressed asset buffer so idle memory stays near zero.
pub fn trim_asset_cache() {
    if let Some(lock) = DECODED_SOLID_CACHE.get() {
        if let Ok(mut guard) = lock.lock() {
            *guard = None;
        }
    }
}

pub fn get_seed_bytes(rel_path: &str) -> Option<Vec<u8>> {
    let norm = rel_path.replace('\\', "/");
    let norm = norm.trim_start_matches('/');
    let idx = solid_index();
    let entry = idx.entries.iter().find(|e| e.kind == 1 && e.path == norm)?;
    let buf = get_decoded_solid_buffer()?;
    buf.get(entry.offset..entry.offset + entry.len).map(|s| s.to_vec())
}

pub fn iter_seed_paths() -> impl Iterator<Item = &'static str> {
    solid_index()
        .entries
        .iter()
        .filter(|e| e.kind == 1)
        .map(|e| e.path)
}

pub fn get_dist_bytes(rel_path: &str) -> Option<Vec<u8>> {
    let norm = rel_path.replace('\\', "/");
    let norm = norm.trim_start_matches('/');

    if norm == "quran/quran.json" {
        return decode_quran_json_bytes();
    }
    if norm == "sahabah/sahabah_data.json" {
        return get_seed_bytes("Sahabah/sahabah_data.json");
    }
    if norm == "sahabah/tabiin_data.json" {
        return get_seed_bytes("Sahabah/tabiin_data.json");
    }

    let idx = solid_index();
    let entry = idx.entries.iter().find(|e| e.kind == 0 && e.path == norm)?;
    let buf = get_decoded_solid_buffer()?;
    buf.get(entry.offset..entry.offset + entry.len).map(|s| s.to_vec())
}

fn read_uvarint(b: &[u8], off: &mut usize) -> Option<usize> {
    let mut val = 0usize;
    let mut shift = 0u32;
    loop {
        let byte = *b.get(*off)?;
        *off += 1;
        val |= ((byte & 0x7F) as usize) << shift;
        if byte & 0x80 == 0 {
            return Some(val);
        }
        shift += 7;
        if shift >= 35 {
            return None;
        }
    }
}

fn push_json_escaped(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn push_json_escaped_lut(out: &mut String, indices: &[u8], lut: &[char]) -> Option<()> {
    out.push('"');
    for &idx in indices {
        let ch = *lut.get(idx as usize)?;
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    Some(())
}

pub fn decode_quran_json_bytes() -> Option<Vec<u8>> {
    if QURAN_PACK.len() < 6 || &QURAN_PACK[..4] != b"AJQK" {
        return None;
    }
    let mode = QURAN_PACK[4];
    let inner = zstd::stream::decode_all(&QURAN_PACK[5..]).ok()?;
    if mode == 0 {
        return Some(inner);
    }
    if mode != 1 && mode != 2 {
        return None;
    }

    let mut off = 0usize;
    let surah_count = read_uvarint(&inner, &mut off)?;
    struct SurahMeta {
        number: u16,
        revelation_type: &'static str,
        ayah_count: u16,
        name: String,
        name_plain: String,
    }
    let mut surahs = Vec::with_capacity(surah_count);
    for _ in 0..surah_count {
        let num = read_u16_le(&inner, &mut off)?;
        let rev_byte = *inner.get(off)?;
        off += 1;
        let rev = if rev_byte == 1 { "medinan" } else { "meccan" };
        let ayah_cnt = read_u16_le(&inner, &mut off)?;
        let n_len = read_uvarint(&inner, &mut off)?;
        if off + n_len > inner.len() {
            return None;
        }
        let name = std::str::from_utf8(&inner[off..off + n_len]).ok()?.to_string();
        off += n_len;
        let np_len = read_uvarint(&inner, &mut off)?;
        if off + np_len > inner.len() {
            return None;
        }
        let name_plain = std::str::from_utf8(&inner[off..off + np_len]).ok()?.to_string();
        off += np_len;
        surahs.push(SurahMeta {
            number: num,
            revelation_type: rev,
            ayah_count: ayah_cnt,
            name,
            name_plain,
        });
    }

    let lut_len = *inner.get(off)? as usize;
    off += 1;
    let mut lut = Vec::with_capacity(lut_len);
    for _ in 0..lut_len {
        let cp = read_u32_le(&inner, &mut off)?;
        lut.push(char::from_u32(cp)?);
    }

    let total_ayat: usize = surahs.iter().map(|s| s.ayah_count as usize).sum();
    let mut uthmani_slices: Vec<&[u8]> = Vec::with_capacity(total_ayat);
    let mut plain_slices: Vec<&[u8]> = Vec::with_capacity(total_ayat);

    if mode == 1 {
        for _ in 0..total_ayat {
            let len = read_uvarint(&inner, &mut off)?;
            if off + len > inner.len() {
                return None;
            }
            uthmani_slices.push(&inner[off..off + len]);
            off += len;
        }
        for _ in 0..total_ayat {
            let len = read_uvarint(&inner, &mut off)?;
            if off + len > inner.len() {
                return None;
            }
            plain_slices.push(&inner[off..off + len]);
            off += len;
        }
    } else {
        for _ in 0..total_ayat {
            let start = off;
            let rel = inner[off..].iter().position(|&b| b == 0xFF)?;
            uthmani_slices.push(&inner[start..start + rel]);
            off = start + rel + 1;
        }
        for _ in 0..total_ayat {
            let start = off;
            let rel = inner[off..].iter().position(|&b| b == 0xFF)?;
            plain_slices.push(&inner[start..start + rel]);
            off = start + rel + 1;
        }
    }

    use std::fmt::Write;
    let mut json_out = String::with_capacity(2_460_000);
    json_out.push_str(r#"{"surahs":["#);
    for (i, s) in surahs.iter().enumerate() {
        if i > 0 {
            json_out.push(',');
        }
        let _ = write!(json_out, r#"{{"number":{},"name":"#, s.number);
        push_json_escaped(&mut json_out, &s.name);
        json_out.push_str(r#","namePlain":"#);
        push_json_escaped(&mut json_out, &s.name_plain);
        let _ = write!(
            json_out,
            r#","revelationType":"{}","ayahCount":{}}}"#,
            s.revelation_type, s.ayah_count
        );
    }
    json_out.push_str(r#"],"ayat":["#);

    let mut idx = 0usize;
    for s in &surahs {
        for ayah_num in 1..=s.ayah_count {
            if idx > 0 {
                json_out.push(',');
            }
            let _ = write!(json_out, r#"{{"surah":{},"ayah":{},"textUthmani":"#, s.number, ayah_num);
            push_json_escaped_lut(&mut json_out, uthmani_slices[idx], &lut)?;
            json_out.push_str(r#","textPlain":"#);
            push_json_escaped_lut(&mut json_out, plain_slices[idx], &lut)?;
            json_out.push('}');
            idx += 1;
        }
    }
    json_out.push_str("]}");

    Some(json_out.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quran_pack_roundtrips_114_surahs_and_6236_ayat_losslessly() {
        let decoded = decode_quran_json_bytes().expect("decode quran pack");
        let parsed: serde_json::Value = serde_json::from_slice(&decoded).expect("valid quran json");
        let orig_path = std::path::Path::new("../public/quran/quran.json");
        if orig_path.is_file() {
            let orig_bytes = std::fs::read(orig_path).unwrap();
            let orig: serde_json::Value = serde_json::from_slice(&orig_bytes).unwrap();
            assert_eq!(parsed, orig);
        } else {
            assert_eq!(parsed["surahs"].as_array().unwrap().len(), 114);
            assert_eq!(parsed["ayat"].as_array().unwrap().len(), 6236);
        }
    }

    #[test]
    fn seed_pack_contains_sahabah_and_tabiin_and_settings() {
        assert!(get_seed_bytes("settings.json").is_some());
        assert!(get_seed_bytes("Sahabah/sahabah_data.json").is_some());
        assert!(get_seed_bytes("Sahabah/tabiin_data.json").is_some());
    }
}
