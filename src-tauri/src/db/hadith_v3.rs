use crate::db::hadith_codec::{
    decode_chains, decode_delta_sorted_ids, decode_uvarint, encode_chains,
    encode_delta_sorted_ids, encode_uvarint, is_diacritic_or_tatweel, pack_chapters_blob,
    reconstruct_tashkeel_lossless, split_tashkeel_lossless, tokenize_fts_words, unpack_chapters_blob,
    zstd_compress_block, NarratorRecord,
};
use crate::error::{ApiResult, AppError};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

pub const HADITH_V3_SCHEMA_VERSION: &str = "3";
pub const HADITH_V3_BUCKET_SIZE: usize = 512;
pub const NARRATOR_V3_BUCKET_SIZE: usize = 512;
pub const CII_TERMS_PER_BUCKET: usize = 256;
pub const CII_HOT_DF_THRESHOLD: usize = 1024;
pub const VOCAL_DICT_MAX_ENTRIES: usize = 16_384;

pub const HADITH_V3_SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS hadith_buckets (
    bucket_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS chain_buckets (
    bucket_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS narrator_buckets (
    bucket_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS cii_buckets (
    bucket_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS cii_hot (
    term_id INTEGER PRIMARY KEY,
    data_zstd BLOB NOT NULL
);
"#;

// =============================================================================
// 1. 1-Byte Bijective Arabic UTF-8 Folding
// =============================================================================

// Frequent verbatim Arabic phrases mapped greedily to 0xE6..=0xFF (26 slots).
// Never overlap with 0x7F (escape) or 0x80..=0xE5 (single Arabic chars U+060C..U+0671).
const FOLD_PHRASES: [&str; 26] = [
    "صلى الله عليه وسلم",
    "رضي الله عنه",
    "رسول الله ",
    "رضي الله عنهم",
    "حدثنا ",
    "أخبرنا ",
    "أنبأنا ",
    "سمعت ",
    "عبد الله ",
    "بن عبد ",
    "عليه وسلم",
    "بن أبي ",
    "يقول ",
    "قال ",
    "عن ",
    "بن ",
    "في ",
    "من ",
    "ما ",
    "لا ",
    "إن ",
    "أن ",
    "على ",
    "إلى ",
    "ال",
    "ين",
];

pub fn arabic_fold(input: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut rest = input;
    while !rest.is_empty() {
        if let Some((idx, phrase)) = FOLD_PHRASES
            .iter()
            .enumerate()
            .find(|(_, p)| rest.starts_with(*p))
        {
            out.push(0xE6u8 + idx as u8);
            rest = &rest[phrase.len()..];
            continue;
        }
        let ch = rest.chars().next().unwrap();
        let cp = ch as u32;
        if cp < 0x7F {
            out.push(cp as u8);
        } else if (0x060C..=0x0671).contains(&cp) {
            out.push(0x80u8 + (cp - 0x060C) as u8);
        } else {
            out.push(0x7Fu8);
            let mut buf = [0u8; 4];
            let s = ch.encode_utf8(&mut buf);
            out.extend_from_slice(s.as_bytes());
        }
        rest = &rest[ch.len_utf8()..];
    }
    out
}

pub fn arabic_unfold(bytes: &[u8]) -> ApiResult<String> {
    let mut out = String::with_capacity(bytes.len() * 2);
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        i += 1;
        if b < 0x7F {
            out.push(b as char);
        } else if b == 0x7F {
            if i >= bytes.len() {
                return Err(AppError::internal("Truncated UTF-8 escape in arabic_unfold"));
            }
            let b0 = bytes[i];
            let char_len = if (b0 & 0x80) == 0 {
                1
            } else if (b0 & 0xE0) == 0xC0 {
                2
            } else if (b0 & 0xF0) == 0xE0 {
                3
            } else if (b0 & 0xF8) == 0xF0 {
                4
            } else {
                return Err(AppError::internal("Invalid UTF-8 lead byte in arabic_unfold"));
            };
            if i + char_len > bytes.len() {
                return Err(AppError::internal("Truncated UTF-8 char in arabic_unfold"));
            }
            let s = std::str::from_utf8(&bytes[i..i + char_len])
                .map_err(|e| AppError::internal(format!("Invalid escaped UTF-8 in arabic_unfold: {e}")))?;
            out.push_str(s);
            i += char_len;
        } else if b <= 0xE5 {
            let cp = 0x060Cu32 + (b - 0x80) as u32;
            let ch = char::from_u32(cp)
                .ok_or_else(|| AppError::internal("Invalid Arabic codepoint in arabic_unfold"))?;
            out.push(ch);
        } else {
            let phrase = FOLD_PHRASES[(b - 0xE6) as usize];
            out.push_str(phrase);
        }
    }
    Ok(out)
}

// =============================================================================
// 2. Matn Base Diff Against hadithTxt (100% Exact)
// =============================================================================

fn find_char_aligned_anchor(h: &str, m: &str) -> Option<usize> {
    let m_bytes = m.as_bytes();
    if m_bytes.len() < 12 {
        return None;
    }
    let offsets = [0usize, m_bytes.len() / 4, m_bytes.len() / 2];
    for &off in &offsets {
        let mut aligned = off;
        while aligned < m_bytes.len() && !m.is_char_boundary(aligned) {
            aligned += 1;
        }
        let mut end = aligned + 12;
        while end < m_bytes.len() && !m.is_char_boundary(end) {
            end += 1;
        }
        if end <= m_bytes.len() {
            let needle = &m[aligned..end];
            if let Some(pos) = h.find(needle) {
                return Some(pos.saturating_sub(aligned));
            }
        }
    }
    None
}

fn push_copy_op(len: usize, out: &mut Vec<u8>) {
    let mut rem = len;
    while rem > 0 {
        if rem <= 127 {
            out.push(rem as u8);
            break;
        }
        out.push(0x80u8);
        encode_uvarint(rem as u32, out);
        rem = 0;
    }
}

pub fn encode_matn_base_diff(hadith_txt: &str, matn_base: &str) -> Vec<u8> {
    if matn_base.is_empty() {
        return vec![0x00u8];
    }
    if let Some(pos) = hadith_txt.find(matn_base) {
        let mut out = Vec::with_capacity(9);
        out.push(0x01u8);
        encode_uvarint(pos as u32, &mut out);
        encode_uvarint(matn_base.len() as u32, &mut out);
        return out;
    }

    let fallback = || {
        let folded = arabic_fold(matn_base);
        let mut out = Vec::with_capacity(folded.len() + 2);
        out.push(0x03u8);
        out.extend_from_slice(&folded);
        out
    };

    let Some(start_hi) = find_char_aligned_anchor(hadith_txt, matn_base) else {
        return fallback();
    };

    let hb = hadith_txt.as_bytes();
    let mb = matn_base.as_bytes();
    let mut hi = start_hi;
    let mut mi = 0usize;
    let mut ops = Vec::with_capacity(64);
    ops.push(0x02u8);
    encode_uvarint(start_hi as u32, &mut ops);

    while mi < mb.len() {
        let mut match_len = 0usize;
        while hi + match_len < hb.len()
            && mi + match_len < mb.len()
            && hb[hi + match_len] == mb[mi + match_len]
        {
            match_len += 1;
        }
        if match_len > 0 {
            push_copy_op(match_len, &mut ops);
            hi += match_len;
            mi += match_len;
            continue;
        }

        // Look ahead up to 48 bytes for skip-only (e.g. [1/7]), insert-only, or tiny edit re-sync
        let mut synced = false;
        let max_skip = (hb.len() - hi).min(48);
        for sk in 1..=max_skip {
            if mi + 6 <= mb.len()
                && hi + sk + 6 <= hb.len()
                && hb[hi + sk..hi + sk + 6] == mb[mi..mi + 6]
            {
                ops.push(0x81u8);
                encode_uvarint(sk as u32, &mut ops);
                hi += sk;
                synced = true;
                break;
            }
        }
        if synced {
            continue;
        }

        let max_ins = (mb.len() - mi).min(28);
        'search: for ins in 1..=max_ins {
            let max_sk2 = (hb.len() - hi).min(28);
            for sk in 0..=max_sk2 {
                if mi + ins + 5 <= mb.len()
                    && hi + sk + 5 <= hb.len()
                    && hb[hi + sk..hi + sk + 5] == mb[mi + ins..mi + ins + 5]
                {
                    if sk > 0 {
                        ops.push(0x81u8);
                        encode_uvarint(sk as u32, &mut ops);
                        hi += sk;
                    }
                    let lit = &mb[mi..mi + ins];
                    ops.push(0x82u8);
                    encode_uvarint(lit.len() as u32, &mut ops);
                    ops.extend_from_slice(lit);
                    mi += ins;
                    synced = true;
                    break 'search;
                }
            }
        }

        if !synced {
            let tail = &mb[mi..];
            if tail.len() > 64 && ops.len() + tail.len() >= mb.len() {
                return fallback();
            }
            ops.push(0x82u8);
            encode_uvarint(tail.len() as u32, &mut ops);
            ops.extend_from_slice(tail);
            break;
        }
    }
    ops.push(0x00u8);

    // Guarantee byte-for-byte safety; only emit diff if smaller than folded fallback
    if let Ok(check) = decode_matn_base_diff(hadith_txt, &ops) {
        if check == matn_base && ops.len() < matn_base.len() {
            return ops;
        }
    }
    fallback()
}

pub fn decode_matn_base_diff(hadith_txt: &str, diff: &[u8]) -> ApiResult<String> {
    if diff.is_empty() {
        return Err(AppError::internal("Empty matn_base diff"));
    }
    let tag = diff[0];
    match tag {
        0x00 => Ok(String::new()),
        0x01 => {
            let mut cursor = 1usize;
            let pos = decode_uvarint(diff, &mut cursor)? as usize;
            let len = decode_uvarint(diff, &mut cursor)? as usize;
            let slice = hadith_txt
                .as_bytes()
                .get(pos..pos + len)
                .ok_or_else(|| AppError::internal("Invalid substring slice in matn_base diff"))?;
            let s = std::str::from_utf8(slice)
                .map_err(|e| AppError::internal(format!("Invalid UTF-8 in matn_base slice: {e}")))?;
            Ok(s.to_string())
        }
        0x02 => {
            let hb = hadith_txt.as_bytes();
            let mut cursor = 1usize;
            let mut hi = decode_uvarint(diff, &mut cursor)? as usize;
            let mut out = Vec::with_capacity(hadith_txt.len());
            while cursor < diff.len() {
                let op = diff[cursor];
                cursor += 1;
                if op == 0x00 {
                    break;
                } else if op <= 0x7F {
                    let n = op as usize;
                    let slice = hb
                        .get(hi..hi + n)
                        .ok_or_else(|| AppError::internal("Copy bounds error in matn_base diff"))?;
                    out.extend_from_slice(slice);
                    hi += n;
                } else if op == 0x80 {
                    let n = decode_uvarint(diff, &mut cursor)? as usize;
                    let slice = hb
                        .get(hi..hi + n)
                        .ok_or_else(|| AppError::internal("Long copy bounds error in matn_base diff"))?;
                    out.extend_from_slice(slice);
                    hi += n;
                } else if op == 0x81 {
                    let sk = decode_uvarint(diff, &mut cursor)? as usize;
                    hi = hi.saturating_add(sk);
                } else if op == 0x82 {
                    let len = decode_uvarint(diff, &mut cursor)? as usize;
                    let slice = diff
                        .get(cursor..cursor + len)
                        .ok_or_else(|| AppError::internal("Literal bounds error in matn_base diff"))?;
                    out.extend_from_slice(slice);
                    cursor += len;
                } else {
                    return Err(AppError::internal("Unknown opcode in matn_base diff"));
                }
            }
            String::from_utf8(out)
                .map_err(|e| AppError::internal(format!("Invalid UTF-8 decoded from matn_base diff: {e}")))
        }
        0x03 => arabic_unfold(&diff[1..]),
        _ => Err(AppError::internal("Unknown tag in matn_base diff")),
    }
}

// =============================================================================
// 3. Vocalized Word Prediction Dictionary + Dense Marks
// =============================================================================

#[inline]
fn is_vdict_letter(ch: char) -> bool {
    matches!(ch, '\u{0621}'..='\u{064A}' | '\u{0671}')
}

const COMMON_COMBO_MARKS: [&str; 15] = [
    "",                 // 0: plain
    "\u{064E}",         // 1: fatha
    "\u{0650}",         // 2: kasra
    "\u{064F}",         // 3: damma
    "\u{0652}",         // 4: sukun
    "\u{0651}\u{064E}", // 5: shadda + fatha
    "\u{0651}\u{0650}", // 6: shadda + kasra
    "\u{0651}\u{064F}", // 7: shadda + damma
    "\u{0651}",         // 8: shadda
    "\u{064B}",         // 9: fathatan
    "\u{064D}",         // 10: kasratan
    "\u{064C}",         // 11: dammatan
    "\u{0670}",         // 12: superscript alef
    "\u{0640}",         // 13: tatweel
    "\u{0651}\u{064B}", // 14: shadda + fathatan
];

fn encode_word_marks_nibbles(letter_marks: &[String]) -> Vec<u8> {
    let nibble_bytes = (letter_marks.len() + 1) / 2;
    let mut out = Vec::with_capacity(nibble_bytes + 4);
    out.resize(nibble_bytes, 0u8);
    let mut escapes: Vec<&str> = Vec::new();
    for (idx, m) in letter_marks.iter().enumerate() {
        let code: u8 = COMMON_COMBO_MARKS
            .iter()
            .position(|&c| c == m.as_str())
            .map(|p| p as u8)
            .unwrap_or_else(|| {
                escapes.push(m.as_str());
                15
            });
        let byte_i = idx >> 1;
        if (idx & 1) == 0 {
            out[byte_i] |= code & 0x0F;
        } else {
            out[byte_i] |= (code & 0x0F) << 4;
        }
    }
    for esc in escapes {
        encode_uvarint(esc.len() as u32, &mut out);
        out.extend_from_slice(esc.as_bytes());
    }
    out
}

fn decode_word_marks_nibbles<'a>(
    bytes: &'a [u8],
    cursor: &mut usize,
    word: &str,
    out: &mut String,
) -> ApiResult<()> {
    let letter_count = word.chars().count();
    let nibble_bytes = (letter_count + 1) / 2;
    if *cursor + nibble_bytes > bytes.len() {
        return Err(AppError::internal("Truncated nibble marks in decode_word_marks"));
    }
    let nib_slice = &bytes[*cursor..*cursor + nibble_bytes];
    *cursor += nibble_bytes;

    for (idx, ch) in word.chars().enumerate() {
        out.push(ch);
        let b = nib_slice[idx >> 1];
        let code = if (idx & 1) == 0 { b & 0x0F } else { (b >> 4) & 0x0F };
        if code < 15 {
            out.push_str(COMMON_COMBO_MARKS[code as usize]);
        } else {
            let esc_len = decode_uvarint(bytes, cursor)? as usize;
            if *cursor + esc_len > bytes.len() {
                return Err(AppError::internal("Truncated nibble escape mark"));
            }
            let s = std::str::from_utf8(&bytes[*cursor..*cursor + esc_len])
                .map_err(|e| AppError::internal(format!("Invalid UTF-8 in mark escape: {e}")))?;
            out.push_str(s);
            *cursor += esc_len;
        }
    }
    Ok(())
}

/// Extracts word runs if and only if every diacritic in `matn` immediately follows a `is_vdict_letter`.
fn extract_vdict_words(matn: &str) -> Option<(String, Vec<(String, Vec<u8>, bool)>)> {
    let mut base = String::with_capacity(matn.len());
    let mut words: Vec<(String, Vec<u8>, bool)> = Vec::new();
    let mut cur_word = String::new();
    let mut cur_marks: Vec<String> = Vec::new();
    let mut cur_has_any_mark = false;
    let mut in_word = false;

    for ch in matn.chars() {
        if is_diacritic_or_tatweel(ch) {
            if !in_word || cur_marks.is_empty() {
                return None;
            }
            cur_marks.last_mut().unwrap().push(ch);
            cur_has_any_mark = true;
        } else {
            base.push(ch);
            if is_vdict_letter(ch) {
                if !in_word {
                    in_word = true;
                    cur_word.clear();
                    cur_marks.clear();
                    cur_has_any_mark = false;
                }
                cur_word.push(ch);
                cur_marks.push(String::new());
            } else if in_word {
                let enc = encode_word_marks_nibbles(&cur_marks);
                words.push((std::mem::take(&mut cur_word), enc, cur_has_any_mark));
                cur_marks.clear();
                cur_has_any_mark = false;
                in_word = false;
            }
        }
    }
    if in_word {
        let enc = encode_word_marks_nibbles(&cur_marks);
        words.push((cur_word, enc, cur_has_any_mark));
    }
    Some((base, words))
}

#[derive(Clone)]
pub struct VocalDictEntry {
    pub top1: Vec<u8>,
    pub top2: Option<Vec<u8>>,
}

pub struct VocalDict {
    by_word: HashMap<String, VocalDictEntry>,
}

impl VocalDict {
    pub fn empty() -> Self {
        Self {
            by_word: HashMap::new(),
        }
    }

    pub fn build(matns: &[&str], max_entries: usize) -> (Self, Vec<u8>) {
        let mut counts: HashMap<String, HashMap<Vec<u8>, u32>> = HashMap::new();
        for &m in matns {
            if let Some((_, words)) = extract_vdict_words(m) {
                for (w, enc, has_mark) in words {
                    if !has_mark {
                        continue;
                    }
                    let inner = counts.entry(w).or_default();
                    *inner.entry(enc).or_insert(0) += 1;
                }
            }
        }

        let mut ranked: Vec<(u32, String, Vec<u8>, Option<Vec<u8>>)> = Vec::with_capacity(counts.len());
        for (w, sig_map) in counts {
            let mut sigs: Vec<(u32, Vec<u8>)> =
                sig_map.into_iter().map(|(sig, cnt)| (cnt, sig)).collect();
            sigs.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
            let top1_cnt = sigs[0].0;
            if top1_cnt < 3 {
                continue;
            }
            let total_top2 = top1_cnt + sigs.get(1).map(|x| x.0).unwrap_or(0);
            let top2 = sigs
                .get(1)
                .filter(|x| x.0 >= 3 && x.0 * 10 >= top1_cnt)
                .map(|x| x.1.clone());
            ranked.push((total_top2, w, sigs[0].1.clone(), top2));
        }

        ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        ranked.truncate(max_entries);

        let mut raw = Vec::with_capacity(ranked.len() * 16);
        encode_uvarint(ranked.len() as u32, &mut raw);
        let mut by_word = HashMap::with_capacity(ranked.len());
        for (_, w, top1, top2) in ranked {
            let wf = arabic_fold(&w);
            encode_uvarint(wf.len() as u32, &mut raw);
            raw.extend_from_slice(&wf);
            encode_uvarint(top1.len() as u32, &mut raw);
            raw.extend_from_slice(&top1);
            if let Some(ref t2) = top2 {
                encode_uvarint(t2.len() as u32, &mut raw);
                raw.extend_from_slice(t2);
            } else {
                encode_uvarint(0, &mut raw);
            }
            by_word.insert(w, VocalDictEntry { top1, top2 });
        }

        (Self { by_word }, raw)
    }

    pub fn unpack(raw: &[u8]) -> ApiResult<Self> {
        let mut cursor = 0usize;
        let count = decode_uvarint(raw, &mut cursor)? as usize;
        let mut by_word = HashMap::with_capacity(count);
        for _ in 0..count {
            let w_len = decode_uvarint(raw, &mut cursor)? as usize;
            if cursor + w_len > raw.len() {
                return Err(AppError::internal("Corrupt vocal_dict word len"));
            }
            let w = arabic_unfold(&raw[cursor..cursor + w_len])?;
            cursor += w_len;

            let t1_len = decode_uvarint(raw, &mut cursor)? as usize;
            if cursor + t1_len > raw.len() {
                return Err(AppError::internal("Corrupt vocal_dict top1 len"));
            }
            let top1 = raw[cursor..cursor + t1_len].to_vec();
            cursor += t1_len;

            let t2_len = decode_uvarint(raw, &mut cursor)? as usize;
            if cursor + t2_len > raw.len() {
                return Err(AppError::internal("Corrupt vocal_dict top2 len"));
            }
            let top2 = if t2_len > 0 {
                Some(raw[cursor..cursor + t2_len].to_vec())
            } else {
                None
            };
            cursor += t2_len;

            by_word.insert(w, VocalDictEntry { top1, top2 });
        }
        Ok(Self { by_word })
    }
}

pub fn encode_matn_marks_v3(matn: &str, vdict: &VocalDict) -> (String, Vec<u8>) {
    if matn.is_empty() {
        return (String::new(), Vec::new());
    }
    if let Some((base, words)) = extract_vdict_words(matn) {
        if !words.iter().any(|(_, _, hm)| *hm) {
            return (base, Vec::new());
        }
        let mut marks = Vec::with_capacity(words.len() * 2 + 1);
        marks.push(0x01u8);
        for (w, enc, has_mark) in words {
            if !has_mark {
                marks.push(0x00u8);
            } else if let Some(entry) = vdict.by_word.get(&w) {
                if enc == entry.top1 {
                    marks.push(0x01u8);
                } else if entry.top2.as_deref() == Some(enc.as_slice()) {
                    marks.push(0x02u8);
                } else {
                    marks.push(0x03u8);
                    marks.extend_from_slice(&enc);
                }
            } else {
                marks.push(0x03u8);
                marks.extend_from_slice(&enc);
            }
        }
        if let Ok(rebuilt) = decode_matn_marks_v3(&base, &marks, vdict) {
            if rebuilt == matn {
                return (base, marks);
            }
        }
    }

    let (base, fallback) = split_tashkeel_lossless(matn);
    if fallback.is_empty() {
        return (base, Vec::new());
    }
    let mut out = Vec::with_capacity(fallback.len() + 1);
    out.push(0x00u8);
    out.extend_from_slice(&fallback);
    (base, out)
}

pub fn decode_matn_marks_v3(
    matn_base: &str,
    marks_bytes: &[u8],
    vdict: &VocalDict,
) -> ApiResult<String> {
    if marks_bytes.is_empty() {
        return Ok(matn_base.to_string());
    }
    let mode = marks_bytes[0];
    if mode == 0x00 {
        return reconstruct_tashkeel_lossless(matn_base, &marks_bytes[1..]);
    }
    if mode != 0x01 {
        return Err(AppError::internal("Unknown marks mode in decode_matn_marks_v3"));
    }

    let mut cursor = 1usize;
    let mut out = String::with_capacity(matn_base.len() * 2);
    let mut cur_word = String::new();
    let mut flush_word = |w: &mut String, out_buf: &mut String| -> ApiResult<()> {
        if w.is_empty() {
            return Ok(());
        }
        if cursor >= marks_bytes.len() {
            return Err(AppError::internal("Unexpected EOF in vdict marks stream"));
        }
        let op = marks_bytes[cursor];
        cursor += 1;
        match op {
            0x00 => out_buf.push_str(w),
            0x01 => {
                let entry = vdict
                    .by_word
                    .get(w.as_str())
                    .ok_or_else(|| AppError::internal("Missing vdict word for OP_TOP1"))?;
                let mut local_cur = 0usize;
                decode_word_marks_nibbles(&entry.top1, &mut local_cur, w, out_buf)?;
            }
            0x02 => {
                let entry = vdict
                    .by_word
                    .get(w.as_str())
                    .ok_or_else(|| AppError::internal("Missing vdict word for OP_TOP2"))?;
                let top2 = entry
                    .top2
                    .as_deref()
                    .ok_or_else(|| AppError::internal("Missing vdict top2 for OP_TOP2"))?;
                let mut local_cur = 0usize;
                decode_word_marks_nibbles(top2, &mut local_cur, w, out_buf)?;
            }
            0x03 => {
                decode_word_marks_nibbles(marks_bytes, &mut cursor, w, out_buf)?;
            }
            _ => return Err(AppError::internal("Invalid vdict op byte")),
        }
        w.clear();
        Ok(())
    };

    for ch in matn_base.chars() {
        if is_vdict_letter(ch) {
            cur_word.push(ch);
        } else {
            flush_word(&mut cur_word, &mut out)?;
            out.push(ch);
        }
    }
    flush_word(&mut cur_word, &mut out)?;
    Ok(out)
}

// =============================================================================
// 4. Selective-Decode Hadith Bucket v3 (512 rows, Fold + Diff + VocalDict)
// =============================================================================

pub fn pack_hadith_bucket_v3(items: &[(String, String)], vdict: &VocalDict) -> Vec<u8> {
    let count = items.len();
    let mut txts = Vec::with_capacity(count);
    let mut diffs = Vec::with_capacity(count);
    let mut marks_list = Vec::with_capacity(count);
    let mut total_body = 0usize;

    for (txt, matn) in items {
        let tf = arabic_fold(txt);
        let (matn_base, marks) = encode_matn_marks_v3(matn, vdict);
        let diff = encode_matn_base_diff(txt, &matn_base);
        total_body += tf.len() + diff.len() + marks.len();
        txts.push(tf);
        diffs.push(diff);
        marks_list.push(marks);
    }

    let mut out = Vec::with_capacity(total_body + count * 6 + 8);
    encode_uvarint(count as u32, &mut out);
    for i in 0..count {
        encode_uvarint(txts[i].len() as u32, &mut out);
        encode_uvarint(diffs[i].len() as u32, &mut out);
        encode_uvarint(marks_list[i].len() as u32, &mut out);
    }
    for t in &txts {
        out.extend_from_slice(t);
    }
    for d in &diffs {
        out.extend_from_slice(d);
    }
    for m in &marks_list {
        out.extend_from_slice(m);
    }
    out
}

pub fn decode_hadith_from_bucket_v3(
    bucket_bytes: &[u8],
    bucket_idx: usize,
    vdict: &VocalDict,
) -> ApiResult<(String, String)> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
    if bucket_idx >= count {
        return Err(AppError::internal(format!(
            "Hadith bucket_idx {bucket_idx} >= bucket count {count}"
        )));
    }

    let mut txt_pre = 0usize;
    let mut txt_len = 0usize;
    let mut diff_pre = 0usize;
    let mut diff_len = 0usize;
    let mut marks_pre = 0usize;
    let mut marks_len = 0usize;
    let mut txt_total = 0usize;
    let mut diff_total = 0usize;

    for i in 0..count {
        let tl = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        let dl = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        let ml = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        if i < bucket_idx {
            txt_pre += tl;
            diff_pre += dl;
            marks_pre += ml;
        } else if i == bucket_idx {
            txt_len = tl;
            diff_len = dl;
            marks_len = ml;
        }
        txt_total += tl;
        diff_total += dl;
    }

    let body = &bucket_bytes[cursor..];
    let txt_slice = body
        .get(txt_pre..txt_pre + txt_len)
        .ok_or_else(|| AppError::internal("Corrupt v3 hadith txt slice"))?;
    let diff_start = txt_total + diff_pre;
    let diff_slice = body
        .get(diff_start..diff_start + diff_len)
        .ok_or_else(|| AppError::internal("Corrupt v3 hadith diff slice"))?;
    let marks_start = txt_total + diff_total + marks_pre;
    let marks_slice = body
        .get(marks_start..marks_start + marks_len)
        .ok_or_else(|| AppError::internal("Corrupt v3 hadith marks slice"))?;

    let hadith_txt = arabic_unfold(txt_slice)?;
    let matn_base = decode_matn_base_diff(&hadith_txt, diff_slice)?;
    let matn = decode_matn_marks_v3(&matn_base, marks_slice, vdict)?;
    Ok((hadith_txt, matn))
}

