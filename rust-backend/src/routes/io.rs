use crate::{
    error::AppError,
    routes::notes::{note_from_row, parse_tags, spawn_embed_note, NOTE_SELECT},
    state::{AppState, IngestJob},
};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    routing::{delete, get, post},
    Json, Router,
};
use chrono::{Duration, Local};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Cursor, Write},
};
use uuid::Uuid;
use zip::{write::SimpleFileOptions, ZipWriter};

pub fn router() -> Router<AppState> {
    Router::new()
        // Analytics
        .route("/api/analytics/overview", get(analytics_overview))
        .route("/api/analytics/notes-per-day", get(analytics_notes_per_day))
        .route("/api/analytics/top-tags", get(analytics_top_tags))
        .route(
            "/api/analytics/source-breakdown",
            get(analytics_source_breakdown),
        )
        .route(
            "/api/analytics/word-count-trend",
            get(analytics_word_count_trend),
        )
        .route("/api/analytics/stale-notes", get(analytics_stale_notes))
        .route("/api/analytics/graph-density", get(analytics_graph_density))
        // Export & Interop
        .route("/api/export/all/zip", get(export_all_zip))
        .route("/api/export/vault/obsidian", get(export_all_zip))
        .route("/api/export/note/:id/markdown", get(export_note_markdown))
        .route("/api/export/markdown", get(export_all_zip))
        .route("/api/export/obsidian", get(export_all_zip))
        .route("/api/interop/export/obsidian", get(export_all_zip))
        .route("/api/interop/export/graph/json", get(export_graph_json))
        .route("/api/interop/export/graph/svg", get(export_graph_svg))
        .route("/api/interop/import/markdown", post(import_markdown_files))
        .route("/api/interop/import/obsidian", post(import_markdown_files))
        .route("/api/interop/import/notion", post(import_markdown_files))
        .route("/api/interop/import/roam", post(import_markdown_files))
        // Import URL & Ingest
        .route("/api/import/url", post(import_url))
        .route(
            "/api/ingest/file",
            post(ingest_file).layer(DefaultBodyLimit::max(crate::security::MAX_UPLOAD_BYTES)),
        )
        .route(
            "/api/ingest/jobs/:id",
            get(get_ingest_job).delete(delete_ingest_job),
        )
        // Garden
        .route("/api/garden", get(list_garden))
        .route("/api/garden/rss", get(garden_rss))
        .route("/api/garden/:slug", get(get_garden_note))
        .route("/api/garden/note/:id/publish", post(publish_garden_note))
        .route(
            "/api/garden/note/:id/unpublish",
            post(unpublish_garden_note),
        )
        // Webhooks
        .route("/api/webhooks", get(list_webhooks))
        .route("/api/webhooks/register", post(register_webhook))
        .route("/api/webhooks/:id", delete(delete_webhook))
        .route("/api/webhooks/ingest/:token", post(ingest_webhook))
        // Plugins & Voice
        .route("/api/plugins", get(list_plugins))
        .route("/api/plugins/sdk/info", get(plugin_sdk_info))
        .route("/api/plugins/:id/:endpoint", post(run_plugin_action))
        .route("/api/voice/transcribe", post(voice_transcribe))
}

// --- Analytics ---
async fn analytics_overview(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    let sql = format!("{NOTE_SELECT} WHERE deleted_at IS NULL AND is_archived = 0");
    let mut stmt = conn.prepare(&sql)?;
    let notes: Vec<_> = stmt
        .query_map([], note_from_row)?
        .filter_map(|r| r.ok())
        .collect();

    let total_notes = notes.len();
    let total_words: usize = notes
        .iter()
        .map(|n| n.content.split_whitespace().count())
        .sum();
    let mut sources: HashMap<String, usize> = HashMap::new();
    for n in &notes {
        let st = n.source_type.clone().unwrap_or_else(|| "manual".into());
        *sources.entry(st).or_insert(0) += 1;
    }
    let source_breakdown: Vec<Value> = sources
        .into_iter()
        .map(|(k, v)| json!({ "source_type": k, "count": v }))
        .collect();

    Ok(Json(json!({
        "total_notes": total_notes,
        "total_words": total_words,
        "source_breakdown": source_breakdown
    })))
}

#[derive(Deserialize)]
struct DaysQuery {
    days: Option<i64>,
}

