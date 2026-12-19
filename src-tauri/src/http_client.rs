use serde_json::Value;
use std::time::Duration;

#[derive(Clone)]
pub struct HttpClient {
    #[cfg(windows)]
    inner: std::sync::Arc<win_impl::WinHttpSession>,
    #[cfg(not(windows))]
    inner: reqwest::Client,
    #[cfg(windows)]
    user_agent: String,
    #[cfg(windows)]
    follow_redirects: bool,
    #[cfg(windows)]
    default_connect_timeout: Duration,
    #[cfg(windows)]
    default_timeout: Duration,
}

pub struct HttpResponse {
    status: u16,
    location: Option<String>,
    content_type: Option<String>,
    content_length: Option<u64>,
    body: Vec<u8>,
}

impl HttpResponse {
    pub fn status(&self) -> u16 {
        self.status
    }

    pub fn is_success(&self) -> bool {
        (200..300).contains(&self.status)
    }

    pub fn is_redirection(&self) -> bool {
        (300..400).contains(&self.status)
    }

    pub fn header_location(&self) -> Option<&str> {
        self.location.as_deref()
    }

    pub fn content_type(&self) -> &str {
        self.content_type.as_deref().unwrap_or("")
    }

    pub fn content_length(&self) -> Option<u64> {
        self.content_length
    }

    pub fn text(self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    pub fn bytes(self) -> Vec<u8> {
        self.body
    }

    pub fn json<T: serde::de::DeserializeOwned>(self) -> Result<T, serde_json::Error> {
        serde_json::from_slice(&self.body)
    }
}

pub struct RequestBuilder {
    client: HttpClient,
    method: &'static str,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<Vec<u8>>,
    timeout: Option<Duration>,
    max_body_bytes: usize,
}

impl HttpClient {
    pub fn new(user_agent: &str, follow_redirects: bool, connect_timeout: Duration, timeout: Duration) -> Self {
        #[cfg(windows)]
        {
            Self {
                inner: std::sync::Arc::new(win_impl::WinHttpSession::new(user_agent)),
                user_agent: user_agent.to_string(),
                follow_redirects,
                default_connect_timeout: connect_timeout,
                default_timeout: timeout,
            }
        }
        #[cfg(not(windows))]
        {
            let mut builder = reqwest::Client::builder()
                .connect_timeout(connect_timeout)
                .timeout(timeout)
                .user_agent(user_agent);
            if !follow_redirects {
                builder = builder.redirect(reqwest::redirect::Policy::none());
            }
            Self {
                inner: builder.build().unwrap_or_else(|_| reqwest::Client::new()),
            }
        }
    }

    pub fn get(&self, url: impl Into<String>) -> RequestBuilder {
        RequestBuilder {
            client: self.clone(),
            method: "GET",
            url: url.into(),
            headers: Vec::new(),
            body: None,
            timeout: None,
            max_body_bytes: 16 * 1024 * 1024,
        }
    }

    pub fn post(&self, url: impl Into<String>) -> RequestBuilder {
        RequestBuilder {
            client: self.clone(),
            method: "POST",
            url: url.into(),
            headers: Vec::new(),
            body: None,
            timeout: None,
            max_body_bytes: 16 * 1024 * 1024,
        }
    }
}

impl RequestBuilder {
    pub fn header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.push((name.into(), value.into()));
        self
    }

    pub fn bearer_auth(self, token: impl AsRef<str>) -> Self {
        self.header("Authorization", format!("Bearer {}", token.as_ref()))
    }

    pub fn json(mut self, val: &Value) -> Self {
        if let Ok(bytes) = serde_json::to_vec(val) {
            self.body = Some(bytes);
            self.headers
                .push(("Content-Type".to_string(), "application/json".to_string()));
        }
        self
    }

