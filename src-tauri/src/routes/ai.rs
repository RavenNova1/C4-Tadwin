use crate::db::connection::{
    ensure_vault_subdirs, get_kv_in_db, merge_settings_in_db, sanitize_ai_settings_json,
};
use crate::error::ApiResult;
use crate::http_client::HttpClient;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::HeaderMap,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/ai/models", get(list_ai_models))
        .route(
            "/api/ai/diagnostics",
            get(get_ai_diagnostics).post(post_ai_diagnostics),
        )
        .route("/api/ai/chat", post(ai_chat))
        .route("/api/ai/shamela/search", post(shamela_search))
}

fn default_endpoint_for_provider(provider: &str) -> &'static str {
    match provider {
        "ollama" => "http://localhost:11434/v1",
        "custom_openai" => "http://localhost:8000/v1",
        "gemini" => "https://generativelanguage.googleapis.com/v1beta/openai",
        _ => "http://localhost:1234/v1",
    }
}

fn resolve_effective_api_key(provider: &str, raw_key: &str) -> String {
    let trimmed = raw_key.trim();
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    if provider == "gemini" {
        if let Ok(k) = std::env::var("GEMINI_API_KEY") {
            let kt = k.trim();
            if !kt.is_empty() {
                return kt.to_string();
            }
        }
        if let Ok(k) = std::env::var("GOOGLE_API_KEY") {
            let kt = k.trim();
            if !kt.is_empty() {
                return kt.to_string();
            }
        }
    }
    String::new()
}

fn redact_value_secrets(val: Value) -> Value {
    match val {
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                let kl = k.to_ascii_lowercase();
                if kl.contains("apikey")
                    || kl.contains("api_key")
                    || kl == "authorization"
                    || kl.contains("token")
                    || kl.contains("secret")
                {
                    if let Some(s) = v.as_str() {
                        if !s.trim().is_empty() {
                            out.insert(k, Value::String("***REDACTED***".into()));
                            continue;
                        }
                    }
                }
                out.insert(k, redact_value_secrets(v));
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.into_iter().map(redact_value_secrets).collect()),
        other => other,
    }
}

fn classify_ai_error(
    status: Option<u16>,
    err_msg: &str,
    provider: &str,
) -> (&'static str, String, String) {
    let lower = err_msg.to_ascii_lowercase();
    if status == Some(401) || status == Some(403) || lower.contains("unauthorized") {
        let hint = if provider == "gemini" {
            "تحقق من صحة مفتاح Gemini API في الإعدادات (AI Studio Key)."
        } else {
            "تحقق من مفتاح API أو صلاحيات الوصول في خادم النموذج المحلي."
        };
        return (
            "auth",
            "فشلت المصادقة (401/403): مفتاح API غير صحيح أو غير مصرح له.".into(),
            hint.into(),
        );
    }
    if status == Some(404) {
        return (
            "not_found",
            "لم يتم العثور على نقطة الاتصال أو النموذج المطلوب (404).".into(),
            "تأكد من أن مسار Endpoint ينتهي بـ /v1 ومن اختيار اسم نموذج صحيح.".into(),
        );
    }
    if status == Some(429) {
        return (
            "rate_limit",
            "تم تجاوز حد الطلبات المسموح (429 Rate Limit).".into(),
            "انتظر قليلاً ثم أعد المحاولة أو قلّل حجم السياق المرسل.".into(),
        );
    }
    if let Some(code) = status.filter(|c| *c >= 500) {
        return (
            "server_error",
            format!("خطأ داخلي في مزود الذكاء الاصطناعي ({code})."),
            "تحقق من تحميل النموذج في LM Studio / Ollama أو من حالة الخادم البعيد.".into(),
        );
    }
    if lower.contains("timed out") || lower.contains("timeout") {
        return (
            "timeout",
            "انتهت مهلة انتظار استجابة النموذج.".into(),
            "تأكد من تشغيل النموذج وعدم انشغاله، أو قلّل maxTokens.".into(),
        );
    }
    if lower.contains("connect")
        || lower.contains("refused")
        || lower.contains("dns")
        || lower.contains("error trying to connect")
    {
        let hint = match provider {
            "ollama" => "تأكد من تشغيل Ollama على المنفذ 11434 وأن خيار Local Server مفعل.",
            "gemini" => "تأكد من اتصالك بالإنترنت وعدم حجب نطاق generativelanguage.googleapis.com.",
            _ => "تأكد من تشغيل LM Studio وبدء Local Server على المنفذ الصحيح (1234 غالباً).",
        };
        return (
            "connection",
            "تعذر الاتصال بخادم الذكاء الاصطناعي المحلي أو السحابي.".into(),
            hint.into(),
        );
    }
    (
        "unknown",
        format!("تعذر إتمام الطلب: {err_msg}"),
        "راجع تفاصيل التشخيص أو إعدادات المزود والنموذج.".into(),
    )
}