// =============================================================================
// 5. Frequency-Ranked Chains & Selective Chain Buckets
// =============================================================================

pub fn build_chain_vocab_and_rank(all_chains: &[Vec<Vec<u32>>]) -> (Vec<u32>, HashMap<u32, u32>) {
    let mut freq: HashMap<u32, u32> = HashMap::new();
    for hadith_chains in all_chains {
        for ch in hadith_chains {
            for &nid in ch {
                *freq.entry(nid).or_insert(0) += 1;
            }
        }
    }
    let mut pairs: Vec<(u32, u32)> = freq.into_iter().collect();
    pairs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let mut vocab = Vec::with_capacity(pairs.len());
    let mut to_rank = HashMap::with_capacity(pairs.len());
    for (rank, (nid, _)) in pairs.into_iter().enumerate() {
        vocab.push(nid);
        to_rank.insert(nid, rank as u32);
    }
    (vocab, to_rank)
}

pub fn pack_chain_vocab(vocab: &[u32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(vocab.len() * 3 + 4);
    encode_uvarint(vocab.len() as u32, &mut out);
    for &nid in vocab {
        encode_uvarint(nid, &mut out);
    }
    out
}

pub fn unpack_chain_vocab(bytes: &[u8]) -> ApiResult<Vec<u32>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        out.push(decode_uvarint(bytes, &mut cursor)?);
    }
    Ok(out)
}

