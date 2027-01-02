use crate::{
    config::RuntimeSettings, error::AppError, llm::check_ollama_reachable, state::AppState,
};
use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/system/health", get(system_health))
        .route("/api/system/status", get(system_status))
        .route("/api/system/metrics", get(system_metrics))
        .route(
            "/api/system/settings",
            get(get_settings)
                .put(update_settings)
                .patch(update_settings),
        )
        .route("/api/system/shutdown", post(shutdown))
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    let db_ok = state
        .db
        .get()
        .map(|c| c.execute_batch("SELECT 1").is_ok())
        .unwrap_or(false);
    Json(json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "backend": "rust",
        "bootDurationMs": state.boot_duration_ms
    }))
}

async fn system_health(State(state): State<AppState>) -> Json<Value> {
    let runtime = state.runtime.read().await.clone();
    let ollama_ok = check_ollama_reachable(&state.http, &runtime.ollama_base_url).await;
    let db_ok = state
        .db
        .get()
        .map(|c| c.execute_batch("SELECT 1").is_ok())
        .unwrap_or(false);
    Json(json!({
        "status": if db_ok { "healthy" } else { "degraded" },
        "database": if db_ok { "ok" } else { "error" },
        "vector_store": "sqlite-native",
        "llm": if ollama_ok { "ok" } else { "offline" },
        "bootDurationMs": state.boot_duration_ms
    }))
}

async fn collect_metrics(state: &AppState) -> Value {
    let (cpu_percent, ram_percent, process_mb) = {
        let mut sys = state.sys.lock().await;
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let cpu = sys.global_cpu_usage() as f64;
        let total_mem = sys.total_memory().max(1) as f64;
        let used_mem = sys.used_memory() as f64;
        let ram = (used_mem / total_mem) * 100.0;
        let pid = sysinfo::get_current_pid().ok();
        let proc_mem = pid
            .and_then(|p| {
                sys.process(p)
                    .map(|pr| pr.memory() as f64 / (1024.0 * 1024.0))
            })
            .unwrap_or(18.0);
        (
            (cpu * 10.0).round() / 10.0,
            (ram * 10.0).round() / 10.0,
            (proc_mem * 10.0).round() / 10.0,
        )
    };

    let cpu_hist: Vec<f64> = {
        let mut h = state.cpu_history.lock().await;
        if h.len() >= 20 {
            h.pop_front();
        }
        h.push_back(cpu_percent);
        h.iter().copied().collect()
    };

    let ram_hist: Vec<f64> = {
        let mut h = state.ram_history.lock().await;
        if h.len() >= 20 {
            h.pop_front();
        }
        h.push_back(ram_percent);
        h.iter().copied().collect()
    };

    let active_tasks: Vec<Value> = {
        let jobs = state.jobs.read().await;
        jobs.values()
            .filter(|j| j.status == "running" || j.status == "queued")
            .map(|j| json!(j))
            .collect()
    };

    let runtime = state.runtime.read().await.clone();
    let cpu_warn = if cpu_percent > 85.0 { "high" } else { "normal" };
    let ram_warn = if ram_percent > 85.0 { "high" } else { "normal" };

    json!({
        "cpuPercent": cpu_percent,
        "ramPercent": ram_percent,
        "processMemoryMb": process_mb,
        "cpuHistory": cpu_hist,
        "ramHistory": ram_hist,
        "queueDepth": active_tasks.len(),
        "activeTasks": active_tasks,
        "activeModel": runtime.llm.default_model,
        "activeProvider": runtime.llm.default_provider,
        "warnings": {
            "cpu": cpu_warn,
            "ram": ram_warn
        }
    })
}

async fn build_status_payload(state: &AppState) -> Value {
    let runtime = state.runtime.read().await.clone();
    let ollama_ok = check_ollama_reachable(&state.http, &runtime.ollama_base_url).await;
    let metrics = collect_metrics(state).await;

    let mut provider_health: HashMap<&str, bool> = HashMap::new();
    provider_health.insert("ollama", ollama_ok);
    provider_health.insert(
        "openai",
        runtime
            .llm
            .providers
            .get("openai")
            .map(|p| p.enabled && p.api_key.as_deref().map(|k| !k.is_empty()).unwrap_or(false))
            .unwrap_or(false),
    );
    provider_health.insert(
        "anthropic",
        runtime
            .llm
            .providers
            .get("anthropic")
            .map(|p| p.enabled && p.api_key.as_deref().map(|k| !k.is_empty()).unwrap_or(false))
            .unwrap_or(false),
    );
    provider_health.insert(
        "google",
        runtime
            .llm
            .providers
            .get("google")
            .map(|p| p.enabled && p.api_key.as_deref().map(|k| !k.is_empty()).unwrap_or(false))
            .unwrap_or(false),
    );

    json!({
        "apiBaseUrl": format!("http://{}:{}", state.config.api_host, state.config.api_port),
        "appDataDir": state.config.data_dir.to_string_lossy(),
        "ollamaBaseUrl": runtime.ollama_base_url,
        "ollamaReachable": ollama_ok,
        "sidecarMode": state.sidecar_mode,
        "databaseMode": "local",
        "databaseBackend": "sqlite-rust",
        "bootDurationMs": state.boot_duration_ms,
        "runtime": runtime.redacted(),
        "metrics": metrics,
        "providerHealth": provider_health
    })
}

