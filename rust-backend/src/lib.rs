pub mod config;
pub mod db;
pub mod error;
pub mod llm;
pub mod routes;
pub mod security;
pub mod state;

use axum::{
    body::Body,
    extract::{ConnectInfo, State},
    http::{
        header::{AUTHORIZATION, CONTENT_TYPE},
        HeaderName, HeaderValue, Method, Request, StatusCode,
    },
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Extension, Json, Router,
};
use serde_json::json;
use state::AppState;
use std::{
    collections::{HashMap, VecDeque},
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use tower_http::cors::{AllowOrigin, CorsLayer};

const DEFAULT_ALLOWED_ORIGINS: &[&str] = &[
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
];

type RateLimitKey = (IpAddr, &'static str);

const RATE_LIMIT_PRUNE_INTERVAL: Duration = Duration::from_secs(30);
const MAX_RATE_LIMIT_BUCKETS: usize = 4096;

struct RateLimitState {
    buckets: HashMap<RateLimitKey, VecDeque<Instant>>,
    last_prune: Instant,
}

#[derive(Clone)]
struct RateLimitConfig {
    ai_per_minute: usize,
    ingest_per_minute: usize,
    search_per_minute: usize,
    export_per_minute: usize,
    trust_proxy: bool,
    state: Arc<Mutex<RateLimitState>>,
}

impl RateLimitConfig {
    fn from_env() -> Self {
        let ai_per_minute = std::env::var("SECOND_BRAIN_RATE_LIMIT_AI_PER_MINUTE")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(30);
        let ingest_per_minute = std::env::var("SECOND_BRAIN_RATE_LIMIT_INGEST_PER_MINUTE")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(20);
        let search_per_minute = std::env::var("SECOND_BRAIN_RATE_LIMIT_SEARCH_PER_MINUTE")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(60);
        let export_per_minute = std::env::var("SECOND_BRAIN_RATE_LIMIT_EXPORT_PER_MINUTE")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(20);
        let trust_proxy = std::env::var("SECOND_BRAIN_TRUST_PROXY")
            .is_ok_and(|v| v.eq_ignore_ascii_case("true"));
        Self {
            ai_per_minute,
            ingest_per_minute,
            search_per_minute,
            export_per_minute,
            trust_proxy,
            state: Arc::new(Mutex::new(RateLimitState {
                buckets: HashMap::new(),
                last_prune: Instant::now(),
            })),
        }
    }

    async fn check(&self, ip: IpAddr, category: &'static str, limit: usize) -> bool {
        let now = Instant::now();
        let window = Duration::from_secs(60);
        let mut guard = self.state.lock().await;

        if now.duration_since(guard.last_prune) >= RATE_LIMIT_PRUNE_INTERVAL {
            guard.buckets.retain(|_, timestamps| {
                while let Some(&front) = timestamps.front() {
                    if now.duration_since(front) >= window {
                        timestamps.pop_front();
                    } else {
                        break;
                    }
                }
                !timestamps.is_empty()
            });
            guard.last_prune = now;
        }

        let key = (ip, category);
        if !guard.buckets.contains_key(&key) && guard.buckets.len() >= MAX_RATE_LIMIT_BUCKETS {
            return false;
        }

        let q = guard.buckets.entry(key).or_default();
        while let Some(&front) = q.front() {
            if now.duration_since(front) >= window {
                q.pop_front();
            } else {
                break;
            }
        }
        if q.len() >= limit {
            return false;
        }
        q.push_back(now);
        true
    }
}

#[derive(Copy, Clone)]
enum RateCategory {
    Ai,
    Ingest,
    Search,
    Export,
}

impl RateCategory {
    fn as_str(self) -> &'static str {
        match self {
            Self::Ai => "ai",
            Self::Ingest => "ingest",
            Self::Search => "search",
            Self::Export => "export",
        }
    }
}

fn classify_rate_limit(method: &Method, path: &str) -> Option<RateCategory> {
    if method == Method::GET {
        if path == "/api/search" {
            return Some(RateCategory::Search);
        }
        if path.starts_with("/api/export/")
            || path.starts_with("/api/interop/export/")
            || path == "/api/flashcards/export/anki"
        {
            return Some(RateCategory::Export);
        }
        return None;
    }
    if method != Method::POST && method != Method::PUT && method != Method::PATCH {
        return None;
    }
    if path == "/api/ask"
        || path == "/api/ask/stream"
        || path == "/api/ask/pull-model"
        || path == "/api/flashcards/generate"
        || path == "/api/notes/suggest-tags"
        || path.ends_with("/summarize")
        || path.ends_with("/transform")
        || path.ends_with("/ai-assist")
    {
        return Some(RateCategory::Ai);
    }
    if path == "/api/search" {
        return Some(RateCategory::Search);
    }
    if path == "/api/import/url"
        || path.starts_with("/api/ingest/")
        || path.starts_with("/api/interop/import/")
        || path.starts_with("/api/webhooks/ingest/")
    {
        return Some(RateCategory::Ingest);
    }
    None
}

fn extract_client_ip(req: &Request<Body>, trust_proxy: bool) -> IpAddr {
    let peer_ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0.ip())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));

    if trust_proxy && peer_ip.is_loopback() {
        if let Some(xff) = req
            .headers()
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
        {
            for raw in xff.rsplit(',') {
                let Ok(ip) = raw.trim().parse::<IpAddr>() else {
                    return peer_ip;
                };
                if !ip.is_loopback() {
                    return ip;
                }
            }
        }
        if let Some(real_ip) = req.headers().get("x-real-ip").and_then(|v| v.to_str().ok()) {
            if let Ok(ip) = real_ip.trim().parse::<IpAddr>() {
                if !ip.is_loopback() {
                    return ip;
                }
            }
        }
    }

    peer_ip
}

