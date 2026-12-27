use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf};

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub api_host: String,
    pub api_port: u16,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub attachments_dir: PathBuf,
    pub ollama_base_url: String,
    pub api_key: Option<String>,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let data_dir = std::env::var("SECOND_BRAIN_APP_DATA_DIR")
            .or_else(|_| std::env::var("SECOND_BRAIN_DATA_DIR"))
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                std::env::current_dir()
                    .unwrap_or_else(|_| PathBuf::from("."))
                    .join("data")
            });

        let api_host =
            std::env::var("SECOND_BRAIN_API_HOST").unwrap_or_else(|_| "127.0.0.1".into());
        let api_port = std::env::var("SECOND_BRAIN_API_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8000);

        let ollama_base_url = std::env::var("SECOND_BRAIN_OLLAMA_BASE_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:11434".into());

        let api_key = std::env::var("SECOND_BRAIN_API_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        Self::with_data_dir_and_key(data_dir, api_host, api_port, ollama_base_url, api_key)
    }

    pub fn with_data_dir(
        data_dir: PathBuf,
        api_host: String,
        api_port: u16,
        ollama_base_url: String,
    ) -> Self {
        Self::with_data_dir_and_key(data_dir, api_host, api_port, ollama_base_url, None)
    }

    pub fn with_data_dir_and_key(
        data_dir: PathBuf,
        api_host: String,
        api_port: u16,
        ollama_base_url: String,
        api_key: Option<String>,
    ) -> Self {
        let db_path = data_dir.join("brain.db");
        let attachments_dir = data_dir.join("attachments");
        Self {
            api_host,
            api_port,
            data_dir,
            db_path,
            attachments_dir,
            ollama_base_url,
            api_key,
        }
    }

    pub fn ensure_dirs(&self) -> std::io::Result<()> {
        fs::create_dir_all(&self.data_dir)?;
        fs::create_dir_all(&self.attachments_dir)?;
        Ok(())
    }

    pub fn runtime_settings_path(&self) -> PathBuf {
        self.data_dir.join("runtime_settings.json")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProviderConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(skip_deserializing)]
    pub has_api_key: bool,
    #[serde(default)]
    pub models: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeatureRoute {
    pub provider: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmSettings {
    #[serde(default = "default_provider")]
    pub default_provider: String,
    #[serde(default = "default_model")]
    pub default_model: String,
    #[serde(default)]
    pub cloud_opt_in: bool,
    #[serde(default = "default_fallback_chain")]
    pub fallback_chain: Vec<String>,
    #[serde(default)]
    pub feature_routing: HashMap<String, FeatureRoute>,
    #[serde(default = "default_providers")]
    pub providers: HashMap<String, ProviderConfig>,
}

fn default_provider() -> String {
    "ollama".into()
}
fn default_model() -> String {
    "qwen2.5:0.5b".into()
}
fn default_fallback_chain() -> Vec<String> {
    vec!["ollama".into()]
}
fn default_providers() -> HashMap<String, ProviderConfig> {
    let mut map = HashMap::new();
        map.insert(
            "ollama".into(),
            ProviderConfig {
                enabled: true,
                base_url: Some("http://127.0.0.1:11434".into()),
                api_key: None,
                has_api_key: false,
                models: Some(vec!["qwen2.5:0.5b".into(), "nomic-embed-text".into()]),
            },
        );
    map.insert("openai".into(), ProviderConfig::default());
    map.insert("anthropic".into(), ProviderConfig::default());
    map.insert("google".into(), ProviderConfig::default());
    map
}

impl Default for LlmSettings {
    fn default() -> Self {
        Self {
            default_provider: default_provider(),
            default_model: default_model(),
            cloud_opt_in: false,
            fallback_chain: default_fallback_chain(),
            feature_routing: HashMap::new(),
            providers: default_providers(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeSettings {
    pub ollama_base_url: String,
    pub low_resource_mode: bool,
    pub model_ram_tier: String,
    pub max_ai_concurrency: usize,
    pub ai_context_window: usize,
    pub battery_saver_mode: bool,
    pub reduced_animations: bool,
    pub resource_monitor_enabled: bool,
    pub resource_monitor_corner: String,
    pub auth_mode: String,
    pub llm: LlmSettings,
}

impl RuntimeSettings {
    pub fn default_with_ollama(ollama_base_url: &str) -> Self {
        Self {
            ollama_base_url: ollama_base_url.to_string(),
            low_resource_mode: true,
            model_ram_tier: "small".into(),
            max_ai_concurrency: 1,
            ai_context_window: 2048,
            battery_saver_mode: false,
            reduced_animations: false,
            resource_monitor_enabled: false,
            resource_monitor_corner: "bottom-right".into(),
            auth_mode: "single_user".into(),
            llm: LlmSettings::default(),
        }
    }

    pub fn load_or_default(config: &AppConfig) -> Self {
        let path = config.runtime_settings_path();
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<RuntimeSettings>(&raw) {
                return parsed;
            }
        }
        Self::default_with_ollama(&config.ollama_base_url)
    }

    pub fn redacted(&self) -> Self {
        let mut copy = self.clone();
        for cfg in copy.llm.providers.values_mut() {
            cfg.has_api_key = cfg
                .api_key
                .as_deref()
                .map(|k| !k.trim().is_empty())
                .unwrap_or(false);
            cfg.api_key = None;
        }
        copy
    }

    pub fn save(&self, config: &AppConfig) -> std::io::Result<()> {
        let path = config.runtime_settings_path();
        let json = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        fs::write(&path, json)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&path)?.permissions();
            perms.set_mode(0o600);
            fs::set_permissions(&path, perms)?;
        }
        Ok(())
    }
}