async fn system_status(State(state): State<AppState>) -> Json<Value> {
    Json(build_status_payload(&state).await)
}

async fn system_metrics(State(state): State<AppState>) -> Json<Value> {
    Json(collect_metrics(&state).await)
}

async fn get_settings(State(state): State<AppState>) -> Json<RuntimeSettings> {
    Json(state.runtime.read().await.redacted())
}

#[derive(Deserialize)]
pub struct RuntimeSettingsPatch {
    pub ollama_base_url: Option<String>,
    pub low_resource_mode: Option<bool>,
    pub model_ram_tier: Option<String>,
    pub max_ai_concurrency: Option<usize>,
    pub ai_context_window: Option<usize>,
    pub battery_saver_mode: Option<bool>,
    pub reduced_animations: Option<bool>,
    pub resource_monitor_enabled: Option<bool>,
    pub resource_monitor_corner: Option<String>,
    pub auth_mode: Option<String>,
    pub llm: Option<Value>,
}

fn normalize_base_url(url: Option<&str>) -> &str {
    url.map(|u| u.trim().trim_end_matches('/')).unwrap_or("")
}

async fn update_settings(
    State(state): State<AppState>,
    Json(patch): Json<RuntimeSettingsPatch>,
) -> Result<Json<Value>, AppError> {
    {
        let mut rt = state.runtime.write().await;
        let next_ollama_base_url = if let Some(v) = patch.ollama_base_url {
            crate::security::validate_provider_base_url("ollama", &v)
                .map_err(AppError::bad_request)?;
            Some(v.trim().to_string())
        } else {
            None
        };

        let next_llm = if let Some(llm_val) = patch.llm {
            let mut parsed = serde_json::from_value::<crate::config::LlmSettings>(llm_val)
                .map_err(|e| AppError::bad_request(format!("Invalid llm settings: {e}")))?;

            for (provider, incoming) in parsed.providers.iter_mut() {
                if let Some(ref raw_url) = incoming.base_url {
                    let trimmed = raw_url.trim();
                    if !trimmed.is_empty() {
                        crate::security::validate_provider_base_url(provider, trimmed)
                            .map_err(AppError::bad_request)?;
                        incoming.base_url = Some(trimmed.to_string());
                    } else {
                        incoming.base_url = None;
                    }
                }

                let existing = rt.llm.providers.get(provider);
                let existing_has_key = existing
                    .and_then(|e| e.api_key.as_deref())
                    .map(|k| !k.trim().is_empty())
                    .unwrap_or(false);
                let base_url_changed = normalize_base_url(existing.and_then(|e| e.base_url.as_deref()))
                    != normalize_base_url(incoming.base_url.as_deref());

                match incoming.api_key.as_deref() {
                    // Omitted key in PATCH preserves the previously stored secret ONLY when base_url is unchanged.
                    None => {
                        if existing_has_key && base_url_changed {
                            return Err(AppError::bad_request(format!(
                                "Changing '{provider}' base_url requires re-entering or clearing its api_key"
                            )));
                        }
                        if let Some(existing_cfg) = existing {
                            incoming.api_key = existing_cfg.api_key.clone();
                        }
                    }
                    // Explicit empty/whitespace string clears the stored secret.
                    Some(s) if s.trim().is_empty() => {
                        incoming.api_key = None;
                    }
                    Some(_) => {}
                }
                incoming.has_api_key = incoming
                    .api_key
                    .as_deref()
                    .map(|k| !k.trim().is_empty())
                    .unwrap_or(false);
            }
            Some(parsed)
        } else {
            None
        };

        if let Some(v) = patch.max_ai_concurrency {
            if !(1..=16).contains(&v) {
                return Err(AppError::bad_request(
                    "max_ai_concurrency must be between 1 and 16",
                ));
            }
        }
        if let Some(v) = patch.ai_context_window {
            if !(512..=131_072).contains(&v) {
                return Err(AppError::bad_request(
                    "ai_context_window must be between 512 and 131072",
                ));
            }
        }

        if let Some(v) = next_ollama_base_url {
            rt.ollama_base_url = v;
        }
        if let Some(v) = patch.low_resource_mode {
            rt.low_resource_mode = v;
        }
        if let Some(v) = patch.model_ram_tier {
            rt.model_ram_tier = v;
        }
        if let Some(v) = patch.max_ai_concurrency {
            rt.max_ai_concurrency = v;
        }
        if let Some(v) = patch.ai_context_window {
            rt.ai_context_window = v;
        }
        if let Some(v) = patch.battery_saver_mode {
            rt.battery_saver_mode = v;
        }
        if let Some(v) = patch.reduced_animations {
            rt.reduced_animations = v;
        }
        if let Some(v) = patch.resource_monitor_enabled {
            rt.resource_monitor_enabled = v;
        }
        if let Some(v) = patch.resource_monitor_corner {
            rt.resource_monitor_corner = v;
        }
        if let Some(v) = patch.auth_mode {
            rt.auth_mode = v;
        }
        if let Some(parsed) = next_llm {
            rt.llm = parsed;
        }
        rt.save(&state.config)?;
    }

    Ok(Json(build_status_payload(&state).await))
}

async fn shutdown() -> Json<Value> {
    Json(json!({ "status": "shutting_down" }))
}
