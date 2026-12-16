use serde_json::Value;
use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const SOLID_MAGIC: &[u8; 4] = b"AJS1";
const QURAN_MAGIC: &[u8; 4] = b"AJQK";

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
    if !dir.exists() {
        return;
    }
    println!("cargo:rerun-if-changed={}", dir.display());
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<PathBuf> = rd.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect_files(root, &path, out);
        } else if path.is_file() {
            println!("cargo:rerun-if-changed={}", path.display());
            if let Ok(rel) = path.strip_prefix(root) {
                let norm = rel.to_string_lossy().replace('\\', "/");
                if let Ok(bytes) = fs::read(&path) {
                    out.push((norm, bytes));
                }
            }
        }
    }
}

fn zstd_solid_compress(data: &[u8]) -> Vec<u8> {
    let mut enc = zstd::stream::Encoder::new(Vec::new(), 22).expect("zstd solid encoder");
    let _ = enc.window_log(23);
    enc.write_all(data).expect("zstd solid write");
    enc.finish().expect("zstd solid finish")
}

/// Packs `(kind: u8 [0=dist, 1=seed], path, payload)` into ONE solid Zstd-22 stream.
fn build_solid_pack(dist_entries: &[(String, Vec<u8>)], seed_entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let total = dist_entries.len() + seed_entries.len();
    let mut manifest = Vec::with_capacity(total * 48 + 8);
    manifest.extend_from_slice(&(total as u32).to_le_bytes());

    let total_raw: usize = dist_entries
        .iter()
        .chain(seed_entries.iter())
        .map(|(_, d)| d.len())
        .sum();
    let mut stream = Vec::with_capacity(total_raw + 1024);

    for (kind, entries) in [(0u8, dist_entries), (1u8, seed_entries)] {
        for (name, raw) in entries {
            let nb = name.as_bytes();
            manifest.push(kind);
            manifest.extend_from_slice(&(nb.len() as u16).to_le_bytes());
            manifest.extend_from_slice(nb);
            manifest.extend_from_slice(&(stream.len() as u32).to_le_bytes());
            manifest.extend_from_slice(&(raw.len() as u32).to_le_bytes());
            stream.extend_from_slice(raw);
        }
    }

    let comp = zstd_solid_compress(&stream);
    let mut out = Vec::with_capacity(8 + manifest.len() + comp.len());
    out.extend_from_slice(SOLID_MAGIC);
    out.extend_from_slice(&(stream.len() as u32).to_le_bytes());
    out.extend_from_slice(&(manifest.len() as u32).to_le_bytes());
    out.extend_from_slice(&manifest);
    out.extend_from_slice(&comp);
    out
}

fn push_uvarint(buf: &mut Vec<u8>, mut n: usize) {
    while n >= 0x80 {
        buf.push((n as u8) | 0x80);
        n >>= 7;
    }
    buf.push(n as u8);
}