async fn rate_limit_middleware(
    Extension(limiter): Extension<RateLimitConfig>,
    req: Request<Body>,
    next: Next,
) -> Response {
    if let Some(category) = classify_rate_limit(req.method(), req.uri().path()) {
        let ip = extract_client_ip(&req, limiter.trust_proxy);
        let limit = match category {
            RateCategory::Ai => limiter.ai_per_minute,
            RateCategory::Ingest => limiter.ingest_per_minute,
            RateCategory::Search => limiter.search_per_minute,
            RateCategory::Export => limiter.export_per_minute,
        };
        if !limiter.check(ip, category.as_str(), limit).await {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                [("retry-after", "60")],
                Json(json!({ "detail": "Rate limit exceeded. Please retry later." })),
            )
                .into_response();
        }
    }
    next.run(req).await
}

async fn security_headers(req: Request<Body>, next: Next) -> Response {
    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'"),
    );
    headers.insert(
        HeaderName::from_static("strict-transport-security"),
        HeaderValue::from_static("max-age=31536000; includeSubDomains"),
    );
    res
}

fn build_allowed_origin_strings() -> Vec<String> {
    let mut origins: Vec<String> = DEFAULT_ALLOWED_ORIGINS
        .iter()
        .map(|s| (*s).to_string())
        .collect();

    if let Ok(extra) = std::env::var("SECOND_BRAIN_ALLOWED_ORIGINS") {
        for raw in extra.split(',') {
            let trimmed = raw.trim();
            if !trimmed.is_empty()
                && trimmed != "*"
                && !origins.iter().any(|existing| existing.eq_ignore_ascii_case(trimmed))
            {
                origins.push(trimmed.to_string());
            }
        }
    }
    origins
}

fn build_allowed_hosts(api_host: &str) -> Option<Vec<String>> {
    let trimmed_host = api_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    let is_wildcard = trimmed_host == "0.0.0.0" || trimmed_host == "::";

    let mut allowed: Vec<String> = Vec::new();
    if is_wildcard {
        if let Ok(extra) = std::env::var("SECOND_BRAIN_ALLOWED_HOSTS") {
            for raw in extra.split(',') {
                let h = raw
                    .trim()
                    .trim_start_matches('[')
                    .trim_end_matches(']')
                    .to_ascii_lowercase();
                if !h.is_empty() && h != "*" {
                    allowed.push(h);
                }
            }
        }
        return if allowed.is_empty() {
            None
        } else {
            Some(allowed)
        };
    }

    allowed.push(trimmed_host.clone());
    if security::is_loopback_host(&trimmed_host) {
        for loopback in ["localhost", "127.0.0.1", "::1"] {
            if !allowed.iter().any(|h| h == loopback) {
                allowed.push(loopback.to_string());
            }
        }
    }
    if let Ok(extra) = std::env::var("SECOND_BRAIN_ALLOWED_HOSTS") {
        for raw in extra.split(',') {
            let h = raw
                .trim()
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_ascii_lowercase();
            if !h.is_empty() && h != "*" && !allowed.iter().any(|x| x == &h) {
                allowed.push(h);
            }
        }
    }
    Some(allowed)
}