pub fn pack_chain_bucket_v3(
    items: &[&Vec<Vec<u32>>],
    to_rank: &HashMap<u32, u32>,
) -> Vec<u8> {
    let mut blobs = Vec::with_capacity(items.len());
    let mut total = 0usize;
    for chains in items {
        let ranked: Vec<Vec<u32>> = chains
            .iter()
            .map(|ch| {
                ch.iter()
                    .map(|nid| *to_rank.get(nid).unwrap_or(nid))
                    .collect()
            })
            .collect();
        let b = encode_chains(&ranked);
        total += b.len();
        blobs.push(b);
    }
    let mut out = Vec::with_capacity(total + items.len() * 2 + 4);
    encode_uvarint(blobs.len() as u32, &mut out);
    for b in &blobs {
        encode_uvarint(b.len() as u32, &mut out);
    }
    for b in &blobs {
        out.extend_from_slice(b);
    }
    out
}

pub fn decode_chain_from_bucket_v3(
    bucket_bytes: &[u8],
    bucket_idx: usize,
    vocab: &[u32],
) -> ApiResult<Vec<Vec<u32>>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
    if bucket_idx >= count {
        return Err(AppError::internal("Chain bucket_idx out of bounds"));
    }
    let mut pre = 0usize;
    let mut target_len = 0usize;
    for i in 0..count {
        let len = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        if i < bucket_idx {
            pre += len;
        } else if i == bucket_idx {
            target_len = len;
        }
    }
    let slice = bucket_bytes
        .get(cursor + pre..cursor + pre + target_len)
        .ok_or_else(|| AppError::internal("Corrupt chain slice in v3 bucket"))?;
    let mut chains = decode_chains(slice)?;
    for ch in &mut chains {
        for nid in ch {
            if let Some(&orig) = vocab.get(*nid as usize) {
                *nid = orig;
            }
        }
    }
    Ok(chains)
}

