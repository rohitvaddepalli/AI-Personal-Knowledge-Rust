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
type RateLimitBuckets = Arc<Mutex<HashMap<RateLimitKey, VecDeque<Instant>>>>;

#[derive(Clone)]
struct RateLimitConfig {
    ai_per_minute: usize,
    ingest_per_minute: usize,
    buckets: RateLimitBuckets,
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
        Self {
            ai_per_minute,
            ingest_per_minute,
            buckets: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    async fn check(&self, ip: IpAddr, category: &'static str, limit: usize) -> bool {
        let now = Instant::now();
        let window = Duration::from_secs(60);
        let mut guard = self.buckets.lock().await;
        let q = guard.entry((ip, category)).or_default();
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

fn classify_rate_limit(method: &Method, path: &str) -> Option<(&'static str, usize, bool)> {
    if method != Method::POST && method != Method::PUT && method != Method::PATCH {
        return None;
    }
    if path == "/api/ask"
        || path == "/api/ask/stream"
        || path == "/api/flashcards/generate"
        || path == "/api/notes/suggest-tags"
        || path.ends_with("/summarize")
        || path.ends_with("/transform")
        || path.ends_with("/ai-assist")
    {
        return Some(("ai", 0, true));
    }
    if path == "/api/import/url"
        || path.starts_with("/api/ingest/")
        || path.starts_with("/api/interop/import/")
        || path.starts_with("/api/webhooks/ingest/")
    {
        return Some(("ingest", 0, false));
    }
    None
}

async fn rate_limit_middleware(
    Extension(limiter): Extension<RateLimitConfig>,
    req: Request<Body>,
    next: Next,
) -> Response {
    if let Some((category, _, is_ai)) = classify_rate_limit(req.method(), req.uri().path()) {
        let ip = req
            .extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ci| ci.0.ip())
            .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
        let limit = if is_ai {
            limiter.ai_per_minute
        } else {
            limiter.ingest_per_minute
        };
        if !limiter.check(ip, category, limit).await {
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

fn build_allowed_origins() -> Vec<HeaderValue> {
    let mut origins: Vec<HeaderValue> = DEFAULT_ALLOWED_ORIGINS
        .iter()
        .filter_map(|s| HeaderValue::from_str(s).ok())
        .collect();

    if let Ok(extra) = std::env::var("SECOND_BRAIN_ALLOWED_ORIGINS") {
        for raw in extra.split(',') {
            let trimmed = raw.trim();
            if !trimmed.is_empty() && trimmed != "*" {
                if let Ok(val) = HeaderValue::from_str(trimmed) {
                    origins.push(val);
                }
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
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(build_allowed_origins()))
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
