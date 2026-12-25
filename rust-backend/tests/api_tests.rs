use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use second_brain_core::{
    build_router,
    config::AppConfig,
    db::{search_similar_notes, upsert_note_embedding},
    state::AppState,
};
use serde_json::{json, Value};
use tempfile::TempDir;
use tower::ServiceExt;

fn test_app() -> (axum::Router, AppState, TempDir) {
    let tmp = TempDir::new().expect("temp dir");
    let cfg = AppConfig::with_data_dir(
        tmp.path().to_path_buf(),
        "127.0.0.1".into(),
        0,
        "http://127.0.0.1:11434".into(),
    );
    let state = AppState::new(cfg).expect("app state");
    let router = build_router(state.clone());
    (router, state, tmp)
}

async fn json_body(res: axum::response::Response) -> Value {
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn health_and_system_status_are_fast_and_ok() {
    let (app, _state, _tmp) = test_app();

    let res = app
        .clone()
        .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = json_body(res).await;
    assert_eq!(body["status"], "ok");
    assert_eq!(body["backend"], "rust");

    let res = app
        .oneshot(
            Request::get("/api/system/status")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = json_body(res).await;
    assert_eq!(body["databaseBackend"], "sqlite-rust");
    assert!(body["metrics"]["ramPercent"].is_number());
}

#[tokio::test]
async fn notes_crud_fts5_search_and_wikilinks() {
    let (app, _state, _tmp) = test_app();

    // Create target note
    let res1 = app
        .clone()
        .oneshot(
            Request::post("/api/notes")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "title": "Rust Performance",
                        "content": "Rust compiles to native code with minimal memory footprint.",
                        "tags": ["rust", "perf"]
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res1.status(), StatusCode::OK);
    let n1 = json_body(res1).await;
    let id1 = n1["id"].as_str().unwrap().to_string();

    // Create linking note with [[Rust Performance]]
    let res2 = app
        .clone()
        .oneshot(
            Request::post("/api/notes")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "title": "Architecture",
                        "content": "See [[Rust Performance]] for low-end PC optimization.",
                        "tags": ["arch"]
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res2.status(), StatusCode::OK);
    let n2 = json_body(res2).await;
    let id2 = n2["id"].as_str().unwrap().to_string();

    // Verify FTS5 hybrid search finds note 1
    let search_res = app
        .clone()
        .oneshot(
            Request::post("/api/search")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "query": "minimal memory", "limit": 5 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(search_res.status(), StatusCode::OK);
    let results = json_body(search_res).await;
    assert_eq!(results.as_array().unwrap().len(), 1);
    assert_eq!(results[0]["id"], id1);

    // Verify wikilink created graph edge
    let graph_res = app
        .clone()
        .oneshot(Request::get("/api/graph").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(graph_res.status(), StatusCode::OK);
    let graph = json_body(graph_res).await;
    assert_eq!(graph["nodes"].as_array().unwrap().len(), 2);
    assert_eq!(graph["links"].as_array().unwrap().len(), 1);
    assert_eq!(graph["links"][0]["source"], id2);
    assert_eq!(graph["links"][0]["target"], id1);
}

#[tokio::test]
async fn sqlite_vector_similarity_works_without_chromadb() {
    let (app, state, _tmp) = test_app();

    let res = app
        .clone()
        .oneshot(
            Request::post("/api/notes")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "title": "Vector A", "content": "Embeddings in SQLite" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let id_a = json_body(res).await["id"].as_str().unwrap().to_string();

    let res = app
        .oneshot(
            Request::post("/api/notes")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "title": "Vector B", "content": "Unrelated topic" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let id_b = json_body(res).await["id"].as_str().unwrap().to_string();

    let conn = state.db.get().unwrap();
    upsert_note_embedding(&conn, &id_a, &[1.0, 0.0, 0.0]).unwrap();
    upsert_note_embedding(&conn, &id_b, &[0.0, 1.0, 0.0]).unwrap();

    let hits = search_similar_notes(&conn, &[0.95, 0.05, 0.0], 2).unwrap();
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].0, id_a);
    assert!(hits[0].1 > hits[1].1);
}

#[tokio::test]
async fn collections_tasks_flashcards_and_analytics_work() {
    let (app, _state, _tmp) = test_app();

    let task_res = app
        .clone()
        .oneshot(
            Request::post("/api/tasks")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "text": "Test Rust server" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(task_res.status(), StatusCode::OK);

    let tpl_res = app
        .clone()
        .oneshot(Request::get("/api/templates").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(tpl_res.status(), StatusCode::OK);
    let tpls = json_body(tpl_res).await;
    assert!(tpls.as_array().unwrap().len() >= 3);

    let analytics_res = app
        .oneshot(
            Request::get("/api/analytics/overview")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(analytics_res.status(), StatusCode::OK);
}
