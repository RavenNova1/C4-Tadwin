use super::backups::is_valid_masala_id;
use super::crud_fts::{
    get_masala_in_db, hydrate_masala_row, sort_key_desc, upsert_masala_in_open_db,
};
use crate::db::connection::get_kv_in_db;
use crate::error::{ApiResult, AppError};
use crate::state::now_iso;
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

// =========================================================================
// Arabic Normalization & Cross-Link / Backlinks Engine
// =========================================================================

fn is_arabic_diacritic(ch: char) -> bool {
    matches!(ch, '\u{0610}'..='\u{061A}' | '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{06D6}'..='\u{06ED}' | '\u{0640}')
}

fn normalize_single_char(ch: char) -> Option<char> {
    if is_arabic_diacritic(ch) {
        return None;
    }
    Some(match ch {
        'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
        'ة' => 'ه',
        'ى' | 'ئ' => 'ي',
        'ؤ' => 'و',
        _ => ch.to_lowercase().next().unwrap_or(ch),
    })
}

pub fn normalize_arabic_for_link(text: &str) -> String {
    let mut out = String::new();
    let mut prev_space = true;
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
            continue;
        }
        if let Some(mapped) = normalize_single_char(ch) {
            out.push(mapped);
            prev_space = false;
        }
    }
    out.trim().to_string()
}

pub fn find_normalized_substring_range(original: &str, norm_needle: &str) -> Option<(usize, usize)> {
    find_normalized_substring_range_opts(original, norm_needle, true)
}

pub fn find_normalized_substring_range_opts(
    original: &str,
    norm_needle: &str,
    require_word_boundaries: bool,
) -> Option<(usize, usize)> {
    if original.is_empty() || norm_needle.is_empty() {
        return None;
    }
    let mut norm_chars: Vec<char> = Vec::new();
    let mut byte_starts: Vec<usize> = Vec::new();
    let mut prev_was_space = false;

    for (b_idx, ch) in original.char_indices() {
        if ch.is_whitespace() {
            if !norm_chars.is_empty() && !prev_was_space {
                norm_chars.push(' ');
                byte_starts.push(b_idx);
                prev_was_space = true;
            }
            continue;
        }
        if let Some(mapped) = normalize_single_char(ch) {
            for lc in mapped.to_lowercase() {
                norm_chars.push(lc);
                byte_starts.push(b_idx);
            }
            prev_was_space = false;
        }
    }

    let needle_chars: Vec<char> = norm_needle.chars().collect();
    if needle_chars.is_empty() || norm_chars.len() < needle_chars.len() {
        return None;
    }

    let mut search_from = 0;
    while search_from + needle_chars.len() <= norm_chars.len() {
        let mut found_at = None;
        for pos in search_from..=(norm_chars.len() - needle_chars.len()) {
            if norm_chars[pos..pos + needle_chars.len()] == needle_chars[..] {
                found_at = Some(pos);
                break;
            }
        }
        let match_pos = found_at?;
        let match_end_pos = match_pos + needle_chars.len() - 1;
        let orig_start = byte_starts[match_pos];
        let last_char_start = byte_starts[match_end_pos];
        let mut orig_end = last_char_start
            + original[last_char_start..]
                .chars()
                .next()
                .map(|c| c.len_utf8())
                .unwrap_or(0);

        while orig_end < original.len() {
            if let Some(next_c) = original[orig_end..].chars().next() {
                if is_arabic_diacritic(next_c) {
                    orig_end += next_c.len_utf8();
                    continue;
                }
            }
            break;
        }

        let before_char = original[..orig_start].chars().next_back();
        let after_char = original[orig_end..].chars().next();
        let valid_left = before_char.map(|c| !c.is_alphanumeric()).unwrap_or(true);
        let valid_right = after_char.map(|c| !c.is_alphanumeric()).unwrap_or(true);

        let preceding = &original[..orig_start];
        let inside_brackets = match (preceding.rfind("[["), preceding.rfind("]]")) {
            (Some(lo), Some(lc)) => lo > lc,
            (Some(_), None) => true,
            _ => false,
        };

        if !require_word_boundaries || (valid_left && valid_right && !inside_brackets) {
            return Some((orig_start, orig_end));
        }
        search_from = match_pos + 1;
    }
    None
}