// =============================================================================
// 6. Columnar Binary Narrator Buckets & Compact Narrator Meta / FTS / Map
// =============================================================================

fn push_opt_f64(val: Option<f64>, out: &mut Vec<u8>) {
    match val {
        None => out.push(0x00u8),
        Some(v) => {
            if v.fract() == 0.0 && v >= -450.0 && v <= 5000.0 {
                out.push(0x02u8);
                encode_uvarint((v + 500.0) as u32, out);
            } else {
                out.push(0x01u8);
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
    }
}

fn read_opt_f64(bytes: &[u8], cursor: &mut usize) -> ApiResult<Option<f64>> {
    if *cursor >= bytes.len() {
        return Err(AppError::internal("Unexpected EOF reading opt f64"));
    }
    let tag = bytes[*cursor];
    *cursor += 1;
    match tag {
        0x00 => Ok(None),
        0x02 => Ok(Some(decode_uvarint(bytes, cursor)? as f64 - 500.0)),
        0x01 => {
            if *cursor + 8 > bytes.len() {
                return Err(AppError::internal("Truncated f64"));
            }
            let arr: [u8; 8] = bytes[*cursor..*cursor + 8].try_into().unwrap();
            *cursor += 8;
            Ok(Some(f64::from_le_bytes(arr)))
        }
        _ => Err(AppError::internal("Unknown opt f64 tag")),
    }
}

pub fn pack_narrator_meta_blob(rows: &[(u32, u8, Option<f64>, Option<f64>)]) -> Vec<u8> {
    let mut out = Vec::with_capacity(rows.len() * 6 + 4);
    encode_uvarint(rows.len() as u32, &mut out);
    let mut prev_id = 0u32;
    for &(id, tier, birth, death) in rows {
        encode_uvarint(id.saturating_sub(prev_id), &mut out);
        prev_id = id;
        out.push(tier);
        push_opt_f64(birth, &mut out);
        push_opt_f64(death, &mut out);
    }
    out
}

pub fn unpack_narrator_meta_blob(bytes: &[u8]) -> ApiResult<Vec<(u32, u8, Option<f64>, Option<f64>)>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut out = Vec::with_capacity(count);
    let mut prev_id = 0u32;
    for _ in 0..count {
        let delta = decode_uvarint(bytes, &mut cursor)?;
        let id = prev_id
            .checked_add(delta)
            .ok_or_else(|| AppError::internal("Narrator ID delta overflow"))?;
        prev_id = id;
        if cursor >= bytes.len() {
            return Err(AppError::internal("Truncated narrator tier"));
        }
        let tier = bytes[cursor];
        cursor += 1;
        let birth = read_opt_f64(bytes, &mut cursor)?;
        let death = read_opt_f64(bytes, &mut cursor)?;
        out.push((id, tier, birth, death));
    }
    Ok(out)
}

fn pack_folded_str_col<'a, F>(records: &[&'a NarratorRecord], get: F, out: &mut Vec<u8>)
where
    F: Fn(&'a NarratorRecord) -> &'a str,
{
    for rec in records {
        let folded = arabic_fold(get(rec));
        encode_uvarint(folded.len() as u32, out);
        out.extend_from_slice(&folded);
    }
}

fn unpack_folded_str_col(bytes: &[u8], cursor: &mut usize, count: usize) -> ApiResult<Vec<String>> {
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        let len = decode_uvarint(bytes, cursor)? as usize;
        if *cursor + len > bytes.len() {
            return Err(AppError::internal("Truncated narrator string column"));
        }
        out.push(arabic_unfold(&bytes[*cursor..*cursor + len])?);
        *cursor += len;
    }
    Ok(out)
}

