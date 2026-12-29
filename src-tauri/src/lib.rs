pub mod assets;
pub mod db;
pub mod error;
pub mod http_client;
pub mod media;
pub mod routes;
pub mod state;
pub mod taskbar_controls;

use crate::db::connection::{ensure_vault_subdirs, resolve_initial_vault_path};
use crate::db::snapshots::{ensure_daily_auto_backup, seed_unified_vault_if_fresh};
use crate::state::{now_millis, AppState};
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Request, State},
    http::{header, StatusCode, Uri},
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
    Json, Router,
};
use std::net::SocketAddr;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::net::TcpListener;
use tower_http::cors::{Any, CorsLayer};

const WV2_BACKGROUND_ARGS: &str = "--disable-background-networking --disable-component-update --disable-sync --disable-default-apps --disable-domain-reliability";

fn set_webview_low_memory(win: &WebviewWindow, low: bool) {
    #[cfg(windows)]
    {
        if std::env::var("ALJAMI_NO_WV2_LOW_MEM").as_deref() == Ok("1") {
            return;
        }
        let _ = win.with_webview(move |wv| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            if let Ok(core) = wv.controller().CoreWebView2() {
                if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                    let level = if low {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    };
                    let _ = core19.SetMemoryUsageTargetLevel(level);
                }
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (win, low);
    }
}

pub fn trim_process_working_set() {
    crate::assets::trim_asset_cache();
    #[cfg(windows)]
    unsafe {
        let h = windows_sys::Win32::System::Threading::GetCurrentProcess();
        let _ = windows_sys::Win32::System::ProcessStatus::K32EmptyWorkingSet(h);
    }
}

#[tauri::command]
fn app_trim_memory(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> bool {
    let trimmed = state.trim_all_dbs();
    state.mark_trimmed();
    trim_process_working_set();
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.eval("window.__jamiHostDispatch && window.__jamiHostDispatch('hibernate')");
        if !taskbar_controls::current_media_state().is_playing {
            set_webview_low_memory(&win, true);
        }
    }
    trimmed > 0
}

#[tauri::command]
fn open_folder_in_explorer(path: String) -> Result<bool, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("المسار فارغ".into());
    }
    let candidate = std::path::Path::new(trimmed);
    if !candidate.exists() || !candidate.is_dir() {
        return Err("المجلد المحدد غير موجود".into());
    }
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(candidate)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(true)
}

async fn track_activity_middleware(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    if path.starts_with("/api/") && path != "/api/health" {
        state.record_activity();
    }
    next.run(req).await
}

fn mime_for_path(path: &str) -> &'static str {
    let ext = path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn serve_embedded_path(raw_path: &str) -> Response {
    let trimmed = raw_path.trim_start_matches('/');
    let rel = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    if rel == "api" || rel.starts_with("api/") {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .body(Body::from(r#"{"success":false,"error":"API endpoint not found"}"#))
            .unwrap();
    }

    let (resolved_name, data_bytes) = if let Some(f) = crate::assets::get_dist_bytes(rel) {
        (rel.to_string(), f)
    } else if let Some(f) = crate::assets::get_dist_bytes(&format!("{rel}/index.html")) {
        (format!("{rel}/index.html"), f)
    } else if !rel.contains('.') {
        match crate::assets::get_dist_bytes("index.html") {
            Some(f) => ("index.html".to_string(), f),
            None => {
                return Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Body::from("Not Found"))
                    .unwrap();
            }
        }
    } else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::from("Not Found"))
            .unwrap();
    };

    let mime = mime_for_path(&resolved_name);

    let cache_ctrl = if resolved_name.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else if matches!(
        resolved_name.as_str(),
        "quran/quran.json"
            | "sahabah/renderer.js"
            | "sahabah/style.css"
            | "sahabah/bridge.js"
            | "sahabah/sahabah_data.json"
            | "sahabah/tabiin_data.json"
    ) {
        "public, max-age=86400"
    } else {
        "no-cache"
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, cache_ctrl)
        .body(Body::from(data_bytes))
        .unwrap()
}

async fn static_fallback_handler(uri: Uri) -> Response {
    serve_embedded_path(uri.path())
}

fn is_trusted_local_origin(origin: &header::HeaderValue, _parts: &axum::http::request::Parts) -> bool {
    let Ok(s) = origin.to_str() else {
        return false;
    };
    let lower = s.to_ascii_lowercase();
    if lower == "null" || lower.starts_with("tauri://localhost") {
        return true;
    }
    if let Ok(parsed) = url::Url::parse(&lower) {
        if let Some(host) = parsed.host_str() {
            return matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "tauri.localhost");
        }
    }
    false
}