fn load_saved_ai_config(state: &AppState) -> Value {
    if let Ok(target) = ensure_vault_subdirs(&state.get_vault_path()) {
        if let Ok(cfg) = state.with_db(&target, |db| {
            let stored = get_kv_in_db(db, "settings")?;
            let (_, merged) = merge_settings_in_db(db, &target, stored.as_ref(), false)?;
            Ok(sanitize_ai_settings_json(merged.get("ai"), None))
        }) {
            return cfg;
        }
    }
    sanitize_ai_settings_json(None, None)
}

async fn fetch_models_for_config(
    client: &HttpClient,
    provider: &str,
    endpoint: &str,
    api_key: &str,
) -> (bool, Vec<String>, u128, Option<String>, Option<String>, Value) {
    let start = Instant::now();
    let base = endpoint.trim().trim_end_matches('/');
    let models_url = format!("{base}/models");

    let mut req = client.get(&models_url).timeout(Duration::from_secs(12));
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }

    let mut debug = Map::new();
    debug.insert("modelsUrl".into(), Value::String(models_url.clone()));

    let mut collected: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut last_err: Option<(Option<u16>, String)> = None;

    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            debug.insert("httpStatus".into(), json!(status));
            let text = resp.text();
            if (200..300).contains(&status) {
                if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
                    if let Some(arr) = parsed.get("data").and_then(|v| v.as_array()) {
                        for item in arr {
                            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                                let clean = id.strip_prefix("models/").unwrap_or(id).trim();
                                if !clean.is_empty() && seen.insert(clean.to_string()) {
                                    collected.push(clean.to_string());
                                }
                            }
                        }
                    }
                }
            } else {
                last_err = Some((Some(status), text.chars().take(400).collect()));
            }
        }
        Err(e) => {
            last_err = Some((None, e));
        }
    }

    // Ollama fallback (/api/tags) when OpenAI /models fails or returns empty
    if provider == "ollama" && collected.is_empty() {
        let root_base = base.strip_suffix("/v1").unwrap_or(base);
        let tags_url = format!("{root_base}/api/tags");
        debug.insert("ollamaTagsUrl".into(), Value::String(tags_url.clone()));
        if let Ok(resp) = client
            .get(&tags_url)
            .timeout(Duration::from_secs(8))
            .send()
            .await
        {
            if resp.is_success() {
                if let Ok(parsed) = resp.json::<Value>() {
                    if let Some(arr) = parsed.get("models").and_then(|v| v.as_array()) {
                        for item in arr {
                            let name = item
                                .get("name")
                                .or_else(|| item.get("model"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim())
                                .unwrap_or("");
                            if !name.is_empty() && seen.insert(name.to_string()) {
                                collected.push(name.to_string());
                            }
                        }
                    }
                    last_err = None;
                }
            }
        }
    }

    let elapsed = start.elapsed().as_millis();
    if let Some((code, msg)) = last_err.filter(|_| collected.is_empty()) {
        let (_, ar_err, hint) = classify_ai_error(code, &msg, provider);
        debug.insert("rawError".into(), Value::String(msg));
        return (
            false,
            collected,
            elapsed,
            Some(ar_err),
            Some(hint),
            redact_value_secrets(Value::Object(debug)),
        );
    }

    (
        true,
        collected,
        elapsed,
        None,
        None,
        redact_value_secrets(Value::Object(debug)),
    )
}

#[derive(Deserialize)]
struct ModelsQuery {
    provider: Option<String>,
    endpoint: Option<String>,
}