pub fn pack_narrator_bucket_v3(records: &[&NarratorRecord]) -> Vec<u8> {
    let mut out = Vec::with_capacity(records.len() * 140 + 8);
    encode_uvarint(records.len() as u32, &mut out);
    let mut prev_id = 0u32;
    for rec in records {
        encode_uvarint(rec.id.saturating_sub(prev_id), &mut out);
        prev_id = rec.id;
    }
    pack_folded_str_col(records, |r| &r.name, &mut out);
    pack_folded_str_col(records, |r| &r.shuhrah, &mut out);
    pack_folded_str_col(records, |r| &r.laqab, &mut out);
    pack_folded_str_col(records, |r| &r.kunyah, &mut out);
    pack_folded_str_col(records, |r| &r.nasab, &mut out);
    pack_folded_str_col(records, |r| &r.place_iqama, &mut out);
    pack_folded_str_col(records, |r| &r.selat_karaba, &mut out);
    pack_folded_str_col(records, |r| &r.aqeedah, &mut out);
    pack_folded_str_col(records, |r| &r.date_birth, &mut out);
    pack_folded_str_col(records, |r| &r.date_death, &mut out);
    pack_folded_str_col(records, |r| &r.place_birth, &mut out);
    pack_folded_str_col(records, |r| &r.place_death, &mut out);
    pack_folded_str_col(records, |r| &r.place_travel, &mut out);
    pack_folded_str_col(records, |r| &r.date_travel, &mut out);
    pack_folded_str_col(records, |r| &r.tabaqah, &mut out);
    pack_folded_str_col(records, |r| &r.grade_ibn_hajar, &mut out);
    pack_folded_str_col(records, |r| &r.grade_thahabi, &mut out);
    pack_folded_str_col(records, |r| &r.grade_fallback, &mut out);

    for rec in records {
        encode_uvarint(rec.places.len() as u32, &mut out);
        for p in &rec.places {
            let pf = arabic_fold(p);
            encode_uvarint(pf.len() as u32, &mut out);
            out.extend_from_slice(&pf);
        }
    }
    out
}

pub fn unpack_narrator_bucket_v3(bytes: &[u8]) -> ApiResult<Vec<NarratorRecord>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut ids = Vec::with_capacity(count);
    let mut prev_id = 0u32;
    for _ in 0..count {
        let d = decode_uvarint(bytes, &mut cursor)?;
        prev_id = prev_id
            .checked_add(d)
            .ok_or_else(|| AppError::internal("Narrator bucket ID overflow"))?;
        ids.push(prev_id);
    }

    let mut name = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut shuhrah = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut laqab = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut kunyah = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut nasab = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut place_iqama = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut selat_karaba = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut aqeedah = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut date_birth = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut date_death = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut place_birth = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut place_death = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut place_travel = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut date_travel = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut tabaqah = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut grade_ibn_hajar = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut grade_thahabi = unpack_folded_str_col(bytes, &mut cursor, count)?;
    let mut grade_fallback = unpack_folded_str_col(bytes, &mut cursor, count)?;

    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let p_cnt = decode_uvarint(bytes, &mut cursor)? as usize;
        let mut places = Vec::with_capacity(p_cnt);
        for _ in 0..p_cnt {
            let plen = decode_uvarint(bytes, &mut cursor)? as usize;
            if cursor + plen > bytes.len() {
                return Err(AppError::internal("Truncated narrator place"));
            }
            places.push(arabic_unfold(&bytes[cursor..cursor + plen])?);
            cursor += plen;
        }
        out.push(NarratorRecord {
            id: ids[i],
            name: std::mem::take(&mut name[i]),
            shuhrah: std::mem::take(&mut shuhrah[i]),
            laqab: std::mem::take(&mut laqab[i]),
            kunyah: std::mem::take(&mut kunyah[i]),
            nasab: std::mem::take(&mut nasab[i]),
            place_iqama: std::mem::take(&mut place_iqama[i]),
            selat_karaba: std::mem::take(&mut selat_karaba[i]),
            aqeedah: std::mem::take(&mut aqeedah[i]),
            date_birth: std::mem::take(&mut date_birth[i]),
            date_death: std::mem::take(&mut date_death[i]),
            place_birth: std::mem::take(&mut place_birth[i]),
            place_death: std::mem::take(&mut place_death[i]),
            place_travel: std::mem::take(&mut place_travel[i]),
            date_travel: std::mem::take(&mut date_travel[i]),
            tabaqah: std::mem::take(&mut tabaqah[i]),
            grade_ibn_hajar: std::mem::take(&mut grade_ibn_hajar[i]),
            grade_thahabi: std::mem::take(&mut grade_thahabi[i]),
            grade_fallback: std::mem::take(&mut grade_fallback[i]),
            places,
        });
    }
    Ok(out)
}

pub fn pack_narrator_fts_blob(searchable_names: &[String]) -> Vec<u8> {
    pack_chapters_blob(searchable_names)
}

pub fn unpack_narrator_fts_blob(bytes: &[u8]) -> ApiResult<Vec<String>> {
    unpack_chapters_blob(bytes)
}

pub fn pack_narrator_hadiths_blob(entries: &[(u32, Vec<u32>)]) -> Vec<u8> {
    let est: usize = entries.iter().map(|(_, v)| v.len() * 2 + 6).sum();
    let mut out = Vec::with_capacity(est + 4);
    encode_uvarint(entries.len() as u32, &mut out);
    let mut prev_rid = 0u32;
    for (rid, doc_idxs) in entries {
        encode_uvarint(rid.saturating_sub(prev_rid), &mut out);
        prev_rid = *rid;
        let delta = encode_delta_sorted_ids(doc_idxs);
        encode_uvarint(delta.len() as u32, &mut out);
        out.extend_from_slice(&delta);
    }
    out
}

pub fn unpack_narrator_hadiths_blob(bytes: &[u8]) -> ApiResult<HashMap<u32, Vec<u32>>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut out = HashMap::with_capacity(count);
    let mut prev_rid = 0u32;
    for _ in 0..count {
        let d = decode_uvarint(bytes, &mut cursor)?;
        prev_rid = prev_rid
            .checked_add(d)
            .ok_or_else(|| AppError::internal("Narrator hadiths rid overflow"))?;
        let blen = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + blen > bytes.len() {
            return Err(AppError::internal("Truncated narrator_hadiths blob"));
        }
        let ids = decode_delta_sorted_ids(&bytes[cursor..cursor + blen])?;
        cursor += blen;
        out.insert(prev_rid, ids);
    }
    Ok(out)
}

// =============================================================================
// 7. Global Hadith Metadata & Books Packing
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookRangeMeta {
    pub id: i64,
    pub name: String,
    pub short_name: String,
    pub hadith_count: i64,
    pub min_id: i64,
    pub max_id: i64,
    pub start_doc: usize,
    pub end_doc: usize,
}

pub struct HadithGlobalMeta {
    pub hadith_ids: Vec<u32>,
    pub chapter_ids: Vec<u32>,
    pub takhreej_group_ids: Vec<Option<u32>>,
    pub worst_tiers: Vec<u8>,
}

pub fn pack_hadith_meta_blob(meta: &HadithGlobalMeta) -> Vec<u8> {
    let n = meta.hadith_ids.len();
    let mut out = Vec::with_capacity(n * 4 + 16);
    encode_uvarint(n as u32, &mut out);

    // 1. sorted hadith_ids
    out.extend_from_slice(&encode_delta_sorted_ids(&meta.hadith_ids));

    // 2. chapter_ids (zigzag delta around previous)
    let mut prev_c: i64 = 0;
    for &cid in &meta.chapter_ids {
        let diff = cid as i64 - prev_c;
        let zz = ((diff << 1) ^ (diff >> 63)) as u32;
        encode_uvarint(zz, &mut out);
        prev_c = cid as i64;
    }

    // 3. takhreej_group_ids (0 => None, g + 1 => Some(g))
    for &gid in &meta.takhreej_group_ids {
        match gid {
            None => encode_uvarint(0, &mut out),
            Some(g) => encode_uvarint(g + 1, &mut out),
        }
    }

    // 4. packed 4-bit worst_tier nibbles (N/2 bytes)
    let nib_bytes = (n + 1) / 2;
    let start = out.len();
    out.resize(start + nib_bytes, 0u8);
    for (i, &wt) in meta.worst_tiers.iter().enumerate() {
        let b_idx = start + (i >> 1);
        if (i & 1) == 0 {
            out[b_idx] |= wt & 0x0F;
        } else {
            out[b_idx] |= (wt & 0x0F) << 4;
        }
    }
    out
}

