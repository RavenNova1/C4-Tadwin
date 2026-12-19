use crate::db::connection::{get_kv_in_db, sanitize_ai_settings_json};
use crate::error::ApiResult;
use crate::http_client::HttpClient;
use crate::state::AppState;
use axum::{
    body::Bytes,
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};
use tokio::sync::mpsc;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/ai/models", get(list_ai_models))
        .route(
            "/api/ai/diagnostics",
            get(get_ai_diagnostics).post(post_ai_diagnostics),
        )
        .route("/api/ai/chat/stream", post(ai_chat_stream))
        .route("/api/ai/chat", post(ai_chat))
        .route("/api/ai/shamela/search", post(shamela_search))
}

fn default_endpoint_for_provider(provider: &str) -> &'static str {
    match provider {
        "ollama" => "http://127.0.0.1:11434",
        "gemini" => "https://generativelanguage.googleapis.com/v1beta",
        "custom_openai" | "openai_compatible" => "https://api.openai.com/v1",
        _ => "http://127.0.0.1:1234/v1",
    }
}

fn trim_trailing_slashes(s: &str) -> &str {
    s.trim().trim_end_matches('/')
}

fn is_loopback_host(host: &str) -> bool {
    let h = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    h == "localhost" || h == "127.0.0.1" || h == "::1"
}

fn validate_endpoint_url(raw: &str, provider: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let candidate = if trimmed.is_empty() {
        default_endpoint_for_provider(provider)
    } else {
        trimmed
    };

    let parsed = url::Url::parse(candidate)
        .map_err(|_| "عنوان الخادم غير صالح؛ تأكد من كتابة http:// أو https://".to_string())?;

    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("يُسمح فقط ببروتوكول http أو https.".to_string());
    }

    let host = parsed.host_str().unwrap_or("");
    if host.is_empty() {
        return Err("عنوان الخادم لا يحتوي على مضيف صالح.".to_string());
    }

    if host.starts_with("169.254.") || host.eq_ignore_ascii_case("metadata.google.internal") {
        return Err("عنوان محظور لأسباب أمنية.".to_string());
    }

    if scheme == "http" && !is_loopback_host(host) {
        return Err("الروابط الخارجية غير المحلية يجب أن تستخدم HTTPS الآمن.".to_string());
    }

    Ok(trim_trailing_slashes(parsed.as_str()).to_string())
}

fn is_embedding_model(id: &str) -> bool {
    let lower = id.to_ascii_lowercase();
    lower.contains("embed") || lower.contains("bge-") || lower.contains("rerank")
}

fn extract_models_from_payload(payload: &Value, provider: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut push = |id: &str| {
        let trimmed = id.trim();
        if trimmed.is_empty() || is_embedding_model(trimmed) {
            return;
        }
        if seen.insert(trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    };

    if provider == "gemini" {
        if let Some(arr) = payload.get("models").and_then(|v| v.as_array()) {
            for m in arr {
                let supports_gen = m
                    .get("supportedGenerationMethods")
                    .and_then(|v| v.as_array())
                    .map(|methods| {
                        methods
                            .iter()
                            .any(|x| x.as_str() == Some("generateContent"))
                    })
                    .unwrap_or(true);
                if supports_gen {
                    if let Some(name) = m.get("name").and_then(|v| v.as_str()) {
                        push(name.strip_prefix("models/").unwrap_or(name));
                    }
                }
            }
        }
        return out;
    }

    if let Some(arr) = payload.get("data").and_then(|v| v.as_array()) {
        for m in arr {
            if let Some(id) = m.get("id").and_then(|v| v.as_str()) {
                push(id);
            }
        }
    }
    if let Some(arr) = payload.get("models").and_then(|v| v.as_array()) {
        for m in arr {
            if let Some(id) = m
                .get("name")
                .or_else(|| m.get("model"))
                .or_else(|| m.get("id"))
                .and_then(|v| v.as_str())
            {
                push(id);
            }
        }
    }
    out
}

fn classify_error_arabic(err: &str, provider: &str) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("12029") || lower.contains("connection refused") || lower.contains("econnrefused") {
        if provider == "lmstudio" {
            return "تعذر الاتصال بـ LM Studio على المنفذ المحدد. تأكد من فتح LM Studio وتفعيل Local Server.".to_string();
        }
        return "تعذر الاتصال بخادم الذكاء الاصطناعي؛ تأكد من تشغيله.".to_string();
    }
    if lower.contains("12002") || lower.contains("timed out") || lower.contains("timeout") {
        return "انتهت مهلة الانتظار دون استجابة من النموذج.".to_string();
    }
    if lower.contains("api key") || lower.contains("401") || lower.contains("403") {
        return "مفتاح API غير صحيح أو غير مصرح له.".to_string();
    }
    if lower.contains("404") || lower.contains("model not found") {
        return "النموذج المحدد غير موجود أو غير محمّل في الخادم.".to_string();
    }
    if lower.contains("cuda") || lower.contains("out of memory") {
        return "نفدت ذاكرة كرت الشاشة (VRAM) أثناء تحميل النموذج.".to_string();
    }
    format!("خطأ في الاتصال بالذكاء الاصطناعي: {err}")
}