static MAIN_WINDOW: OnceLock<WebviewWindow> = OnceLock::new();

pub fn main_window_ref() -> Option<&'static WebviewWindow> {
    MAIN_WINDOW.get()
}

pub fn dispatch_tilawa_taskbar_command(cmd: &'static str) {
    if let Some(win) = MAIN_WINDOW.get() {
        let script = match cmd {
            "prev" => "window.__jamiTilawaControl && window.__jamiTilawaControl('prev');",
            "next" => "window.__jamiTilawaControl && window.__jamiTilawaControl('next');",
            _ => "window.__jamiTilawaControl && window.__jamiTilawaControl('toggle');",
        };
        let _ = win.eval(script);
    }
}

async fn api_window_state() -> Json<serde_json::Value> {
    let is_max = MAIN_WINDOW
        .get()
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(true);
    Json(serde_json::json!({
        "isDesktop": MAIN_WINDOW.get().is_some(),
        "isMaximized": is_max,
    }))
}

async fn api_window_minimize() -> Json<serde_json::Value> {
    if let Some(w) = MAIN_WINDOW.get() {
        let _ = w.minimize();
    }
    Json(serde_json::json!({ "ok": true }))
}

async fn api_window_toggle_maximize() -> Json<serde_json::Value> {
    let mut is_max = false;
    if let Some(w) = MAIN_WINDOW.get() {
        let currently = w.is_maximized().unwrap_or(false);
        if currently {
            let _ = w.unmaximize();
            is_max = false;
        } else {
            let _ = w.maximize();
            is_max = true;
        }
    }
    Json(serde_json::json!({ "ok": true, "isMaximized": is_max }))
}

async fn api_window_close() -> Json<serde_json::Value> {
    if let Some(w) = MAIN_WINDOW.get() {
        let _ = w.close();
    }
    Json(serde_json::json!({ "ok": true }))
}

async fn api_window_start_dragging() -> Json<serde_json::Value> {
    if let Some(w) = MAIN_WINDOW.get() {
        let _ = w.start_dragging();
    }
    Json(serde_json::json!({ "ok": true }))
}

async fn api_window_flush_ack(
    State(state): State<AppState>,
    body_opt: Option<Json<serde_json::Value>>,
) -> Json<serde_json::Value> {
    let ok = body_opt
        .as_ref()
        .and_then(|b| b.0.get("ok"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    state.close_flush_failed.store(!ok, Ordering::SeqCst);
    state.close_flush_acked.store(true, Ordering::SeqCst);
    state.close_flush_notify.notify_waiters();
    Json(serde_json::json!({ "ok": ok }))
}

pub fn build_axum_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(tower_http::cors::AllowOrigin::predicate(is_trusted_local_origin))
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .merge(routes::vault::router())
        .merge(routes::media::router())
        .merge(routes::media_studio::router())
        .merge(routes::files::router())
        .merge(routes::quran::router())
        .merge(routes::tilawa::router())
        .merge(routes::hadith::router())
        .merge(routes::vibevault::router())
        .merge(routes::hub::router())
        .merge(routes::ai::router())
        .merge(routes::fonts::router())
        .route("/api/window/state", get(api_window_state))
        .route("/api/window/minimize", post(api_window_minimize))
        .route("/api/window/toggle-maximize", post(api_window_toggle_maximize))
        .route("/api/window/close", post(api_window_close))
        .route("/api/window/flush-ack", post(api_window_flush_ack))
        .route("/api/window/start-dragging", post(api_window_start_dragging))
        .fallback(static_fallback_handler)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            track_activity_middleware,
        ))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .layer(cors)
        .with_state(state)
}

async fn bind_server_listener() -> TcpListener {
    if let Ok(port_str) = std::env::var("PORT") {
        if let Ok(p) = port_str.trim().parse::<u16>() {
            if let Ok(listener) = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], p))).await {
                return listener;
            }
        }
    }
    if let Ok(listener) = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 3000))).await {
        return listener;
    }
    TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
        .await
        .expect("Failed to bind local loopback TCP listener")
}

