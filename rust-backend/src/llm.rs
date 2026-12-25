use crate::config::RuntimeSettings;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmResult {
    pub content: String,
    pub provider: String,
    pub model: String,
}

pub async fn check_ollama_reachable(client: &reqwest::Client, base_url: &str) -> bool {
    let url = format!("{}/api/tags", base_url.trim_end_matches('/'));
    match client
        .get(&url)
        .timeout(std::time::Duration::from_secs(2))
        .send()
        .await
    {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

pub async fn generate_embedding(
    client: &reqwest::Client,
    runtime: &RuntimeSettings,
    text: &str,
) -> Option<Vec<f32>> {
    let base = runtime.ollama_base_url.trim_end_matches('/');
    let url = format!("{base}/api/embeddings");
    let body = serde_json::json!({
        "model": "nomic-embed-text",
        "prompt": text.chars().take(2000).collect::<String>(),
    });

    let resp = client
        .post(&url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
        .ok()?;

    if !resp.status().is_success() {
        return None;
    }

    let val: serde_json::Value = resp.json().await.ok()?;
    let arr = val.get("embedding")?.as_array()?;
    let vec: Vec<f32> = arr
        .iter()
        .filter_map(|v| v.as_f64().map(|f| f as f32))
        .collect();
    if vec.is_empty() {
        None
    } else {
        Some(vec)
    }
}

pub async fn generate_text(
    client: &reqwest::Client,
    runtime: &RuntimeSettings,
    feature: &str,
    prompt: &str,
    max_tokens: usize,
) -> Result<LlmResult, String> {
    let route = runtime.llm.feature_routing.get(feature);
    let provider = route
        .map(|r| r.provider.as_str())
        .unwrap_or(&runtime.llm.default_provider);
    let model = route
        .map(|r| r.model.as_str())
        .unwrap_or(&runtime.llm.default_model);

    match provider {
        "openai" if runtime.llm.cloud_opt_in => {
            if let Some(cfg) = runtime.llm.providers.get("openai") {
                if cfg.enabled {
                    if let Some(key) = cfg.api_key.as_deref().filter(|k| !k.is_empty()) {
                        let base = cfg
                            .base_url
                            .as_deref()
                            .filter(|u| !u.is_empty())
                            .unwrap_or("https://api.openai.com/v1");
                        if let Ok(content) =
                            call_openai_compatible(client, base, key, model, prompt, max_tokens)
                                .await
                        {
                            return Ok(LlmResult {
                                content,
                                provider: "openai".into(),
                                model: model.into(),
                            });
                        }
                    }
                }
            }
        }
        "anthropic" if runtime.llm.cloud_opt_in => {
            if let Some(cfg) = runtime.llm.providers.get("anthropic") {
                if cfg.enabled {
                    if let Some(key) = cfg.api_key.as_deref().filter(|k| !k.is_empty()) {
                        if let Ok(content) =
                            call_anthropic(client, key, model, prompt, max_tokens).await
                        {
                            return Ok(LlmResult {
                                content,
                                provider: "anthropic".into(),
                                model: model.into(),
                            });
                        }
                    }
                }
            }
        }
        _ => {}
    }

    // Default / fallback: Ollama local inference
    let base = runtime.ollama_base_url.trim_end_matches('/');
    let url = format!("{base}/api/generate");
    let body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "stream": false,
        "options": {
            "num_predict": max_tokens,
            "num_ctx": runtime.ai_context_window,
        }
    });

    match client
        .post(&url)
        .json(&body)
        .timeout(std::time::Duration::from_secs(45))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            let text = val
                .get("response")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            Ok(LlmResult {
                content: text,
                provider: "ollama".into(),
                model: model.into(),
            })
        }
        Ok(resp) => Err(format!("Ollama returned HTTP {}", resp.status())),
        Err(err) => Err(format!("Ollama unreachable: {err}")),
    }
}

async fn call_openai_compatible(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    model: &str,
    prompt: &str,
    max_tokens: usize,
) -> Result<String, String> {
    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let body = serde_json::json!({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": max_tokens
    });
    let resp = client
        .post(&url)
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("OpenAI HTTP {}", resp.status()));
    }
    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    val["choices"][0]["message"]["content"]
        .as_str()
        .map(|s| s.trim().to_string())
        .ok_or_else(|| "Missing choices[0].message.content".into())
}

async fn call_anthropic(
    client: &reqwest::Client,
    api_key: &str,
    model: &str,
    prompt: &str,
    max_tokens: usize,
) -> Result<String, String> {
    let body = serde_json::json!({
        "model": model,
        "max_tokens": max_tokens,
        "messages": [{"role": "user", "content": prompt}]
    });
    let resp = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Anthropic HTTP {}", resp.status()));
    }
    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    val["content"][0]["text"]
        .as_str()
        .map(|s| s.trim().to_string())
        .ok_or_else(|| "Missing content[0].text".into())
}