pub fn unpack_hadith_meta_blob(bytes: &[u8]) -> ApiResult<HadithGlobalMeta> {
    let mut cursor = 0usize;
    let n = decode_uvarint(bytes, &mut cursor)? as usize;

    let mut hadith_ids = Vec::with_capacity(n);
    let mut prev_id = 0u32;
    for _ in 0..n {
        let d = decode_uvarint(bytes, &mut cursor)?;
        prev_id = prev_id
            .checked_add(d)
            .ok_or_else(|| AppError::internal("Hadith ID overflow in meta"))?;
        hadith_ids.push(prev_id);
    }

    let mut chapter_ids = Vec::with_capacity(n);
    let mut prev_c: i64 = 0;
    for _ in 0..n {
        let zz = decode_uvarint(bytes, &mut cursor)?;
        let diff = ((zz >> 1) as i64) ^ (-((zz & 1) as i64));
        prev_c += diff;
        chapter_ids.push(prev_c as u32);
    }

    let mut takhreej_group_ids = Vec::with_capacity(n);
    for _ in 0..n {
        let v = decode_uvarint(bytes, &mut cursor)?;
        takhreej_group_ids.push(if v == 0 { None } else { Some(v - 1) });
    }

    let nib_bytes = (n + 1) / 2;
    if cursor + nib_bytes > bytes.len() {
        return Err(AppError::internal("Truncated worst_tier nibbles in meta"));
    }
    let nib_slice = &bytes[cursor..cursor + nib_bytes];
    let mut worst_tiers = Vec::with_capacity(n);
    for i in 0..n {
        let b = nib_slice[i >> 1];
        let wt = if (i & 1) == 0 { b & 0x0F } else { (b >> 4) & 0x0F };
        worst_tiers.push(wt);
    }

    Ok(HadithGlobalMeta {
        hadith_ids,
        chapter_ids,
        takhreej_group_ids,
        worst_tiers,
    })
}

// =============================================================================
// 8. Custom Compressed Inverted Index (CII-v3) with Real BM25 Ranking
// =============================================================================

pub struct CiiHotTermMeta {
    pub term: String,
    pub term_id: u32,
    pub df: u32,
}

pub struct CiiMeta {
    pub n_docs: u32,
    pub avgdl_sanad: f32,
    pub avgdl_matn: f32,
    pub doclens_sanad: Vec<u8>,
    pub doclens_matn: Vec<u8>,
    pub bucket_first_terms: Vec<String>,
    pub hot_terms: Vec<CiiHotTermMeta>,
}

pub struct CiiBuildArtifacts {
    pub meta_zstd: Vec<u8>,
    pub buckets_zstd: Vec<Vec<u8>>,
    pub hot_rows: Vec<(u32, Vec<u8>)>,
}

fn common_prefix_len(a: &[u8], b: &[u8]) -> usize {
    a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count()
}

pub fn build_cii_v3(
    docs_norm: &[(String, String)],
    zstd_level: i32,
) -> ApiResult<CiiBuildArtifacts> {
    let n_docs = docs_norm.len();
    let mut vocab: BTreeMap<String, Vec<(u32, u8)>> = BTreeMap::new();
    let mut doclens_sanad = Vec::with_capacity(n_docs);
    let mut doclens_matn = Vec::with_capacity(n_docs);
    let mut sum_s: usize = 0;
    let mut sum_m: usize = 0;

    let mut per_doc_terms: HashMap<&str, u8> = HashMap::with_capacity(96);

    for (doc_idx, (sanad_norm, matn_norm)) in docs_norm.iter().enumerate() {
        per_doc_terms.clear();
        let s_toks = tokenize_fts_words(sanad_norm);
        let m_toks = tokenize_fts_words(matn_norm);
        sum_s += s_toks.len();
        sum_m += m_toks.len();
        doclens_sanad.push(s_toks.len().min(255) as u8);
        doclens_matn.push(m_toks.len().min(255) as u8);

        for tok in s_toks {
            *per_doc_terms.entry(tok).or_insert(0) |= 0x01;
        }
        for tok in m_toks {
            *per_doc_terms.entry(tok).or_insert(0) |= 0x02;
        }
        for (tok, mask) in per_doc_terms.drain() {
            if let Some(list) = vocab.get_mut(tok) {
                list.push((doc_idx as u32, mask));
            } else {
                vocab.insert(tok.to_string(), vec![(doc_idx as u32, mask)]);
            }
        }
    }

    let avgdl_sanad = if n_docs > 0 { sum_s as f32 / n_docs as f32 } else { 1.0 };
    let avgdl_matn = if n_docs > 0 { sum_m as f32 / n_docs as f32 } else { 1.0 };

    let mut hot_terms: Vec<CiiHotTermMeta> = Vec::new();
    let mut hot_rows: Vec<(u32, Vec<u8>)> = Vec::new();
    let mut normal_terms: Vec<(String, Vec<(u32, u8)>)> = Vec::new();
    let bitset_bytes = (n_docs + 7) / 8;

    for (term, postings) in vocab {
        if postings.len() >= CII_HOT_DF_THRESHOLD {
            let term_id = hot_terms.len() as u32;
            let df = postings.len() as u32;
            let mut bs_raw = vec![0u8; bitset_bytes * 2];
            for &(doc_idx, mask) in &postings {
                let byte_i = (doc_idx as usize) >> 3;
                let bit = 1u8 << ((doc_idx as usize) & 7);
                if (mask & 0x01) != 0 {
                    bs_raw[byte_i] |= bit;
                }
                if (mask & 0x02) != 0 {
                    bs_raw[bitset_bytes + byte_i] |= bit;
                }
            }
            let zst = zstd_compress_block(&bs_raw, zstd_level)?;
            hot_terms.push(CiiHotTermMeta { term, term_id, df });
            hot_rows.push((term_id, zst));
        } else {
            normal_terms.push((term, postings));
        }
    }

    let mut bucket_first_terms: Vec<String> = Vec::new();
    let mut buckets_zstd: Vec<Vec<u8>> = Vec::new();

    for chunk in normal_terms.chunks(CII_TERMS_PER_BUCKET) {
        bucket_first_terms.push(chunk[0].0.clone());
        let mut raw = Vec::with_capacity(chunk.len() * 24);
        encode_uvarint(chunk.len() as u32, &mut raw);
        let mut prev_term: &[u8] = &[];
        let mut p_buf = Vec::new();
        for (term, postings) in chunk {
            let tb = term.as_bytes();
            let shared = common_prefix_len(prev_term, tb);
            let suffix = &tb[shared..];
            encode_uvarint(shared as u32, &mut raw);
            encode_uvarint(suffix.len() as u32, &mut raw);
            raw.extend_from_slice(suffix);
            prev_term = tb;

            encode_uvarint(postings.len() as u32, &mut raw);
            p_buf.clear();
            let mut prev_doc: Option<u32> = None;
            for &(doc_idx, mask) in postings {
                let delta_minus_1 = match prev_doc {
                    None => doc_idx,
                    Some(p) => doc_idx - p - 1,
                };
                encode_uvarint((delta_minus_1 << 2) | (mask as u32 & 0x03), &mut p_buf);
                prev_doc = Some(doc_idx);
            }
            encode_uvarint(p_buf.len() as u32, &mut raw);
            raw.extend_from_slice(&p_buf);
        }
        buckets_zstd.push(zstd_compress_block(&raw, zstd_level)?);
    }

    // Pack CiiMeta
    let mut meta_raw = Vec::with_capacity(n_docs * 2 + 8192);
    encode_uvarint(n_docs as u32, &mut meta_raw);
    meta_raw.extend_from_slice(&avgdl_sanad.to_le_bytes());
    meta_raw.extend_from_slice(&avgdl_matn.to_le_bytes());
    meta_raw.extend_from_slice(&doclens_sanad);
    meta_raw.extend_from_slice(&doclens_matn);

    encode_uvarint(bucket_first_terms.len() as u32, &mut meta_raw);
    let mut prev_ft: &[u8] = &[];
    for ft in &bucket_first_terms {
        let fb = ft.as_bytes();
        let shared = common_prefix_len(prev_ft, fb);
        let suffix = &fb[shared..];
        encode_uvarint(shared as u32, &mut meta_raw);
        encode_uvarint(suffix.len() as u32, &mut meta_raw);
        meta_raw.extend_from_slice(suffix);
        prev_ft = fb;
    }

    encode_uvarint(hot_terms.len() as u32, &mut meta_raw);
    for ht in &hot_terms {
        let tb = ht.term.as_bytes();
        encode_uvarint(tb.len() as u32, &mut meta_raw);
        meta_raw.extend_from_slice(tb);
        encode_uvarint(ht.term_id, &mut meta_raw);
        encode_uvarint(ht.df, &mut meta_raw);
    }

    let meta_zstd = zstd_compress_block(&meta_raw, zstd_level)?;
    Ok(CiiBuildArtifacts {
        meta_zstd,
        buckets_zstd,
        hot_rows,
    })
}