fn load_saved_ai_settings(state: &AppState) -> Value {
    let vault_path = state.get_vault_path();
    let raw = state
        .with_db(&vault_path, |conn| {
            let settings_val = get_kv_in_db(conn, "settings").ok().flatten();
            Ok(settings_val
                .and_then(|v| v.get("ai").cloned())
                .unwrap_or_else(|| json!({})))
        })
        .unwrap_or_else(|_| json!({}));
    sanitize_ai_settings_json(Some(&raw), None)
}

fn merge_ai_override(saved: &Value, overrides: Option<&Value>, header_key: Option<&str>) -> Map<String, Value> {
    let mut map = saved.as_object().cloned().unwrap_or_default();
    if let Some(ov) = overrides.and_then(|v| v.as_object()) {
        for (k, v) in ov {
            if !v.is_null() {
                map.insert(k.clone(), v.clone());
            }
        }
    }
    if let Some(k) = header_key {
        let trimmed = k.trim();
        if !trimmed.is_empty() {
            map.insert("apiKey".to_string(), Value::String(trimmed.to_string()));
        }
    }
    let cleaned = sanitize_ai_settings_json(Some(&Value::Object(map)), None);
    let mut out_map = cleaned.as_object().cloned().unwrap_or_default();
    let provider_now = out_map
        .get("provider")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let key_now = out_map
        .get("apiKey")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if provider_now == "gemini" && key_now.is_empty() {
        if let Ok(env_key) = std::env::var("GEMINI_API_KEY") {
            let trimmed = env_key.trim().to_string();
            if !trimmed.is_empty() {
                out_map.insert("apiKey".to_string(), Value::String(trimmed));
            }
        }
    }
    out_map
}

fn str_field<'a>(map: &'a Map<String, Value>, key: &str) -> &'a str {
    map.get(key).and_then(|v| v.as_str()).unwrap_or("").trim()
}

fn endpoint_field<'a>(map: &'a Map<String, Value>) -> &'a str {
    let e = str_field(map, "endpoint");
    if !e.is_empty() {
        e
    } else {
        str_field(map, "endpointUrl")
    }
}

async fn fetch_models_from_provider(
    provider: &str,
    endpoint: &str,
    api_key: &str,
) -> Result<(Vec<String>, u16), String> {
    let client = HttpClient::new(
        "AlJami-AI/3.0",
        true,
        Duration::from_secs(6),
        Duration::from_secs(15),
    );

    let url = match provider {
        "ollama" => {
            let base = trim_trailing_slashes(endpoint);
            let root = base.strip_suffix("/v1").unwrap_or(base);
            format!("{root}/api/tags")
        }
        "gemini" => {
            if api_key.trim().is_empty() {
                return Err("مفتاح Google Gemini API مطلوب لجلب النماذج.".to_string());
            }
            format!(
                "{}/models?key={}",
                trim_trailing_slashes(endpoint),
                url::form_urlencoded::byte_serialize(api_key.trim().as_bytes()).collect::<String>()
            )
        }
        _ => {
            let base = trim_trailing_slashes(endpoint);
            if base.ends_with("/v1") {
                format!("{base}/models")
            } else {
                format!("{base}/v1/models")
            }
        }
    };

    let mut req = client.get(&url).timeout(Duration::from_secs(15));
    if provider != "gemini" && !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }

    let resp = req.send().await?;
    let status = resp.status();
    let payload: Value = resp.json().map_err(|e| format!("Invalid JSON: {e}"))?;
    if !(200..300).contains(&status) {
        let msg = payload
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|v| v.as_str())
            .unwrap_or("فشل جلب النماذج");
        return Err(format!("HTTP {status}: {msg}"));
    }

    Ok((extract_models_from_payload(&payload, provider), status))
}

