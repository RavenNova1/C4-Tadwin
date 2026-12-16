use crate::media::sha1_digest;
use crate::state::hex_encode_lower;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// Canonical SHA-1 fingerprint of a Masala document (excluding transient `_backupMeta`),
/// used for instant duplicate-snapshot detection and cross-engine verification.
pub fn compute_snapshot_content_hash(doc: &Value) -> String {
    let mut clean = match doc.as_object() {
        Some(map) => {
            let mut m = map.clone();
            m.remove("_backupMeta");
            Value::Object(m)
        }
        None => doc.clone(),
    };
    canonicalize_json_in_place(&mut clean);
    let bytes = serde_json::to_vec(&clean).unwrap_or_default();
    hex_encode_lower(&sha1_digest(&bytes))
}

fn canonicalize_json_in_place(val: &mut Value) {
    if let Value::Object(map) = val {
        let mut keys: Vec<String> = map.keys().cloned().collect();
        keys.sort();
        let mut sorted = Map::new();
        for k in keys {
            if let Some(mut child) = map.remove(&k) {
                canonicalize_json_in_place(&mut child);
                sorted.insert(k, child);
            }
        }
        *map = sorted;
    } else if let Value::Array(arr) = val {
        for item in arr.iter_mut() {
            canonicalize_json_in_place(item);
        }
    }
}

fn value_hash(v: &Value) -> String {
    let bytes = serde_json::to_vec(v).unwrap_or_default();
    hex_encode_lower(&sha1_digest(&bytes))
}

/// Computes compact copy/insert ops `[ [0, baseStart, count], [1, item], ... ]`
/// between two JSON arrays using hash-based LCS (with greedy anchor fallback for huge arrays).
fn encode_array_ops(base_items: &[Value], target_items: &[Value]) -> Vec<Value> {
    let n = base_items.len();
    let m = target_items.len();

    if n == 0 {
        return target_items.iter().map(|it| json!([1, it])).collect();
    }
    if m == 0 {
        return Vec::new();
    }

    let base_hashes: Vec<String> = base_items.iter().map(value_hash).collect();
    let target_hashes: Vec<String> = target_items.iter().map(value_hash).collect();

    let mut ops: Vec<(u8, usize, Value)> = Vec::new(); // (0=copy base idx, 1=insert item)

    if n * m <= 90_000 {
        let mut dp = vec![vec![0u32; m + 1]; n + 1];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                if base_hashes[i] == target_hashes[j] {
                    dp[i][j] = dp[i + 1][j + 1] + 1;
                } else {
                    dp[i][j] = dp[i + 1][j].max(dp[i][j + 1]);
                }
            }
        }
        let mut i = 0usize;
        let mut j = 0usize;
        while i < n && j < m {
            if base_hashes[i] == target_hashes[j] {
                ops.push((0, i, Value::Null));
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                i += 1;
            } else {
                ops.push((1, 0, target_items[j].clone()));
                j += 1;
            }
        }
        while j < m {
            ops.push((1, 0, target_items[j].clone()));
            j += 1;
        }
    } else {
        // Linear-time hash map fallback for very large documents (>300 blocks)
        let mut base_pos: HashMap<&str, Vec<usize>> = HashMap::new();
        for (idx, h) in base_hashes.iter().enumerate() {
            base_pos.entry(h.as_str()).or_default().push(idx);
        }
        let mut cursor = 0usize;
        for (j, th) in target_hashes.iter().enumerate() {
            if let Some(positions) = base_pos.get(th.as_str()) {
                if let Some(&pos) = positions.iter().find(|&&p| p >= cursor) {
                    ops.push((0, pos, Value::Null));
                    cursor = pos + 1;
                    continue;
                }
            }
            ops.push((1, 0, target_items[j].clone()));
        }
    }

    // Coalesce adjacent copies + inspect 1-to-1 Toggle edits cleanly
    let mut coalesced: Vec<Value> = Vec::new();
    let mut k = 0usize;
    while k < ops.len() {
        if ops[k].0 == 0 {
            let start = ops[k].1;
            let mut count = 1usize;
            while k + count < ops.len()
                && ops[k + count].0 == 0
                && ops[k + count].1 == start + count
            {
                count += 1;
            }
            coalesced.push(json!([0, start, count]));
            k += count;
        } else {
            coalesced.push(json!([1, ops[k].2]));
            k += 1;
        }
    }
    coalesced
}