async fn host_validation(
    State(state): State<AppState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    if let Some(raw_host) = req.headers().get(axum::http::header::HOST) {
        let Some(host_str) = raw_host.to_str().ok() else {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "detail": "Invalid Host header" })),
            )
                .into_response();
        };
        let Some(normalized) = security::normalize_host_header(host_str) else {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "detail": "Invalid Host header" })),
            )
                .into_response();
        };
        if let Some(allowed) = build_allowed_hosts(&state.config.api_host) {
            if !allowed.iter().any(|h| h == &normalized) {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "detail": "Host header not allowed" })),
                )
                    .into_response();
            }
        }
    }
    next.run(req).await
}

fn is_public_path(method: &Method, path: &str) -> bool {
    if method == Method::GET || method == Method::HEAD {
        if path == "/api/health" || path == "/api/garden" || path == "/api/garden/rss" {
            return true;
        }
        if let Some(slug) = path.strip_prefix("/api/garden/") {
            return !slug.is_empty() && !slug.contains('/');
        }
    }
    if method == Method::POST {
        if let Some(token) = path.strip_prefix("/api/webhooks/ingest/") {
            return !token.is_empty() && !token.contains('/');
        }
    }
    false
}

async fn csrf_and_origin_guard(
    Extension(allowed_origins): Extension<Arc<Vec<String>>>,
    req: Request<Body>,
    next: Next,
) -> Response {
    if req.method() == Method::OPTIONS || is_public_path(req.method(), req.uri().path()) {
        return next.run(req).await;
    }

    if let Some(raw_origin) = req.headers().get(axum::http::header::ORIGIN) {
        let Some(origin_str) = raw_origin.to_str().ok() else {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "detail": "Invalid Origin header" })),
            )
                .into_response();
        };
        if !security::is_allowed_browser_origin(origin_str, &allowed_origins) {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "detail": "Origin not allowed" })),
            )
                .into_response();
        }
    } else if let Some(fetch_site) = req
        .headers()
        .get("sec-fetch-site")
        .and_then(|v| v.to_str().ok())
    {
        if fetch_site.trim().eq_ignore_ascii_case("cross-site") {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "detail": "Cross-site request blocked" })),
            )
                .into_response();
        }
    }

    next.run(req).await
}

async fn api_key_auth(
    State(state): State<AppState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    if req.method() == Method::OPTIONS || is_public_path(req.method(), req.uri().path()) {
        return next.run(req).await;
    }

    let Some(expected) = state.config.api_key.as_deref() else {
        return next.run(req).await;
    };

    let x_api_key = req
        .headers()
        .get("x-api-key")
        .and_then(|v| v.to_str().ok())
        .map(str::trim);

    let bearer_token = req
        .headers()
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim);

    let authorized = x_api_key
        .map(|k| security::constant_time_eq(k.as_bytes(), expected.as_bytes()))
        .unwrap_or(false)
        || bearer_token
            .map(|k| security::constant_time_eq(k.as_bytes(), expected.as_bytes()))
            .unwrap_or(false);

    if authorized {
        next.run(req).await
    } else {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "detail": "Unauthorized: valid API key required" })),
        )
            .into_response()
    }
}