async fn analytics_notes_per_day(
    State(state): State<AppState>,
    Query(q): Query<DaysQuery>,
) -> Result<Json<Vec<Value>>, AppError> {
    let days = q.days.unwrap_or(30).clamp(1, 365);
    let conn = state.db.get()?;
    let mut counts: HashMap<String, i64> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT date(created_at) as d, COUNT(*) FROM notes WHERE deleted_at IS NULL GROUP BY d",
    )?;
    for (d, c) in stmt
        .query_map([], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, i64>(1)?))
        })?
        .filter_map(|r| r.ok())
    {
        if let Some(day) = d {
            counts.insert(day, c);
        }
    }

    let today = Local::now().date_naive();
    let mut out = Vec::new();
    for offset in (0..days).rev() {
        let d = (today - Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string();
        out.push(json!({ "date": d, "count": *counts.get(&d).unwrap_or(&0) }));
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
struct LimitQuery {
    limit: Option<usize>,
}

async fn analytics_top_tags(
    State(state): State<AppState>,
    Query(q): Query<LimitQuery>,
) -> Result<Json<Vec<Value>>, AppError> {
    let limit = q.limit.unwrap_or(15).clamp(1, 100);
    let conn = state.db.get()?;
    let mut stmt =
        conn.prepare("SELECT tags FROM notes WHERE deleted_at IS NULL AND is_archived = 0")?;
    let mut counts: HashMap<String, usize> = HashMap::new();
    for raw in stmt
        .query_map([], |r| r.get::<_, Option<String>>(0))?
        .filter_map(|r| r.ok())
    {
        for tag in parse_tags(raw) {
            *counts.entry(tag).or_insert(0) += 1;
        }
    }
    let mut pairs: Vec<(String, usize)> = counts.into_iter().collect();
    pairs.sort_by_key(|a| std::cmp::Reverse(a.1));
    pairs.truncate(limit);
    Ok(Json(
        pairs
            .into_iter()
            .map(|(tag, count)| json!({ "tag": tag, "count": count }))
            .collect(),
    ))
}

async fn analytics_source_breakdown(
    State(state): State<AppState>,
) -> Result<Json<Vec<Value>>, AppError> {
    let conn = state.db.get()?;
    let mut stmt = conn.prepare(
        "SELECT COALESCE(source_type, 'manual'), COUNT(*) FROM notes WHERE deleted_at IS NULL GROUP BY 1",
    )?;
    let rows: Vec<Value> = stmt
        .query_map([], |r| {
            Ok(json!({ "source_type": r.get::<_, String>(0)?, "count": r.get::<_, i64>(1)? }))
        })?
        .filter_map(|r| r.ok())
        .collect();
    Ok(Json(rows))
}

async fn analytics_word_count_trend(
    State(state): State<AppState>,
    Query(q): Query<DaysQuery>,
) -> Result<Json<Vec<Value>>, AppError> {
    let days = q.days.unwrap_or(30).clamp(1, 365);
    let conn = state.db.get()?;
    let mut stmt =
        conn.prepare("SELECT date(created_at), content FROM notes WHERE deleted_at IS NULL")?;
    let mut words_by_day: HashMap<String, usize> = HashMap::new();
    for (d, content) in stmt
        .query_map([], |r| {
            Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?))
        })?
        .filter_map(|r| r.ok())
    {
        if let Some(day) = d {
            *words_by_day.entry(day).or_insert(0) += content.split_whitespace().count();
        }
    }
    let today = Local::now().date_naive();
    let mut out = Vec::new();
    for offset in (0..days).rev() {
        let d = (today - Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string();
        out.push(json!({ "date": d, "words": *words_by_day.get(&d).unwrap_or(&0) }));
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
struct StaleQuery {
    idle_days: Option<i64>,
    limit: Option<i64>,
}

async fn analytics_stale_notes(
    State(state): State<AppState>,
    Query(q): Query<StaleQuery>,
) -> Result<Json<Vec<Value>>, AppError> {
    let idle = q.idle_days.unwrap_or(30).max(1);
    let limit = q.limit.unwrap_or(10).clamp(1, 100);
    let conn = state.db.get()?;
    let sql = format!(
        "{NOTE_SELECT} WHERE deleted_at IS NULL AND is_archived = 0
         AND datetime(updated_at) <= datetime('now', ?1)
         ORDER BY updated_at ASC LIMIT ?2"
    );
    let modifier = format!("-{idle} days");
    let mut stmt = conn.prepare(&sql)?;
    let rows: Vec<Value> = stmt
        .query_map(params![modifier, limit], note_from_row)?
        .filter_map(|r| r.ok())
        .map(|n| json!(n))
        .collect();
    Ok(Json(rows))
}

async fn analytics_graph_density(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    let total_notes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL AND is_archived = 0",
        [],
        |r| r.get(0),
    )?;
    let total_edges: i64 = conn.query_row("SELECT COUNT(*) FROM connections", [], |r| r.get(0))?;
    let density = if total_notes > 1 {
        (2.0 * total_edges as f64) / ((total_notes * (total_notes - 1)) as f64)
    } else {
        0.0
    };
    Ok(Json(json!({
        "total_notes": total_notes,
        "total_connections": total_edges,
        "graph_density": (density * 10000.0).round() / 10000.0
    })))
}

// --- Export & Interop ---
async fn export_all_zip(State(state): State<AppState>) -> Result<Response, AppError> {
    let conn = state.db.get()?;
    let sql = format!("{NOTE_SELECT} WHERE deleted_at IS NULL ORDER BY created_at DESC");
    let mut stmt = conn.prepare(&sql)?;
    let notes: Vec<_> = stmt
        .query_map([], note_from_row)?
        .filter_map(|r| r.ok())
        .collect();

    let mut buf = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buf);
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for note in notes {
            let safe_title: String = note
                .title
                .chars()
                .map(|c| {
                    if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            let filename = format!(
                "{}_{}.md",
                safe_title.trim(),
                &note.id[..8.min(note.id.len())]
            );
            let md = format!(
                "---\ntitle: \"{}\"\ntags: {:?}\n---\n\n{}\n",
                note.title.replace('"', "\\\""),
                note.tags,
                note.content
            );
            zip.start_file(filename, opts)
                .map_err(|e| AppError::internal(e.to_string()))?;
            zip.write_all(md.as_bytes())?;
        }
        zip.finish()
            .map_err(|e| AppError::internal(e.to_string()))?;
    }

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/zip")
        .header(
            header::CONTENT_DISPOSITION,
            "attachment; filename=\"second_brain_export.zip\"",
        )
        .body(buf.into_inner().into())
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn export_note_markdown(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let conn = state.db.get()?;
    let sql = format!("{NOTE_SELECT} WHERE id = ?1");
    let note = conn
        .query_row(&sql, params![id], note_from_row)
        .optional()?
        .ok_or_else(|| AppError::not_found("Note not found"))?;
    let md = format!("# {}\n\n{}\n", note.title, note.content);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/markdown; charset=utf-8")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}.md\"", note.id),
        )
        .body(md.into())
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn export_graph_json(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    let mut ns = conn.prepare("SELECT id, title FROM notes WHERE deleted_at IS NULL")?;
    let nodes: Vec<Value> = ns
        .query_map([], |r| {
            Ok(json!({ "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)? }))
        })?
        .filter_map(|r| r.ok())
        .collect();
    let mut es =
        conn.prepare("SELECT source_note_id, target_note_id, relationship_type FROM connections")?;
    let edges: Vec<Value> = es
        .query_map([], |r| {
            Ok(json!({
                "source": r.get::<_, String>(0)?,
                "target": r.get::<_, String>(1)?,
                "relationship": r.get::<_, Option<String>>(2)?
            }))
        })?
        .filter_map(|r| r.ok())
        .collect();
    Ok(Json(json!({ "nodes": nodes, "links": edges })))
}

async fn export_graph_svg(State(state): State<AppState>) -> Result<Response, AppError> {
    let conn = state.db.get()?;
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"600\" height=\"200\"><rect width=\"100%\" height=\"100%\" fill=\"#0f172a\"/><text x=\"24\" y=\"100\" fill=\"#e2e8f0\" font-family=\"sans-serif\" font-size=\"18\">Second Brain Knowledge Graph ({count} notes)</text></svg>"
    );
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "image/svg+xml")
        .body(svg.into())
        .map_err(|e| AppError::internal(e.to_string()))
}

async fn import_markdown_files(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<Value>, AppError> {
    let mut imported = 0usize;
    if let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(e.to_string()))?
    {
        let filename = field
            .file_name()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "Imported Note.md".into());
        let bytes = field
            .bytes()
            .await
            .map_err(|e| AppError::bad_request(e.to_string()))?;
        let content = String::from_utf8_lossy(&bytes).to_string();
        let title = filename
            .trim_end_matches(".md")
            .trim_end_matches(".txt")
            .to_string();
        let id = Uuid::new_v4().to_string();
        {
            let conn = state.db.get()?;
            conn.execute(
                "INSERT INTO notes (id, title, content, source_type, tags) VALUES (?1, ?2, ?3, 'import', '[\"imported\"]')",
                params![id, title, content],
            )?;
        }
        spawn_embed_note(state.clone(), id, title, content);
        imported += 1;
    }
    Ok(Json(json!({ "imported": imported })))
}

// --- Import URL & Ingest ---
#[derive(Deserialize)]
struct ImportUrlReq {
    url: String,
    tags: Option<Vec<String>>,
}

fn strip_html_tags(html: &str) -> (String, String) {
    let lower = html.to_lowercase();
    let title = if let (Some(s), Some(e)) = (lower.find("<title>"), lower.find("</title>")) {
        if e > s + 7 {
            html[s + 7..e].trim().to_string()
        } else {
            "Web Capture".into()
        }
    } else {
        "Web Capture".into()
    };

    let mut out = String::with_capacity(html.len() / 2);
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let clean: String = out.split_whitespace().collect::<Vec<_>>().join(" ");
    (title, clean)
}

async fn import_url(
    State(state): State<AppState>,
    Json(req): Json<ImportUrlReq>,
) -> Result<Json<Value>, AppError> {
    let (final_url, body) = crate::security::fetch_url_ssrf_safe(
        &req.url,
        crate::security::MAX_URL_IMPORT_BYTES,
        crate::security::MAX_URL_REDIRECTS,
    )
    .await
    .map_err(AppError::bad_request)?;

    let (title, text) = strip_html_tags(&body);
    let id = Uuid::new_v4().to_string();
    let tags_json = serde_json::to_string(&req.tags.unwrap_or_else(|| vec!["web".into()]))?;
    let source_url = final_url.to_string();
    let content = format!(
        "Source: {}\n\n{}",
        source_url,
        text.chars().take(12000).collect::<String>()
    );

    {
        let conn = state.db.get()?;
        conn.execute(
            "INSERT INTO notes (id, title, content, source, source_type, tags) VALUES (?1, ?2, ?3, ?4, 'url', ?5)",
            params![id, title, content, source_url, tags_json],
        )?;
    }
    spawn_embed_note(state, id.clone(), title.clone(), content.clone());
    Ok(Json(json!({ "id": id, "title": title, "source": source_url })))
}

async fn ingest_file(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<Value>, AppError> {
    if let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(e.to_string()))?
    {
        let raw_filename = field
            .file_name()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "upload.txt".into());
        let filename = crate::security::sanitize_attachment_filename(&raw_filename);
        let bytes = field
            .bytes()
            .await
            .map_err(|e| AppError::bad_request(e.to_string()))?;
        if bytes.len() > crate::security::MAX_UPLOAD_BYTES {
            return Err(AppError::bad_request("Uploaded file exceeds 25 MiB limit"));
        }

        let job_id = Uuid::new_v4().to_string();
        let note_id = Uuid::new_v4().to_string();
        let lower = filename.to_lowercase();

        let (title, content) = if lower.ends_with(".html") || lower.ends_with(".htm") {
            let raw = String::from_utf8_lossy(&bytes);
            strip_html_tags(&raw)
        } else {
            let raw = String::from_utf8_lossy(&bytes).to_string();
            (filename.clone(), raw)
        };

        {
            let conn = state.db.get()?;
            conn.execute(
                "INSERT INTO notes (id, title, content, source_type, tags) VALUES (?1, ?2, ?3, 'import', '[\"ingest\"]')",
                params![note_id, title, content],
            )?;
        }
        spawn_embed_note(state.clone(), note_id.clone(), title, content);

        let job = IngestJob {
            id: job_id.clone(),
            job_type: "ingest-file".into(),
            status: "completed".into(),
            progress: 100,
            note_id: Some(note_id.clone()),
            error: None,
        };
        state.jobs.write().await.insert(job_id.clone(), job.clone());
        return Ok(Json(
            json!({ "job_id": job_id, "id": job_id, "note_id": note_id, "status": "completed" }),
        ));
    }
    Err(AppError::bad_request("No file provided"))
}

async fn get_ingest_job(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let jobs = state.jobs.read().await;
    let job = jobs
        .get(&id)
        .ok_or_else(|| AppError::not_found("Job not found"))?;
    Ok(Json(json!(job)))
}

async fn delete_ingest_job(State(state): State<AppState>, Path(id): Path<String>) -> Json<Value> {
    state.jobs.write().await.remove(&id);
    Json(json!({ "status": "deleted" }))
}

// --- Digital Garden ---
async fn list_garden(State(state): State<AppState>) -> Result<Json<Vec<Value>>, AppError> {
    let conn = state.db.get()?;
    let sql = format!(
        "{NOTE_SELECT} WHERE deleted_at IS NULL AND is_public = 1 ORDER BY updated_at DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let notes: Vec<Value> = stmt
        .query_map([], note_from_row)?
        .filter_map(|r| r.ok())
        .map(|n| {
            json!({
                "id": n.id,
                "slug": n.id,
                "title": n.title,
                "content": n.content,
                "tags": n.tags,
                "updated_at": n.updated_at
            })
        })
        .collect();
    Ok(Json(notes))
}

async fn get_garden_note(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    let sql = format!("{NOTE_SELECT} WHERE id = ?1 AND is_public = 1 AND deleted_at IS NULL");
    let note = conn
        .query_row(&sql, params![slug], note_from_row)
        .optional()?
        .ok_or_else(|| AppError::not_found("Garden note not found"))?;
    Ok(Json(json!(note)))
}

async fn publish_garden_note(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    conn.execute("UPDATE notes SET is_public = 1 WHERE id = ?1", params![id])?;
    Ok(Json(json!({ "status": "published", "id": id })))
}

async fn unpublish_garden_note(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    conn.execute("UPDATE notes SET is_public = 0 WHERE id = ?1", params![id])?;
    Ok(Json(json!({ "status": "unpublished", "id": id })))
}

async fn garden_rss(State(state): State<AppState>) -> Result<Response, AppError> {
    let conn = state.db.get()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, content FROM notes WHERE is_public = 1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 20",
    )?;
    let mut items = String::new();
    for (id, title, content) in stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .filter_map(|r| r.ok())
    {
        let desc: String = content.chars().take(200).collect();
        let safe_title = crate::security::escape_xml(&title);
        let safe_id = crate::security::escape_xml(&id);
        let safe_desc = crate::security::escape_xml(&desc);
        items.push_str(&format!(
            "<item><title>{safe_title}</title><guid>{safe_id}</guid><description>{safe_desc}</description></item>"
        ));
    }
    let rss = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><rss version=\"2.0\"><channel><title>Second Brain Garden</title>{items}</channel></rss>"
    );
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/rss+xml; charset=utf-8")
        .body(rss.into())
        .map_err(|e| AppError::internal(e.to_string()))
}

