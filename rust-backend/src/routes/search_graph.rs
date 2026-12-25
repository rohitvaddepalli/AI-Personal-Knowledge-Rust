use crate::{
    db::search_similar_notes,
    error::AppError,
    llm::generate_embedding,
    routes::notes::{note_from_row, parse_tags, NOTE_SELECT},
    state::AppState,
};
use axum::{
    extract::{Path, Query, State},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/search", post(search_post).get(search_get))
        .route("/api/graph", get(get_graph))
        .route("/api/connections/note/:id", get(get_note_connections))
        .route("/api/connections", post(create_connection))
}

#[derive(Deserialize)]
pub struct SearchReq {
    pub query: String,
    pub limit: Option<usize>,
    pub threshold: Option<f64>,
    pub tags: Option<Vec<String>>,
    pub source_types: Option<Vec<String>>,
    pub require_summary: Option<bool>,
    pub rerank_bias: Option<f64>,
}

pub struct SearchParams<'a> {
    pub query: &'a str,
    pub limit: usize,
    pub threshold: f64,
    pub tags: Option<&'a [String]>,
    pub source_types: Option<&'a [String]>,
    pub require_summary: bool,
    pub rerank_bias: f64,
}

pub async fn run_hybrid_search(
    state: &AppState,
    params: SearchParams<'_>,
) -> Result<Vec<Value>, AppError> {
    let SearchParams {
        query,
        limit,
        threshold,
        tags,
        source_types,
        require_summary,
        rerank_bias,
    } = params;
    let runtime = state.runtime.read().await.clone();
    let query_vec = generate_embedding(&state.http, &runtime, query).await;

    let conn = state.db.get()?;
    let semantic_rankings: HashMap<String, usize> = if let Some(vec) = query_vec {
        search_similar_notes(&conn, &vec, (limit * 4).max(20))?
            .into_iter()
            .enumerate()
            .map(|(idx, (id, _))| (id, idx + 1))
            .collect()
    } else {
        HashMap::new()
    };

    let keyword_rankings = keyword_search(&conn, query, (limit * 4).max(20));
    let meta_rankings = metadata_search(&conn, query, (limit * 3).max(12));

    let k = 60.0f64;
    let semantic_weight = (1.0 - rerank_bias).clamp(0.1, 0.9);
    let keyword_weight = rerank_bias.clamp(0.1, 0.9);

    let mut all_ids: HashSet<String> = HashSet::new();
    all_ids.extend(semantic_rankings.keys().cloned());
    all_ids.extend(keyword_rankings.keys().cloned());
    all_ids.extend(meta_rankings.keys().cloned());

    let mut scored: Vec<(String, f64)> = all_ids
        .into_iter()
        .map(|id| {
            let s_rank = *semantic_rankings.get(&id).unwrap_or(&10_000) as f64;
            let k_rank = *keyword_rankings.get(&id).unwrap_or(&10_000) as f64;
            let m_rank = *meta_rankings.get(&id).unwrap_or(&10_000) as f64;
            let score = semantic_weight * (1.0 / (k + s_rank))
                + keyword_weight * (1.0 / (k + k_rank))
                + 0.15 * (1.0 / (k + m_rank));
            (id, score)
        })
        .filter(|(_, s)| *s >= threshold)
        .collect();

    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    let sql = format!("{NOTE_SELECT} WHERE id = ?1 AND is_archived = 0 AND deleted_at IS NULL");
    let mut results = Vec::new();
    for (id, score) in scored {
        if let Ok(note) = conn.query_row(&sql, params![id], note_from_row) {
            if let Some(st) = source_types {
                if !st.is_empty()
                    && !note
                        .source_type
                        .as_deref()
                        .map(|t| st.iter().any(|s| s == t))
                        .unwrap_or(false)
                {
                    continue;
                }
            }
            if let Some(req_tags) = tags {
                if !req_tags
                    .iter()
                    .all(|rt| note.tags.iter().any(|nt| nt == rt))
                {
                    continue;
                }
            }
            let has_summary =
                note.content.contains("### AI Summary") || note.content.contains("### AI Insight");
            if require_summary && !has_summary {
                continue;
            }
            results.push(json!({
                "id": note.id,
                "title": note.title,
                "content": note.content,
                "score": (score * 1_000_000.0).round() / 1_000_000.0,
                "source_type": note.source_type,
                "tags": note.tags,
                "has_summary": has_summary
            }));
            if results.len() >= limit {
                break;
            }
        }
    }

    Ok(results)
}

fn keyword_search(conn: &Connection, query: &str, limit: usize) -> HashMap<String, usize> {
    let mut map = HashMap::new();
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return map;
    }
    // Escape FTS5 special operators by quoting each whitespace token
    let fts_query: String = trimmed
        .split_whitespace()
        .map(|w| format!("\"{}\"*", w.replace('"', "")))
        .collect::<Vec<_>>()
        .join(" ");

    if let Ok(mut stmt) = conn.prepare("SELECT id FROM notes_fts WHERE notes_fts MATCH ?1 LIMIT ?2")
    {
        if let Ok(rows) =
            stmt.query_map(params![fts_query, limit as i64], |r| r.get::<_, String>(0))
        {
            for (rank, id) in rows.filter_map(|r| r.ok()).enumerate() {
                map.insert(id, rank + 1);
            }
        }
    }
    map
}