fn extract_api_key_header(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("x-aljami-ai-key")
        .or_else(|| headers.get("x-ai-api-key"))
        .and_then(|v| v.to_str().ok())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelsQuery {
    provider: Option<String>,
    endpoint: Option<String>,
    endpoint_url: Option<String>,
}

async fn list_ai_models(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ModelsQuery>,
) -> ApiResult<Json<Value>> {
    let saved = load_saved_ai_settings(&state);
    let mut ov = Map::new();
    if let Some(p) = q.provider {
        ov.insert("provider".to_string(), Value::String(p));
    }
    if let Some(u) = q.endpoint_url.or(q.endpoint) {
        ov.insert("endpoint".to_string(), Value::String(u.clone()));
        ov.insert("endpointUrl".to_string(), Value::String(u));
    }
    let header_key = extract_api_key_header(&headers);
    let cfg = merge_ai_override(&saved, Some(&Value::Object(ov)), header_key);

    let provider = str_field(&cfg, "provider");
    let api_key = str_field(&cfg, "apiKey");
    let endpoint = match validate_endpoint_url(endpoint_field(&cfg), provider) {
        Ok(u) => u,
        Err(e) => return Ok(Json(json!({ "ok": false, "success": false, "models": [], "error": e }))),
    };

    match fetch_models_from_provider(provider, &endpoint, api_key).await {
        Ok((models, status)) => Ok(Json(json!({
            "ok": true,
            "success": true,
            "provider": provider,
            "endpoint": endpoint,
            "endpointUrl": endpoint,
            "status": status,
            "models": models,
        }))),
        Err(e) => Ok(Json(json!({
            "ok": false,
            "success": false,
            "provider": provider,
            "endpoint": endpoint,
            "endpointUrl": endpoint,
            "models": [],
            "error": classify_error_arabic(&e, provider),
        }))),
    }
}

async fn run_diagnostics_inner(
    state: &AppState,
    overrides: Option<&Value>,
    header_key: Option<&str>,
) -> Json<Value> {
    let t0 = Instant::now();
    let saved = load_saved_ai_settings(state);
    let cfg = merge_ai_override(&saved, overrides, header_key);
    let provider = str_field(&cfg, "provider");
    let api_key = str_field(&cfg, "apiKey");
    let selected_model = str_field(&cfg, "selectedModel");

    let endpoint = match validate_endpoint_url(endpoint_field(&cfg), provider) {
        Ok(u) => u,
        Err(e) => {
            return Json(json!({
                "ok": false,
                "provider": provider,
                "engineOk": false,
                "modelOk": false,
                "shamelaOk": false,
                "detectedModels": [],
                "selectedModel": selected_model,
                "message": e,
                "checks": {
                    "engine": { "ok": false, "label": "محرك الذكاء", "detail": e },
                    "model": { "ok": false, "label": "النماذج المتاحة", "detail": "—" },
                    "shamela": { "ok": false, "label": "المكتبة الشاملة", "detail": "غير مفعّل" }
                },
                "elapsedMs": t0.elapsed().as_millis() as u64,
            }));
        }
    };

    match fetch_models_from_provider(provider, &endpoint, api_key).await {
        Ok((models, _)) => {
            let model_ok = !models.is_empty();
            let engine_detail = format!("متصل ({endpoint})");
            let model_detail = if model_ok {
                format!("تم اكتشاف {} نموذج محادثة", models.len())
            } else {
                "متصل ولكن لا توجد نماذج محادثة محمّلة حالياً".to_string()
            };
            let msg = if model_ok {
                format!("الاتصال ناجح — {} نموذج متاح", models.len())
            } else {
                "الخادم متصل، يرجى تحميل نموذج محادثة في LM Studio أولاً.".to_string()
            };
            Json(json!({
                "ok": model_ok,
                "provider": provider,
                "engineOk": true,
                "modelOk": model_ok,
                "shamelaOk": false,
                "detectedModels": models,
                "selectedModel": selected_model,
                "message": msg,
                "checks": {
                    "engine": { "ok": true, "label": "محرك الذكاء", "detail": engine_detail },
                    "model": { "ok": model_ok, "label": "النماذج المتاحة", "detail": model_detail },
                    "shamela": { "ok": false, "label": "المكتبة الشاملة", "detail": "اختياري" }
                },
                "elapsedMs": t0.elapsed().as_millis() as u64,
            }))
        }
        Err(e) => {
            let ar = classify_error_arabic(&e, provider);
            Json(json!({
                "ok": false,
                "provider": provider,
                "engineOk": false,
                "modelOk": false,
                "shamelaOk": false,
                "detectedModels": [],
                "selectedModel": selected_model,
                "message": ar,
                "checks": {
                    "engine": { "ok": false, "label": "محرك الذكاء", "detail": ar },
                    "model": { "ok": false, "label": "النماذج المتاحة", "detail": "غير متاح" },
                    "shamela": { "ok": false, "label": "المكتبة الشاملة", "detail": "غير متصل" }
                },
                "elapsedMs": t0.elapsed().as_millis() as u64,
            }))
        }
    }
}

async fn get_ai_diagnostics(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let header_key = extract_api_key_header(&headers);
    Ok(run_diagnostics_inner(&state, None, header_key).await)
}

async fn post_ai_diagnostics(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let header_key = extract_api_key_header(&headers);
    let ov = body.get("settings").or_else(|| body.get("aiConfig")).or(Some(&body));
    Ok(run_diagnostics_inner(&state, ov, header_key).await)
}

fn build_openai_chat_url(endpoint: &str) -> String {
    let base = trim_trailing_slashes(endpoint);
    if base.ends_with("/v1") {
        format!("{base}/chat/completions")
    } else {
        format!("{base}/v1/chat/completions")
    }
}

fn build_gemini_stream_url(endpoint: &str, model: &str, api_key: &str) -> String {
    let base = trim_trailing_slashes(endpoint);
    let base = base.strip_suffix("/openai").unwrap_or(base);
    let clean_model = model.trim().strip_prefix("models/").unwrap_or(model.trim());
    let encoded_key: String =
        url::form_urlencoded::byte_serialize(api_key.trim().as_bytes()).collect();
    format!(
        "{}/models/{}:streamGenerateContent?alt=sse&key={}",
        base,
        clean_model,
        encoded_key
    )
}

fn build_gemini_body(messages: &[Value], system_prompt: &str, temperature: f64, max_tokens: u64) -> Value {
    let mut contents = Vec::new();
    for m in messages {
        let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("user");
        let text = m.get("content").and_then(|v| v.as_str()).unwrap_or("");
        if role == "system" || text.trim().is_empty() {
            continue;
        }
        let gemini_role = if role == "assistant" { "model" } else { "user" };
        contents.push(json!({
            "role": gemini_role,
            "parts": [{ "text": text }]
        }));
    }
    let mut root = json!({
        "contents": contents,
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
        }
    });
    if !system_prompt.trim().is_empty() {
        root["systemInstruction"] = json!({
            "parts": [{ "text": system_prompt }]
        });
    }
    root
}

