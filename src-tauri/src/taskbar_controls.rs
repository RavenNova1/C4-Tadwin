//! Native Windows Taskbar Thumbnail Toolbar controller (`ITaskbarList3`).
//!
//! Adds Previous, Play/Pause, and Next controls directly inside the Windows
//! taskbar hover thumbnail preview so the user can pause/resume Tilawa without
//! restoring or switching to the app window.

use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TaskbarMediaState {
    pub has_clip: bool,
    pub is_playing: bool,
    pub has_next: bool,
    pub title: String,
}

static MEDIA_STATE: OnceLock<Mutex<TaskbarMediaState>> = OnceLock::new();
static ACTION_HANDLER: OnceLock<fn(&'static str)> = OnceLock::new();

fn shared_state() -> &'static Mutex<TaskbarMediaState> {
    MEDIA_STATE.get_or_init(|| Mutex::new(TaskbarMediaState::default()))
}

pub fn install(win: &tauri::WebviewWindow, on_action: fn(&'static str)) {
    let _ = ACTION_HANDLER.set(on_action);
    #[cfg(windows)]
    win_impl::install(win);
    #[cfg(not(windows))]
    let _ = win;
}

pub fn set_media_state(win: Option<&tauri::WebviewWindow>, state: TaskbarMediaState) {
    if let Ok(mut guard) = shared_state().lock() {
        *guard = state;
    }
    #[cfg(windows)]
    if let Some(w) = win {
        win_impl::request_refresh(w);
    }
    #[cfg(not(windows))]
    let _ = win;
}

pub fn current_media_state() -> TaskbarMediaState {
    shared_state()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

/// Encodes a tooltip string into a Win32 `THUMBBUTTON.szTip` (`[u16; 260]`) buffer.
pub fn encode_thumb_tooltip(text: &str) -> [u16; 260] {
    let mut buf = [0u16; 260];
    let mut idx = 0usize;
    for unit in text.encode_utf16() {
        if idx >= 259 {
            break;
        }
        buf[idx] = unit;
        idx += 1;
    }
    buf[idx] = 0;
    buf
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThumbGlyph {
    Prev,
    Play,
    Pause,
    Next,
}

/// Generates a 24x24 premultiplied BGRA bitmap for crisp high-contrast taskbar icons
/// visible in both Windows Light and Dark modes.
pub fn render_glyph_bgra(size: usize, glyph: ThumbGlyph) -> Vec<u8> {
    let mut out = vec![0u8; size * size * 4];
    let center = (size as f32) * 0.5;
    let radius = (size as f32) * 0.45;
    let is_primary = matches!(glyph, ThumbGlyph::Play | ThumbGlyph::Pause);

    // 2x2 subpixel supersampling for smooth anti-aliased circles & triangles.
    let sub_offsets = [0.25f32, 0.75f32];
    for y in 0..size {
        for x in 0..size {
            let mut acc_r = 0.0f32;
            let mut acc_g = 0.0f32;
            let mut acc_b = 0.0f32;
            let mut acc_a = 0.0f32;

            for &sy in &sub_offsets {
                for &sx in &sub_offsets {
                    let px = (x as f32) + sx;
                    let py = (y as f32) + sy;
                    let dx = px - center;
                    let dy = py - center;
                    let dist = (dx * dx + dy * dy).sqrt();

                    if dist > radius {
                        continue;
                    }

                    // Normalized coordinates in [-1.0, 1.0] inside circle
                    let nx = dx / radius;
                    let ny = dy / radius;

                    let inside_glyph = match glyph {
                        ThumbGlyph::Play => {
                            // Optically centered right-pointing triangle
                            let gx = nx - 0.06;
                            gx >= -0.34
                                && gx <= 0.44
                                && ny.abs() <= (0.44 - gx) * 0.62
                        }
                        ThumbGlyph::Pause => {
                            let in_left = nx >= -0.36 && nx <= -0.11 && ny.abs() <= 0.42;
                            let in_right = nx >= 0.11 && nx <= 0.36 && ny.abs() <= 0.42;
                            in_left || in_right
                        }
                        ThumbGlyph::Prev => {
                            let in_bar = nx >= -0.42 && nx <= -0.25 && ny.abs() <= 0.38;
                            // Left-pointing triangle from x=-0.16..0.40
                            let tip_dist = nx - (-0.18);
                            let in_tri = tip_dist >= 0.0
                                && nx <= 0.40
                                && ny.abs() <= tip_dist * 0.66;
                            in_bar || in_tri
                        }
                        ThumbGlyph::Next => {
                            let in_bar = nx >= 0.25 && nx <= 0.42 && ny.abs() <= 0.38;
                            // Right-pointing triangle from x=-0.40..0.18
                            let tip_dist = 0.18 - nx;
                            let in_tri = tip_dist >= 0.0
                                && nx >= -0.40
                                && ny.abs() <= tip_dist * 0.66;
                            in_bar || in_tri
                        }
                    };

                    let on_border = dist >= radius - 1.15;
                    let (r, g, b, a) = if inside_glyph {
                        if is_primary {
                            (28u8, 25u8, 23u8, 255u8) // #1C1917 stone-900
                        } else {
                            (250u8, 250u8, 249u8, 255u8) // #FAFAF9 stone-50
                        }
                    } else if is_primary {
                        if on_border {
                            (251u8, 191u8, 36u8, 255u8) // #FBBF24 amber-400 ring
                        } else {
                            (245u8, 158u8, 11u8, 255u8) // #F59E0B amber-500 fill
                        }
                    } else if on_border {
                        (87u8, 83u8, 78u8, 245u8) // #57534E stone-600 ring
                    } else {
                        (41u8, 37u8, 36u8, 240u8) // #292524 stone-800 pill
                    };

                    let af = (a as f32) / 255.0;
                    acc_r += (r as f32) * af;
                    acc_g += (g as f32) * af;
                    acc_b += (b as f32) * af;
                    acc_a += a as f32;
                }
            }

            let idx = (y * size + x) * 4;
            // Premultiplied BGRA for GDI 32bpp HICON
            out[idx] = (acc_b / 4.0).round().clamp(0.0, 255.0) as u8;
            out[idx + 1] = (acc_g / 4.0).round().clamp(0.0, 255.0) as u8;
            out[idx + 2] = (acc_r / 4.0).round().clamp(0.0, 255.0) as u8;
            out[idx + 3] = (acc_a / 4.0).round().clamp(0.0, 255.0) as u8;
        }
    }
    out
}

#[cfg(windows)]
mod win_impl {
    use super::{
        current_media_state, encode_thumb_tooltip, render_glyph_bgra, ThumbGlyph, ACTION_HANDLER,
    };
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
    use windows_sys::core::{GUID, HRESULT};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject, HGDIOBJ};
    use windows_sys::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows_sys::Win32::UI::Shell::{
        TaskbarList as CLSID_TASKBAR_LIST, THBF_DISABLED, THBF_ENABLED, THBN_CLICKED, THB_FLAGS,
        THB_ICON, THB_TOOLTIP, THUMBBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallWindowProcW, CreateIconIndirect, DestroyIcon, RegisterWindowMessageW, SetWindowLongPtrW,
        GWLP_WNDPROC, HICON, ICONINFO, WM_COMMAND, WM_NCDESTROY, WNDPROC,
    };

    const ID_PREV: u32 = 1001;
    const ID_PLAY_PAUSE: u32 = 1002;
    const ID_NEXT: u32 = 1003;
    const ICON_SIZE: usize = 24;

    // IID_ITaskbarList3 = {EA1AFB91-9E28-4B86-90E9-9E9F8A5EEFAF}
    const IID_ITASKBAR_LIST3: GUID = GUID::from_u128(0xea1afb91_9e28_4b86_90e9_9e9f8a5eefaf);

    static PREV_WNDPROC: AtomicIsize = AtomicIsize::new(0);
    static TASKBAR_CREATED_MSG: AtomicU32 = AtomicU32::new(0);

    #[repr(C)]
    struct ITaskbarList3Raw {
        vtable: *const ITaskbarList3Vtbl,
    }

    #[repr(C)]
    struct ITaskbarList3Vtbl {
        // IUnknown
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        // ITaskbarList
        hr_init: unsafe extern "system" fn(*mut c_void) -> HRESULT,
        add_tab: unsafe extern "system" fn(*mut c_void, HWND) -> HRESULT,
        delete_tab: unsafe extern "system" fn(*mut c_void, HWND) -> HRESULT,
        activate_tab: unsafe extern "system" fn(*mut c_void, HWND) -> HRESULT,
        set_active_alt: unsafe extern "system" fn(*mut c_void, HWND) -> HRESULT,
        // ITaskbarList2
        mark_fullscreen_window: unsafe extern "system" fn(*mut c_void, HWND, BOOL) -> HRESULT,
        // ITaskbarList3
        set_progress_value: unsafe extern "system" fn(*mut c_void, HWND, u64, u64) -> HRESULT,
        set_progress_state: unsafe extern "system" fn(*mut c_void, HWND, i32) -> HRESULT,
        register_tab: unsafe extern "system" fn(*mut c_void, HWND, HWND) -> HRESULT,
        unregister_tab: unsafe extern "system" fn(*mut c_void, HWND) -> HRESULT,
        set_tab_order: unsafe extern "system" fn(*mut c_void, HWND, HWND) -> HRESULT,
        set_tab_active: unsafe extern "system" fn(*mut c_void, HWND, HWND, u32) -> HRESULT,
        thumb_bar_add_buttons:
            unsafe extern "system" fn(*mut c_void, HWND, u32, *const THUMBBUTTON) -> HRESULT,
        thumb_bar_update_buttons:
            unsafe extern "system" fn(*mut c_void, HWND, u32, *const THUMBBUTTON) -> HRESULT,
    }

    struct ThumbIcons {
        prev: HICON,
        play: HICON,
        pause: HICON,
        next: HICON,
    }

    struct TaskbarUiContext {
        taskbar: *mut ITaskbarList3Raw,
        icons: ThumbIcons,
        buttons_added: bool,
    }

    thread_local! {
        static UI_CTX: RefCell<Option<TaskbarUiContext>> = const { RefCell::new(None) };
    }

    fn create_glyph_hicon(glyph: ThumbGlyph) -> Option<HICON> {
        let pixels = render_glyph_bgra(ICON_SIZE, glyph);
        // 1-bpp AND mask aligned to WORD (16 bits) per scanline
        let mask_stride = (ICON_SIZE + 15) / 16 * 2;
        let mask = vec![0u8; mask_stride * ICON_SIZE];

        unsafe {
            let hbm_color = CreateBitmap(
                ICON_SIZE as i32,
                ICON_SIZE as i32,
                1,
                32,
                pixels.as_ptr() as *const c_void,
            );
            if hbm_color.is_null() {
                return None;
            }
            let hbm_mask = CreateBitmap(
                ICON_SIZE as i32,
                ICON_SIZE as i32,
                1,
                1,
                mask.as_ptr() as *const c_void,
            );
            if hbm_mask.is_null() {
                DeleteObject(hbm_color as HGDIOBJ);
                return None;
            }
            let info = ICONINFO {
                fIcon: 1,
                xHotspot: 0,
                yHotspot: 0,
                hbmMask: hbm_mask,
                hbmColor: hbm_color,
            };
            let icon = CreateIconIndirect(&info);
            DeleteObject(hbm_color as HGDIOBJ);
            DeleteObject(hbm_mask as HGDIOBJ);
            if icon.is_null() {
                None
            } else {
                Some(icon)
            }
        }
    }

    unsafe fn ensure_ui_ctx() -> bool {
        UI_CTX.with(|slot| {
            if slot.borrow().is_some() {
                return true;
            }
            let _ = CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
            let mut raw: *mut c_void = null_mut();
            let hr = CoCreateInstance(
                &CLSID_TASKBAR_LIST,
                null_mut(),
                CLSCTX_INPROC_SERVER,
                &IID_ITASKBAR_LIST3,
                &mut raw,
            );
            if hr < 0 || raw.is_null() {
                return false;
            }
            let taskbar = raw as *mut ITaskbarList3Raw;
            let init_hr = ((*(*taskbar).vtable).hr_init)(raw);
            if init_hr < 0 {
                ((*(*taskbar).vtable).release)(raw);
                return false;
            }
            let (Some(prev), Some(play), Some(pause), Some(next)) = (
                create_glyph_hicon(ThumbGlyph::Prev),
                create_glyph_hicon(ThumbGlyph::Play),
                create_glyph_hicon(ThumbGlyph::Pause),
                create_glyph_hicon(ThumbGlyph::Next),
            ) else {
                ((*(*taskbar).vtable).release)(raw);
                return false;
            };
            *slot.borrow_mut() = Some(TaskbarUiContext {
                taskbar,
                icons: ThumbIcons {
                    prev,
                    play,
                    pause,
                    next,
                },
                buttons_added: false,
            });
            true
        })
    }

    unsafe fn cleanup_ui_ctx() {
        UI_CTX.with(|slot| {
            if let Some(ctx) = slot.borrow_mut().take() {
                let _ = DestroyIcon(ctx.icons.prev);
                let _ = DestroyIcon(ctx.icons.play);
                let _ = DestroyIcon(ctx.icons.pause);
                let _ = DestroyIcon(ctx.icons.next);
                if !ctx.taskbar.is_null() {
                    ((*(*ctx.taskbar).vtable).release)(ctx.taskbar as *mut c_void);
                }
            }
        });
    }

    unsafe fn apply_buttons_to_hwnd(hwnd: HWND, reset_added: bool) {
        if hwnd.is_null() || !ensure_ui_ctx() {
            return;
        }
        let state = current_media_state();
        let play_tip = if !state.has_clip {
            "تلاوة: افتح تبويب تلاوة واختر مقطعاً".to_string()
        } else if state.is_playing {
            if state.title.is_empty() {
                "إيقاف مؤقت للتلاوة".to_string()
            } else {
                format!("إيقاف مؤقت — {}", state.title)
            }
        } else if state.title.is_empty() {
            "تشغيل التلاوة".to_string()
        } else {
            format!("تشغيل — {}", state.title)
        };

        UI_CTX.with(|slot| {
            let mut guard = slot.borrow_mut();
            let Some(ctx) = guard.as_mut() else {
                return;
            };
            if reset_added {
                ctx.buttons_added = false;
            }
            let nav_flags = if state.has_clip {
                THBF_ENABLED
            } else {
                THBF_DISABLED
            };
            let next_flags = if state.has_clip && state.has_next {
                THBF_ENABLED
            } else {
                THBF_DISABLED
            };
            let mask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
            let buttons = [
                THUMBBUTTON {
                    dwMask: mask,
                    iId: ID_PREV,
                    iBitmap: 0,
                    hIcon: ctx.icons.prev,
                    szTip: encode_thumb_tooltip("المقطع السابق"),
                    dwFlags: nav_flags,
                },
                THUMBBUTTON {
                    dwMask: mask,
                    iId: ID_PLAY_PAUSE,
                    iBitmap: 0,
                    hIcon: if state.is_playing {
                        ctx.icons.pause
                    } else {
                        ctx.icons.play
                    },
                    szTip: encode_thumb_tooltip(&play_tip),
                    dwFlags: nav_flags,
                },
                THUMBBUTTON {
                    dwMask: mask,
                    iId: ID_NEXT,
                    iBitmap: 0,
                    hIcon: ctx.icons.next,
                    szTip: encode_thumb_tooltip("المقطع التالي"),
                    dwFlags: next_flags,
                },
            ];

            let vtbl = &*(*ctx.taskbar).vtable;
            let raw = ctx.taskbar as *mut c_void;
            if !ctx.buttons_added {
                let hr = (vtbl.thumb_bar_add_buttons)(
                    raw,
                    hwnd,
                    buttons.len() as u32,
                    buttons.as_ptr(),
                );
                if hr >= 0 {
                    ctx.buttons_added = true;
                }
            } else {
                let _ = (vtbl.thumb_bar_update_buttons)(
                    raw,
                    hwnd,
                    buttons.len() as u32,
                    buttons.as_ptr(),
                );
            }
        });
    }

    unsafe extern "system" fn taskbar_wndproc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let created_msg = TASKBAR_CREATED_MSG.load(Ordering::Relaxed);
        if created_msg != 0 && msg == created_msg {
            apply_buttons_to_hwnd(hwnd, true);
        } else if msg == WM_COMMAND {
            let notif = ((wparam >> 16) & 0xFFFF) as u32;
            if notif == THBN_CLICKED {
                let button_id = (wparam & 0xFFFF) as u32;
                let cmd = match button_id {
                    ID_PREV => Some("prev"),
                    ID_PLAY_PAUSE => Some("toggle"),
                    ID_NEXT => Some("next"),
                    _ => None,
                };
                if let (Some(action), Some(handler)) = (cmd, ACTION_HANDLER.get()) {
                    handler(action);
                    return 0;
                }
            }
        } else if msg == WM_NCDESTROY {
            cleanup_ui_ctx();
        }

        let prev = PREV_WNDPROC.load(Ordering::Relaxed);
        if prev != 0 {
            let prev_proc: WNDPROC = Some(std::mem::transmute::<
                isize,
                unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT,
            >(prev));
            CallWindowProcW(prev_proc, hwnd, msg, wparam, lparam)
        } else {
            0
        }
    }

    pub fn install(win: &tauri::WebviewWindow) {
        let Ok(raw_hwnd) = win.hwnd() else {
            return;
        };
        let hwnd_addr = raw_hwnd.0 as usize;
        let win_clone = win.clone();
        let _ = win.run_on_main_thread(move || {
            let hwnd = hwnd_addr as HWND;
            if hwnd.is_null() {
                return;
            }
            unsafe {
                if TASKBAR_CREATED_MSG.load(Ordering::Relaxed) == 0 {
                    let msg_name: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
                    let msg_id = RegisterWindowMessageW(msg_name.as_ptr());
                    TASKBAR_CREATED_MSG.store(msg_id, Ordering::Relaxed);
                }
                if PREV_WNDPROC.load(Ordering::Relaxed) == 0 {
                    let new_proc = taskbar_wndproc as *const () as usize as isize;
                    let old_proc = SetWindowLongPtrW(hwnd, GWLP_WNDPROC, new_proc);
                    if old_proc != 0 && old_proc != new_proc {
                        PREV_WNDPROC.store(old_proc, Ordering::Relaxed);
                    }
                }
                apply_buttons_to_hwnd(hwnd, false);
            }
            let _ = win_clone;
        });
    }

    pub fn request_refresh(win: &tauri::WebviewWindow) {
        let Ok(raw_hwnd) = win.hwnd() else {
            return;
        };
        let hwnd_addr = raw_hwnd.0 as usize;
        let _ = win.run_on_main_thread(move || {
            let hwnd = hwnd_addr as HWND;
            if !hwnd.is_null() {
                unsafe {
                    apply_buttons_to_hwnd(hwnd, false);
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::{encode_thumb_tooltip, render_glyph_bgra, ThumbGlyph};

    #[test]
    fn tooltip_truncates_and_null_terminates() {
        let tip = encode_thumb_tooltip("تشغيل — سورة الفاتحة");
        assert_eq!(tip.len(), 260);
        let nul_pos = tip.iter().position(|&c| c == 0).expect("must be NUL terminated");
        assert_eq!(String::from_utf16_lossy(&tip[..nul_pos]), "تشغيل — سورة الفاتحة");

        let long_str = "أ".repeat(400);
        let long_tip = encode_thumb_tooltip(&long_str);
        assert_eq!(long_tip[259], 0);
        assert_eq!(long_tip[258], 'أ' as u16);
    }

    #[test]
    fn glyph_renderer_draws_distinct_play_and_pause_icons() {
        let play = render_glyph_bgra(24, ThumbGlyph::Play);
        let pause = render_glyph_bgra(24, ThumbGlyph::Pause);
        let prev = render_glyph_bgra(24, ThumbGlyph::Prev);
        let next = render_glyph_bgra(24, ThumbGlyph::Next);

        assert_eq!(play.len(), 24 * 24 * 4);
        assert_ne!(play, pause);
        assert_ne!(prev, next);
        // Corners outside circle must remain transparent
        assert_eq!(play[3], 0);
        // Center of icon must have full opacity
        let center_idx = (12 * 24 + 12) * 4;
        assert!(play[center_idx + 3] > 200);
    }
}
