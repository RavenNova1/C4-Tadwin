use crate::db::masail::normalize_arabic_for_fts;
use crate::error::{ApiResult, AppError};
use serde::{Deserialize, Serialize};
#[cfg(test)]
use std::io;

#[cfg(test)]
pub const HADITH_DB_SCHEMA_VERSION: &str = "2";
#[cfg(test)]
pub const HADITH_BUCKET_SIZE: usize = 64;
#[cfg(test)]
pub const NARRATOR_BUCKET_SIZE: usize = 128;

pub const CANONICAL_NINE_BOOKS: &[(i64, &str, &str)] = &[
    (1, "صحيح البخاري", "البخاري"),
    (2, "صحيح مسلم", "مسلم"),
    (3, "سنن أبي داود", "أبو داود"),
    (4, "جامع الترمذي", "الترمذي"),
    (5, "سنن النسائي", "النسائي"),
    (6, "سنن ابن ماجه", "ابن ماجه"),
    (7, "موطأ الإمام مالك", "موطأ مالك"),
    (8, "مسند أحمد بن حنبل", "مسند أحمد"),
    (9, "مسند الدارمي", "الدارمي"),
];

#[cfg(test)]
pub const HADITH_DB_SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    short_name TEXT NOT NULL,
    hadith_count INTEGER NOT NULL DEFAULT 0,
    min_id INTEGER NOT NULL DEFAULT 0,
    max_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hadith_buckets (
    bucket_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS hadiths (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL,
    chapter_id INTEGER NOT NULL,
    takhreej_group_id INTEGER,
    bucket_id INTEGER NOT NULL,
    bucket_idx INTEGER NOT NULL,
    chains_blob BLOB NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS hadiths_fts USING fts5(
    sanad_norm,
    matn_norm,
    content='',
    detail=column,
    tokenize='unicode61 remove_diacritics 0'
);

CREATE TABLE IF NOT EXISTS narrator_buckets (
    bucket_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS narrators (
    id INTEGER PRIMARY KEY,
    tier INTEGER NOT NULL,
    birth_num REAL,
    death_num REAL,
    bucket_id INTEGER NOT NULL,
    bucket_idx INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS narrators_fts USING fts5(
    name_norm,
    content='',
    detail=column,
    tokenize='unicode61 remove_diacritics 0'
);

CREATE TABLE IF NOT EXISTS narrator_hadiths (
    rawi_id INTEGER PRIMARY KEY,
    hadith_ids_blob BLOB NOT NULL
);
"#;

#[cfg(test)]
pub const HADITH_DB_INDEXES_SQL: &str = r#"
CREATE INDEX IF NOT EXISTS idx_hadiths_takhreej ON hadiths(takhreej_group_id) WHERE takhreej_group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_narrators_tier ON narrators(tier);
"#;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct NarratorRecord {
    pub id: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub shuhrah: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub laqab: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub kunyah: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub nasab: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place_iqama: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub selat_karaba: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub aqeedah: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub date_birth: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub date_death: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place_birth: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place_death: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place_travel: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub date_travel: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub tabaqah: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub grade_ibn_hajar: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub grade_thahabi: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub grade_fallback: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub places: Vec<String>,
}

/// Normalizes Arabic text for Hadith FTS5 indexing (tashkeel/tatweel removal + hamza/ya/ta unification).
pub fn normalize_hadith_arabic_for_fts(input: &str) -> String {
    let base = normalize_arabic_for_fts(input);
    let mut out = String::with_capacity(base.len());
    for ch in base.chars() {
        match ch {
            'ؤ' => out.push('و'),
            'ئ' => out.push('ي'),
            other => out.push(other),
        }
    }
    out
}

pub fn tokenize_fts_words(input: &str) -> Vec<&str> {
    input
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Strips bracketed page markers like `[1/6]` from text cleanly for FTS span/phrase matching.
pub fn strip_bracketed_markers(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '[' {
            let mut look = String::new();
            let mut closed = false;
            while let Some(&nc) = chars.peek() {
                chars.next();
                if nc == ']' {
                    closed = true;
                    break;
                }
                look.push(nc);
                if look.len() > 24 {
                    break;
                }
            }
            if closed && look.chars().all(|x| x.is_ascii_digit() || x == '/' || x == '-') {
                out.push(' ');
                continue;
            }
            out.push('[');
            out.push_str(&look);
            if closed {
                out.push(']');
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Strips an exact `matn_norm` slice (or exact token span after marker/punctuation cleanup)
/// from `hadith_norm` so FTS5 avoids duplicating Matn words in `sanad_norm` without dropping any unmatched word.
pub fn split_sanad_and_matn_for_fts(hadith_norm: &str, matn_norm: &str) -> (String, String) {
    let m = matn_norm.trim();
    if m.len() >= 16 {
        if let Some(pos) = hadith_norm.find(m) {
            let mut sanad = String::with_capacity(hadith_norm.len().saturating_sub(m.len()) + 1);
            sanad.push_str(hadith_norm[..pos].trim_end());
            let tail = hadith_norm[pos + m.len()..].trim();
            if !tail.is_empty() {
                if !sanad.is_empty() {
                    sanad.push(' ');
                }
                sanad.push_str(tail);
            }
            return (sanad, m.to_string());
        }

        // Token-verified span match (tolerates `[1/7]` page markers, braces, and punctuation differences)
        let h_clean = strip_bracketed_markers(hadith_norm);
        let h_tokens = tokenize_fts_words(&h_clean);
        let m_tokens = tokenize_fts_words(m);
        if m_tokens.len() >= 4 && h_tokens.len() >= m_tokens.len() {
            if let Some(pos) = h_tokens.windows(m_tokens.len()).position(|w| w == m_tokens.as_slice()) {
                let mut sanad_tokens = Vec::with_capacity(h_tokens.len() - m_tokens.len());
                sanad_tokens.extend_from_slice(&h_tokens[..pos]);
                sanad_tokens.extend_from_slice(&h_tokens[pos + m_tokens.len()..]);
                return (sanad_tokens.join(" "), m.to_string());
            }
        }
    }
    (hadith_norm.to_string(), m.to_string())
}

fn classify_single_verdict(grade_norm: &str) -> Option<u8> {
    if grade_norm.is_empty() {
        return None;
    }
    if grade_norm.contains("مختلف في صحبته") {
        return Some(11);
    }
    if grade_norm.contains("صحابي")
        || grade_norm.contains("صحابه")
        || grade_norm.contains("صحبه")
        || grade_norm.contains("صحابيه")
        || grade_norm.contains("ام المومنين")
        || grade_norm.contains("امير المومنين")
        || grade_norm.contains("خليفه رسول الله")
        || grade_norm.contains("صاحب رسول الله")
        || grade_norm.contains("شهد بدرا")
        || grade_norm.contains("بيعه الرضوان")
        || grade_norm.contains("المكثرين من الصحابه")
    {
        return Some(1);
    }
    // Hard disqualifiers take precedence over everything except explicit negations
    if !grade_norm.contains("لا يتهم")
        && (grade_norm.contains("كذب") || grade_norm.contains("وضاع") || grade_norm.contains("متهم"))
    {
        return Some(13);
    }
    if grade_norm.contains("متروك") || grade_norm.contains("منكر") {
        return Some(12);
    }
    if !grade_norm.contains("ليس بضعيف")
        && !grade_norm.contains("غير ضعيف")
        && (grade_norm.contains("ضعيف") || grade_norm.contains(" ضعف"))
    {
        return Some(10);
    }

    // Core trustworthiness takes precedence over benign caveats (e.g. "ثقة حافظ ... ربما دلس / تغير بأخرة")
    let negated_thiqah = grade_norm.contains("ليس بثقه") || grade_norm.contains("غير ثقه");
    if !negated_thiqah
        && (grade_norm.contains("ثقه ثبت")
            || grade_norm.contains("حافظ")
            || grade_norm.contains("ثقه ثقه")
            || grade_norm.contains("ثقه ضابط")
            || grade_norm.contains("امام")
            || grade_norm.contains("حجه"))
    {
        return Some(2);
    }
    if !negated_thiqah && grade_norm.contains("ثقه") {
        return Some(3);
    }
    if grade_norm.contains("صدوق") {
        if grade_norm.contains("يخطي")
            || grade_norm.contains("يهم")
            || grade_norm.contains("اوهام")
            || grade_norm.contains("غلط")
            || grade_norm.contains("تغير")
            || grade_norm.contains("اختلط")
            || grade_norm.contains("دلس")
            || grade_norm.contains("تدليس")
        {
            return Some(5);
        }
        return Some(4);
    }

    // Only narrators without explicit ثقة / صدوق fall into standalone caution/weak/unknown tiers
    if grade_norm.contains("مجهول")
        || grade_norm.contains("مستور")
        || grade_norm.contains("لا يعرف")
        || grade_norm.contains("لا تعرف")
    {
        return Some(11);
    }
    if grade_norm.contains("تغير") || grade_norm.contains("اختلط") || grade_norm.contains("وخلط") {
        return Some(7);
    }
    if grade_norm.contains("دلس") || grade_norm.contains("تدليس") {
        return Some(8);
    }
    if grade_norm.contains("لين") && !grade_norm.contains("اولين") {
        return Some(9);
    }
    if grade_norm.contains("مقبول") || grade_norm.contains("شيخ") || grade_norm.contains("باس") {
        return Some(6);
    }
    Some(14)
}

/// Classifies a narrator's Taqrib / Dhahabi verdict strings (with tabaqah) into a canonical tier `1..=15`.
pub fn classify_narrator_tier(
    grade_ibn_hajar: &str,
    grade_fallback: &str,
    grade_thahabi: &str,
    tabaqah: &str,
) -> u8 {
    let tab_norm = normalize_hadith_arabic_for_fts(tabaqah);
    let tab_norm = tab_norm.trim();

    let n_hajar = normalize_hadith_arabic_for_fts(grade_ibn_hajar);
    let n_fallback = normalize_hadith_arabic_for_fts(grade_fallback);
    let n_thahabi = normalize_hadith_arabic_for_fts(grade_thahabi);

    let verdicts = [
        classify_single_verdict(n_hajar.trim()),
        classify_single_verdict(n_fallback.trim()),
        classify_single_verdict(n_thahabi.trim()),
    ];

    // Prefer Companion recognition across any column unless explicitly "مختلف في صحبته"
    if verdicts.iter().any(|v| *v == Some(11)) {
        return 11;
    }
    if verdicts.iter().any(|v| *v == Some(1))
        || tab_norm.contains("صحابي")
        || tab_norm.contains("صحابيه")
    {
        return 1;
    }

    // Pick first decisive tier (< 14), falling back to 14 ("أخرى") if text exists, or 15 if all empty
    if let Some(decisive) = verdicts.iter().flatten().copied().find(|&t| t != 14) {
        return decisive;
    }
    if verdicts.iter().any(Option::is_some) {
        return 14;
    }
    15
}

pub fn narrator_tier_label_ar(tier: u8) -> &'static str {
    match tier {
        1 => "صحابي",
        2 => "ثقة ثبت / حافظ",
        3 => "ثقة",
        4 => "صدوق",
        5 => "صدوق له أوهام",
        6 => "مقبول / لا بأس به",
        7 => "تغير أو اختلط",
        8 => "مدلس",
        9 => "لين الحديث",
        10 => "ضعيف",
        11 => "مجهول / مستور",
        12 => "متروك / منكر",
        13 => "كذاب / متهم",
        14 => "درجة أخرى",
        _ => "غير محدد",
    }
}

pub fn encode_uvarint(mut val: u32, out: &mut Vec<u8>) {
    while val >= 0x80 {
        out.push((val as u8 & 0x7f) | 0x80);
        val >>= 7;
    }
    out.push(val as u8);
}

pub fn decode_uvarint(input: &[u8], cursor: &mut usize) -> ApiResult<u32> {
    let mut result = 0u32;
    let mut shift = 0u32;
    while *cursor < input.len() {
        let byte = input[*cursor];
        *cursor += 1;
        if shift >= 32 || (shift == 28 && byte > 0x0f) {
            return Err(AppError::internal("Corrupt uvarint overflow"));
        }
        result |= ((byte & 0x7f) as u32) << shift;
        if (byte & 0x80) == 0 {
            return Ok(result);
        }
        shift += 7;
    }
    Err(AppError::internal("Unexpected EOF decoding uvarint"))
}

pub fn encode_chains(chains: &[Vec<u32>]) -> Vec<u8> {
    let total_links: usize = chains.iter().map(|c| c.len()).sum();
    let mut out = Vec::with_capacity(2 + chains.len() * 2 + total_links * 2);
    encode_uvarint(chains.len() as u32, &mut out);
    for chain in chains {
        encode_uvarint(chain.len() as u32, &mut out);
        for &rawi_id in chain {
            encode_uvarint(rawi_id, &mut out);
        }
    }
    out
}

pub fn decode_chains(bytes: &[u8]) -> ApiResult<Vec<Vec<u32>>> {
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    let mut cursor = 0usize;
    let num_chains = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut chains = Vec::with_capacity(num_chains);
    for _ in 0..num_chains {
        let len = decode_uvarint(bytes, &mut cursor)? as usize;
        let mut chain = Vec::with_capacity(len);
        for _ in 0..len {
            chain.push(decode_uvarint(bytes, &mut cursor)?);
        }
        chains.push(chain);
    }
    Ok(chains)
}

pub fn encode_delta_sorted_ids(ids: &[u32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(ids.len() * 2);
    let mut prev = 0u32;
    for &id in ids {
        let delta = id.saturating_sub(prev);
        encode_uvarint(delta, &mut out);
        prev = id;
    }
    out
}

pub fn decode_delta_sorted_ids(bytes: &[u8]) -> ApiResult<Vec<u32>> {
    let mut out = Vec::new();
    let mut cursor = 0usize;
    let mut prev = 0u32;
    while cursor < bytes.len() {
        let delta = decode_uvarint(bytes, &mut cursor)?;
        prev = prev
            .checked_add(delta)
            .ok_or_else(|| AppError::internal("Corrupt delta-varint ID overflow"))?;
        out.push(prev);
    }
    Ok(out)
}

pub fn is_diacritic_or_tatweel(ch: char) -> bool {
    matches!(
        ch,
        '\u{0610}'..='\u{061A}'
            | '\u{064B}'..='\u{065F}'
            | '\u{0670}'
            | '\u{06D6}'..='\u{06ED}'
            | '\u{0640}'
    )
}

const COMMON_TASHKEEL_MARKS: &[char] = &[
    '\u{064E}', // 0: Fatha
    '\u{0650}', // 1: Kasra
    '\u{064F}', // 2: Damma
    '\u{0652}', // 3: Sukun
    '\u{0651}', // 4: Shadda
    '\u{064B}', // 5: Fathatan
    '\u{064D}', // 6: Kasratan
    '\u{064C}', // 7: Dammatan
    '\u{0670}', // 8: Superscript Alef
    '\u{0640}', // 9: Tatweel
    '\u{0653}', // 10: Maddah Above
    '\u{0654}', // 11: Hamza Above
    '\u{0655}', // 12: Hamza Below
    '\u{0656}', // 13: Subscript Alef
    '\u{0657}', // 14: Inverted Damma
    '\u{0658}', // 15: Mark Noon Ghunna
    '\u{0659}', // 16: Zwarakay
    '\u{065A}', // 17: Vowel Sign Small V Above
    '\u{065B}', // 18: Vowel Sign Inverted Small V Above
    '\u{065C}', // 19: Vowel Sign Dot Below
    '\u{065D}', // 20: Reversed Damma
    '\u{065E}', // 21: Fatha With Two Dots
    '\u{065F}', // 22: Wavy Hamza Below
    '\u{0618}', // 23: Small Fatha
    '\u{0619}', // 24: Small Damma
    '\u{061A}', // 25: Small Kasra
    '\u{06DF}', // 26: Small High Rounded Zero
    '\u{06DC}', // 27: Small High Seen
];

fn mark_index(ch: char) -> Option<u8> {
    COMMON_TASHKEEL_MARKS
        .iter()
        .position(|&m| m == ch)
        .map(|i| i as u8)
}

fn push_mark_op(ch: char, advance_slot: bool, out: &mut Vec<u8>) {
    let adv_flag = if advance_slot { 0x40u8 } else { 0x00u8 };
    if let Some(idx) = mark_index(ch) {
        out.push(adv_flag | idx);
    } else {
        out.push(adv_flag | 0x3Fu8);
        let mut buf = [0u8; 4];
        let s = ch.encode_utf8(&mut buf);
        encode_uvarint(s.len() as u32, out);
        out.extend_from_slice(s.as_bytes());
    }
}

fn flush_skip_ops(skip: &mut u32, out: &mut Vec<u8>) {
    while *skip > 0 {
        let chunk = (*skip).min(128);
        out.push(0x80u8 | ((chunk - 1) as u8));
        *skip -= chunk;
    }
}

/// Splits Arabic text into `(base_without_diacritics, compact_marks_blob)` with 100% lossless recovery,
/// encoding almost every diacritic as a single byte and runs of unadorned characters as 1 skip byte.
pub fn split_tashkeel_lossless(input: &str) -> (String, Vec<u8>) {
    if input.is_empty() {
        return (String::new(), Vec::new());
    }
    let mut base = String::with_capacity(input.len());
    let mut marks_blob = Vec::with_capacity(input.len() / 2);
    let mut skip: u32 = 0;
    let mut pending: Vec<char> = Vec::with_capacity(4);

    for ch in input.chars() {
        if is_diacritic_or_tatweel(ch) {
            pending.push(ch);
        } else {
            if !pending.is_empty() {
                flush_skip_ops(&mut skip, &mut marks_blob);
                let last_idx = pending.len() - 1;
                for (i, &m) in pending.iter().enumerate() {
                    push_mark_op(m, i == last_idx, &mut marks_blob);
                }
                pending.clear();
            } else {
                skip += 1;
            }
            base.push(ch);
        }
    }

    if !pending.is_empty() {
        flush_skip_ops(&mut skip, &mut marks_blob);
        for &m in &pending {
            push_mark_op(m, false, &mut marks_blob);
        }
    }

    (base, marks_blob)
}

pub fn reconstruct_tashkeel_lossless(base: &str, marks_blob: &[u8]) -> ApiResult<String> {
    if marks_blob.is_empty() {
        return Ok(base.to_string());
    }
    let mut out = String::with_capacity(base.len() + marks_blob.len() * 2);
    let mut base_chars = base.chars();
    let mut cursor = 0usize;

    while cursor < marks_blob.len() {
        let op = marks_blob[cursor];
        cursor += 1;
        if op >= 0x80 {
            let count = ((op & 0x7F) as usize) + 1;
            for _ in 0..count {
                let ch = base_chars
                    .next()
                    .ok_or_else(|| AppError::internal("Tashkeel skip exceeded base length"))?;
                out.push(ch);
            }
        } else {
            let advance = (op & 0x40) != 0;
            let code = op & 0x3F;
            if code == 0x3F {
                let len = decode_uvarint(marks_blob, &mut cursor)? as usize;
                if cursor + len > marks_blob.len() {
                    return Err(AppError::internal("Corrupt escaped tashkeel mark slice"));
                }
                let s = std::str::from_utf8(&marks_blob[cursor..cursor + len])
                    .map_err(|e| AppError::internal(format!("Invalid UTF-8 in tashkeel escape: {e}")))?;
                out.push_str(s);
                cursor += len;
            } else {
                let mark_ch = *COMMON_TASHKEEL_MARKS
                    .get(code as usize)
                    .ok_or_else(|| AppError::internal("Unknown compact tashkeel code"))?;
                out.push(mark_ch);
            }
            if advance {
                let ch = base_chars
                    .next()
                    .ok_or_else(|| AppError::internal("Tashkeel advance exceeded base length"))?;
                out.push(ch);
            }
        }
    }

    for ch in base_chars {
        out.push(ch);
    }
    Ok(out)
}

#[cfg(test)]
pub fn pack_hadith_texts(hadith_txt: &str, matn: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(hadith_txt.len() + matn.len() + 8);
    encode_uvarint(hadith_txt.len() as u32, &mut out);
    out.extend_from_slice(hadith_txt.as_bytes());
    encode_uvarint(matn.len() as u32, &mut out);
    out.extend_from_slice(matn.as_bytes());
    out
}

#[cfg(test)]
pub fn unpack_hadith_texts(bytes: &[u8]) -> ApiResult<(String, String)> {
    let mut cursor = 0usize;
    let txt_len = decode_uvarint(bytes, &mut cursor)? as usize;
    if cursor + txt_len > bytes.len() {
        return Err(AppError::internal("Corrupt hadith_txt length"));
    }
    let hadith_txt = String::from_utf8(bytes[cursor..cursor + txt_len].to_vec())
        .map_err(|e| AppError::internal(format!("Invalid UTF-8 in hadith_txt: {e}")))?;
    cursor += txt_len;

    let matn_len = decode_uvarint(bytes, &mut cursor)? as usize;
    if cursor + matn_len > bytes.len() {
        return Err(AppError::internal("Corrupt matn length"));
    }
    let matn = String::from_utf8(bytes[cursor..cursor + matn_len].to_vec())
        .map_err(|e| AppError::internal(format!("Invalid UTF-8 in matn: {e}")))?;

    Ok((hadith_txt, matn))
}

/// Packs up to `HADITH_BUCKET_SIZE` `(hadithTxt, Matn)` pairs in columnar streams
/// (`all hadithTxt`, `all matn_base`, `all compact marks`) so Zstd matches `matn_base`
/// against `hadithTxt` across consecutive hadiths and entropy-codes marks homogeneously.
#[cfg(test)]
pub fn pack_hadith_bucket(items: &[(String, String)]) -> Vec<u8> {
    let est: usize = items.iter().map(|(t, m)| t.len() + m.len() + 12).sum();
    let mut out = Vec::with_capacity(est + 8);
    let mut bases: Vec<String> = Vec::with_capacity(items.len());
    let mut marks_list: Vec<Vec<u8>> = Vec::with_capacity(items.len());

    encode_uvarint(items.len() as u32, &mut out);
    for (hadith_txt, matn) in items {
        encode_uvarint(hadith_txt.len() as u32, &mut out);
        out.extend_from_slice(hadith_txt.as_bytes());
        let (base, marks) = split_tashkeel_lossless(matn);
        bases.push(base);
        marks_list.push(marks);
    }
    for base in &bases {
        encode_uvarint(base.len() as u32, &mut out);
        out.extend_from_slice(base.as_bytes());
    }
    for marks in &marks_list {
        encode_uvarint(marks.len() as u32, &mut out);
        out.extend_from_slice(marks);
    }
    out
}

#[cfg(test)]
pub fn unpack_hadith_bucket(bytes: &[u8]) -> ApiResult<Vec<(String, String)>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;

    let mut hadith_txts = Vec::with_capacity(count);
    for _ in 0..count {
        let txt_len = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + txt_len > bytes.len() {
            return Err(AppError::internal("Corrupt bucket hadith_txt length"));
        }
        let hadith_txt = String::from_utf8(bytes[cursor..cursor + txt_len].to_vec())
            .map_err(|e| AppError::internal(format!("Invalid UTF-8 in bucket hadith_txt: {e}")))?;
        cursor += txt_len;
        hadith_txts.push(hadith_txt);
    }

    let mut matn_bases: Vec<&str> = Vec::with_capacity(count);
    for _ in 0..count {
        let base_len = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + base_len > bytes.len() {
            return Err(AppError::internal("Corrupt bucket matn_base length"));
        }
        let matn_base = std::str::from_utf8(&bytes[cursor..cursor + base_len])
            .map_err(|e| AppError::internal(format!("Invalid UTF-8 in bucket matn_base: {e}")))?;
        cursor += base_len;
        matn_bases.push(matn_base);
    }

    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let marks_len = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + marks_len > bytes.len() {
            return Err(AppError::internal("Corrupt bucket marks length"));
        }
        let marks_blob = &bytes[cursor..cursor + marks_len];
        cursor += marks_len;

        let matn = reconstruct_tashkeel_lossless(matn_bases[i], marks_blob)?;
        out.push((std::mem::take(&mut hadith_txts[i]), matn));
    }
    Ok(out)
}

#[cfg(test)]
pub fn pack_narrator_bucket(items: &[Vec<u8>]) -> Vec<u8> {
    let est: usize = items.iter().map(|b| b.len() + 4).sum();
    let mut out = Vec::with_capacity(est + 4);
    encode_uvarint(items.len() as u32, &mut out);
    for b in items {
        encode_uvarint(b.len() as u32, &mut out);
        out.extend_from_slice(b);
    }
    out
}

#[cfg(test)]
pub fn unpack_narrator_bucket(bytes: &[u8]) -> ApiResult<Vec<NarratorRecord>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        let len = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + len > bytes.len() {
            return Err(AppError::internal("Corrupt narrator bucket slice"));
        }
        let rec: NarratorRecord = serde_json::from_slice(&bytes[cursor..cursor + len])
            .map_err(|e| AppError::internal(format!("Corrupt narrator JSON in bucket: {e}")))?;
        cursor += len;
        out.push(rec);
    }
    Ok(out)
}

pub fn pack_chapters_blob(chapters: &[String]) -> Vec<u8> {
    let est: usize = chapters.iter().map(|s| s.len() + 3).sum();
    let mut out = Vec::with_capacity(est + 4);
    encode_uvarint(chapters.len() as u32, &mut out);
    for ch in chapters {
        encode_uvarint(ch.len() as u32, &mut out);
        out.extend_from_slice(ch.as_bytes());
    }
    out
}

pub fn unpack_chapters_blob(bytes: &[u8]) -> ApiResult<Vec<String>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        let len = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + len > bytes.len() {
            return Err(AppError::internal("Corrupt chapter title slice"));
        }
        let title = String::from_utf8(bytes[cursor..cursor + len].to_vec())
            .map_err(|e| AppError::internal(format!("Invalid UTF-8 in chapter title: {e}")))?;
        cursor += len;
        out.push(title);
    }
    Ok(out)
}

pub fn zstd_compress_block(data: &[u8], level: i32) -> ApiResult<Vec<u8>> {
    zstd::bulk::compress(data, level)
        .map_err(|e| AppError::internal(format!("Zstd block compress error: {e}")))
}

pub fn zstd_decompress_block(compressed: &[u8], max_decoded_bytes: usize) -> ApiResult<Vec<u8>> {
    let cap = zstd::zstd_safe::get_frame_content_size(compressed)
        .ok()
        .flatten()
        .map(|sz| sz as usize)
        .filter(|&sz| sz > 0 && sz <= max_decoded_bytes)
        .unwrap_or(max_decoded_bytes);
    zstd::bulk::decompress(compressed, cap)
        .map_err(|e| AppError::internal(format!("Zstd block decompress error: {e}")))
}

pub fn compress_with_dict(
    compressor: &mut zstd::bulk::Compressor<'_>,
    data: &[u8],
) -> ApiResult<Vec<u8>> {
    compressor
        .compress(data)
        .map_err(|e| AppError::internal(format!("Zstd dict compress error: {e}")))
}

pub fn decompress_with_dict(
    decompressor: &mut zstd::bulk::Decompressor<'_>,
    compressed: &[u8],
    max_decoded_bytes: usize,
) -> ApiResult<Vec<u8>> {
    let cap = zstd::zstd_safe::get_frame_content_size(compressed)
        .ok()
        .flatten()
        .map(|sz| sz as usize)
        .filter(|&sz| sz > 0 && sz <= max_decoded_bytes)
        .unwrap_or(max_decoded_bytes);
    decompressor
        .decompress(compressed, cap)
        .map_err(|e| AppError::internal(format!("Zstd dict decompress error: {e}")))
}

#[cfg(test)]
pub fn train_zstd_dictionary(samples: &[Vec<u8>], dict_size: usize) -> ApiResult<Vec<u8>> {
    zstd::dict::from_samples(samples, dict_size).map_err(|e: io::Error| {
        AppError::internal(format!("Failed to train Zstd dictionary: {e}"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn varint_chains_and_delta_ids_roundtrip() {
        let chains = vec![vec![4677, 4494, 5443, 6932, 2478, 3654, 5495], vec![1, 99999]];
        let encoded = encode_chains(&chains);
        assert_eq!(decode_chains(&encoded).unwrap(), chains);

        let ids = vec![5u32, 12, 108, 4500, 68560];
        let delta = encode_delta_sorted_ids(&ids);
        assert_eq!(decode_delta_sorted_ids(&delta).unwrap(), ids);
    }

    #[test]
    fn pack_and_dict_compress_roundtrip() {
        let samples: Vec<Vec<u8>> = (0..120)
            .map(|i| {
                pack_hadith_texts(
                    &format!("حدثنا الحميدي قال حدثنا سفيان رقم {i}: إنما الأعمال بالنيات"),
                    "إنما الأعمال بالنيات",
                )
            })
            .collect();
        let dict = train_zstd_dictionary(&samples, 16 * 1024).unwrap();
        let mut comp = zstd::bulk::Compressor::with_dictionary(11, &dict).unwrap();
        let mut decomp = zstd::bulk::Decompressor::with_dictionary(&dict).unwrap();

        let compressed = compress_with_dict(&mut comp, &samples[0]).unwrap();
        let decoded = decompress_with_dict(&mut decomp, &compressed, 1024 * 1024).unwrap();
        assert_eq!(decoded, samples[0]);
        let (txt, matn) = unpack_hadith_texts(&decoded).unwrap();
        assert!(txt.contains("إنما الأعمال بالنيات"));
        assert_eq!(matn, "إنما الأعمال بالنيات");
    }

    #[test]
    fn tashkeel_split_bucket_and_chapters_roundtrip_with_stacked_marks() {
        let complex = "إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى ۖ ـ";
        let (base, marks) = split_tashkeel_lossless(complex);
        assert_eq!(reconstruct_tashkeel_lossless(&base, &marks).unwrap(), complex);

        for edge in ["\u{064E}ب\u{064F}", "\u{0651}\u{064E}", &format!("{}ا\u{064E}", " ".repeat(140))] {
            let (eb, em) = split_tashkeel_lossless(edge);
            assert_eq!(reconstruct_tashkeel_lossless(&eb, &em).unwrap(), edge);
        }

        let items = vec![
            ("1 - حدثنا الحميدي... إنما الأعمال بالنيات".to_string(), complex.to_string()),
            ("2 - حدثنا عبد الله بن يوسف".to_string(), "".to_string()),
        ];
        let packed = pack_hadith_bucket(&items);
        let zst = zstd_compress_block(&packed, 19).unwrap();
        let decoded = zstd_decompress_block(&zst, 1024 * 1024).unwrap();
        assert_eq!(unpack_hadith_bucket(&decoded).unwrap(), items);

        let chaps = vec!["صحيح البخاري - بدء الوحي".to_string(), "صحيح مسلم - الإيمان".to_string()];
        let cb = pack_chapters_blob(&chaps);
        assert_eq!(unpack_chapters_blob(&cb).unwrap(), chaps);
    }

    #[test]
    fn fts_split_tolerates_markers_and_keeps_unmatched_words() {
        let full = normalize_hadith_arabic_for_fts("[1/6] قال حدثنا فلان: إنما الأعمال بالنيات");
        let matn = normalize_hadith_arabic_for_fts("إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ");
        let (sanad, matn_out) = split_sanad_and_matn_for_fts(&full, &matn);
        assert!(!sanad.contains("بالنيات"));
        assert!(sanad.contains("فلان"));
        assert!(matn_out.contains("بالنيات"));

        // Divergent matn wording must retain full hadith text in sanad_norm
        let (s2, _) = split_sanad_and_matn_for_fts("حدثنا فلان كلمه فريده جدا", "نص مختلف تماما بالمره عن الاول");
        assert!(s2.contains("فريده"));
    }

    #[test]
    fn narrator_tier_classifies_taqrib_grades() {
        assert_eq!(classify_narrator_tier("صحابي", "", "", "صحابي"), 1);
        assert_eq!(classify_narrator_tier("أمير المؤمنين مشهور", "", "", "صحابي"), 1);
        assert_eq!(classify_narrator_tier("خليفة رسول الله صلى الله عليه وسلم", "", "صحابي", ""), 1);
        assert_eq!(classify_narrator_tier("ثقة حافظ", "", "", "السابعة"), 2);
        assert_eq!(classify_narrator_tier("ثقة عابد", "", "", "التاسعة"), 3);
        assert_eq!(classify_narrator_tier("صدوق", "", "", "السادسة"), 4);
        assert_eq!(classify_narrator_tier("صدوق يخطئ", "", "", "السابعة"), 5);
        assert_eq!(classify_narrator_tier("مقبول", "", "", "السادسة"), 6);
        assert_eq!(classify_narrator_tier("ضعيف", "", "", "السابعة"), 10);
        assert_eq!(classify_narrator_tier("متروك", "", "", "الثامنة"), 12);
        assert_eq!(classify_narrator_tier("", "", "", ""), 15);
        // Bukhari/Muslim imams whose Taqrib entries mention minor late change or occasional tadlis
        assert_eq!(
            classify_narrator_tier(
                "ثقة حافظ فقيه إمام حجة إلا أنه تغير حفظه بأخرة وكان ربما دلس",
                "",
                "",
                "من رؤوس الطبقة الثامنة"
            ),
            2
        );
        assert_eq!(
            classify_narrator_tier("ثقة حافظ عارف بالقراءات ورع لكنه يدلس", "", "", "الخامسة"),
            2
        );
        assert_eq!(
            classify_narrator_tier("ثقة فقيه ربما دلس", "", "", "الخامسة"),
            3
        );
        assert_eq!(
            classify_narrator_tier("ثقة مكثر عابد اختلط بأخرة", "", "", "الثالثة"),
            3
        );
        // Unqualified narrators still land in caution tiers
        assert_eq!(classify_narrator_tier("لين الحديث", "", "", "السابعة"), 9);
        assert_eq!(classify_narrator_tier("مدلس", "", "", "السابعة"), 8);
        assert_eq!(classify_narrator_tier("اختلط بأخرة", "", "", "السابعة"), 7);
    }
}
