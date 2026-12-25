pub mod ask_chat;
pub mod io;
pub mod notes;
pub mod productivity;
pub mod search_graph;
pub mod system;

use crate::state::AppState;
use axum::Router;

pub fn api_router(state: AppState) -> Router {
    Router::new()
        .merge(system::router())
        .merge(notes::router())
        .merge(search_graph::router())
        .merge(ask_chat::router())
        .merge(productivity::router())
        .merge(io::router())
        .with_state(state)
}