fn build_openai_messages(messages: &[Value], system_prompt: &str) -> Vec<Value> {
    let mut out = Vec::new();
    if !system_prompt.trim().is_empty() {
        out.push(json!({ "role": "system", "content": system_prompt }));
    }
    for m in messages {
        let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("user");
        let content = m.get("content").and_then(|v| v.as_str()).unwrap_or("");
        if !content.trim().is_empty() {
            out.push(json!({ "role": role, "content": content }));
        }
    }
    out
}

#[derive(Default)]
struct ThinkSplitter {
    in_think: bool,
    carry: String,
}

impl ThinkSplitter {
    fn push(&mut self, chunk: &str) -> Vec<(bool, String)> {
        self.carry.push_str(chunk);
        let mut out = Vec::new();

        loop {
            if self.in_think {
                let end_match = [
                    self.carry.find("</think>").map(|i| (i, "</think>".len())),
                    self.carry.find("<channel|>").map(|i| (i, "<channel|>".len())),
                ]
                .into_iter()
                .flatten()
                .min_by_key(|x| x.0);

                if let Some((end_idx, tag_len)) = end_match {
                    let thought = self.carry[..end_idx].to_string();
                    if !thought.is_empty() {
                        out.push((true, thought));
                    }
                    self.carry.drain(..end_idx + tag_len);
                    self.in_think = false;
                } else {
                    let keep = partial_tag_suffix_len(&self.carry, "</think>")
                        .max(partial_tag_suffix_len(&self.carry, "<channel|>"));
                    let emit_len = self.carry.len().saturating_sub(keep);
                    if emit_len > 0 {
                        let part = self.carry[..emit_len].to_string();
                        self.carry.drain(..emit_len);
                        out.push((true, part));
                    }
                    break;
                }
            } else {
                let start_match = [
                    self.carry.find("<think>").map(|i| (i, "<think>".len())),
                    self.carry.find("<|channel>thought").map(|i| (i, "<|channel>thought".len())),
                ]
                .into_iter()
                .flatten()
                .min_by_key(|x| x.0);

                if let Some((start_idx, tag_len)) = start_match {
                    let text = self.carry[..start_idx].to_string();
                    if !text.is_empty() {
                        out.push((false, text));
                    }
                    self.carry.drain(..start_idx + tag_len);
                    self.in_think = true;
                } else {
                    let keep = partial_tag_suffix_len(&self.carry, "<think>")
                        .max(partial_tag_suffix_len(&self.carry, "<|channel>thought"));
                    let emit_len = self.carry.len().saturating_sub(keep);
                    if emit_len > 0 {
                        let part = self.carry[..emit_len].to_string();
                        self.carry.drain(..emit_len);
                        out.push((false, part));
                    }
                    break;
                }
            }
        }
        out
    }