fn endpoint_matches_origin(a: &str, b: &str) -> bool {
    let parse_origin = |raw: &str| -> Option<(String, String, Option<u16>)> {
        let u = url::Url::parse(raw.trim()).ok()?;
        let scheme = u.scheme().to_ascii_lowercase();
        let host = u.host_str()?.to_ascii_lowercase();
        let port = u.port_or_known_default();
        Some((scheme, host, port))
    };
    matches!((parse_origin(a), parse_origin(b)), (Some(x), Some(y)) if x == y)
}

async fn list_ai_models(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ModelsQuery>,
) -> ApiResult<Json<Value>> {
    let saved = load_saved_ai_config(&state);
    let provider = q
        .provider
        .as_deref()
        .filter(|p| matches!(*p, "lmstudio" | "ollama" | "custom_openai" | "gemini"))
        .or_else(|| saved.get("provider").and_then(|v| v.as_str()))
        .unwrap_or("lmstudio")
        .to_string();

    let saved_endpoint = saved
        .get("endpoint")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_endpoint_for_provider(&provider).to_string());

    let query_endpoint = q
        .endpoint
        .as_deref()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty());

    let endpoint_overridden = query_endpoint
        .as_deref()
        .map(|ep| !endpoint_matches_origin(ep, &saved_endpoint) && !endpoint_matches_origin(ep, default_endpoint_for_provider(&provider)))
        .unwrap_or(false);

    let endpoint = query_endpoint.unwrap_or(saved_endpoint);

    let header_key = headers
        .get("x-ai-api-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let saved_key = saved.get("apiKey").and_then(|v| v.as_str()).unwrap_or("");
    let effective_raw_key = if !header_key.trim().is_empty() {
        header_key
    } else if endpoint_overridden {
        // Never leak the stored API key to a caller-overridden arbitrary endpoint origin
        ""
    } else {
        saved_key
    };
    let api_key = resolve_effective_api_key(&provider, effective_raw_key);

    if provider == "gemini" && api_key.is_empty() {
        return Ok(Json(json!({
            "success": false,
            "models": [],
            "provider": provider,
            "endpoint": endpoint,
            "latencyMs": 0,
            "error": "مفتاح Gemini API مطلوب لجلب النماذج.",
            "actionHint": "أدخل مفتاح Gemini API في الإعدادات ثم حاول مجدداً."
        })));
    }

    let (ok, models, latency_ms, err, hint, debug) =
        fetch_models_for_config(&state.http_client, &provider, &endpoint, &api_key).await;

    Ok(Json(json!({
        "success": ok,
        "models": models,
        "provider": provider,
        "endpoint": endpoint,
        "latencyMs": latency_ms,
        "error": err,
        "actionHint": hint,
        "debugDetails": debug
    })))
}

async fn probe_shamela_mcp(client: &HttpClient, endpoint: &str) -> (bool, Value) {
    let base = endpoint.trim().trim_end_matches('/');
    let mcp_url = if base.ends_with("/mcp") {
        base.to_string()
    } else {
        format!("{base}/mcp")
    };
    let start = Instant::now();

    let init_payload = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "AlJami", "version": "2.0.0" }
        }
    });

    for candidate in [mcp_url.as_str(), base] {
        if let Ok(resp) = client
            .post(candidate)
            .header("Accept", "application/json, text/event-stream")
            .json(&init_payload)
            .timeout(Duration::from_secs(4))
            .send()
            .await
        {
            if resp.is_success() {
                return (
                    true,
                    json!({
                        "online": true,
                        "endpoint": candidate,
                        "latencyMs": start.elapsed().as_millis(),
                    }),
                );
            }
        }
    }

    let health_url = format!("{base}/health");
    if let Ok(resp) = client
        .get(&health_url)
        .timeout(Duration::from_secs(3))
        .send()
        .await
    {
        if resp.is_success() {
            return (
                true,
                json!({
                    "online": true,
                    "endpoint": health_url,
                    "latencyMs": start.elapsed().as_millis(),
                }),
            );
        }
    }

    (
        false,
        json!({
            "online": false,
            "endpoint": base,
            "latencyMs": start.elapsed().as_millis(),
            "error": "خادم المكتبة الشاملة MCP غير متاح حالياً"
        }),
    )
}