pub fn extract_plain_text_from_doc_json(node: Option<&Value>) -> String {
    let Some(n) = node else { return String::new() };
    if let Some(s) = n.as_str() {
        return s.to_string();
    }
    let ntype = n.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ntype {
        "text" => n.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        "hardBreak" => "\n".to_string(),
        "masalaLink" => {
            let label = n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or("");
            if label.is_empty() { String::new() } else { format!("[[{label}]]") }
        }
        "mediaTimestamp" => {
            let label = n.get("attrs").and_then(|a| a.get("label")).and_then(|v| v.as_str()).unwrap_or("00:00");
            format!("[{label}]")
        }
        "dateChip" => n
            .get("attrs")
            .and_then(|a| a.get("label").or_else(|| a.get("isoDate")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        "subPaperDeck" => {
            let mut parts: Vec<String> = Vec::new();
            if let Some(title) = n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()) {
                if !title.trim().is_empty() {
                    parts.push(title.trim().to_string());
                }
            }
            if let Some(items) = n.get("attrs").and_then(|a| a.get("items")).and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(t) = item.get("title").and_then(|v| v.as_str()) {
                        if !t.trim().is_empty() {
                            parts.push(t.trim().to_string());
                        }
                    }
                    if let Some(doc_val) = item.get("content") {
                        let inner = extract_plain_text_from_doc_json(Some(doc_val));
                        if !inner.trim().is_empty() {
                            parts.push(inner);
                        }
                    }
                }
            }
            parts.join("\n")
        }
        _ => {
            let Some(arr) = n.get("content").and_then(|v| v.as_array()) else {
                return String::new();
            };
            let sep = if matches!(
                ntype,
                "doc"
                    | "bulletList"
                    | "orderedList"
                    | "taskList"
                    | "listItem"
                    | "taskItem"
                    | "toggle"
                    | "toggleBlock"
                    | "toggleTitle"
                    | "toggleBody"
                    | "scholarlyQuote"
                    | "blockquote"
                    | "callout"
                    | "table"
                    | "tableRow"
                    | "tableCell"
                    | "tableHeader"
            ) {
                "\n"
            } else {
                ""
            };
            arr.iter()
                .map(|c| extract_plain_text_from_doc_json(Some(c)))
                .collect::<Vec<_>>()
                .join(sep)
        }
    }
}

fn extract_readable_block_text(node: &Value) -> String {
    let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ntype {
        "text" => node.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        "hardBreak" => " ".to_string(),
        "masalaLink" => format!(
            "«{}»",
            node.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or("")
        ),
        "mediaTimestamp" => format!(
            "[{}]",
            node.get("attrs").and_then(|a| a.get("label")).and_then(|v| v.as_str()).unwrap_or("00:00")
        ),
        "dateChip" => node
            .get("attrs")
            .and_then(|a| a.get("label").or_else(|| a.get("isoDate")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        _ => node
            .get("content")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().map(extract_readable_block_text).collect::<Vec<_>>().join(""))
            .unwrap_or_default(),
    }
}

fn build_context_snippet(full_text: &str, needle: Option<&str>, max_chars: usize) -> String {
    let clean: String = full_text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= max_chars {
        return clean;
    }
    if let Some(ndl) = needle {
        let norm_ndl = normalize_arabic_for_link(ndl);
        if let Some((start_b, end_b)) = find_normalized_substring_range(&clean, &norm_ndl) {
            let start_c = clean[..start_b].chars().count();
            let match_c = clean[start_b..end_b].chars().count();
            let half = max_chars.saturating_sub(match_c) / 2;
            let slice_start_c = start_c.saturating_sub(half.max(40));
            let total_c = clean.chars().count();
            let slice_end_c = (start_c + match_c + half.max(60)).min(total_c);
            let excerpt: String = clean
                .chars()
                .skip(slice_start_c)
                .take(slice_end_c - slice_start_c)
                .collect();
            let prefix = if slice_start_c > 0 { "…" } else { "" };
            let suffix = if slice_end_c < total_c { "…" } else { "" };
            return format!("{prefix}{}{suffix}", excerpt.trim());
        }
    }
    let sliced: String = clean.chars().take(max_chars).collect();
    format!("{sliced}…")
}

fn collect_leaf_blocks<'a>(node: &'a Value, out: &mut Vec<&'a Value>) {
    let ntype = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    if matches!(ntype, "paragraph" | "heading" | "codeBlock") {
        out.push(node);
        return;
    }
    if ntype == "subPaperDeck" {
        if let Some(items) = node.get("attrs").and_then(|a| a.get("items")).and_then(|v| v.as_array()) {
            for item in items {
                if let Some(doc_val) = item.get("content") {
                    collect_leaf_blocks(doc_val, out);
                }
            }
        }
        return;
    }
    if let Some(arr) = node.get("content").and_then(|v| v.as_array()) {
        for c in arr {
            collect_leaf_blocks(c, out);
        }
    }
}