    fn flush(&mut self) -> Vec<(bool, String)> {
        if self.carry.is_empty() {
            return Vec::new();
        }
        let rem = std::mem::take(&mut self.carry);
        vec![(self.in_think, rem)]
    }
}

fn partial_tag_suffix_len(s: &str, tag: &str) -> usize {
    let max_check = (tag.len() - 1).min(s.len());
    for len in (1..=max_check).rev() {
        if s.is_char_boundary(s.len() - len) && s.ends_with(&tag[..len]) {
            return len;
        }
    }
    0
}

fn extract_gemini_text_from_value(json_val: &Value) -> String {
    let mut out = String::new();
    if let Some(parts) = json_val
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
    {
        for p in parts {
            if let Some(t) = p.get("text").and_then(|v| v.as_str()) {
                out.push_str(t);
            }
        }
    }
    out
}

fn extract_sse_deltas(provider: &str, json_val: &Value) -> (Option<String>, Option<String>) {
    if provider == "gemini" {
        let mut thinking_buf = String::new();
        let mut content_buf = String::new();
        if let Some(parts) = json_val
            .get("candidates")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(|p| p.as_array())
        {
            for p in parts {
                let Some(txt) = p.get("text").and_then(|t| t.as_str()) else {
                    continue;
                };
                if p.get("thought").and_then(|v| v.as_bool()).unwrap_or(false) {
                    thinking_buf.push_str(txt);
                } else {
                    content_buf.push_str(txt);
                }
            }
        }
        return (
            if thinking_buf.is_empty() { None } else { Some(thinking_buf) },
            if content_buf.is_empty() { None } else { Some(content_buf) },
        );
    }

    let delta = json_val
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("delta"));

    if let Some(d) = delta {
        let reasoning = d
            .get("reasoning_content")
            .or_else(|| d.get("reasoning"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let content = d
            .get("content")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        return (reasoning, content);
    }

    let msg_content = json_val
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    (None, msg_content)
}

fn sse_frame(payload: &Value) -> Bytes {
    Bytes::from(format!("data: {}\n\n", payload))
}

async fn ai_chat_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let (tx, rx) = mpsc::channel::<Result<Bytes, std::io::Error>>(64);

    let saved = load_saved_ai_settings(&state);
    let header_key = extract_api_key_header(&headers).map(|s| s.to_string());
    let cfg = merge_ai_override(
        &saved,
        body.get("settings").or_else(|| body.get("aiConfig")),
        header_key.as_deref(),
    );

    let provider = str_field(&cfg, "provider").to_string();
    let api_key = str_field(&cfg, "apiKey").to_string();
    let mut model = body
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if model.is_empty() {
        model = str_field(&cfg, "selectedModel").to_string();
    }
    let endpoint_raw = endpoint_field(&cfg).to_string();
    let temperature = cfg
        .get("temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.3);
    let max_tokens = cfg
        .get("maxTokens")
        .and_then(|v| v.as_u64())
        .unwrap_or(4096)
        .max(256);
    let fast_mode = body
        .get("fastMode")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let system_prompt = body
        .get("systemPrompt")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| str_field(&cfg, "systemPrompt"))
        .to_string();
    let messages = body
        .get("messages")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    tokio::spawn(async move {
        let endpoint = match validate_endpoint_url(&endpoint_raw, &provider) {
            Ok(u) => u,
            Err(e) => {
                let _ = tx.send(Ok(sse_frame(&json!({ "type": "error", "error": e })))).await;
                return;
            }
        };

        if model.is_empty() {
            if let Ok((models, _)) = fetch_models_from_provider(&provider, &endpoint, &api_key).await {
                if let Some(first) = models.into_iter().next() {
                    model = first;
                }
            }
        }
        if model.is_empty() {
            let _ = tx
                .send(Ok(sse_frame(&json!({
                    "type": "error",
                    "error": "لم يتم اختيار نموذج محادثة. افتح الإعدادات أو اختر نموذجاً من القائمة."
                }))))
                .await;
            return;
        }
        if provider == "gemini" && api_key.trim().is_empty() {
            let _ = tx
                .send(Ok(sse_frame(&json!({
                    "type": "error",
                    "error": "يرجى إدخال مفتاح Google Gemini API في الإعدادات."
                }))))
                .await;
            return;
        }

        let client = HttpClient::new(
            "AlJami-AI/3.0",
            true,
            Duration::from_secs(15),
            Duration::from_secs(600),
        );

        let (url, req_body) = if provider == "gemini" {
            (
                build_gemini_stream_url(&endpoint, &model, &api_key),
                build_gemini_body(&messages, &system_prompt, temperature, max_tokens),
            )
        } else {
            let url = if provider == "ollama" {
                let base = trim_trailing_slashes(&endpoint);
                let root = base.strip_suffix("/v1").unwrap_or(base);
                format!("{root}/v1/chat/completions")
            } else {
                build_openai_chat_url(&endpoint)
            };
            let mut payload = json!({
                "model": model,
                "messages": build_openai_messages(&messages, &system_prompt),
                "temperature": temperature,
                "max_tokens": max_tokens,
                "stream": true
            });
            if fast_mode && (provider == "lmstudio" || provider == "ollama") {
                payload["reasoning_effort"] = json!("none");
                payload["chat_template_kwargs"] = json!({ "enable_thinking": false });
            }
            (url, payload)
        };

        let mut req = client
            .post(&url)
            .timeout(Duration::from_secs(600))
            .header("Accept", "text/event-stream")
            .json(&req_body);
        if provider != "gemini" && !api_key.trim().is_empty() {
            req = req.bearer_auth(&api_key);
        }

        let (chunk_tx, mut chunk_rx) = mpsc::channel::<Result<Vec<u8>, String>>(64);
        let status = match req.send_stream(chunk_tx).await {
            Ok(s) => s,
            Err(e) => {
                let _ = tx
                    .send(Ok(sse_frame(&json!({
                        "type": "error",
                        "error": classify_error_arabic(&e, &provider)
                    }))))
                    .await;
                return;
            }
        };

        if !(200..300).contains(&status) {
            let mut err_buf = Vec::new();
            while let Some(item) = chunk_rx.recv().await {
                if let Ok(bytes) = item {
                    err_buf.extend_from_slice(&bytes);
                    if err_buf.len() > 8192 {
                        break;
                    }
                }
            }
            let err_txt = String::from_utf8_lossy(&err_buf).to_string();
            let msg = classify_error_arabic(&format!("HTTP {status} {err_txt}"), &provider);
            let _ = tx
                .send(Ok(sse_frame(&json!({ "type": "error", "error": msg }))))
                .await;
            return;
        }

        let mut raw_buf: Vec<u8> = Vec::new();
        let mut splitter = ThinkSplitter::default();
        let mut keepalive = tokio::time::interval(Duration::from_secs(15));
        keepalive.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            let item = tokio::select! {
                _ = keepalive.tick() => {
                    if tx.send(Ok(Bytes::from_static(b": keepalive\n\n"))).await.is_err() {
                        return;
                    }
                    continue;
                }
                maybe = chunk_rx.recv() => maybe,
            };

            let Some(item) = item else {
                break;
            };

            let bytes = match item {
                Ok(b) => b,
                Err(e) => {
                    let _ = tx
                        .send(Ok(sse_frame(&json!({
                            "type": "error",
                            "error": classify_error_arabic(&e, &provider)
                        }))))
                        .await;
                    return;
                }
            };
            raw_buf.extend_from_slice(&bytes);

            while let Some(nl_pos) = raw_buf.iter().position(|&b| b == b'\n') {
                let line_bytes: Vec<u8> = raw_buf.drain(..=nl_pos).collect();
                let line = String::from_utf8_lossy(&line_bytes).trim().to_string();
                if line.is_empty() || line.starts_with(':') {
                    continue;
                }
                let data_str = line.strip_prefix("data:").map(|s| s.trim()).unwrap_or(&line);
                if data_str == "[DONE]" {
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(data_str) else {
                    continue;
                };
                if let Some(err_obj) = val.get("error") {
                    let err_msg = err_obj
                        .get("message")
                        .and_then(|m| m.as_str())
                        .unwrap_or("خطأ من خادم النموذج");
                    let _ = tx
                        .send(Ok(sse_frame(&json!({
                            "type": "error",
                            "error": classify_error_arabic(err_msg, &provider)
                        }))))
                        .await;
                    return;
                }
                let (reasoning, content) = extract_sse_deltas(&provider, &val);
                if let Some(r) = reasoning {
                    if tx
                        .send(Ok(sse_frame(&json!({ "type": "thinking", "text": r }))))
                        .await
                        .is_err()
                    {
                        return;
                    }
                }
                if let Some(c) = content {
                    for (is_think, piece) in splitter.push(&c) {
                        let ev_type = if is_think { "thinking" } else { "content" };
                        if tx
                            .send(Ok(sse_frame(&json!({ "type": ev_type, "text": piece }))))
                            .await
                            .is_err()
                        {
                            return;
                        }
                    }
                }
            }
        }

        for (is_think, piece) in splitter.flush() {
            let ev_type = if is_think { "thinking" } else { "content" };
            let _ = tx
                .send(Ok(sse_frame(&json!({ "type": ev_type, "text": piece }))))
                .await;
        }
        let _ = tx.send(Ok(sse_frame(&json!({ "type": "done" })))).await;
    });

    let stream = ReceiverBytesStream(rx);
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/event-stream; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        axum::body::Body::from_stream(stream),
    )
}