fn parse_sse_or_json_rpc(body_text: &str) -> Option<Value> {
    if let Ok(v) = serde_json::from_str::<Value>(body_text) {
        return Some(v);
    }
    for line in body_text.lines() {
        let trimmed = line.trim();
        if let Some(data) = trimmed.strip_prefix("data:") {
            let clean = data.trim();
            if let Ok(v) = serde_json::from_str::<Value>(clean) {
                return Some(v);
            }
        }
    }
    None
}

fn normalize_shamela_results(raw: &Value) -> Vec<Value> {
    let mut results = Vec::new();
    let extract_arr = |arr: &Vec<Value>, out: &mut Vec<Value>| {
        for item in arr {
            if let Some(obj) = item.as_object() {
                let text = obj
                    .get("text")
                    .or_else(|| obj.get("excerpt"))
                    .or_else(|| obj.get("content"))
                    .or_else(|| obj.get("snippet"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let title = obj
                    .get("book")
                    .or_else(|| obj.get("bookTitle"))
                    .or_else(|| obj.get("title"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("مرجع من الشاملة")
                    .trim();
                let author = obj
                    .get("author")
                    .or_else(|| obj.get("authorName"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let page = obj
                    .get("page")
                    .or_else(|| obj.get("pageNumber"))
                    .map(|v| match v {
                        Value::Number(n) => n.to_string(),
                        Value::String(s) => s.clone(),
                        _ => String::new(),
                    })
                    .unwrap_or_default();
                let volume = obj
                    .get("volume")
                    .or_else(|| obj.get("part"))
                    .map(|v| match v {
                        Value::Number(n) => n.to_string(),
                        Value::String(s) => s.clone(),
                        _ => String::new(),
                    })
                    .unwrap_or_default();
                if !text.is_empty() {
                    out.push(json!({
                        "book": title,
                        "author": author,
                        "volume": volume,
                        "page": page,
                        "text": text,
                    }));
                }
            } else if let Some(s) = item.as_str() {
                if !s.trim().is_empty() {
                    out.push(json!({
                        "book": "المكتبة الشاملة",
                        "author": "",
                        "volume": "",
                        "page": "",
                        "text": s.trim()
                    }));
                }
            }
        }
    };

    if let Some(arr) = raw.as_array() {
        extract_arr(arr, &mut results);
    } else if let Some(obj) = raw.as_object() {
        if let Some(arr) = obj.get("results").and_then(|v| v.as_array()) {
            extract_arr(arr, &mut results);
        } else if let Some(arr) = obj.get("content").and_then(|v| v.as_array()) {
            for c in arr {
                if let Some(txt) = c.get("text").and_then(|v| v.as_str()) {
                    if let Ok(inner) = serde_json::from_str::<Value>(txt) {
                        let inner_res = normalize_shamela_results(&inner);
                        if !inner_res.is_empty() {
                            results.extend(inner_res);
                            continue;
                        }
                    }
                    if !txt.trim().is_empty() {
                        results.push(json!({
                            "book": "المكتبة الشاملة",
                            "author": "",
                            "volume": "",
                            "page": "",
                            "text": txt.trim()
                        }));
                    }
                }
            }
        }
    }
    results.truncate(12);
    results
}

async fn execute_shamela_search(
    client: &HttpClient,
    endpoint: &str,
    keywords: &str,
    book_queries: &[String],
    author_queries: &[String],
) -> (bool, Vec<Value>, u128, Option<String>, Value) {
    let start = Instant::now();
    let base = endpoint.trim().trim_end_matches('/');
    let mcp_url = if base.ends_with("/mcp") {
        base.to_string()
    } else {
        format!("{base}/mcp")
    };

    let mut args = Map::new();
    args.insert("query".into(), Value::String(keywords.to_string()));
    if !book_queries.is_empty() {
        args.insert("books".into(), json!(book_queries));
    }
    if !author_queries.is_empty() {
        args.insert("authors".into(), json!(author_queries));
    }

    let rpc_payload = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {
            "name": "shamela_find",
            "arguments": Value::Object(args)
        }
    });

    for candidate in [mcp_url.as_str(), base] {
        if let Ok(resp) = client
            .post(candidate)
            .header("Accept", "application/json, text/event-stream")
            .json(&rpc_payload)
            .timeout(Duration::from_secs(12))
            .send()
            .await
        {
            if resp.is_success() {
                let text = resp.text();
                if let Some(parsed) = parse_sse_or_json_rpc(&text) {
                    if parsed.get("error").is_none() {
                        let target = parsed.get("result").unwrap_or(&parsed);
                        let norm = normalize_shamela_results(target);
                        return (
                            true,
                            norm,
                            start.elapsed().as_millis(),
                            None,
                            json!({ "transport": "mcp", "endpoint": candidate }),
                        );
                    }
                }
            }
        }
    }

    // REST fallback (/search)
    let search_url = format!("{base}/search");
    if let Ok(resp) = client
        .post(&search_url)
        .json(&json!({ "query": keywords, "keywords": keywords }))
        .timeout(Duration::from_secs(10))
        .send()
        .await
    {
        if resp.is_success() {
            if let Ok(parsed) = resp.json::<Value>() {
                let norm = normalize_shamela_results(&parsed);
                return (
                    true,
                    norm,
                    start.elapsed().as_millis(),
                    None,
                    json!({ "transport": "rest", "endpoint": search_url }),
                );
            }
        }
    }

    (
        false,
        Vec::new(),
        start.elapsed().as_millis(),
        Some("تعذر الاتصال بخادم المكتبة الشاملة MCP المحلي".into()),
        json!({ "endpoint": base }),
    )
}

async fn run_diagnostics_for_cfg(state: &AppState, ai_cfg: Value) -> Value {
    let provider = ai_cfg
        .get("provider")
        .and_then(|v| v.as_str())
        .unwrap_or("lmstudio")
        .to_string();
    let endpoint = ai_cfg
        .get("endpoint")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| default_endpoint_for_provider(&provider))
        .to_string();
    let raw_key = ai_cfg.get("apiKey").and_then(|v| v.as_str()).unwrap_or("");
    let api_key = resolve_effective_api_key(&provider, raw_key);
    let selected_model = ai_cfg
        .get("selectedModel")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let shamela_endpoint = ai_cfg
        .get("shamelaMcpEndpoint")
        .and_then(|v| v.as_str())
        .unwrap_or("http://localhost:3100")
        .to_string();

    let (llm_ok, models, llm_ms, llm_err, llm_hint, llm_debug) =
        fetch_models_for_config(&state.http_client, &provider, &endpoint, &api_key).await;
    let (shamela_ok, shamela_info) =
        probe_shamela_mcp(&state.http_client, &shamela_endpoint).await;

    json!({
        "success": llm_ok,
        "provider": provider,
        "endpoint": endpoint,
        "selectedModel": selected_model,
        "hasApiKey": !api_key.is_empty(),
        "llmOnline": llm_ok,
        "modelsCount": models.len(),
        "models": models,
        "latencyMs": llm_ms,
        "error": llm_err,
        "actionHint": llm_hint,
        "shamelaOnline": shamela_ok,
        "shamela": shamela_info,
        "debugDetails": llm_debug
    })
}

async fn get_ai_diagnostics(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let saved = load_saved_ai_config(&state);
    let report = run_diagnostics_for_cfg(&state, saved).await;
    Ok(Json(report))
}

async fn post_ai_diagnostics(
    State(state): State<AppState>,
    body_opt: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let saved = load_saved_ai_config(&state);
    let override_cfg = body_opt
        .as_ref()
        .and_then(|b| b.0.get("aiConfig").or(Some(&b.0)))
        .cloned();
    let merged = sanitize_ai_settings_json(override_cfg.as_ref(), Some(&saved));
    let report = run_diagnostics_for_cfg(&state, merged).await;
    Ok(Json(report))
}

async fn shamela_search(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let keywords = body
        .get("keywords")
        .or_else(|| body.get("query"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if keywords.is_empty() {
        return Ok(Json(json!({
            "success": false,
            "results": [],
            "error": "كلمات البحث مطلوبة",
            "actionHint": "أدخل عبارة البحث للبحث في المكتبة الشاملة"
        })));
    }

    let saved = load_saved_ai_config(&state);
    let shamela_ep = body
        .get("shamelaMcpEndpoint")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .or_else(|| saved.get("shamelaMcpEndpoint").and_then(|v| v.as_str()))
        .unwrap_or("http://localhost:3100");

    let books: Vec<String> = body
        .get("bookQueries")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let authors: Vec<String> = body
        .get("authorQueries")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let (ok, results, latency_ms, err, debug) =
        execute_shamela_search(&state.http_client, shamela_ep, keywords, &books, &authors).await;

    Ok(Json(json!({
        "success": ok,
        "results": results,
        "latencyMs": latency_ms,
        "error": err,
        "actionHint": if ok { Value::Null } else { json!("تأكد من تشغيل خادم Shamela MCP محلياً على المنفذ المحدد.") },
        "debugDetails": redact_value_secrets(debug)
    })))
}

async fn ai_chat(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let start = Instant::now();
    let saved = load_saved_ai_config(&state);
    let body_ep = body
        .get("aiConfig")
        .and_then(|c| c.get("endpoint"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let body_has_key = body
        .get("aiConfig")
        .and_then(|c| c.get("apiKey"))
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let saved_ep = saved.get("endpoint").and_then(|v| v.as_str()).unwrap_or("");
    let effective = sanitize_ai_settings_json(body.get("aiConfig"), Some(&saved));

    let provider = effective
        .get("provider")
        .and_then(|v| v.as_str())
        .unwrap_or("lmstudio")
        .to_string();
    let endpoint = effective
        .get("endpoint")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| default_endpoint_for_provider(&provider))
        .trim_end_matches('/')
        .to_string();
    let selected_model = effective
        .get("selectedModel")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let ep_overridden = body_ep
        .map(|ep| !endpoint_matches_origin(ep, saved_ep) && !endpoint_matches_origin(ep, default_endpoint_for_provider(&provider)))
        .unwrap_or(false);
    let raw_key = if ep_overridden && !body_has_key {
        ""
    } else {
        effective.get("apiKey").and_then(|v| v.as_str()).unwrap_or("")
    };
    let api_key = resolve_effective_api_key(&provider, raw_key);

    if selected_model.is_empty() {
        return Ok(Json(json!({
            "success": false,
            "provider": provider,
            "error": "لم يتم تحديد نموذج ذكاء اصطناعي.",
            "actionHint": "اختر نموذجاً من قائمة النماذج في إعدادات المساعد الذكي."
        })));
    }
    if provider == "gemini" && api_key.is_empty() {
        return Ok(Json(json!({
            "success": false,
            "provider": provider,
            "error": "مفتاح Gemini API غير موجود.",
            "actionHint": "أضف مفتاح Gemini API في إعدادات التطبيق."
        })));
    }

    let messages_in = body
        .get("messages")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let ctx = body.get("currentMasalaContext").and_then(|v| v.as_object());
    let m_title = ctx
        .and_then(|c| c.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let m_sel = ctx
        .and_then(|c| c.get("selectedText"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let m_plain = ctx
        .and_then(|c| c.get("plainText"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let m_tags: Vec<&str> = ctx
        .and_then(|c| c.get("tags"))
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str()).collect())
        .unwrap_or_default();

    let mut sources: Vec<Value> = Vec::new();
    let include_shamela = body
        .get("includeShamelaSearch")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        && effective
            .get("enableShamelaMcp")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);

    if include_shamela {
        let kw = body
            .get("shamelaKeywords")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                messages_in
                    .iter()
                    .rev()
                    .find(|m| m.get("role").and_then(|v| v.as_str()) == Some("user"))
                    .and_then(|m| m.get("content").and_then(|v| v.as_str()))
                    .map(|s| s.chars().take(120).collect())
            });
        if let Some(q) = kw {
            let shamela_ep = effective
                .get("shamelaMcpEndpoint")
                .and_then(|v| v.as_str())
                .unwrap_or("http://localhost:3100");
            let (ok, res, _, _, _) =
                execute_shamela_search(&state.http_client, shamela_ep, &q, &[], &[]).await;
            if ok {
                sources = res;
            }
        }
    }

    let mut sys_prompt = effective
        .get("systemPrompt")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if !m_title.is_empty() || !m_sel.is_empty() || !m_plain.is_empty() {
        sys_prompt.push_str("\n\n--- سياق المسألة الحالية ---\n");
        if !m_title.is_empty() {
            sys_prompt.push_str(&format!("العنوان: {m_title}\n"));
        }
        if !m_tags.is_empty() {
            sys_prompt.push_str(&format!("الوسوم: {}\n", m_tags.join("، ")));
        }
        if !m_sel.is_empty() {
            sys_prompt.push_str(&format!("النص المحدد حالياً:\n{m_sel}\n"));
        }
        if !m_plain.is_empty() {
            let excerpt: String = m_plain.chars().take(6000).collect();
            sys_prompt.push_str(&format!("محتوى المسألة:\n{excerpt}\n"));
        }
    }

    if !sources.is_empty() {
        sys_prompt.push_str("\n--- نصوص مسترجعة من المكتبة الشاملة ---\n");
        for (idx, src) in sources.iter().enumerate() {
            let bk = src.get("book").and_then(|v| v.as_str()).unwrap_or("");
            let pg = src.get("page").and_then(|v| v.as_str()).unwrap_or("");
            let tx = src.get("text").and_then(|v| v.as_str()).unwrap_or("");
            sys_prompt.push_str(&format!("[{}] ({} - ص {}): {}\n", idx + 1, bk, pg, tx));
        }
    }

    let mut chat_messages = Vec::with_capacity(messages_in.len() + 1);
    chat_messages.push(json!({ "role": "system", "content": sys_prompt }));
    for msg in messages_in {
        let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("user");
        let content = msg.get("content").and_then(|v| v.as_str()).unwrap_or("");
        if !content.is_empty() && matches!(role, "user" | "assistant" | "system") {
            chat_messages.push(json!({ "role": role, "content": content }));
        }
    }

    let temperature = effective
        .get("temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.3);
    let max_tokens = effective
        .get("maxTokens")
        .and_then(|v| v.as_i64())
        .unwrap_or(2048);

    let chat_url = format!("{endpoint}/chat/completions");
    let mut req = state
        .http_client
        .post(&chat_url)
        .timeout(Duration::from_secs(90))
        .json(&json!({
            "model": selected_model,
            "messages": chat_messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": false
        }));
    if !api_key.is_empty() {
        req = req.bearer_auth(&api_key);
    }

    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.text();
            let elapsed = start.elapsed().as_millis();

            if !(200..300).contains(&status) {
                let (cat, err_ar, hint) = classify_ai_error(Some(status), &text, &provider);
                return Ok(Json(json!({
                    "success": false,
                    "model": selected_model,
                    "provider": provider,
                    "latencyMs": elapsed,
                    "error": err_ar,
                    "actionHint": hint,
                    "category": cat,
                    "debugDetails": redact_value_secrets(json!({
                        "httpStatus": status,
                        "url": chat_url,
                        "raw": text.chars().take(600).collect::<String>()
                    }))
                })));
            }

            let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            let reply = parsed
                .get("choices")
                .and_then(|v| v.get(0))
                .and_then(|v| v.get("message"))
                .and_then(|v| v.get("content"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();

            if reply.is_empty() {
                return Ok(Json(json!({
                    "success": false,
                    "model": selected_model,
                    "provider": provider,
                    "latencyMs": elapsed,
                    "error": "أعاد المزود رداً فارغاً من النص.",
                    "actionHint": "جرب إرسال السؤال بصياغة أوضح أو تحقق من النموذج المحدد."
                })));
            }

            Ok(Json(json!({
                "success": true,
                "reply": reply,
                "model": selected_model,
                "provider": provider,
                "latencyMs": elapsed,
                "sources": sources
            })))
        }
        Err(e) => {
            let elapsed = start.elapsed().as_millis();
            let msg = e.to_string();
            let (cat, err_ar, hint) = classify_ai_error(None, &msg, &provider);
            Ok(Json(json!({
                "success": false,
                "model": selected_model,
                "provider": provider,
                "latencyMs": elapsed,
                "error": err_ar,
                "actionHint": hint,
                "category": cat,
                "debugDetails": redact_value_secrets(json!({
                    "url": chat_url,
                    "raw": msg
                }))
            })))
        }
    }
}