fn decode_array_ops(base_items: &[Value], ops: &[Value]) -> Option<Vec<Value>> {
    let mut out = Vec::new();
    for op in ops {
        let arr = op.as_array()?;
        let kind = arr.first()?.as_u64()?;
        if kind == 0 {
            let start = arr.get(1)?.as_u64()? as usize;
            let count = arr.get(2)?.as_u64()? as usize;
            let end = start.checked_add(count)?;
            if end > base_items.len() {
                return None;
            }
            out.extend_from_slice(&base_items[start..end]);
        } else if kind == 1 {
            out.push(arr.get(1)?.clone());
        } else {
            return None;
        }
    }
    Some(out)
}

/// Flattens TipTap doc children, collapsing single-level diffs inside modified `toggle` nodes (`[2, baseIdx, innerOps]`)
/// so editing 1 sentence inside a 2,000-word Toggle stores only that 1 inner child block!
fn encode_tiptap_doc_ops(base_doc: &Value, target_doc: &Value) -> Option<Vec<Value>> {
    if base_doc.get("type").and_then(|v| v.as_str()) != Some("doc")
        || target_doc.get("type").and_then(|v| v.as_str()) != Some("doc")
    {
        return None;
    }
    let base_children = base_doc.get("content").and_then(|v| v.as_array())?;
    let target_children = target_doc.get("content").and_then(|v| v.as_array())?;

    let mut raw_ops = encode_array_ops(base_children, target_children);

    // Upgrade consecutive gap `[0, prevStart, prevCount], [1, newToggle]` when single toggle changed at baseIdx = prevEnd
    let mut refined: Vec<Value> = Vec::with_capacity(raw_ops.len());
    let mut last_base_end = 0usize;
    let mut idx = 0usize;
    while idx < raw_ops.len() {
        let op = &raw_ops[idx];
        if let Some(arr) = op.as_array() {
            if arr.first().and_then(|v| v.as_u64()) == Some(0) {
                let s = arr.get(1).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                let c = arr.get(2).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                last_base_end = s + c;
                refined.push(op.clone());
                idx += 1;
                continue;
            }
            if arr.first().and_then(|v| v.as_u64()) == Some(1) {
                if let Some(target_node) = arr.get(1) {
                    if target_node.get("type").and_then(|v| v.as_str()) == Some("toggle") {
                        // Look for matching skipped toggle between last_base_end and next copy start
                        let next_base_start = raw_ops
                            .get(idx + 1)
                            .and_then(|n| n.as_array())
                            .filter(|a| a.first().and_then(|v| v.as_u64()) == Some(0))
                            .and_then(|a| a.get(1).and_then(|v| v.as_u64()))
                            .map(|u| u as usize)
                            .unwrap_or(base_children.len());

                        if next_base_start == last_base_end + 1 {
                            let base_node = &base_children[last_base_end];
                            if base_node.get("type").and_then(|v| v.as_str()) == Some("toggle")
                                && base_node.get("attrs") == target_node.get("attrs")
                            {
                                if let (Some(bc), Some(tc)) = (
                                    base_node.get("content").and_then(|v| v.as_array()),
                                    target_node.get("content").and_then(|v| v.as_array()),
                                ) {
                                    // Typically bc = [toggleTitle, toggleBody]
                                    if bc.len() == 2 && tc.len() == 2 && bc[0] == tc[0] {
                                        if let (Some(bbody), Some(tbody)) = (
                                            bc[1].get("content").and_then(|v| v.as_array()),
                                            tc[1].get("content").and_then(|v| v.as_array()),
                                        ) {
                                            let body_ops = encode_array_ops(bbody, tbody);
                                            refined.push(json!([2, last_base_end, body_ops]));
                                            last_base_end += 1;
                                            idx += 1;
                                            continue;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                refined.push(op.clone());
                idx += 1;
                continue;
            }
        }
        refined.push(raw_ops.remove(idx));
    }

    Some(refined)
}

fn decode_tiptap_doc_ops(base_doc: &Value, ops: &[Value]) -> Option<Value> {
    let base_children = base_doc.get("content").and_then(|v| v.as_array())?;
    let mut out_children = Vec::new();
    for op in ops {
        let arr = op.as_array()?;
        let kind = arr.first()?.as_u64()?;
        if kind == 0 {
            let start = arr.get(1)?.as_u64()? as usize;
            let count = arr.get(2)?.as_u64()? as usize;
            let end = start.checked_add(count)?;
            if end > base_children.len() {
                return None;
            }
            out_children.extend_from_slice(&base_children[start..end]);
        } else if kind == 1 {
            out_children.push(arr.get(1)?.clone());
        } else if kind == 2 {
            let base_idx = arr.get(1)?.as_u64()? as usize;
            let body_ops = arr.get(2)?.as_array()?;
            let mut toggle_clone = base_children.get(base_idx)?.clone();
            let toggle_arr = toggle_clone.get("content")?.as_array()?;
            let base_body = toggle_arr.get(1)?.get("content")?.as_array()?;
            let reconstructed_body = decode_array_ops(base_body, body_ops)?;
            if let Some(tc) = toggle_clone.get_mut("content").and_then(|v| v.as_array_mut()) {
                if let Some(body_obj) = tc.get_mut(1).and_then(|v| v.as_object_mut()) {
                    body_obj.insert("content".into(), Value::Array(reconstructed_body));
                }
            }
            out_children.push(toggle_clone);
        } else {
            return None;
        }
    }
    Some(json!({
        "type": "doc",
        "content": out_children
    }))
}

fn encode_string_line_ops(base_text: &str, target_text: &str) -> Vec<Value> {
    let base_lines: Vec<Value> = base_text.split('\n').map(|s| Value::String(s.to_string())).collect();
    let target_lines: Vec<Value> = target_text.split('\n').map(|s| Value::String(s.to_string())).collect();
    encode_array_ops(&base_lines, &target_lines)
}

fn decode_string_line_ops(base_text: &str, ops: &[Value]) -> Option<String> {
    let base_lines: Vec<Value> = base_text.split('\n').map(|s| Value::String(s.to_string())).collect();
    let decoded = decode_array_ops(&base_lines, ops)?;
    let mut parts = Vec::with_capacity(decoded.len());
    for v in decoded {
        parts.push(v.as_str()?.to_string());
    }
    Some(parts.join("\n"))
}

/// Encodes `target_doc` as a compact GitHub-style single-hop delta against `base_doc`
/// (which already sits at `base_filename`). Preserves target `_backupMeta`.
pub fn encode_snapshot_delta(
    base_doc: &Value,
    target_doc: &Value,
    base_filename: &str,
) -> Option<Value> {
    let base_map = base_doc.as_object()?;
    let target_map = target_doc.as_object()?;

    let base_hash = compute_snapshot_content_hash(base_doc);
    let target_hash = compute_snapshot_content_hash(target_doc);

    let mut delta = Map::new();
    delta.insert("__aljamiDelta".into(), json!(1));
    delta.insert("base".into(), Value::String(base_filename.to_string()));
    if let Some(meta) = target_map.get("_backupMeta") {
        delta.insert("_backupMeta".into(), meta.clone());
    }

    if base_hash == target_hash {
        delta.insert("same".into(), Value::Bool(true));
        return Some(Value::Object(delta));
    }

    let mut set_map = Map::new();
    let mut del_keys: Vec<Value> = Vec::new();
    let handled: HashSet<&str> = ["_backupMeta", "content", "draftContent", "plainText", "draftPlainText"]
        .into_iter()
        .collect();

    for (k, v) in target_map {
        if handled.contains(k.as_str()) {
            continue;
        }
        if base_map.get(k) != Some(v) {
            set_map.insert(k.clone(), v.clone());
        }
    }

    for k in base_map.keys() {
        if k == "_backupMeta" {
            continue;
        }
        if !target_map.contains_key(k) {
            del_keys.push(Value::String(k.clone()));
        }
    }

    // Main TipTap `content`
    match (base_map.get("content"), target_map.get("content")) {
        (Some(bc), Some(tc)) if bc == tc => {}
        (Some(bc), Some(tc)) => {
            if let Some(ops) = encode_tiptap_doc_ops(bc, tc) {
                delta.insert("cOps".into(), Value::Array(ops));
            } else {
                set_map.insert("content".into(), tc.clone());
            }
        }
        (None, Some(tc)) => {
            set_map.insert("content".into(), tc.clone());
        }
        _ => {}
    }

    // Draft TipTap `draftContent`
    match (base_map.get("draftContent"), target_map.get("draftContent")) {
        (Some(bc), Some(tc)) if bc == tc => {}
        (Some(bc), Some(tc)) => {
            if let Some(ops) = encode_tiptap_doc_ops(bc, tc) {
                delta.insert("dOps".into(), Value::Array(ops));
            } else {
                set_map.insert("draftContent".into(), tc.clone());
            }
        }
        (None, Some(tc)) => {
            set_map.insert("draftContent".into(), tc.clone());
        }
        _ => {}
    }

    // `plainText` & `draftPlainText` line patches
    for (field, op_key) in [("plainText", "pOps"), ("draftPlainText", "dpOps")] {
        match (
            base_map.get(field).and_then(|v| v.as_str()),
            target_map.get(field).and_then(|v| v.as_str()),
        ) {
            (Some(bt), Some(tt)) if bt == tt => {}
            (Some(bt), Some(tt)) => {
                delta.insert(op_key.into(), Value::Array(encode_string_line_ops(bt, tt)));
            }
            (None, Some(tt)) => {
                set_map.insert(field.into(), Value::String(tt.to_string()));
            }
            _ => {}
        }
    }

    if !set_map.is_empty() {
        delta.insert("set".into(), Value::Object(set_map));
    }
    if !del_keys.is_empty() {
        delta.insert("del".into(), Value::Array(del_keys));
    }

    Some(Value::Object(delta))
}

pub fn is_delta_payload(val: &Value) -> bool {
    val.get("__aljamiDelta").and_then(|v| v.as_i64()) == Some(1)
}

/// Reconstructs a complete Masala snapshot object from a base document and a delta patch.
pub fn apply_snapshot_delta(base_doc: &Value, delta_val: &Value) -> Option<Value> {
    if !is_delta_payload(delta_val) {
        return Some(delta_val.clone());
    }
    let base_map = base_doc.as_object()?;
    let delta_map = delta_val.as_object()?;
    let mut out = base_map.clone();
    out.remove("_backupMeta");
    if let Some(meta) = delta_map.get("_backupMeta") {
        out.insert("_backupMeta".into(), meta.clone());
    }
    if delta_map.get("same").and_then(|v| v.as_bool()) == Some(true) {
        return Some(Value::Object(out));
    }

    if let Some(del_arr) = delta_map.get("del").and_then(|v| v.as_array()) {
        for key_v in del_arr {
            if let Some(k) = key_v.as_str() {
                out.remove(k);
            }
        }
    }

    if let Some(set_map) = delta_map.get("set").and_then(|v| v.as_object()) {
        for (k, v) in set_map {
            out.insert(k.clone(), v.clone());
        }
    }

    if let Some(c_ops) = delta_map.get("cOps").and_then(|v| v.as_array()) {
        let base_c = base_map.get("content")?;
        let rebuilt = decode_tiptap_doc_ops(base_c, c_ops)?;
        out.insert("content".into(), rebuilt);
    }

    if let Some(d_ops) = delta_map.get("dOps").and_then(|v| v.as_array()) {
        let base_d = base_map.get("draftContent")?;
        let rebuilt = decode_tiptap_doc_ops(base_d, d_ops)?;
        out.insert("draftContent".into(), rebuilt);
    }

    if let Some(p_ops) = delta_map.get("pOps").and_then(|v| v.as_array()) {
        let base_p = base_map.get("plainText").and_then(|v| v.as_str()).unwrap_or("");
        let rebuilt = decode_string_line_ops(base_p, p_ops)?;
        out.insert("plainText".into(), Value::String(rebuilt));
    }

    if let Some(dp_ops) = delta_map.get("dpOps").and_then(|v| v.as_array()) {
        let base_dp = base_map
            .get("draftPlainText")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let rebuilt = decode_string_line_ops(base_dp, dp_ops)?;
        out.insert("draftPlainText".into(), Value::String(rebuilt));
    }

    Some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delta_codec_roundtrips_identical_multiline_and_nested_toggle_losslessly() {
        let mut paragraphs = Vec::new();
        for i in 0..40 {
            paragraphs.push(json!({
                "type": "paragraph",
                "content": [{ "type": "text", "text": format!("فقرة علمية طويلة رقم {} في تحقيق المسألة.", i) }]
            }));
        }
        let mut toggle_children = Vec::new();
        for j in 0..15 {
            toggle_children.push(json!({
                "type": "paragraph",
                "content": [{ "type": "text", "text": format!("تفصيل داخل المطوية سطر {}", j) }]
            }));
        }
        paragraphs.push(json!({
            "type": "toggle",
            "attrs": { "title": "تفريغ مهم", "open": true },
            "content": [
                { "type": "toggleTitle", "attrs": { "level": 0 }, "content": [{ "type": "text", "text": "تفريغ مهم" }] },
                { "type": "toggleBody", "content": toggle_children }
            ]
        }));

        let base_doc = json!({
            "id": "m1",
            "title": "مسألة اختبار",
            "plainText": (0..40).map(|i| format!("سطر {}", i)).collect::<Vec<_>>().join("\n"),
            "content": { "type": "doc", "content": paragraphs },
            "tags": ["فقه"]
        });

        // Edit only 1 paragraph inside the giant toggle and 1 plainText line
        let mut target_doc = base_doc.clone();
        target_doc["content"]["content"][40]["content"][1]["content"][7]["content"][0]["text"] =
            json!("السطر المعدّل بدقة");
        target_doc["plainText"] = json!((0..40)
            .map(|i| if i == 12 { "سطر 12 بعد التعديل".to_string() } else { format!("سطر {}", i) })
            .collect::<Vec<_>>()
            .join("\n"));

        let delta = encode_snapshot_delta(&base_doc, &target_doc, "snap_base.json").unwrap();
        let full_len = serde_json::to_string(&target_doc).unwrap().len();
        let delta_len = serde_json::to_string(&delta).unwrap().len();
        assert!(
            delta_len < full_len / 5,
            "expected >80% delta reduction, got delta={} vs full={}",
            delta_len,
            full_len
        );

        let rebuilt = apply_snapshot_delta(&base_doc, &delta).unwrap();
        assert_eq!(rebuilt["content"], target_doc["content"]);
        assert_eq!(rebuilt["plainText"], target_doc["plainText"]);
        assert_eq!(rebuilt["tags"], target_doc["tags"]);

        // Same hash produces tiny ~50B marker
        let same_delta = encode_snapshot_delta(&base_doc, &base_doc, "snap_base.json").unwrap();
        assert_eq!(same_delta["same"], true);
        let same_rebuilt = apply_snapshot_delta(&base_doc, &same_delta).unwrap();
        assert_eq!(same_rebuilt["content"], base_doc["content"]);
    }
}