fn build_quran_pack(quran_path: &Path) -> Vec<u8> {
    if !quran_path.is_file() {
        return Vec::new();
    }
    println!("cargo:rerun-if-changed={}", quran_path.display());
    let Ok(raw) = fs::read(quran_path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_slice::<Value>(&raw) else {
        return Vec::new();
    };
    let (Some(surahs), Some(ayat)) = (
        val.get("surahs").and_then(|v| v.as_array()),
        val.get("ayat").and_then(|v| v.as_array()),
    ) else {
        return Vec::new();
    };

    let mut seq_ok = true;
    let mut idx = 0usize;
    let mut char_map: BTreeMap<char, u8> = BTreeMap::new();

    'outer: for s in surahs {
        let num = s.get("number").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let cnt = s.get("ayahCount").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        for a_num in 1..=cnt {
            let Some(row) = ayat.get(idx) else {
                seq_ok = false;
                break 'outer;
            };
            if row.get("surah").and_then(|v| v.as_u64()) != Some(num as u64)
                || row.get("ayah").and_then(|v| v.as_u64()) != Some(a_num as u64)
            {
                seq_ok = false;
                break 'outer;
            }
            for k in ["textUthmani", "textPlain"] {
                let txt = row.get(k).and_then(|v| v.as_str()).unwrap_or("");
                for ch in txt.chars() {
                    if !char_map.contains_key(&ch) {
                        if char_map.len() >= 254 {
                            seq_ok = false;
                            break 'outer;
                        }
                        let next_id = char_map.len() as u8;
                        char_map.insert(ch, next_id);
                    }
                }
            }
            idx += 1;
        }
    }
    if idx != ayat.len() {
        seq_ok = false;
    }

    if !seq_ok {
        let compact = serde_json::to_vec(&val).unwrap_or(raw);
        let comp = zstd_solid_compress(&compact);
        let mut out = Vec::with_capacity(5 + comp.len());
        out.extend_from_slice(QURAN_MAGIC);
        out.push(0);
        out.extend_from_slice(&comp);
        return out;
    }

    let mut lut = vec!['\0'; char_map.len()];
    for (&ch, &id) in &char_map {
        lut[id as usize] = ch;
    }

    let mut inner_header = Vec::with_capacity(8192);
    push_uvarint(&mut inner_header, surahs.len());
    for s in surahs {
        let num = s.get("number").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
        let rev = if s.get("revelationType").and_then(|v| v.as_str()) == Some("medinan") {
            1u8
        } else {
            0u8
        };
        let cnt = s.get("ayahCount").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
        let name = s.get("name").and_then(|v| v.as_str()).unwrap_or("").as_bytes();
        let name_plain = s.get("namePlain").and_then(|v| v.as_str()).unwrap_or("").as_bytes();
        inner_header.extend_from_slice(&num.to_le_bytes());
        inner_header.push(rev);
        inner_header.extend_from_slice(&cnt.to_le_bytes());
        push_uvarint(&mut inner_header, name.len());
        inner_header.extend_from_slice(name);
        push_uvarint(&mut inner_header, name_plain.len());
        inner_header.extend_from_slice(name_plain);
    }

    inner_header.push(lut.len() as u8);
    for ch in &lut {
        inner_header.extend_from_slice(&(*ch as u32).to_le_bytes());
    }

    // Mode 1: length-prefixed; Mode 2: 0xFF-delimited (fewer varint bytes in uncompressed stream)
    let mut mode1 = inner_header.clone();
    let mut plain_m1 = Vec::with_capacity(560_000);
    let mut mode2 = inner_header;
    let mut plain_m2 = Vec::with_capacity(560_000);
    for row in ayat {
        let u = row.get("textUthmani").and_then(|v| v.as_str()).unwrap_or("");
        let p = row.get("textPlain").and_then(|v| v.as_str()).unwrap_or("");
        push_uvarint(&mut mode1, u.chars().count());
        for ch in u.chars() {
            let b = char_map[&ch];
            mode1.push(b);
            mode2.push(b);
        }
        mode2.push(0xFF);
        push_uvarint(&mut plain_m1, p.chars().count());
        for ch in p.chars() {
            let b = char_map[&ch];
            plain_m1.push(b);
            plain_m2.push(b);
        }
        plain_m2.push(0xFF);
    }
    mode1.extend_from_slice(&plain_m1);
    mode2.extend_from_slice(&plain_m2);

    let c1 = zstd_solid_compress(&mode1);
    let c2 = zstd_solid_compress(&mode2);
    let (mode_id, comp) = if c2.len() < c1.len() { (2u8, c2) } else { (1u8, c1) };
    let mut out = Vec::with_capacity(5 + comp.len());
    out.extend_from_slice(QURAN_MAGIC);
    out.push(mode_id);
    out.extend_from_slice(&comp);
    out
}