struct ReceiverBytesStream(mpsc::Receiver<Result<Bytes, std::io::Error>>);

impl futures_core::Stream for ReceiverBytesStream {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
}

async fn ai_chat(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let saved = load_saved_ai_settings(&state);
    let header_key = headers
        .get("x-ai-api-key")
        .or_else(|| headers.get("x-aljami-ai-key"))
        .and_then(|v| v.to_str().ok());
    let override_val = body.get("aiConfig").or_else(|| body.get("settings"));
    let cfg = merge_ai_override(&saved, override_val, header_key);
    let provider = str_field(&cfg, "provider");
    let api_key = str_field(&cfg, "apiKey");
    let mut model = body
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if model.is_empty() {
        model = str_field(&cfg, "selectedModel").to_string();
    }

    let endpoint = match validate_endpoint_url(endpoint_field(&cfg), provider) {
        Ok(u) => u,
        Err(e) => return Ok(Json(json!({ "ok": false, "error": e }))),
    };
    if model.is_empty() {
        if let Ok((models, _)) = fetch_models_from_provider(provider, &endpoint, api_key).await {
            if let Some(first) = models.into_iter().next() {
                model = first;
            }
        }
    }
    if model.is_empty() {
        return Ok(Json(json!({
            "ok": false,
            "error": "لم يتم تحديد نموذج محادثة."
        })));
    }

    let temperature = cfg.get("temperature").and_then(|v| v.as_f64()).unwrap_or(0.3);
    let max_tokens = cfg.get("maxTokens").and_then(|v| v.as_u64()).unwrap_or(4096).max(256);
    let system_prompt = body
        .get("systemPrompt")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| str_field(&cfg, "systemPrompt"));
    let messages = body
        .get("messages")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let client = HttpClient::new(
        "AlJami-AI/3.0",
        true,
        Duration::from_secs(15),
        Duration::from_secs(300),
    );

    let (url, req_body) = if provider == "gemini" {
        let base = trim_trailing_slashes(&endpoint);
        let gemini_url = format!(
            "{base}/models/{}:generateContent?key={}",
            url::form_urlencoded::byte_serialize(model.trim().as_bytes()).collect::<String>(),
            url::form_urlencoded::byte_serialize(api_key.trim().as_bytes()).collect::<String>()
        );
        (gemini_url, build_gemini_body(&messages, system_prompt, temperature, max_tokens))
    } else if provider == "ollama" {
        let base = trim_trailing_slashes(&endpoint);
        let root = base.strip_suffix("/v1").unwrap_or(base);
        (
            format!("{root}/v1/chat/completions"),
            json!({
                "model": model,
                "messages": build_openai_messages(&messages, system_prompt),
                "temperature": temperature,
                "max_tokens": max_tokens,
                "stream": false
            }),
        )
    } else {
        (
            build_openai_chat_url(&endpoint),
            json!({
                "model": model,
                "messages": build_openai_messages(&messages, system_prompt),
                "temperature": temperature,
                "max_tokens": max_tokens,
                "stream": false
            }),
        )
    };
    let mut req = client.post(&url).timeout(Duration::from_secs(300)).json(&req_body);
    if provider != "gemini" && !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key);
    }

    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let val: Value = resp.json().unwrap_or_else(|_| json!({}));
            if !(200..300).contains(&status) {
                return Ok(Json(json!({
                    "ok": false,
                    "error": classify_error_arabic(&format!("HTTP {status}"), provider)
                })));
            }
            let content = if provider == "gemini" {
                extract_gemini_text_from_value(&val)
            } else {
                val.get("choices")
                    .and_then(|c| c.get(0))
                    .and_then(|c| c.get("message"))
                    .and_then(|m| m.get("content"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
            };
            Ok(Json(json!({ "ok": true, "content": content, "model": model })))
        }
        Err(e) => Ok(Json(json!({
            "ok": false,
            "error": classify_error_arabic(&e, provider)
        }))),
    }
}