    pub fn raw_body(mut self, bytes: Vec<u8>, content_type: &str) -> Self {
        self.body = Some(bytes);
        self.headers
            .push(("Content-Type".to_string(), content_type.to_string()));
        self
    }

    pub fn timeout(mut self, dur: Duration) -> Self {
        self.timeout = Some(dur);
        self
    }

    pub fn max_body_bytes(mut self, max: usize) -> Self {
        self.max_body_bytes = max;
        self
    }

    pub async fn send(self) -> Result<HttpResponse, String> {
        #[cfg(windows)]
        {
            let timeout = self.timeout.unwrap_or(self.client.default_timeout);
            let connect_timeout = self.client.default_connect_timeout;
            let follow_redirects = self.client.follow_redirects;
            let ua = self.client.user_agent.clone();
            let session = self.client.inner.clone();
            let method = self.method;
            let url = self.url;
            let headers = self.headers;
            let body = self.body;
            let max_bytes = self.max_body_bytes;

            tokio::task::spawn_blocking(move || {
                win_impl::execute_request(
                    &session,
                    &ua,
                    method,
                    &url,
                    &headers,
                    body.as_deref(),
                    connect_timeout,
                    timeout,
                    follow_redirects,
                    max_bytes,
                )
            })
            .await
            .map_err(|e| format!("HTTP task join error: {e}"))?
        }

        #[cfg(not(windows))]
        {
            let mut req = match self.method {
                "POST" => self.client.inner.post(&self.url),
                _ => self.client.inner.get(&self.url),
            };
            for (k, v) in self.headers {
                req = req.header(&k, &v);
            }
            if let Some(b) = self.body {
                req = req.body(b);
            }
            if let Some(t) = self.timeout {
                req = req.timeout(t);
            }
            let resp = req.send().await.map_err(|e| e.to_string())?;
            let status = resp.status().as_u16();
            let location = resp
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let content_type = resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let content_length = resp.content_length();
            let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
            let clamped = bytes[..bytes.len().min(self.max_body_bytes)].to_vec();
            Ok(HttpResponse {
                status,
                location,
                content_type,
                content_length,
                body: clamped,
            })
        }
    }

    /// Streams response body chunks in real time over `chunk_tx` (ideal for SSE / LLM streaming).
    pub async fn send_stream(
        self,
        chunk_tx: tokio::sync::mpsc::Sender<Result<Vec<u8>, String>>,
    ) -> Result<u16, String> {
        #[cfg(windows)]
        {
            let timeout = self.timeout.unwrap_or(self.client.default_timeout);
            let connect_timeout = self.client.default_connect_timeout;
            let follow_redirects = self.client.follow_redirects;
            let ua = self.client.user_agent.clone();
            let session = self.client.inner.clone();
            let method = self.method;
            let url = self.url;
            let headers = self.headers;
            let body = self.body;

            let (status_tx, status_rx) = tokio::sync::oneshot::channel::<Result<u16, String>>();
            std::thread::spawn(move || {
                win_impl::execute_stream(
                    &session,
                    &ua,
                    method,
                    &url,
                    &headers,
                    body.as_deref(),
                    connect_timeout,
                    timeout,
                    follow_redirects,
                    status_tx,
                    chunk_tx,
                );
            });

            status_rx
                .await
                .map_err(|_| "Stream handshake channel closed".to_string())?
        }

        #[cfg(not(windows))]
        {
            let resp = self.send().await?;
            let status = resp.status();
            let body = resp.bytes();
            tokio::spawn(async move {
                let _ = chunk_tx.send(Ok(body)).await;
            });
            Ok(status)
        }
    }
}

#[cfg(windows)]
mod win_impl {
    use super::HttpResponse;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::time::Duration;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::*;

    pub struct WinHttpSession {
        handle: *mut c_void,
    }

    unsafe impl Send for WinHttpSession {}
    unsafe impl Sync for WinHttpSession {}