fn build_tiptap_dict(seed_entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut samples: Vec<Vec<u8>> = Vec::with_capacity(110);

    for (name, raw) in seed_entries {
        if (name.starts_with("Masail/") || !name.starts_with("Sahabah/")) && raw.len() >= 64 {
            samples.push(raw.clone());
        }
    }

    let themes = [
        "كتاب الطهارة وأحكام المياه",
        "تحقيق مسألة مسح الخفين وشروط التوقيت",
        "القواعد الفقهية الكبرى والضوابط الأصولية",
        "باب البيوع والمعاملات المالية المعاصرة",
        "تحرير الخلاف بين الجمهور والحنفية في الاستحسان",
        "مسألة الجمع بين الصلوات في السفر والمطر",
        "منهج المحدثين في نقد الأسانيد والعلل",
        "ضوابط الفتوى والتنزيل على النوازل المستجدة",
    ];
    let scholars = [
        "الإمام الشافعي رحمه الله",
        "شيخ الإسلام ابن تيمية",
        "الحافظ ابن حجر العسقلاني",
        "الإمام النووي في المجموع",
        "ابن قدامة في المغني",
        "القاضي عياض في الشفا",
    ];
    let variants = ["info", "warning", "note", "rule", "benefit"];

    for idx in 0..96usize {
        let theme = themes[idx % themes.len()];
        let scholar = scholars[(idx * 3 + 1) % scholars.len()];
        let variant = variants[idx % variants.len()];
        let level = (idx % 3) + 1;
        let surah = (idx % 114) + 1;
        let ayah = (idx % 12) + 1;
        let open_toggle = if idx % 2 == 0 { "true" } else { "false" };
        let checked = if idx % 3 == 0 { "true" } else { "false" };

        let doc = serde_json::json!({
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": { "level": level, "dir": "rtl", "textAlign": "right" },
                    "content": [{ "type": "text", "text": format!("المبحث {}: {}", idx + 1, theme) }]
                },
                {
                    "type": "paragraph",
                    "attrs": { "dir": "rtl", "textAlign": "right" },
                    "content": [
                        { "type": "text", "text": "الحمد لله رب العالمين، قال " },
                        { "type": "text", "marks": [{ "type": "bold" }], "text": scholar },
                        { "type": "text", "text": ": إن تحرير محل النزاع مقدم على الترجيح." },
                        { "type": "footnote", "attrs": { "id": format!("fn-{idx}"), "note": format!("انظر المصدر المعتمدة ج{} ص{}", (idx % 8) + 1, (idx * 7) + 15), "noteNumber": (idx % 5) + 1 } }
                    ]
                },
                {
                    "type": "scholarlyQuote",
                    "attrs": { "author": scholar, "source": "الأم والمجموع شرح المهذب", "page": format!("{}", idx + 20) },
                    "content": [{ "type": "paragraph", "attrs": { "dir": "rtl" }, "content": [{ "type": "text", "marks": [{ "type": "italic" }, { "type": "highlight", "attrs": { "color": "#fef3c7" } }], "text": theme }] }]
                },
                {
                    "type": "quranVerse",
                    "attrs": { "surahNumber": surah, "surahName": "الفاتحة", "ayahStart": ayah, "ayahEnd": ayah, "textUthmani": "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ" }
                },
                {
                    "type": "toggle",
                    "attrs": { "toggleOpen": open_toggle == "true" },
                    "content": [
                        { "type": "toggleTitle", "content": [{ "type": "text", "text": "الأدلة ومناقشة المخالفين" }] },
                        { "type": "toggleBody", "content": [
                            { "type": "callout", "attrs": { "variant": variant }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "القول الراجح عند المحققين مع مراعاة القواعد الكلية." }] }] },
                            { "type": "bulletList", "content": [
                                { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "الوجه الأول من الترجيح" }, { "type": "masalaLink", "attrs": { "masalaId": format!("m-{idx}"), "masalaTitle": theme } }] }] }
                            ]},
                            { "type": "taskList", "content": [
                                { "type": "taskItem", "attrs": { "checked": checked == "true" }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "مراجعة العزو والتوثيق" }] }] }
                            ]}
                        ]}
                    ]
                },
                {
                    "type": "table",
                    "content": [
                        { "type": "tableRow", "content": [
                            { "type": "tableHeader", "attrs": { "colspan": 1, "rowspan": 1 }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "القول" }] }] },
                            { "type": "tableCell", "attrs": { "colspan": 1, "rowspan": 1 }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": scholar }] }] }
                        ]}
                    ]
                }
            ]
        });
        if let Ok(vec) = serde_json::to_vec(&doc) {
            samples.push(vec);
        }
    }

    let sample_refs: Vec<&[u8]> = samples.iter().map(|v| v.as_slice()).collect();
    zstd::dict::from_samples(&sample_refs, 6144).unwrap_or_default()
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());

    let dist_dir = manifest_dir.join("../dist");
    let mut dist_entries = Vec::new();
    collect_files(&dist_dir, &dist_dir, &mut dist_entries);
    dist_entries.retain(|(rel, _)| {
        rel != "server.cjs"
            && rel != "quran/quran.json"
            && rel != "sahabah/sahabah_data.json"
            && rel != "sahabah/tabiin_data.json"
            && !rel.starts_with("assets/_aljami-empty-stub_")
    });

    let seed_dir = manifest_dir.join("../seed_vault");
    let mut seed_entries = Vec::new();
    collect_files(&seed_dir, &seed_dir, &mut seed_entries);
    seed_entries.retain(|(rel, _)| {
        let fname = rel.rsplit('/').next().unwrap_or(rel);
        !fname.starts_with('.')
    });

    let tiptap_dict = build_tiptap_dict(&seed_entries);
    fs::write(out_dir.join("tiptap_dict.bin"), tiptap_dict).unwrap();

    let solid_pack = build_solid_pack(&dist_entries, &seed_entries);
    fs::write(out_dir.join("embedded_solid.pack"), solid_pack).unwrap();

    let dist_quran = dist_dir.join("quran/quran.json");
    let pub_quran = manifest_dir.join("../public/quran/quran.json");
    let quran_src = if dist_quran.is_file() { dist_quran } else { pub_quran };
    let quran_pack = build_quran_pack(&quran_src);
    fs::write(out_dir.join("quran.qpk"), quran_pack).unwrap();

    tauri_build::build();
}
