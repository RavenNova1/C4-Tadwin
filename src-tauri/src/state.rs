use crate::db::hadith::{close_hadith_session, trim_hadith_session, HadithDbSession};
use crate::http_client::HttpClient;
use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static RAND_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn random_u32() -> u32 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let seq = RAND_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut h = RandomState::new().build_hasher();
    h.write_u64(seq.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ now_millis());
    let v = h.finish();
    ((v >> 32) ^ v) as u32
}

pub fn random_bytes(out: &mut [u8]) {
    let mut i = 0;
    while i < out.len() {
        let r = random_u32().to_le_bytes();
        let take = (out.len() - i).min(4);
        out[i..i + take].copy_from_slice(&r[..take]);
        i += take;
    }
}

pub fn hex_encode_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0F) as usize] as char);
    }
    out
}

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_millis() as u64
}

/// Converts Unix epoch seconds into `(year, month, day, hour, minute, second)` in UTC.
fn utc_parts_from_secs(secs: i64) -> (i64, u32, u32, u32, u32, u32) {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400) as u32;
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    // Howard Hinnant's civil_from_days algorithm (exact over proleptic Gregorian calendar).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m, d, hour, minute, second)
}

#[cfg(windows)]
fn local_parts_now() -> (i64, u32, u32, u32, u32, u32) {
    let mut st = windows_sys::Win32::Foundation::SYSTEMTIME {
        wYear: 0,
        wMonth: 0,
        wDayOfWeek: 0,
        wDay: 0,
        wHour: 0,
        wMinute: 0,
        wSecond: 0,
        wMilliseconds: 0,
    };
    unsafe {
        windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut st);
    }
    (
        st.wYear as i64,
        st.wMonth as u32,
        st.wDay as u32,
        st.wHour as u32,
        st.wMinute as u32,
        st.wSecond as u32,
    )
}

#[cfg(not(windows))]
fn local_parts_now() -> (i64, u32, u32, u32, u32, u32) {
    let dur = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO);
    utc_parts_from_secs(dur.as_secs() as i64)
}

pub fn system_time_iso(t: SystemTime) -> String {
    let dur = t.duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO);
    let (y, m, d, h, min, s) = utc_parts_from_secs(dur.as_secs() as i64);
    let ms = dur.subsec_millis();
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{s:02}.{ms:03}Z")
}

pub fn now_iso() -> String {
    system_time_iso(SystemTime::now())
}

pub fn utc_ymd_hms_ms_now() -> String {
    let dur = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO);
    let (y, m, d, h, min, s) = utc_parts_from_secs(dur.as_secs() as i64);
    let ms = dur.subsec_millis();
    format!("{y:04}-{m:02}-{d:02}_{h:02}-{min:02}-{s:02}-{ms:03}")
}