/// Calls `f` for each `[[target]]` span matching `\[\[([^\]\n]{1,120})\]\]`.
pub(super) fn for_each_wiki_link<F: FnMut(&str)>(txt: &str, mut f: F) {
    let mut search_from = 0usize;
    while let Some(rel_open) = txt[search_from..].find("[[") {
        let open_end = search_from + rel_open + 2;
        let rest = &txt[open_end..];
        let mut char_cnt = 0usize;
        let mut matched_end: Option<usize> = None;
        let mut advance_to = open_end;
        for (byte_idx, ch) in rest.char_indices() {
            if ch == ']' {
                if rest[byte_idx..].starts_with("]]") && (1..=120).contains(&char_cnt) {
                    matched_end = Some(byte_idx);
                }
                advance_to = open_end + byte_idx + 1;
                break;
            }
            if ch == '\n' {
                advance_to = open_end + byte_idx + 1;
                break;
            }
            char_cnt += 1;
            if char_cnt > 120 {
                advance_to = open_end + byte_idx + ch.len_utf8();
                break;
            }
        }
        if let Some(end_rel) = matched_end {
            f(&rest[..end_rel]);
            search_from = open_end + end_rel + 2;
        } else if matched_end.is_none() && advance_to == open_end {
            break;
        } else {
            search_from = advance_to;
        }
    }
}

fn block_links_to_target(block: &Value, target_id: &str, target_norm_title: &str) -> usize {
    let mut count = 0;
    fn walk(n: &Value, target_id: &str, target_norm: &str, count: &mut usize) {
        let nt = n.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if nt == "masalaLink" {
            let id_match = n.get("attrs").and_then(|a| a.get("masalaId")).and_then(|v| v.as_str()) == Some(target_id);
            let title_match = !target_norm.is_empty()
                && normalize_arabic_for_link(
                    n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or(""),
                ) == target_norm;
            if id_match || title_match {
                *count += 1;
            }
            return;
        }
        if nt == "text" {
            if let Some(txt) = n.get("text").and_then(|v| v.as_str()) {
                if txt.contains("[[") && !target_norm.is_empty() {
                    for_each_wiki_link(txt, |inner| {
                        if normalize_arabic_for_link(inner) == target_norm {
                            *count += 1;
                        }
                    });
                }
            }
            return;
        }
        if nt == "subPaperDeck" {
            if let Some(items) = n.get("attrs").and_then(|a| a.get("items")).and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(doc_val) = item.get("content") {
                        walk(doc_val, target_id, target_norm, count);
                    }
                }
            }
            return;
        }
        if let Some(arr) = n.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                walk(c, target_id, target_norm, count);
            }
        }
    }
    walk(block, target_id, target_norm_title, &mut count);
    count
}