async fn shamela_search(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let saved = load_saved_ai_settings(&state);
    let cfg = merge_ai_override(&saved, body.get("settings"), None);
    let shamela_url = {
        let ep = str_field(&cfg, "shamelaMcpEndpoint");
        if !ep.is_empty() {
            ep
        } else {
            str_field(&cfg, "shamelaMcpUrl")
        }
    };
    let query = body.get("query").and_then(|v| v.as_str()).unwrap_or("").trim();

    if shamela_url.is_empty() || query.is_empty() {
        return Ok(Json(json!({
            "ok": false,
            "results": [],
            "error": "عنوان خادم الشاملة MCP أو نص البحث غير محدد."
        })));
    }

    Ok(Json(json!({
        "ok": false,
        "results": [],
        "error": "خادم الشاملة MCP غير مفعّل محلياً حالياً."
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_out_embedding_models_and_parses_lmstudio_and_gemini() {
        let lm_payload = json!({
            "data": [
                { "id": "qwen/qwen3.5-9b" },
                { "id": "google/gemma-4-e4b" },
                { "id": "text-embedding-nomic-embed-text-v1.5" }
            ]
        });
        let lm_models = extract_models_from_payload(&lm_payload, "lmstudio");
        assert_eq!(lm_models, vec!["qwen/qwen3.5-9b", "google/gemma-4-e4b"]);

        let gemini_payload = json!({
            "models": [
                { "name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"] },
                { "name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"] }
            ]
        });
        let g_models = extract_models_from_payload(&gemini_payload, "gemini");
        assert_eq!(g_models, vec!["gemini-2.5-flash"]);
    }

    #[test]
    fn think_splitter_handles_split_tags_across_chunks() {
        let mut s = ThinkSplitter::default();
        let mut thought = String::new();
        let mut content = String::new();

        for chunk in ["<thi", "nk>خطوة أولى", "</thi", "nk>الجواب النهائي"] {
            for (is_think, piece) in s.push(chunk) {
                if is_think {
                    thought.push_str(&piece);
                } else {
                    content.push_str(&piece);
                }
            }
        }
        for (is_think, piece) in s.flush() {
            if is_think {
                thought.push_str(&piece);
            } else {
                content.push_str(&piece);
            }
        }
        assert_eq!(thought, "خطوة أولى");
        assert_eq!(content, "الجواب النهائي");
    }

    #[test]
    fn extracts_openai_and_gemini_sse_deltas() {
        let openai = json!({
            "choices": [{
                "delta": { "reasoning_content": "تفكير", "content": "نص" }
            }]
        });
        assert_eq!(
            extract_sse_deltas("lmstudio", &openai),
            (Some("تفكير".to_string()), Some("نص".to_string()))
        );

        let gemini = json!({
            "candidates": [{
                "content": {
                    "parts": [
                        { "text": "فكرة داخلية", "thought": true },
                        { "text": "جواب جيميني" }
                    ]
                }
            }]
        });
        assert_eq!(
            extract_sse_deltas("gemini", &gemini),
            (Some("فكرة داخلية".to_string()), Some("جواب جيميني".to_string()))
        );
    }
}