pub fn unpack_cii_meta(bytes: &[u8]) -> ApiResult<CiiMeta> {
    let mut cursor = 0usize;
    let n_docs = decode_uvarint(bytes, &mut cursor)?;
    let n = n_docs as usize;
    if cursor + 8 + n * 2 > bytes.len() {
        return Err(AppError::internal("Truncated CII meta header"));
    }
    let avgdl_sanad = f32::from_le_bytes(bytes[cursor..cursor + 4].try_into().unwrap());
    cursor += 4;
    let avgdl_matn = f32::from_le_bytes(bytes[cursor..cursor + 4].try_into().unwrap());
    cursor += 4;
    let doclens_sanad = bytes[cursor..cursor + n].to_vec();
    cursor += n;
    let doclens_matn = bytes[cursor..cursor + n].to_vec();
    cursor += n;

    let ft_cnt = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut bucket_first_terms = Vec::with_capacity(ft_cnt);
    let mut prev_ft: Vec<u8> = Vec::new();
    for _ in 0..ft_cnt {
        let shared = decode_uvarint(bytes, &mut cursor)? as usize;
        let slen = decode_uvarint(bytes, &mut cursor)? as usize;
        if shared > prev_ft.len() || cursor + slen > bytes.len() {
            return Err(AppError::internal("Corrupt CII bucket_first_terms"));
        }
        prev_ft.truncate(shared);
        prev_ft.extend_from_slice(&bytes[cursor..cursor + slen]);
        cursor += slen;
        let s = std::str::from_utf8(&prev_ft)
            .map_err(|e| AppError::internal(format!("Invalid UTF-8 in CII first term: {e}")))?;
        bucket_first_terms.push(s.to_string());
    }

    let hot_cnt = decode_uvarint(bytes, &mut cursor)? as usize;
    let mut hot_terms = Vec::with_capacity(hot_cnt);
    for _ in 0..hot_cnt {
        let tlen = decode_uvarint(bytes, &mut cursor)? as usize;
        if cursor + tlen > bytes.len() {
            return Err(AppError::internal("Corrupt CII hot term"));
        }
        let term = String::from_utf8(bytes[cursor..cursor + tlen].to_vec())
            .map_err(|e| AppError::internal(format!("Invalid UTF-8 in CII hot term: {e}")))?;
        cursor += tlen;
        let term_id = decode_uvarint(bytes, &mut cursor)?;
        let df = decode_uvarint(bytes, &mut cursor)?;
        hot_terms.push(CiiHotTermMeta { term, term_id, df });
    }

    Ok(CiiMeta {
        n_docs,
        avgdl_sanad,
        avgdl_matn,
        doclens_sanad,
        doclens_matn,
        bucket_first_terms,
        hot_terms,
    })
}

pub fn lookup_term_postings_in_bucket(bucket_bytes: &[u8], target: &str) -> ApiResult<Option<Vec<(u32, u8)>>> {
    let mut cursor = 0usize;
    let count = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
    let mut cur_term: Vec<u8> = Vec::new();
    let target_bytes = target.as_bytes();

    for _ in 0..count {
        let shared = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        let slen = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        if shared > cur_term.len() || cursor + slen > bucket_bytes.len() {
            return Err(AppError::internal("Corrupt CII term bucket"));
        }
        cur_term.truncate(shared);
        cur_term.extend_from_slice(&bucket_bytes[cursor..cursor + slen]);
        cursor += slen;

        let df = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        let plen = decode_uvarint(bucket_bytes, &mut cursor)? as usize;
        if cursor + plen > bucket_bytes.len() {
            return Err(AppError::internal("Corrupt CII postings slice"));
        }
        let pslice = &bucket_bytes[cursor..cursor + plen];
        cursor += plen;

        match cur_term.as_slice().cmp(target_bytes) {
            std::cmp::Ordering::Equal => {
                let mut pc = 0usize;
                let mut out = Vec::with_capacity(df);
                let mut prev_doc: Option<u32> = None;
                for _ in 0..df {
                    let v = decode_uvarint(pslice, &mut pc)?;
                    let delta_m1 = v >> 2;
                    let mask = (v & 0x03) as u8;
                    let doc_idx = match prev_doc {
                        None => delta_m1,
                        Some(p) => p + delta_m1 + 1,
                    };
                    prev_doc = Some(doc_idx);
                    out.push((doc_idx, mask));
                }
                return Ok(Some(out));
            }
            std::cmp::Ordering::Greater => return Ok(None),
            std::cmp::Ordering::Less => {}
        }
    }
    Ok(None)
}

pub enum CiiTermPostingSource {
    Hot {
        df: u32,
        bitset_pair: Vec<u8>,
        bitset_stride: usize,
    },
    Normal {
        df: u32,
        postings: Vec<(u32, u8)>,
    },
}