    impl WinHttpSession {
        pub fn new(user_agent: &str) -> Self {
            let ua_w = to_wide(user_agent);
            let mut handle = unsafe {
                WinHttpOpen(
                    ua_w.as_ptr(),
                    WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                    null(),
                    null(),
                    0,
                )
            };
            if handle.is_null() {
                handle = unsafe {
                    WinHttpOpen(
                        ua_w.as_ptr(),
                        WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                        null(),
                        null(),
                        0,
                    )
                };
            }
            Self { handle }
        }
    }

    impl Drop for WinHttpSession {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    WinHttpCloseHandle(self.handle);
                }
            }
        }
    }

    struct HandleGuard(*mut c_void);
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn format_winhttp_err(op: &str) -> String {
        let code = unsafe { GetLastError() };
        match code {
            12002 => format!("{op}: request timed out (WinHTTP 12002)"),
            12007 => format!("{op}: dns name not resolved (WinHTTP 12007)"),
            12029 | 12030 | 12152 => {
                format!("{op}: error trying to connect / connection refused (WinHTTP {code})")
            }
            12175 | 12038 | 12044 | 12045 => {
                format!("{op}: TLS / certificate error (WinHTTP {code})")
            }
            _ => format!("{op}: WinHTTP error {code}"),
        }
    }

    unsafe fn query_header_string(h_req: *mut c_void, info_level: u32) -> Option<String> {
        let mut size_bytes: u32 = 0;
        WinHttpQueryHeaders(h_req, info_level, null(), null_mut(), &mut size_bytes, null_mut());
        if size_bytes == 0 {
            return None;
        }
        let mut buf: Vec<u16> = vec![0u16; (size_bytes as usize / 2) + 2];
        let mut buf_bytes = (buf.len() * 2) as u32;
        if WinHttpQueryHeaders(
            h_req,
            info_level,
            null(),
            buf.as_mut_ptr() as *mut c_void,
            &mut buf_bytes,
            null_mut(),
        ) == 0
        {
            return None;
        }
        let wchar_len = (buf_bytes as usize) / 2;
        let s = String::from_utf16_lossy(&buf[..wchar_len.min(buf.len())]);
        let trimmed = s.trim_end_matches('\0').trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn execute_request(
        session: &WinHttpSession,
        user_agent: &str,
        method: &str,
        raw_url: &str,
        headers: &[(String, String)],
        body: Option<&[u8]>,
        connect_timeout: Duration,
        timeout: Duration,
        follow_redirects: bool,
        max_body_bytes: usize,
    ) -> Result<HttpResponse, String> {
        let parsed = url::Url::parse(raw_url).map_err(|e| format!("Invalid URL: {e}"))?;
        let is_https = match parsed.scheme() {
            "https" => true,
            "http" => false,
            other => return Err(format!("Unsupported URL scheme: {other}")),
        };
        let host_raw = parsed
            .host_str()
            .ok_or_else(|| "URL missing host".to_string())?;
        let host_clean = host_raw
            .strip_prefix('[')
            .and_then(|s| s.strip_suffix(']'))
            .unwrap_or(host_raw);
        let port = parsed
            .port_or_known_default()
            .unwrap_or(if is_https { 443 } else { 80 });

        let mut path_and_query = parsed.path().to_string();
        if path_and_query.is_empty() {
            path_and_query.push('/');
        }
        if let Some(q) = parsed.query() {
            path_and_query.push('?');
            path_and_query.push_str(q);
        }

        let fallback_session;
        let h_session = if !session.handle.is_null() {
            session.handle
        } else {
            fallback_session = WinHttpSession::new(user_agent);
            if fallback_session.handle.is_null() {
                return Err(format_winhttp_err("WinHttpOpen"));
            }
            fallback_session.handle
        };

        let host_w = to_wide(host_clean);
        let h_connect = unsafe { WinHttpConnect(h_session, host_w.as_ptr(), port, 0) };
        if h_connect.is_null() {
            return Err(format_winhttp_err("WinHttpConnect"));
        }
        let _connect_guard = HandleGuard(h_connect);

        let method_w = to_wide(method);
        let path_w = to_wide(&path_and_query);
        let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
        let h_req = unsafe {
            WinHttpOpenRequest(
                h_connect,
                method_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null(),
                flags,
            )
        };
        if h_req.is_null() {
            return Err(format_winhttp_err("WinHttpOpenRequest"));
        }
        let _req_guard = HandleGuard(h_req);

        let conn_ms = connect_timeout.as_millis().min(i32::MAX as u128) as i32;
        let rw_ms = timeout.as_millis().min(i32::MAX as u128) as i32;
        unsafe {
            WinHttpSetTimeouts(h_req, conn_ms, conn_ms, rw_ms, rw_ms);
            if !follow_redirects {
                let mut disable = WINHTTP_DISABLE_REDIRECTS;
                WinHttpSetOption(
                    h_req,
                    WINHTTP_OPTION_DISABLE_FEATURE,
                    &mut disable as *mut u32 as *const c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }

        if !headers.is_empty() {
            let mut hdr_str = String::new();
            for (k, v) in headers {
                hdr_str.push_str(k);
                hdr_str.push_str(": ");
                hdr_str.push_str(v);
                hdr_str.push_str("\r\n");
            }
            let hdr_w = to_wide(&hdr_str);
            let ok = unsafe {
                WinHttpAddRequestHeaders(
                    h_req,
                    hdr_w.as_ptr(),
                    (hdr_w.len() - 1) as u32,
                    WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE,
                )
            };
            if ok == 0 {
                return Err(format_winhttp_err("WinHttpAddRequestHeaders"));
            }
        }

        let (body_ptr, body_len) = match body {
            Some(b) if !b.is_empty() => (b.as_ptr() as *const c_void, b.len() as u32),
            _ => (null(), 0u32),
        };
        let send_ok = unsafe {
            WinHttpSendRequest(h_req, null(), 0, body_ptr, body_len, body_len, 0)
        };
        if send_ok == 0 {
            return Err(format_winhttp_err("WinHttpSendRequest"));
        }

        let recv_ok = unsafe { WinHttpReceiveResponse(h_req, null_mut()) };
        if recv_ok == 0 {
            return Err(format_winhttp_err("WinHttpReceiveResponse"));
        }

        let mut status_code: u32 = 0;
        let mut status_size: u32 = std::mem::size_of::<u32>() as u32;
        let status_ok = unsafe {
            WinHttpQueryHeaders(
                h_req,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                &mut status_code as *mut u32 as *mut c_void,
                &mut status_size,
                null_mut(),
            )
        };
        if status_ok == 0 {
            return Err(format_winhttp_err("WinHttpQueryHeaders(status)"));
        }

        let location = unsafe { query_header_string(h_req, WINHTTP_QUERY_LOCATION) };
        let content_type = unsafe { query_header_string(h_req, WINHTTP_QUERY_CONTENT_TYPE) };
        let content_length = unsafe { query_header_string(h_req, WINHTTP_QUERY_CONTENT_LENGTH) }
            .and_then(|s| s.parse::<u64>().ok());

        let mut out_body = Vec::new();
        loop {
            let mut avail: u32 = 0;
            if unsafe { WinHttpQueryDataAvailable(h_req, &mut avail) } == 0 {
                return Err(format_winhttp_err("WinHttpQueryDataAvailable"));
            }
            if avail == 0 || out_body.len() >= max_body_bytes {
                break;
            }
            let remaining_cap = max_body_bytes - out_body.len();
            let to_read = (avail as usize).min(remaining_cap).min(64 * 1024);
            let old_len = out_body.len();
            out_body.resize(old_len + to_read, 0);
            let mut read_bytes: u32 = 0;
            if unsafe {
                WinHttpReadData(
                    h_req,
                    out_body[old_len..].as_mut_ptr() as *mut c_void,
                    to_read as u32,
                    &mut read_bytes,
                )
            } == 0
            {
                return Err(format_winhttp_err("WinHttpReadData"));
            }
            out_body.truncate(old_len + read_bytes as usize);
            if read_bytes == 0 {
                break;
            }
        }

        Ok(HttpResponse {
            status: status_code as u16,
            location,
            content_type,
            content_length,
            body: out_body,
        })
    }

    pub(super) fn execute_stream(
        session: &WinHttpSession,
        user_agent: &str,
        method: &str,
        raw_url: &str,
        headers: &[(String, String)],
        body: Option<&[u8]>,
        connect_timeout: Duration,
        timeout: Duration,
        follow_redirects: bool,
        status_tx: tokio::sync::oneshot::Sender<Result<u16, String>>,
        chunk_tx: tokio::sync::mpsc::Sender<Result<Vec<u8>, String>>,
    ) {
        let parsed = match url::Url::parse(raw_url) {
            Ok(u) => u,
            Err(e) => {
                let _ = status_tx.send(Err(format!("Invalid URL: {e}")));
                return;
            }
        };
        let is_https = match parsed.scheme() {
            "https" => true,
            "http" => false,
            other => {
                let _ = status_tx.send(Err(format!("Unsupported URL scheme: {other}")));
                return;
            }
        };
        let Some(host_raw) = parsed.host_str() else {
            let _ = status_tx.send(Err("URL missing host".to_string()));
            return;
        };
        let host_clean = host_raw
            .strip_prefix('[')
            .and_then(|s| s.strip_suffix(']'))
            .unwrap_or(host_raw);
        let port = parsed
            .port_or_known_default()
            .unwrap_or(if is_https { 443 } else { 80 });

        let mut path_and_query = parsed.path().to_string();
        if path_and_query.is_empty() {
            path_and_query.push('/');
        }
        if let Some(q) = parsed.query() {
            path_and_query.push('?');
            path_and_query.push_str(q);
        }

        let fallback_session;
        let h_session = if !session.handle.is_null() {
            session.handle
        } else {
            fallback_session = WinHttpSession::new(user_agent);
            if fallback_session.handle.is_null() {
                let _ = status_tx.send(Err(format_winhttp_err("WinHttpOpen")));
                return;
            }
            fallback_session.handle
        };

        let host_w = to_wide(host_clean);
        let h_connect = unsafe { WinHttpConnect(h_session, host_w.as_ptr(), port, 0) };
        if h_connect.is_null() {
            let _ = status_tx.send(Err(format_winhttp_err("WinHttpConnect")));
            return;
        }
        let _connect_guard = HandleGuard(h_connect);

        let method_w = to_wide(method);
        let path_w = to_wide(&path_and_query);
        let flags = if is_https { WINHTTP_FLAG_SECURE } else { 0 };
        let h_req = unsafe {
            WinHttpOpenRequest(
                h_connect,
                method_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null(),
                flags,
            )
        };
        if h_req.is_null() {
            let _ = status_tx.send(Err(format_winhttp_err("WinHttpOpenRequest")));
            return;
        }
        let _req_guard = HandleGuard(h_req);

        let conn_ms = connect_timeout.as_millis().min(i32::MAX as u128) as i32;
        let rw_ms = timeout.as_millis().min(i32::MAX as u128) as i32;
        unsafe {
            WinHttpSetTimeouts(h_req, conn_ms, conn_ms, rw_ms, rw_ms);
            if !follow_redirects {
                let mut disable = WINHTTP_DISABLE_REDIRECTS;
                WinHttpSetOption(
                    h_req,
                    WINHTTP_OPTION_DISABLE_FEATURE,
                    &mut disable as *mut u32 as *const c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }

        let mut hdr_block = String::new();
        for (k, v) in headers {
            hdr_block.push_str(k);
            hdr_block.push_str(": ");
            hdr_block.push_str(v);
            hdr_block.push_str("\r\n");
        }
        let hdr_w = if hdr_block.is_empty() {
            None
        } else {
            Some(to_wide(&hdr_block))
        };
        let (hdr_ptr, hdr_len) = match &hdr_w {
            Some(w) => (w.as_ptr(), (w.len() - 1) as u32),
            None => (null(), 0),
        };
        let (body_ptr, body_len) = match body {
            Some(b) if !b.is_empty() => (b.as_ptr() as *const c_void, b.len() as u32),
            _ => (null(), 0),
        };

        let send_ok = unsafe {
            WinHttpSendRequest(
                h_req,
                hdr_ptr,
                hdr_len,
                body_ptr,
                body_len,
                body_len,
                0,
            )
        };
        if send_ok == 0 {
            let _ = status_tx.send(Err(format_winhttp_err("WinHttpSendRequest")));
            return;
        }

        if unsafe { WinHttpReceiveResponse(h_req, null_mut()) } == 0 {
            let _ = status_tx.send(Err(format_winhttp_err("WinHttpReceiveResponse")));
            return;
        }

        let mut status_code: u32 = 0;
        let mut status_size: u32 = std::mem::size_of::<u32>() as u32;
        let status_ok = unsafe {
            WinHttpQueryHeaders(
                h_req,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                &mut status_code as *mut u32 as *mut c_void,
                &mut status_size,
                null_mut(),
            )
        };
        if status_ok == 0 {
            let _ = status_tx.send(Err(format_winhttp_err("WinHttpQueryHeaders(status)")));
            return;
        }

        if status_tx.send(Ok(status_code as u16)).is_err() {
            return;
        }

        loop {
            let mut avail: u32 = 0;
            if unsafe { WinHttpQueryDataAvailable(h_req, &mut avail) } == 0 {
                let _ = chunk_tx.blocking_send(Err(format_winhttp_err("WinHttpQueryDataAvailable")));
                break;
            }
            if avail == 0 {
                break;
            }
            let to_read = (avail as usize).min(16 * 1024);
            let mut buf = vec![0u8; to_read];
            let mut read_bytes: u32 = 0;
            if unsafe {
                WinHttpReadData(
                    h_req,
                    buf.as_mut_ptr() as *mut c_void,
                    to_read as u32,
                    &mut read_bytes,
                )
            } == 0
            {
                let _ = chunk_tx.blocking_send(Err(format_winhttp_err("WinHttpReadData")));
                break;
            }
            if read_bytes == 0 {
                break;
            }
            buf.truncate(read_bytes as usize);
            if chunk_tx.blocking_send(Ok(buf)).is_err() {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn winhttp_roundtrips_local_http_get_and_no_redirect() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 1024];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                if req.starts_with("GET /redir") {
                    let _ = stream.write_all(
                        b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/target\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                } else {
                    let body = br#"{"ok":true}"#;
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(hdr.as_bytes());
                    let _ = stream.write_all(body);
                }
            }
        });

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async move {
            let client = HttpClient::new("AlJamiTest/1.0", true, Duration::from_secs(2), Duration::from_secs(2));
            let resp = client.get(format!("http://127.0.0.1:{port}/ok")).send().await.unwrap();
            assert_eq!(resp.status(), 200);
            let json_v: Value = resp.json().unwrap();
            assert_eq!(json_v["ok"], true);

            let no_redir = HttpClient::new("AlJamiTest/1.0", false, Duration::from_secs(2), Duration::from_secs(2));
            let r2 = no_redir.get(format!("http://127.0.0.1:{port}/redir")).send().await.unwrap();
            assert!(r2.is_redirection());
            assert_eq!(r2.header_location(), Some("http://127.0.0.1/target"));
        });
        let _ = srv.join();
    }
}