pub fn build_router(state: AppState) -> Router {
    let allowed_origin_strings = Arc::new(build_allowed_origin_strings());
    let cors_origins = Arc::clone(&allowed_origin_strings);
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin, _request_parts| {
            origin
                .to_str()
                .map(|s| security::is_allowed_browser_origin(s, &cors_origins))
                .unwrap_or(false)
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            CONTENT_TYPE,
            AUTHORIZATION,
            HeaderName::from_static("x-api-key"),
        ]);

    let limiter = RateLimitConfig::from_env();

    routes::api_router(state.clone())
        .layer(middleware::from_fn(rate_limit_middleware))
        .layer(Extension(limiter))
        .layer(middleware::from_fn_with_state(state.clone(), api_key_auth))
        .layer(middleware::from_fn(csrf_and_origin_guard))
        .layer(Extension(allowed_origin_strings))
        .layer(middleware::from_fn_with_state(state, host_validation))
        .layer(middleware::from_fn(security_headers))
        .layer(cors)
}

pub async fn serve_listener(
    state: AppState,
    listener: tokio::net::TcpListener,
) -> Result<(), std::io::Error> {
    let addr = listener.local_addr()?;
    tracing::info!("Second Brain Rust backend listening on http://{addr}");
    axum::serve(
        listener,
        build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
}

pub async fn serve_std_listener(
    state: AppState,
    std_listener: std::net::TcpListener,
) -> Result<(), std::io::Error> {
    std_listener.set_nonblocking(true)?;
    let listener = tokio::net::TcpListener::from_std(std_listener)?;
    serve_listener(state, listener).await
}

pub async fn serve(state: AppState, addr: SocketAddr) -> Result<(), std::io::Error> {
    let listener = tokio::net::TcpListener::bind(addr).await?;
    serve_listener(state, listener).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_client_ip_scans_xff_right_to_left_skipping_loopback() {
        let mut req = Request::get("/api/search").body(Body::empty()).unwrap();
        req.extensions_mut()
            .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 45000))));
        req.headers_mut().insert(
            "x-forwarded-for",
            HeaderValue::from_static("198.51.100.1, 203.0.113.42, 127.0.0.1"),
        );

        assert_eq!(
            extract_client_ip(&req, true),
            "203.0.113.42".parse::<IpAddr>().unwrap()
        );
        assert_eq!(
            extract_client_ip(&req, false),
            "127.0.0.1".parse::<IpAddr>().unwrap()
        );

        let mut bad_xff_req = Request::get("/api/search").body(Body::empty()).unwrap();
        bad_xff_req
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 45001))));
        bad_xff_req.headers_mut().insert(
            "x-forwarded-for",
            HeaderValue::from_static("203.0.113.42, not-an-ip"),
        );
        assert_eq!(
            extract_client_ip(&bad_xff_req, true),
            "127.0.0.1".parse::<IpAddr>().unwrap()
        );
    }

    #[tokio::test]
    async fn rate_limiter_prunes_on_interval_and_enforces_bucket_cap() {
        let limiter = RateLimitConfig {
            ai_per_minute: 5,
            ingest_per_minute: 5,
            search_per_minute: 5,
            export_per_minute: 5,
            trust_proxy: false,
            state: Arc::new(Mutex::new(RateLimitState {
                buckets: HashMap::new(),
                last_prune: Instant::now() - Duration::from_secs(60),
            })),
        };

        {
            let mut guard = limiter.state.lock().await;
            let expired = Instant::now() - Duration::from_secs(120);
            for i in 0..10u32 {
                let mut q = VecDeque::new();
                q.push_back(expired);
                guard.buckets.insert((IpAddr::V4(Ipv4Addr::from(i)), "ai"), q);
            }
        }

        assert!(limiter.check(IpAddr::V4(Ipv4Addr::LOCALHOST), "ai", 5).await);
        {
            let guard = limiter.state.lock().await;
            assert_eq!(guard.buckets.len(), 1);
        }

        {
            let mut guard = limiter.state.lock().await;
            let active = Instant::now();
            for i in 1..=(MAX_RATE_LIMIT_BUCKETS + 5) {
                let octets = (i as u32).to_be_bytes();
                let mut q = VecDeque::new();
                q.push_back(active);
                guard
                    .buckets
                    .insert((IpAddr::V4(Ipv4Addr::from(octets)), "search"), q);
            }
        }

        assert!(
            !limiter
                .check(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 99)), "search", 5)
                .await
        );
    }
}