/// Scores AND-matched query terms with length-normalized BM25 (`matn 2.5, sanad 1.0`),
/// applying `allow_doc` predicate *before* BM25 sorting (zero candidate cap truncation).
pub fn execute_cii_bm25_query<F>(
    cii: &CiiMeta,
    term_sources: Vec<CiiTermPostingSource>,
    matn_only: bool,
    allow_doc: F,
) -> Vec<u32>
where
    F: Fn(u32) -> bool,
{
    if term_sources.is_empty() {
        return Vec::new();
    }
    let n_total = cii.n_docs.max(1) as f64;
    let avg_s = (cii.avgdl_sanad as f64).max(1.0);
    let avg_m = (cii.avgdl_matn as f64).max(1.0);
    const K1: f64 = 1.2;
    const B: f64 = 0.75;

    let idf_of = |df: u32| -> f64 {
        let df_f = df as f64;
        (1.0 + (n_total - df_f + 0.5) / (df_f + 0.5)).ln()
    };

    // Fast path: all query terms are hot bitsets -> word-by-word u64 bitwise-AND
    if term_sources
        .iter()
        .all(|s| matches!(s, CiiTermPostingSource::Hot { .. }))
    {
        let stride = match &term_sources[0] {
            CiiTermPostingSource::Hot { bitset_stride, .. } => *bitset_stride,
            _ => 0,
        };
        if stride == 0 {
            return Vec::new();
        }
        let words_cnt = (stride + 7) / 8;
        let mut and_words = vec![u64::MAX; words_cnt];
        for src in &term_sources {
            if let CiiTermPostingSource::Hot { bitset_pair, .. } = src {
                for w_i in 0..words_cnt {
                    let b_off = w_i * 8;
                    let mut acc: u64 = 0;
                    for j in 0..8 {
                        if b_off + j < stride {
                            let s_byte = if matn_only { 0 } else { bitset_pair[b_off + j] };
                            let m_byte = bitset_pair[stride + b_off + j];
                            acc |= ((s_byte | m_byte) as u64) << (j * 8);
                        }
                    }
                    and_words[w_i] &= acc;
                }
            }
        }
        let mut scored: Vec<(f64, u32)> = Vec::new();
        for (w_i, &word) in and_words.iter().enumerate() {
            let mut w = word;
            while w != 0 {
                let tz = w.trailing_zeros() as usize;
                w &= w - 1;
                let doc_idx = ((w_i * 64) + tz) as u32;
                if doc_idx >= cii.n_docs || !allow_doc(doc_idx) {
                    continue;
                }
                let d_usize = doc_idx as usize;
                let byte_i = d_usize >> 3;
                let bit = 1u8 << (d_usize & 7);
                let dl_s = (cii.doclens_sanad[d_usize] as f64).max(1.0);
                let dl_m = (cii.doclens_matn[d_usize] as f64).max(1.0);
                let mut score = 0.0;
                for src in &term_sources {
                    if let CiiTermPostingSource::Hot { df, bitset_pair, .. } = src {
                        let idf = idf_of(*df);
                        let in_s = !matn_only && (bitset_pair[byte_i] & bit) != 0;
                        let in_m = (bitset_pair[stride + byte_i] & bit) != 0;
                        if in_m {
                            score += 2.5 * idf * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_m / avg_m)));
                        }
                        if in_s {
                            score += 1.0 * idf * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_s / avg_s)));
                        }
                    }
                }
                scored.push((score, doc_idx));
            }
        }
        scored.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.1.cmp(&b.1))
        });
        return scored.into_iter().map(|(_, d)| d).collect();
    }

    // Standard path: drive intersection from the smallest posting list (lowest df)
    let mut sorted = term_sources;
    sorted.sort_by_key(|s| match s {
        CiiTermPostingSource::Normal { df, .. } => (0u8, *df),
        CiiTermPostingSource::Hot { df, .. } => (1u8, *df),
    });

    let first = &sorted[0];
    let CiiTermPostingSource::Normal { df: df0, postings: p0 } = first else {
        return Vec::new();
    };
    let idf0 = idf_of(*df0);
    let mut candidates: Vec<(u32, f64)> = Vec::with_capacity(p0.len());
    for &(doc_idx, mask) in p0 {
        let in_s = !matn_only && (mask & 0x01) != 0;
        let in_m = (mask & 0x02) != 0;
        if (!in_s && !in_m) || !allow_doc(doc_idx) {
            continue;
        }
        let d_usize = doc_idx as usize;
        let dl_s = (cii.doclens_sanad[d_usize] as f64).max(1.0);
        let dl_m = (cii.doclens_matn[d_usize] as f64).max(1.0);
        let mut sc = 0.0;
        if in_m {
            sc += 2.5 * idf0 * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_m / avg_m)));
        }
        if in_s {
            sc += 1.0 * idf0 * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_s / avg_s)));
        }
        candidates.push((doc_idx, sc));
    }

    for src in &sorted[1..] {
        if candidates.is_empty() {
            break;
        }
        match src {
            CiiTermPostingSource::Hot {
                df,
                bitset_pair,
                bitset_stride,
            } => {
                let idf = idf_of(*df);
                candidates.retain_mut(|(doc_idx, sc)| {
                    let d_usize = *doc_idx as usize;
                    let byte_i = d_usize >> 3;
                    let bit = 1u8 << (d_usize & 7);
                    let in_s = !matn_only && (bitset_pair[byte_i] & bit) != 0;
                    let in_m = (bitset_pair[*bitset_stride + byte_i] & bit) != 0;
                    if !in_s && !in_m {
                        return false;
                    }
                    let dl_s = (cii.doclens_sanad[d_usize] as f64).max(1.0);
                    let dl_m = (cii.doclens_matn[d_usize] as f64).max(1.0);
                    if in_m {
                        *sc += 2.5 * idf * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_m / avg_m)));
                    }
                    if in_s {
                        *sc += 1.0 * idf * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_s / avg_s)));
                    }
                    true
                });
            }
            CiiTermPostingSource::Normal { df, postings } => {
                let idf = idf_of(*df);
                let mut next = Vec::with_capacity(candidates.len().min(postings.len()));
                let mut i = 0usize;
                let mut j = 0usize;
                while i < candidates.len() && j < postings.len() {
                    let c_doc = candidates[i].0;
                    let p_doc = postings[j].0;
                    if c_doc < p_doc {
                        i += 1;
                    } else if p_doc < c_doc {
                        j += 1;
                    } else {
                        let mask = postings[j].1;
                        let in_s = !matn_only && (mask & 0x01) != 0;
                        let in_m = (mask & 0x02) != 0;
                        if in_s || in_m {
                            let d_usize = c_doc as usize;
                            let dl_s = (cii.doclens_sanad[d_usize] as f64).max(1.0);
                            let dl_m = (cii.doclens_matn[d_usize] as f64).max(1.0);
                            let mut sc = candidates[i].1;
                            if in_m {
                                sc += 2.5 * idf * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_m / avg_m)));
                            }
                            if in_s {
                                sc += 1.0 * idf * (K1 + 1.0) / (1.0 + K1 * (1.0 - B + B * (dl_s / avg_s)));
                            }
                            next.push((c_doc, sc));
                        }
                        i += 1;
                        j += 1;
                    }
                }
                candidates = next;
            }
        }
    }

    candidates.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });
    candidates.into_iter().map(|(d, _)| d).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::hadith_codec::zstd_decompress_block;

    #[test]
    fn arabic_fold_bijective_over_unicode_and_phrases() {
        let samples = [
            "1 - حدثنا الحميدي قال: صلى الله عليه وسلم «إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ» \u{007F} ﴿١﴾",
            "عن أبي هريرة رضي الله عنه قال قال رسول الله صلى الله عليه وسلم ۖ ـ",
            "",
            "Plain ASCII + أرقام 12345 + \u{06DF}",
        ];
        for s in samples {
            let folded = arabic_fold(s);
            let unfolded = arabic_unfold(&folded).unwrap();
            assert_eq!(unfolded, s);
        }
    }

    #[test]
    fn matn_diff_and_vocal_dict_roundtrip_bucket_selectively() {
        let pairs = vec![
            (
                "1 - حدثنا الحميدي قال سمعت عمر يقول إنما الأعمال بالنيات وإنما لكل امرئ ما نوى".to_string(),
                "إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى".to_string(),
            ),
            (
                "[1/7] أخبرنا فلان قال: إنما [1/8] الأعمال بالنيات ۖ".to_string(),
                "إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ ۖ".to_string(),
            ),
            (
                "حديث غير مفرغ المتن".to_string(),
                "".to_string(),
            ),
            (
                "تشكيل منفرد قبل حرف \u{064E}ب\u{064F}".to_string(),
                "\u{064E}ب\u{064F} ـ".to_string(),
            ),
        ];

        // Repeat corpus enough times to populate top1/top2 vocal_dict
        let mut matn_refs = Vec::new();
        for _ in 0..5 {
            for (_, m) in &pairs {
                matn_refs.push(m.as_str());
            }
        }
        let (vdict, vdict_raw) = VocalDict::build(&matn_refs, 1024);
        let vdict_decoded = VocalDict::unpack(&vdict_raw).unwrap();

        let packed = pack_hadith_bucket_v3(&pairs, &vdict);
        let compressed = zstd_compress_block(&packed, 19).unwrap();
        let raw_bucket = zstd_decompress_block(&compressed, 1024 * 1024).unwrap();

        for (idx, expected) in pairs.iter().enumerate() {
            let decoded = decode_hadith_from_bucket_v3(&raw_bucket, idx, &vdict_decoded).unwrap();
            assert_eq!(decoded, *expected);
        }
    }

    #[test]
    fn chains_meta_and_narrator_v3_roundtrip() {
        let chains_data = vec![
            vec![vec![3783u32, 4677, 10]],
            vec![],
            vec![vec![4677, 10], vec![3783, 99999]],
        ];
        let (vocab, to_rank) = build_chain_vocab_and_rank(&chains_data);
        let vocab_dec = unpack_chain_vocab(&pack_chain_vocab(&vocab)).unwrap();
        let refs: Vec<&Vec<Vec<u32>>> = chains_data.iter().collect();
        let cb = pack_chain_bucket_v3(&refs, &to_rank);
        for (i, exp) in chains_data.iter().enumerate() {
            assert_eq!(decode_chain_from_bucket_v3(&cb, i, &vocab_dec).unwrap(), *exp);
        }

        let gm = HadithGlobalMeta {
            hadith_ids: vec![4, 5, 11558],
            chapter_ids: vec![1, 1, 200],
            takhreej_group_ids: vec![None, Some(5), Some(5)],
            worst_tiers: vec![1, 3, 10],
        };
        let gm_dec = unpack_hadith_meta_blob(&pack_hadith_meta_blob(&gm)).unwrap();
        assert_eq!(gm_dec.hadith_ids, gm.hadith_ids);
        assert_eq!(gm_dec.chapter_ids, gm.chapter_ids);
        assert_eq!(gm_dec.takhreej_group_ids, gm.takhreej_group_ids);
        assert_eq!(gm_dec.worst_tiers, gm.worst_tiers);

        let r1 = NarratorRecord {
            id: 3783,
            name: "أبو بكر الصديق".into(),
            grade_ibn_hajar: "صحابي".into(),
            places: vec!["مكة".into(), "المدينة".into()],
            ..Default::default()
        };
        let nb = pack_narrator_bucket_v3(&[&r1]);
        assert_eq!(unpack_narrator_bucket_v3(&nb).unwrap(), vec![r1]);
    }

    #[test]
    fn cii_v3_ranks_matn_higher_than_sanad_and_filters_accurately() {
        let docs = vec![
            ("حدثنا سفيان الاعمال".to_string(), "نص اخر".to_string()),
            ("حدثنا مالك".to_string(), "انما الاعمال بالنيات".to_string()),
        ];
        let artifacts = build_cii_v3(&docs, 9).unwrap();
        let meta = unpack_cii_meta(&zstd_decompress_block(&artifacts.meta_zstd, 1024 * 1024).unwrap()).unwrap();
        assert_eq!(meta.n_docs, 2);
        let bucket0 = zstd_decompress_block(&artifacts.buckets_zstd[0], 1024 * 1024).unwrap();
        let postings = lookup_term_postings_in_bucket(&bucket0, "الاعمال").unwrap().unwrap();
        assert_eq!(postings, vec![(0, 0x01), (1, 0x02)]);

        // scope=all ranks matn hit (doc 1) strictly above sanad hit (doc 0)
        let ranked_all = execute_cii_bm25_query(
            &meta,
            vec![CiiTermPostingSource::Normal { df: 2, postings: postings.clone() }],
            false,
            |_| true,
        );
        assert_eq!(ranked_all, vec![1, 0]);

        // scope=matn excludes sanad-only hit (doc 0)
        let ranked_matn = execute_cii_bm25_query(
            &meta,
            vec![CiiTermPostingSource::Normal { df: 2, postings }],
            true,
            |_| true,
        );
        assert_eq!(ranked_matn, vec![1]);
    }
}