fn metadata_search(conn: &Connection, query: &str, limit: usize) -> HashMap<String, usize> {
    let mut map = HashMap::new();
    let pattern = format!("%{}%", query.trim());
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id FROM notes
         WHERE is_archived = 0 AND deleted_at IS NULL
           AND (title LIKE ?1 OR source LIKE ?1 OR tags LIKE ?1)
         LIMIT ?2",
    ) {
        if let Ok(rows) = stmt.query_map(params![pattern, limit as i64], |r| r.get::<_, String>(0))
        {
            for (rank, id) in rows.filter_map(|r| r.ok()).enumerate() {
                map.insert(id, rank + 1);
            }
        }
    }
    map
}

async fn search_post(
    State(state): State<AppState>,
    Json(req): Json<SearchReq>,
) -> Result<Json<Vec<Value>>, AppError> {
    let res = run_hybrid_search(
        &state,
        SearchParams {
            query: &req.query,
            limit: req.limit.unwrap_or(10).clamp(1, 100),
            threshold: req.threshold.unwrap_or(0.0),
            tags: req.tags.as_deref(),
            source_types: req.source_types.as_deref(),
            require_summary: req.require_summary.unwrap_or(false),
            rerank_bias: req.rerank_bias.unwrap_or(0.5),
        },
    )
    .await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct SearchGetQuery {
    pub q: Option<String>,
    pub query: Option<String>,
    pub limit: Option<usize>,
}

async fn search_get(
    State(state): State<AppState>,
    Query(q): Query<SearchGetQuery>,
) -> Result<Json<Vec<Value>>, AppError> {
    let text = q.q.or(q.query).unwrap_or_default();
    let res = run_hybrid_search(
        &state,
        SearchParams {
            query: &text,
            limit: q.limit.unwrap_or(10).clamp(1, 100),
            threshold: 0.0,
            tags: None,
            source_types: None,
            require_summary: false,
            rerank_bias: 0.5,
        },
    )
    .await?;
    Ok(Json(res))
}

async fn get_graph(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    let mut note_stmt = conn.prepare(
        "SELECT id, title, tags FROM notes WHERE is_archived = 0 AND deleted_at IS NULL",
    )?;
    let notes: Vec<(String, String, Vec<String>)> = note_stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                parse_tags(r.get(2)?),
            ))
        })?
        .filter_map(|r| r.ok())
        .collect();

    let note_ids: HashSet<&str> = notes.iter().map(|(id, _, _)| id.as_str()).collect();
    let mut deg: HashMap<String, usize> = HashMap::new();
    let mut links = Vec::new();

    let mut conn_stmt =
        conn.prepare("SELECT source_note_id, target_note_id, relationship_type FROM connections")?;
    let edges: Vec<(String, String, String)> = conn_stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?
                    .unwrap_or_else(|| "related".into()),
            ))
        })?
        .filter_map(|r| r.ok())
        .collect();

    for (u, v, rel) in edges {
        if note_ids.contains(u.as_str()) && note_ids.contains(v.as_str()) {
            *deg.entry(u.clone()).or_insert(0) += 1;
            *deg.entry(v.clone()).or_insert(0) += 1;
            links.push(json!({ "source": u, "target": v, "relationship": rel }));
        }
    }

    let nodes: Vec<Value> = notes
        .into_iter()
        .enumerate()
        .map(|(idx, (id, title, tags))| {
            let d = *deg.get(&id).unwrap_or(&0);
            json!({
                "id": id,
                "name": title,
                "val": d + 1,
                "group": idx % 6,
                "tags": tags
            })
        })
        .collect();

    Ok(Json(json!({ "nodes": nodes, "links": links })))
}

async fn get_note_connections(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Value>>, AppError> {
    let conn = state.db.get()?;
    let mut stmt = conn.prepare(
        "SELECT c.id, c.source_note_id, c.target_note_id, c.relationship_type, c.strength, c.ai_explanation,
                n.title
         FROM connections c
         JOIN notes n ON n.id = CASE WHEN c.source_note_id = ?1 THEN c.target_note_id ELSE c.source_note_id END
         WHERE (c.source_note_id = ?1 OR c.target_note_id = ?1) AND n.deleted_at IS NULL",
    )?;
    let rows: Vec<Value> = stmt
        .query_map(params![id], |r| {
            let src: String = r.get(1)?;
            let tgt: String = r.get(2)?;
            let target_id = if src == id { tgt.clone() } else { src.clone() };
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "source_note_id": src,
                "target_note_id": tgt,
                "connected_note_id": target_id,
                "target_title": r.get::<_, String>(6)?,
                "relationship_type": r.get::<_, Option<String>>(3)?,
                "strength": r.get::<_, f64>(4)?,
                "ai_explanation": r.get::<_, Option<String>>(5)?
            }))
        })?
        .filter_map(|r| r.ok())
        .collect();
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct CreateConnReq {
    pub source_note_id: String,
    pub target_note_id: String,
    pub relationship_type: Option<String>,
    pub strength: Option<f64>,
    pub ai_explanation: Option<String>,
}

async fn create_connection(
    State(state): State<AppState>,
    Json(req): Json<CreateConnReq>,
) -> Result<Json<Value>, AppError> {
    let conn = state.db.get()?;
    conn.execute(
        "INSERT INTO connections (source_note_id, target_note_id, relationship_type, strength, ai_explanation)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            req.source_note_id,
            req.target_note_id,
            req.relationship_type.unwrap_or_else(|| "related".into()),
            req.strength.unwrap_or(0.8),
            req.ai_explanation
        ],
    )?;
    Ok(Json(json!({ "status": "created" })))
}
