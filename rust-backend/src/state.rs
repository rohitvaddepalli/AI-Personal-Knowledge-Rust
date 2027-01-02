use crate::{
    config::{AppConfig, RuntimeSettings},
    db::{init_db, DbPool},
};
use r2d2_sqlite::SqliteConnectionManager;
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
    time::Instant,
};
use sysinfo::System;
use tokio::sync::{Mutex, RwLock};

#[derive(Debug, Clone, Serialize)]
pub struct IngestJob {
    pub id: String,
    pub job_type: String,
    pub status: String,
    pub progress: u8,
    pub note_id: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub db: DbPool,
    pub runtime: Arc<RwLock<RuntimeSettings>>,
    pub sys: Arc<Mutex<System>>,
    pub cpu_history: Arc<Mutex<VecDeque<f64>>>,
    pub ram_history: Arc<Mutex<VecDeque<f64>>>,
    pub jobs: Arc<RwLock<HashMap<String, IngestJob>>>,
    pub webhooks_lock: Arc<Mutex<()>>,
    pub http: reqwest::Client,
    pub started_at: Instant,
    pub boot_duration_ms: f64,
    pub sidecar_mode: bool,
}

impl AppState {
    pub fn new(config: AppConfig) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        Self::new_with_mode(config, false)
    }

    pub fn new_with_mode(
        config: AppConfig,
        sidecar_mode: bool,
    ) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let start = Instant::now();
        config.ensure_dirs()?;

        let manager = SqliteConnectionManager::file(&config.db_path).with_init(|conn| {
            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 PRAGMA foreign_keys = ON;
                 PRAGMA busy_timeout = 5000;
                 PRAGMA cache_size = -8000;",
            )?;
            Ok(())
        });

        let pool = r2d2::Pool::builder().max_size(8).build(manager)?;
        {
            let conn = pool.get()?;
            init_db(&conn)?;
        }

        let runtime = RuntimeSettings::load_or_default(&config);
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();

        let boot_duration_ms = (start.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;

        Ok(Self {
            config: Arc::new(config),
            db: pool,
            runtime: Arc::new(RwLock::new(runtime)),
            sys: Arc::new(Mutex::new(sys)),
            cpu_history: Arc::new(Mutex::new(VecDeque::with_capacity(20))),
            ram_history: Arc::new(Mutex::new(VecDeque::with_capacity(20))),
            jobs: Arc::new(RwLock::new(HashMap::new())),
            webhooks_lock: Arc::new(Mutex::new(())),
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(60))
                .build()?,
            started_at: start,
            boot_duration_ms,
            sidecar_mode,
        })
    }
}
