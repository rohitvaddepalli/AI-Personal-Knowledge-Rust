use second_brain_core::{config::AppConfig, serve, state::AppState};
use std::net::SocketAddr;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let config = AppConfig::from_env();
    let addr: SocketAddr = format!("{}:{}", config.api_host, config.api_port)
        .parse()
        .expect("valid host:port");

    if !addr.ip().is_loopback() && config.api_key.is_none() {
        tracing::error!(
            "Refusing to bind non-loopback address {addr} without SECOND_BRAIN_API_KEY configured."
        );
        std::process::exit(1);
    }

    let state = AppState::new(config).expect("failed to initialize Second Brain state");
    if let Err(err) = serve(state, addr).await {
        tracing::error!("Server error: {err}");
        std::process::exit(1);
    }
}