fn start_runtime_services(
    rt: &tokio::runtime::Runtime,
    state: AppState,
) -> (u16, tokio::sync::oneshot::Sender<()>) {
    let vault = state.get_vault_path();
    if let Err(e) = seed_unified_vault_if_fresh(&state, &vault) {
        eprintln!("[AlJami] seed error: {:?}", e.message);
    }
    let _ = ensure_daily_auto_backup(&state, &vault, false);

    rt.block_on(async {
        let listener = bind_server_listener().await;
        let bound_port = listener.local_addr().map(|a| a.port()).unwrap_or(3000);
        let router = build_axum_router(state.clone());

        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });

        // Background 120s idle SQLite & working-set trimmer (parks at 0 wakeups/hr once trimmed)
        let idle_state = state.clone();
        tokio::spawn(async move {
            loop {
                if idle_state.has_trimmed_since_activity.load(Ordering::Relaxed) {
                    idle_state.idle_notify.notified().await;
                    continue;
                }
                let last = idle_state.last_api_activity_ms.load(Ordering::Relaxed);
                let elapsed = now_millis().saturating_sub(last);
                if elapsed < 120_000 {
                    let wait_ms = 120_000 - elapsed;
                    tokio::time::sleep(Duration::from_millis(wait_ms.max(1_000))).await;
                    continue;
                }
                let s_clone = idle_state.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    s_clone.trim_all_dbs();
                    s_clone.mark_trimmed();
                    trim_process_working_set();
                })
                .await;
            }
        });

        // Periodic daily auto-backup check every 6 hours
        let bak_state = state.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(6 * 3600));
            interval.tick().await; // skip initial immediate tick
            loop {
                interval.tick().await;
                let s_clone = bak_state.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let vp = s_clone.get_vault_path();
                    let _ = ensure_daily_auto_backup(&s_clone, &vp, false);
                })
                .await;
            }
        });

        (bound_port, tx)
    })
}

fn create_main_window(
    app: &tauri::AppHandle,
    port: u16,
    state: AppState,
    hibernate_gen: Arc<AtomicU64>,
) -> tauri::Result<()> {
    let url_str = format!("http://127.0.0.1:{port}/");
    let parsed_url =
        url::Url::parse(&url_str).map_err(|e| tauri::Error::InvalidUrl(e))?;

    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed_url))
        .title("جامع المسائل وحافظ الصحابة")
        .inner_size(1380.0, 880.0)
        .min_inner_size(900.0, 620.0)
        .decorations(false)
        .maximized(true)
        .visible(true)
        .focused(true)
        .center()
        .disable_drag_drop_handler()
        .initialization_script("window.__ALJAMI_RUST_DESKTOP__ = true;");
    #[cfg(windows)]
    if std::env::var("ALJAMI_NO_WV2_FLAGS").as_deref() != Ok("1") {
        builder = builder.additional_browser_args(WV2_BACKGROUND_ARGS);
    }
    let win = builder.build()?;

    let _ = MAIN_WINDOW.set(win.clone());
    taskbar_controls::install(&win, dispatch_tilawa_taskbar_command);

    let hgen = hibernate_gen;
    let hstate = state;
    let win_clone = win.clone();
    let closing_started = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));

    win.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            let token = hgen.fetch_add(1, Ordering::SeqCst) + 1;
            let is_min = win_clone.is_minimized().unwrap_or(false);
            let delay_ms = if is_min { 2500 } else { 45_000 };
            let hgen_inner = hgen.clone();
            let hstate_inner = hstate.clone();
            let win_inner = win_clone.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                if hgen_inner.load(Ordering::SeqCst) == token {
                    let still_unfocused = !win_inner.is_focused().unwrap_or(false);
                    let still_min = win_inner.is_minimized().unwrap_or(false);
                    if still_unfocused || still_min {
                        let _ = win_inner.eval(
                            "window.__jamiHostDispatch && window.__jamiHostDispatch('hibernate')",
                        );
                        if !taskbar_controls::current_media_state().is_playing {
                            set_webview_low_memory(&win_inner, true);
                        }
                        hstate_inner.trim_all_dbs();
                        hstate_inner.mark_trimmed();
                        trim_process_working_set();
                    }
                }
            });
        }
        WindowEvent::Focused(true) => {
            hgen.fetch_add(1, Ordering::SeqCst);
            set_webview_low_memory(&win_clone, false);
            let _ = win_clone.eval(
                "window.__jamiHostDispatch && window.__jamiHostDispatch('resume')",
            );
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if !closing_started.swap(true, Ordering::SeqCst) {
                hstate.close_flush_acked.store(false, Ordering::SeqCst);
                hstate.close_flush_failed.store(false, Ordering::SeqCst);
                let _ = win_clone.eval(
                    "window.__jamiHostDispatch && window.__jamiHostDispatch('flush-before-close')",
                );
                let hstate_close = hstate.clone();
                let win_close = win_clone.clone();
                let closing_flag = closing_started.clone();
                tauri::async_runtime::spawn(async move {
                    let notified = hstate_close.close_flush_notify.notified();
                    tokio::pin!(notified);
                    let mut timed_out = false;
                    if !hstate_close.close_flush_acked.load(Ordering::SeqCst) {
                        tokio::select! {
                            _ = &mut notified => {}
                            _ = tokio::time::sleep(Duration::from_millis(10_000)) => {
                                timed_out = true;
                            }
                        }
                    }
                    let acked = hstate_close.close_flush_acked.load(Ordering::SeqCst);
                    let failed = hstate_close.close_flush_failed.load(Ordering::SeqCst);
                    if acked && !failed && !timed_out {
                        hstate_close.close_all_dbs();
                        win_close.app_handle().exit(0);
                    } else {
                        closing_flag.store(false, Ordering::SeqCst);
                        let _ = win_close.eval(
                            "window.__jamiHostDispatch && window.__jamiHostDispatch('flush-failed')",
                        );
                    }
                });
            }
        }
        WindowEvent::Destroyed => {
            hstate.close_all_dbs();
            win_clone.app_handle().exit(0);
        }
        _ => {}
    });

    Ok(())
}

