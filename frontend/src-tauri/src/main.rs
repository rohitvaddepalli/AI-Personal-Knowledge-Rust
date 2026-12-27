#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs,
    net::{SocketAddr, TcpListener},
};

use second_brain_core::{config::AppConfig, serve_listener, state::AppState};
use serde::Serialize;
use tauri::{
    menu::{Menu, PredefinedMenuItem, Submenu},
    AppHandle, Manager, Runtime, State,
};
use uuid::Uuid;

const API_HOST: &str = "127.0.0.1";

struct DesktopAuthToken(String);
struct DesktopApiPort(u16);

#[derive(Serialize)]
#[allow(non_snake_case)]
struct DesktopRuntime {
    apiBaseUrl: String,
    appDataDir: String,
    apiToken: String,
}

#[tauri::command]
fn get_desktop_runtime(
    app: AppHandle,
    token: State<'_, DesktopAuthToken>,
    port: State<'_, DesktopApiPort>,
) -> Result<DesktopRuntime, String> {
    let app_data_dir = ensure_app_data_dir(&app).map_err(|err| err.to_string())?;

    Ok(DesktopRuntime {
        apiBaseUrl: format!("http://{API_HOST}:{}", port.0),
        appDataDir: app_data_dir.to_string_lossy().to_string(),
        apiToken: token.0.clone(),
    })
}

fn ensure_app_data_dir<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<std::path::PathBuf> {
    let app_data_dir = app.path().app_data_dir()?;
    fs::create_dir_all(&app_data_dir)?;
    Ok(app_data_dir)
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &PredefinedMenuItem::close_window(app, Some("Close"))?,
            &PredefinedMenuItem::quit(app, Some("Quit"))?,
        ],
    )?;

    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("Undo"))?,
            &PredefinedMenuItem::redo(app, Some("Redo"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("Cut"))?,
            &PredefinedMenuItem::copy(app, Some("Copy"))?,
            &PredefinedMenuItem::paste(app, Some("Paste"))?,
            &PredefinedMenuItem::select_all(app, Some("Select All"))?,
        ],
    )?;

    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &PredefinedMenuItem::fullscreen(app, Some("Toggle Fullscreen"))?,
            &PredefinedMenuItem::minimize(app, Some("Minimize"))?,
        ],
    )?;

    Menu::with_items(app, &[&file_menu, &edit_menu, &view_menu])
}

fn start_embedded_backend<R: Runtime>(
    app: &AppHandle<R>,
    api_token: String,
) -> Result<u16, Box<dyn std::error::Error>> {
    let app_data_dir = ensure_app_data_dir(app)?;
    let ollama_url = std::env::var("SECOND_BRAIN_OLLAMA_BASE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:11434".to_string());

    // Bind an ephemeral loopback port to avoid hardcoded-port squatting/hijacking.
    let std_listener = TcpListener::bind(format!("{API_HOST}:0").parse::<SocketAddr>()?)?;
    let bound_port = std_listener.local_addr()?.port();
    std_listener.set_nonblocking(true)?;

    let config = AppConfig::with_data_dir_and_key(
        app_data_dir,
        API_HOST.to_string(),
        bound_port,
        ollama_url,
        Some(api_token),
    );
    let state = AppState::new_with_mode(config, false)
        .map_err(|e| std::io::Error::other(e.to_string()))?;

    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(std_listener) {
            Ok(listener) => {
                if let Err(err) = serve_listener(state, listener).await {
                    eprintln!("Embedded Rust backend error: {err}");
                }
            }
            Err(err) => {
                eprintln!("Embedded Rust backend listener error: {err}");
            }
        }
    });

    Ok(bound_port)
}

fn generate_session_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

fn main() {
    let session_token = generate_session_token();
    let backend_token = session_token.clone();

    tauri::Builder::default()
        .manage(DesktopAuthToken(session_token))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![get_desktop_runtime])
        .setup(move |app| {
            let menu = build_menu(&app.handle())?;
            app.set_menu(menu)?;
            let bound_port = start_embedded_backend(&app.handle(), backend_token.clone())
                .map_err(|e| tauri::Error::AssetNotFound(e.to_string()))?;
            app.manage(DesktopApiPort(bound_port));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {});
}