pub fn utc_ymd_now() -> String {
    let dur = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO);
    let (y, m, d, _, _, _) = utc_parts_from_secs(dur.as_secs() as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn local_ymd_now() -> String {
    let (y, m, d, _, _, _) = local_parts_now();
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn local_ymd_hms_now() -> String {
    let (y, m, d, h, min, s) = local_parts_now();
    format!("{y:04}-{m:02}-{d:02}_{h:02}-{min:02}-{s:02}")
}

pub fn local_hms_compact_now() -> String {
    let (_, _, _, h, min, s) = local_parts_now();
    format!("{h:02}{min:02}{s:02}")
}

pub fn local_ymd_hms_compact_now() -> String {
    let (y, m, d, h, min, s) = local_parts_now();
    format!("{y:04}-{m:02}-{d:02}_{h:02}{min:02}{s:02}")
}

#[derive(Clone)]
pub struct AppState {
    pub vault_path: Arc<RwLock<PathBuf>>,
    pub db_conns: Arc<Mutex<HashMap<PathBuf, Connection>>>,
    pub hadith_db: Arc<Mutex<Option<HadithDbSession>>>,
    pub settings_write_lock: Arc<tokio::sync::Mutex<()>>,
    pub import_lock: Arc<Mutex<()>>,
    pub active_safety_backups: Arc<Mutex<HashSet<String>>>,
    pub last_api_activity_ms: Arc<AtomicU64>,
    pub has_trimmed_since_activity: Arc<AtomicBool>,
    pub idle_notify: Arc<tokio::sync::Notify>,
    pub close_flush_state: Arc<Mutex<(u64, Option<(u64, bool)>)>>,
    pub close_flush_notify: Arc<tokio::sync::Notify>,
    pub server_done_rx: Arc<Mutex<Option<tokio::sync::watch::Receiver<bool>>>>,
    pub shutting_down: Arc<AtomicBool>,
    pub http_client: HttpClient,
    pub http_client_no_redirect: HttpClient,
}

impl AppState {
    pub fn new(initial_vault_path: PathBuf) -> Self {
        let http_client = HttpClient::new(
            "AlJamiResearchApp/2.0",
            true,
            Duration::from_secs(4),
            Duration::from_secs(60),
        );

        let http_client_no_redirect = HttpClient::new(
            "Mozilla/5.0 (compatible; AlJamiResearchBot/2.0)",
            false,
            Duration::from_secs(4),
            Duration::from_secs(6),
        );

        Self {
            vault_path: Arc::new(RwLock::new(initial_vault_path)),
            db_conns: Arc::new(Mutex::new(HashMap::new())),
            hadith_db: Arc::new(Mutex::new(None)),
            settings_write_lock: Arc::new(tokio::sync::Mutex::new(())),
            import_lock: Arc::new(Mutex::new(())),
            active_safety_backups: Arc::new(Mutex::new(HashSet::new())),
            last_api_activity_ms: Arc::new(AtomicU64::new(now_millis())),
            has_trimmed_since_activity: Arc::new(AtomicBool::new(false)),
            idle_notify: Arc::new(tokio::sync::Notify::new()),
            close_flush_state: Arc::new(Mutex::new((0, None))),
            close_flush_notify: Arc::new(tokio::sync::Notify::new()),
            server_done_rx: Arc::new(Mutex::new(None)),
            shutting_down: Arc::new(AtomicBool::new(false)),
            http_client,
            http_client_no_redirect,
        }
    }

    pub fn get_vault_path(&self) -> PathBuf {
        self.vault_path
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|e| e.into_inner().clone())
    }

    pub fn set_vault_path(&self, next: PathBuf) {
        if let Ok(mut guard) = self.vault_path.write() {
            *guard = next;
        }
    }

    pub fn record_activity(&self) {
        self.last_api_activity_ms.store(now_millis(), Ordering::Relaxed);
        if self.has_trimmed_since_activity.swap(false, Ordering::Relaxed) {
            self.idle_notify.notify_one();
        }
    }

    pub fn mark_trimmed(&self) {
        self.has_trimmed_since_activity.store(true, Ordering::Relaxed);
    }

    pub fn with_db<F, R>(&self, vault_path: &Path, f: F) -> Result<R, crate::error::AppError>
    where
        F: FnOnce(&mut Connection) -> Result<R, crate::error::AppError>,
    {
        crate::db::connection::with_open_vault_db(&self.db_conns, vault_path, f)
    }

    pub fn close_vault_db(&self, vault_path: &Path) {
        crate::db::connection::close_vault_database(&self.db_conns, vault_path);
    }

    pub fn replace_vault_db(&self, vault_path: &Path, src_db_path: &Path) -> Result<(), crate::error::AppError> {
        crate::db::connection::replace_vault_database(&self.db_conns, vault_path, src_db_path)
    }

    pub fn trim_all_dbs(&self) -> usize {
        trim_hadith_session(&self.hadith_db);
        crate::db::connection::trim_all_vault_databases(&self.db_conns)
    }

    pub fn close_all_dbs(&self) {
        close_hadith_session(&self.hadith_db);
        crate::db::connection::close_all_vault_databases(&self.db_conns);
    }
}

#[cfg(test)]
mod tests {
    use super::{hex_encode_lower, random_bytes, system_time_iso};
    use std::time::{Duration, UNIX_EPOCH};

    #[test]
    fn utc_iso_and_hex_helpers_work() {
        assert_eq!(system_time_iso(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
        let leap_day = UNIX_EPOCH + Duration::from_secs(1_709_251_199) + Duration::from_millis(456);
        assert_eq!(system_time_iso(leap_day), "2024-02-29T23:59:59.456Z");
        assert_eq!(hex_encode_lower(&[0x00, 0xab, 0xff]), "00abff");

        let mut buf = [0u8; 16];
        random_bytes(&mut buf);
        assert!(buf.iter().any(|&b| b != 0));
    }
}