pub fn run() {
    let (init_vault, _source) = resolve_initial_vault_path();
    let target_vault = ensure_vault_subdirs(&init_vault).unwrap_or(init_vault);
    let state = AppState::new(target_vault);

    let rt_raw = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("Failed to build Tokio runtime");

    // Optional headless mode for automated CLI API parity smoke testing
    if std::env::var("ALJAMI_HEADLESS").as_deref() == Ok("1") {
        let (port, shutdown_tx) = start_runtime_services(&rt_raw, state.clone());
        println!("ALJAMI_LISTENING=http://127.0.0.1:{port}");
        rt_raw.block_on(async {
            let _ = tokio::signal::ctrl_c().await;
        });
        state.close_all_dbs();
        let _ = shutdown_tx.send(());
        rt_raw.shutdown_timeout(Duration::from_millis(300));
        return;
    }

    let rt_holder: Arc<std::sync::Mutex<Option<tokio::runtime::Runtime>>> =
        Arc::new(std::sync::Mutex::new(Some(rt_raw)));
    let rt_for_setup = rt_holder.clone();
    let rt_for_exit = rt_holder;

    let hibernate_gen = Arc::new(AtomicU64::new(0));
    let bound_port = Arc::new(std::sync::atomic::AtomicU16::new(3000));
    let port_for_si = bound_port.clone();
    let port_for_setup = bound_port;

    let shutdown_holder: Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>> =
        Arc::new(std::sync::Mutex::new(None));
    let shutdown_for_setup = shutdown_holder.clone();
    let shutdown_for_exit = shutdown_holder;

    let app_state_for_exit = state.clone();
    let app_state_for_setup = state.clone();
    let app_state_for_si = state.clone();
    let hgen_for_si = hibernate_gen.clone();
    let hgen_for_setup = hibernate_gen;

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            } else {
                let p = port_for_si.load(Ordering::Relaxed);
                let _ = create_main_window(app, p, app_state_for_si.clone(), hgen_for_si.clone());
            }
        }))
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            app_trim_memory,
            open_folder_in_explorer
        ])
        .setup(move |app| {
            // Start Axum + DB seeding ONLY after single-instance lock is confirmed!
            let (port, shutdown_tx) = {
                let guard = rt_for_setup.lock().unwrap();
                let rt_ref = guard.as_ref().expect("Tokio runtime missing during setup");
                start_runtime_services(rt_ref, app_state_for_setup.clone())
            };
            port_for_setup.store(port, Ordering::Relaxed);
            if let Ok(mut slot) = shutdown_for_setup.lock() {
                *slot = Some(shutdown_tx);
            }

            create_main_window(app.handle(), port, app_state_for_setup, hgen_for_setup)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Failed to build Tauri application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            app_state_for_exit.close_all_dbs();
            if let Ok(mut slot) = shutdown_for_exit.lock() {
                if let Some(tx) = slot.take() {
                    let _ = tx.send(());
                }
            }
            if let Ok(mut rt_slot) = rt_for_exit.lock() {
                if let Some(rt) = rt_slot.take() {
                    rt.shutdown_timeout(Duration::from_millis(300));
                }
            }
        }
    });
}