fn find_unlinked_mention_in_block(block: &Value, target_norm_title: &str) -> Option<(String, String)> {
    if block.get("type").and_then(|v| v.as_str()) == Some("codeBlock") {
        return None;
    }
    fn walk(node: &Value, target_norm: &str) -> Option<String> {
        let nt = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if nt == "masalaLink" || nt == "mediaTimestamp" {
            return None;
        }
        if nt == "text" {
            let has_link = node
                .get("marks")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().any(|m| m.get("type").and_then(|t| t.as_str()) == Some("link")))
                .unwrap_or(false);
            if has_link {
                return None;
            }
            let txt = node.get("text").and_then(|v| v.as_str())?;
            let (s, e) = find_normalized_substring_range(txt, target_norm)?;
            return Some(txt[s..e].to_string());
        }
        if let Some(arr) = node.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                if let Some(hit) = walk(c, target_norm) {
                    return Some(hit);
                }
            }
        }
        None
    }
    let matched = walk(block, target_norm_title)?;
    let block_text = extract_readable_block_text(block);
    Some((matched.clone(), build_context_snippet(&block_text, Some(&matched), 210)))
}

pub fn sync_masala_link_titles_in_doc(node: &mut Value, target_id: &str, new_title: &str) -> bool {
    let mut changed = false;
    fn walk(n: &mut Value, target_id: &str, new_title: &str, changed: &mut bool) {
        let nt = n.get("type").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if nt == "masalaLink" {
            if let Some(attrs) = n.get_mut("attrs").and_then(|v| v.as_object_mut()) {
                if attrs.get("masalaId").and_then(|v| v.as_str()) == Some(target_id)
                    && attrs.get("title").and_then(|v| v.as_str()) != Some(new_title)
                {
                    attrs.insert("title".into(), Value::String(new_title.to_string()));
                    *changed = true;
                }
            }
            return;
        }
        if matches!(nt.as_str(), "bookmarkBlock" | "embedBlock") {
            if let Some(bms) = n
                .get_mut("attrs")
                .and_then(|a| a.get_mut("bookmarks"))
                .and_then(|v| v.as_array_mut())
            {
                for bm in bms {
                    if let Some(doc_val) = bm.get_mut("doc") {
                        walk(doc_val, target_id, new_title, changed);
                    }
                }
            }
            return;
        }
        if nt == "subPaperDeck" {
            if let Some(items) = n
                .get_mut("attrs")
                .and_then(|a| a.get_mut("items"))
                .and_then(|v| v.as_array_mut())
            {
                for item in items {
                    if let Some(doc_val) = item.get_mut("content") {
                        walk(doc_val, target_id, new_title, changed);
                    }
                }
            }
            return;
        }
        if let Some(arr) = n.get_mut("content").and_then(|v| v.as_array_mut()) {
            for c in arr {
                walk(c, target_id, new_title, changed);
            }
        }
    }
    walk(node, target_id, new_title, &mut changed);
    changed
}