// --- Webhooks ---
fn webhooks_path(state: &AppState) -> std::path::PathBuf {
    state.config.data_dir.join("webhooks.json")
}

fn load_webhooks(state: &AppState) -> Vec<Value> {
    std::fs::read_to_string(webhooks_path(state))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_webhooks(state: &AppState, hooks: &[Value]) -> Result<(), AppError> {
    let raw = serde_json::to_string_pretty(hooks)?;
    crate::security::write_secret_file(&webhooks_path(state), raw.as_bytes())?;
    Ok(())
}

fn redact_webhook(entry: &Value) -> Value {
    let has_secret = entry["secret"]
        .as_str()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    json!({
        "id": entry["id"],
        "name": entry["name"],
        "source_label": entry["source_label"],
        "has_secret": has_secret,
        "created_at": entry["created_at"]
    })
}

async fn list_webhooks(State(state): State<AppState>) -> Json<Vec<Value>> {
    let hooks = {
        let _guard = state.webhooks_lock.lock().await;
        load_webhooks(&state)
    };
    Json(hooks.iter().map(redact_webhook).collect())
}

#[derive(Deserialize)]
struct RegisterWebhookReq {
    name: String,
    source_label: Option<String>,
    secret: Option<String>,
}

async fn register_webhook(
    State(state): State<AppState>,
    Json(req): Json<RegisterWebhookReq>,
) -> Result<Json<Value>, AppError> {
    let _guard = state.webhooks_lock.lock().await;
    let mut hooks = load_webhooks(&state);
    let id = Uuid::new_v4().to_string();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let token_hash = crate::security::sha256_hex(token.as_bytes());
    let secret = req
        .secret
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let has_secret = secret.is_some();
    let source_label = req.source_label.unwrap_or_else(|| "webhook".into());
    let created_at = Local::now().to_rfc3339();

    let stored = json!({
        "id": id,
        "name": req.name,
        "source_label": source_label,
        "token_hash": token_hash,
        "secret": secret,
        "created_at": created_at
    });
    hooks.push(stored);
    save_webhooks(&state, &hooks)?;

    // Return the raw token only once at creation time; never return the secret.
    Ok(Json(json!({
        "id": id,
        "name": req.name,
        "source_label": source_label,
        "token": token,
        "ingest_url": format!("/api/webhooks/ingest/{token}"),
        "has_secret": has_secret,
        "created_at": created_at
    })))
}

async fn delete_webhook(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let _guard = state.webhooks_lock.lock().await;
    let mut hooks = load_webhooks(&state);
    hooks.retain(|h| h["id"].as_str() != Some(id.as_str()));
    save_webhooks(&state, &hooks)?;
    Ok(Json(json!({ "status": "deleted" })))
}

async fn ingest_webhook(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    raw_body: Bytes,
) -> Result<Json<Value>, AppError> {
    let hooks = {
        let _guard = state.webhooks_lock.lock().await;
        load_webhooks(&state)
    };
    let provided_hash = crate::security::sha256_hex(token.as_bytes());

    let mut matched: Option<Value> = None;
    for hook in &hooks {
        if let Some(expected_hash) = hook["token_hash"].as_str() {
            if crate::security::constant_time_eq(
                provided_hash.as_bytes(),
                expected_hash.as_bytes(),
            ) {
                matched = Some(hook.clone());
            }
        }
    }

    let hook = matched.ok_or_else(|| AppError::unauthorized("Invalid webhook token"))?;

    if let Some(secret) = hook["secret"].as_str().filter(|s| !s.trim().is_empty()) {
        let sig_header = headers
            .get("x-webhook-signature")
            .or_else(|| headers.get("x-hub-signature-256"))
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| AppError::unauthorized("Missing webhook signature"))?;

        if !crate::security::hmac_sha256_verify_hex(secret.as_bytes(), &raw_body, sig_header) {
            return Err(AppError::unauthorized("Invalid webhook signature"));
        }
    }

    let payload: Value = serde_json::from_slice(&raw_body)?;
    let title = payload["title"]
        .as_str()
        .unwrap_or("Webhook Note")
        .to_string();
    let body = payload["body"]
        .as_str()
        .or_else(|| payload["content"].as_str())
        .unwrap_or("")
        .to_string();
    let hook_id = hook["id"].as_str().unwrap_or("unknown").to_string();
    let note_id = Uuid::new_v4().to_string();
    let conn = state.db.get()?;
    conn.execute(
        "INSERT INTO notes (id, title, content, source_type, tags) VALUES (?1, ?2, ?3, 'webhook', '[\"webhook\"]')",
        params![note_id, title, body],
    )?;
    conn.execute(
        "INSERT INTO webhook_calls (hook_id, note_id, payload_size) VALUES (?1, ?2, ?3)",
        params![hook_id, note_id, body.len() as i64],
    )?;
    Ok(Json(json!({ "status": "ingested", "note_id": note_id })))
}

// --- Plugins & Voice ---
async fn list_plugins() -> Json<Vec<Value>> {
    Json(vec![])
}

async fn plugin_sdk_info() -> Json<Value> {
    Json(json!({ "sdk_version": "1.0.0", "runtime": "rust-native" }))
}

async fn run_plugin_action(Path((id, endpoint)): Path<(String, String)>) -> Json<Value> {
    Json(json!({ "plugin": id, "endpoint": endpoint, "status": "ok" }))
}

async fn voice_transcribe() -> Result<Json<Value>, AppError> {
    Err(AppError::unprocessable(
        "Local Whisper audio transcription is disabled in lightweight Rust mode; paste text or configure a speech endpoint.",
    ))
}