pub fn get_backlinks_for_masala_in_db(db: &Connection, masala_id: &str) -> ApiResult<Option<Value>> {
    let Some(target) = get_masala_in_db(db, masala_id)? else {
        return Ok(None);
    };
    let mut active_stmt = db.prepare(
        "SELECT id, title, plain_text, content_json, folder_id, tags_json, is_favorite, is_archived,
                is_deleted, deleted_at, created_at, updated_at, last_edited_at, word_count, NULL AS extra_json
         FROM masail WHERE is_deleted = 0 AND is_archived = 0",
    )?;
    let mut active: Vec<Value> = active_stmt
        .query_map([], |r| hydrate_masala_row(r, true, true))?
        .filter_map(|r| r.ok())
        .collect();
    active.sort_by(|a, b| sort_key_desc(b).cmp(sort_key_desc(a)));

    let folders_val = get_kv_in_db(db, "folders")?.unwrap_or_else(|| json!([]));
    let mut folder_map: HashMap<String, (String, Option<String>)> = HashMap::new();
    if let Some(arr) = folders_val.as_array() {
        for f in arr {
            if let (Some(id), Some(name)) = (
                f.get("id").and_then(|v| v.as_str()),
                f.get("name").and_then(|v| v.as_str()),
            ) {
                let color = f.get("color").and_then(|v| v.as_str()).map(|s| s.to_string());
                folder_map.insert(id.to_string(), (name.to_string(), color));
            }
        }
    }

    let mut active_by_id: HashMap<String, &Value> = HashMap::new();
    let mut active_by_norm_title: HashMap<String, &Value> = HashMap::new();
    for m in &active {
        if let Some(id) = m.get("id").and_then(|v| v.as_str()) {
            active_by_id.insert(id.to_string(), m);
            let norm = normalize_arabic_for_link(m.get("title").and_then(|v| v.as_str()).unwrap_or(""));
            if !norm.is_empty() {
                active_by_norm_title.entry(norm).or_insert(m);
            }
        }
    }

    let target_title = target.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let target_norm = normalize_arabic_for_link(target_title);
    let can_detect_unlinked = target_norm.chars().count() >= 3
        && !matches!(
            target_norm.as_str(),
            "مساله جديده" | "مساله بدون عنوان" | "بدون عنوان" | "untitled" | "new note"
        );

    let mut direct_backlinks: Vec<Value> = Vec::new();
    let mut unlinked_mentions: Vec<Value> = Vec::new();

    for other in &active {
        let other_id = other.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if other_id == masala_id {
            continue;
        }
        let other_title = other.get("title").and_then(|v| v.as_str()).unwrap_or("مسألة بدون عنوان");
        let f_info = other
            .get("folderId")
            .and_then(|v| v.as_str())
            .and_then(|fid| folder_map.get(fid));
        let folder_name = f_info.map(|x| x.0.as_str()).unwrap_or("غير مصنف");
        let folder_color = f_info.and_then(|x| x.1.clone());
        let updated_at = other
            .get("lastEditedAt")
            .or_else(|| other.get("updatedAt"))
            .and_then(|v| v.as_str())
            .unwrap_or("");

        let mut blocks = Vec::new();
        if let Some(c) = other.get("content") {
            collect_leaf_blocks(c, &mut blocks);
        }

        let mut total_direct = 0usize;
        let mut first_snippet = String::new();
        if !blocks.is_empty() {
            for b in &blocks {
                let c = block_links_to_target(b, masala_id, &target_norm);
                if c > 0 {
                    total_direct += c;
                    if first_snippet.is_empty() {
                        first_snippet = build_context_snippet(&extract_readable_block_text(b), Some(target_title), 220);
                    }
                }
            }
        } else if let Some(pt) = other.get("plainText").and_then(|v| v.as_str()) {
            if !target_norm.is_empty() {
                for_each_wiki_link(pt, |inner| {
                    if normalize_arabic_for_link(inner) == target_norm {
                        total_direct += 1;
                        if first_snippet.is_empty() {
                            let token = format!("[[{inner}]]");
                            first_snippet = build_context_snippet(pt, Some(&token), 220);
                        }
                    }
                });
            }
        }

        if total_direct > 0 {
            let mut item = Map::new();
            item.insert("masalaId".into(), Value::String(other_id.to_string()));
            item.insert("title".into(), Value::String(other_title.to_string()));
            item.insert("folderName".into(), Value::String(folder_name.to_string()));
            if let Some(fc) = folder_color {
                item.insert("folderColor".into(), Value::String(fc));
            }
            item.insert("updatedAt".into(), Value::String(updated_at.to_string()));
            let fallback_pt: String = other.get("plainText").and_then(|v| v.as_str()).unwrap_or("").chars().take(160).collect();
            item.insert(
                "snippet".into(),
                Value::String(if first_snippet.is_empty() { fallback_pt } else { first_snippet }),
            );
            item.insert("matchCount".into(), json!(total_direct));
            direct_backlinks.push(Value::Object(item));
            continue;
        }

        if can_detect_unlinked {
            let mut hit: Option<(String, String)> = None;
            if !blocks.is_empty() {
                for b in &blocks {
                    if let Some(h) = find_unlinked_mention_in_block(b, &target_norm) {
                        hit = Some(h);
                        break;
                    }
                }
            } else if let Some(pt) = other.get("plainText").and_then(|v| v.as_str()) {
                if let Some((s, e)) = find_normalized_substring_range(pt, &target_norm) {
                    let matched = pt[s..e].to_string();
                    let snip = build_context_snippet(pt, Some(&matched), 210);
                    hit = Some((matched, snip));
                }
            }
            if let Some((matched_text, snippet)) = hit {
                let mut item = Map::new();
                item.insert("masalaId".into(), Value::String(other_id.to_string()));
                item.insert("title".into(), Value::String(other_title.to_string()));
                item.insert("folderName".into(), Value::String(folder_name.to_string()));
                if let Some(fc) = folder_color {
                    item.insert("folderColor".into(), Value::String(fc));
                }
                item.insert("updatedAt".into(), Value::String(updated_at.to_string()));
                item.insert("snippet".into(), Value::String(snippet));
                item.insert("matchedText".into(), Value::String(matched_text));
                unlinked_mentions.push(Value::Object(item));
            }
        }
    }

    // Outgoing links
    let mut raw_links: Vec<(Option<String>, String)> = Vec::new();
    let mut seen_links = HashSet::new();
    fn collect_out_links(
        n: &Value,
        out: &mut Vec<(Option<String>, String)>,
        seen: &mut HashSet<String>,
    ) {
        let nt = n.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if nt == "masalaLink" {
            let mid = n.get("attrs").and_then(|a| a.get("masalaId")).and_then(|v| v.as_str()).map(|s| s.to_string());
            let ttl = n.get("attrs").and_then(|a| a.get("title")).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if mid.is_some() || !ttl.is_empty() {
                let key = match &mid {
                    Some(i) => format!("id:{i}"),
                    None => format!("t:{}", normalize_arabic_for_link(&ttl)),
                };
                if seen.insert(key) {
                    out.push((mid, ttl));
                }
            }
            return;
        }
        if nt == "text" {
            if let Some(txt) = n.get("text").and_then(|v| v.as_str()) {
                if txt.contains("[[") {
                    for_each_wiki_link(txt, |inner| {
                        let ttl = inner.trim().to_string();
                        let key = format!("t:{}", normalize_arabic_for_link(&ttl));
                        if seen.insert(key) {
                            out.push((None, ttl));
                        }
                    });
                }
            }
            return;
        }
        if nt == "subPaperDeck" {
            if let Some(items) = n.get("attrs").and_then(|a| a.get("items")).and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(doc_val) = item.get("content") {
                        collect_out_links(doc_val, out, seen);
                    }
                }
            }
            return;
        }
        if let Some(arr) = n.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                collect_out_links(c, out, seen);
            }
        }
    }
    if let Some(c) = target.get("content") {
        collect_out_links(c, &mut raw_links, &mut seen_links);
    }

    let mut outgoing_links = Vec::new();
    let mut seen_out = HashSet::new();
    for (mid_opt, ttl) in raw_links {
        let resolved = mid_opt
            .as_deref()
            .and_then(|mid| active_by_id.get(mid).copied())
            .or_else(|| active_by_norm_title.get(&normalize_arabic_for_link(&ttl)).copied());
        let Some(res) = resolved else { continue };
        let res_id = res.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if res_id == masala_id || !seen_out.insert(res_id.to_string()) {
            continue;
        }
        let f_info = res
            .get("folderId")
            .and_then(|v| v.as_str())
            .and_then(|fid| folder_map.get(fid));
        let mut item = Map::new();
        item.insert("masalaId".into(), Value::String(res_id.to_string()));
        item.insert(
            "title".into(),
            Value::String(res.get("title").and_then(|v| v.as_str()).unwrap_or("مسألة بدون عنوان").to_string()),
        );
        item.insert(
            "folderName".into(),
            Value::String(f_info.map(|x| x.0.as_str()).unwrap_or("غير مصنف").to_string()),
        );
        if let Some(fc) = f_info.and_then(|x| x.1.clone()) {
            item.insert("folderColor".into(), Value::String(fc));
        }
        item.insert(
            "updatedAt".into(),
            Value::String(
                res.get("lastEditedAt")
                    .or_else(|| res.get("updatedAt"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
            ),
        );
        outgoing_links.push(Value::Object(item));
    }

    // Related by tags
    let mut target_tags: HashMap<String, String> = HashMap::new();
    if let Some(arr) = target.get("tags").and_then(|v| v.as_array()) {
        for t in arr {
            if let Some(s) = t.as_str() {
                let norm = normalize_arabic_for_link(s);
                if !norm.is_empty() {
                    target_tags.entry(norm).or_insert_with(|| s.to_string());
                }
            }
        }
    }
    let mut related_by_tags: Vec<Value> = Vec::new();
    if !target_tags.is_empty() {
        for other in &active {
            let other_id = other.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if other_id == masala_id {
                continue;
            }
            let mut shared = Vec::new();
            let mut seen_norm = HashSet::new();
            if let Some(arr) = other.get("tags").and_then(|v| v.as_array()) {
                for t in arr {
                    if let Some(s) = t.as_str() {
                        let norm = normalize_arabic_for_link(s);
                        if !norm.is_empty() && seen_norm.insert(norm.clone()) {
                            if let Some(orig) = target_tags.get(&norm) {
                                shared.push(orig.clone());
                            }
                        }
                    }
                }
            }
            if !shared.is_empty() {
                let f_info = other
                    .get("folderId")
                    .and_then(|v| v.as_str())
                    .and_then(|fid| folder_map.get(fid));
                let mut item = Map::new();
                item.insert("masalaId".into(), Value::String(other_id.to_string()));
                item.insert(
                    "title".into(),
                    Value::String(other.get("title").and_then(|v| v.as_str()).unwrap_or("مسألة بدون عنوان").to_string()),
                );
                item.insert(
                    "folderName".into(),
                    Value::String(f_info.map(|x| x.0.as_str()).unwrap_or("غير مصنف").to_string()),
                );
                if let Some(fc) = f_info.and_then(|x| x.1.clone()) {
                    item.insert("folderColor".into(), Value::String(fc));
                }
                item.insert("sharedTags".into(), json!(shared));
                item.insert(
                    "updatedAt".into(),
                    Value::String(
                        other
                            .get("lastEditedAt")
                            .or_else(|| other.get("updatedAt"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                    ),
                );
                related_by_tags.push(Value::Object(item));
            }
        }
        related_by_tags.sort_by(|a, b| {
            let la = a.get("sharedTags").and_then(|v| v.as_array()).map(|x| x.len()).unwrap_or(0);
            let lb = b.get("sharedTags").and_then(|v| v.as_array()).map(|x| x.len()).unwrap_or(0);
            lb.cmp(&la).then_with(|| {
                let ua = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
                let ub = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
                ub.cmp(ua)
            })
        });
        related_by_tags.truncate(8);
    }

    direct_backlinks.sort_by(|a, b| {
        let ua = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        let ub = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        ub.cmp(ua)
    });
    unlinked_mentions.sort_by(|a, b| {
        let ua = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        let ub = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        ub.cmp(ua)
    });

    Ok(Some(json!({
        "masalaId": masala_id,
        "directBacklinks": direct_backlinks,
        "unlinkedMentions": unlinked_mentions,
        "outgoingLinks": outgoing_links,
        "relatedByTags": related_by_tags,
    })))
}

pub fn link_unlinked_mention_in_db(
    db: &mut Connection,
    source_id: &str,
    target_id: &str,
) -> ApiResult<Option<(bool, Value)>> {
    if !is_valid_masala_id(source_id) || !is_valid_masala_id(target_id) {
        return Err(AppError::bad_request("معرّف المسألة غير صالح لربط الإشارة"));
    }
    if source_id == target_id {
        return Err(AppError::bad_request("لا يمكن ربط المسألة بنفسها"));
    }
    let Some(mut source) = get_masala_in_db(db, source_id)? else {
        return Ok(None);
    };
    let Some(target) = get_masala_in_db(db, target_id)? else {
        return Ok(None);
    };
    let is_unavail = |m: &Value| {
        m.get("isDeleted").and_then(|v| v.as_bool()) == Some(true)
            || m.get("isArchived").and_then(|v| v.as_bool()) == Some(true)
    };
    if is_unavail(&source) || is_unavail(&target) {
        return Ok(None);
    }

    let target_title = target.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let norm_target = normalize_arabic_for_link(&target_title);
    let mut doc = source
        .get("content")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| {
            let pt = source.get("plainText").and_then(|v| v.as_str()).unwrap_or("");
            let p_content = if pt.is_empty() {
                json!([])
            } else {
                json!([{ "type": "text", "text": pt }])
            };
            json!({ "type": "doc", "content": [{ "type": "paragraph", "content": p_content }] })
        });

    fn convert_first(node: &mut Value, target_id: &str, target_title: &str, norm_target: &str) -> bool {
        let nt = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if matches!(nt, "codeBlock" | "masalaLink" | "mediaTimestamp") {
            return false;
        }
        let Some(arr) = node.get_mut("content").and_then(|v| v.as_array_mut()) else {
            return false;
        };
        let mut new_arr: Vec<Value> = Vec::with_capacity(arr.len());
        let mut converted = false;
        for child in arr.drain(..) {
            if converted {
                new_arr.push(child);
                continue;
            }
            if child.get("type").and_then(|v| v.as_str()) == Some("text") {
                let has_link = child
                    .get("marks")
                    .and_then(|v| v.as_array())
                    .map(|m| m.iter().any(|mk| mk.get("type").and_then(|t| t.as_str()) == Some("link")))
                    .unwrap_or(false);
                if !has_link {
                    if let Some(txt) = child.get("text").and_then(|v| v.as_str()) {
                        if let Some((s, e)) = find_normalized_substring_range(txt, norm_target) {
                            let before = &txt[..s];
                            let after = &txt[e..];
                            if !before.is_empty() {
                                let mut c_before = child.clone();
                                if let Some(m) = c_before.as_object_mut() {
                                    m.insert("text".into(), Value::String(before.to_string()));
                                }
                                new_arr.push(c_before);
                            }
                            new_arr.push(json!({
                                "type": "masalaLink",
                                "attrs": { "masalaId": target_id, "title": target_title }
                            }));
                            if !after.is_empty() {
                                let mut c_after = child.clone();
                                if let Some(m) = c_after.as_object_mut() {
                                    m.insert("text".into(), Value::String(after.to_string()));
                                }
                                new_arr.push(c_after);
                            }
                            converted = true;
                            continue;
                        }
                    }
                }
                new_arr.push(child);
            } else {
                let mut child_mut = child;
                if convert_first(&mut child_mut, target_id, target_title, norm_target) {
                    converted = true;
                }
                new_arr.push(child_mut);
            }
        }
        *arr = new_arr;
        converted
    }

    if norm_target.is_empty() || !convert_first(&mut doc, target_id, &target_title, &norm_target) {
        return Ok(Some((false, source)));
    }

    let now = now_iso();
    let plain = extract_plain_text_from_doc_json(Some(&doc));
    if let Some(obj) = source.as_object_mut() {
        obj.insert("content".into(), doc);
        obj.insert("plainText".into(), Value::String(plain));
        obj.insert("updatedAt".into(), Value::String(now.clone()));
        obj.insert("lastEditedAt".into(), Value::String(now));
    }

    let tx = db.transaction()?;
    upsert_masala_in_open_db(&tx, &source)?;
    tx.commit()?;
    Ok(Some((true, source)))
}

