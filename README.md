# Second Brain AI

A lightweight, local-first **AI-Powered Personal Knowledge Management** desktop application for **Windows**, built with **Rust**, **Tauri v2**, **SQLite (FTS5 + vector similarity)**, and **React 18**.

## Architecture

- **Desktop Shell (`frontend/src-tauri/`)**: Tauri v2 native Windows shell embedding the Rust backend directly in-process (no external Python runtime or sidecar process).
- **Core Backend (`rust-backend/`)**: Pure-Rust `second_brain_core` library and `second-brain-server` binary built on Axum, Tokio, and bundled SQLite (`rusqlite` with FTS5 full-text search and `f32` cosine vector similarity).
- **Frontend (`frontend/`)**: React 18, TypeScript, Vite, Tailwind CSS, TipTap editor, and 2D force-directed knowledge graph.
- **Local AI**: Connects to [Ollama](https://ollama.com/) (e.g., `qwen3.5:2b`, `qwen3-embedding:0.6b`) or optional cloud providers (OpenAI, Anthropic) with graceful offline fallbacks.

### Resource Profile (WSL Release Benchmark)
- **Server binary size**: ~4.8 MB
- **Cold boot (with SQLite + FTS5 init)**: ~456 ms
- **Process memory**: ~18 MB

## Project Structure

```text
.
├── rust-backend/          # Rust Axum + SQLite + FTS5 + vector search crate
│   ├── src/
│   │   ├── routes/        # REST & SSE API handlers
│   │   ├── config.rs      # AppConfig & persisted RuntimeSettings
│   │   ├── db.rs          # SQLite schema, FTS5 triggers, vector similarity
│   │   ├── llm.rs         # Ollama & cloud LLM/embedding client
│   │   ├── state.rs       # Shared AppState & sysinfo metrics
│   │   └── lib.rs         # Router & server entrypoint
│   └── tests/             # Integration tests
├── frontend/              # React + TypeScript + Vite UI
│   ├── src/               # Components, pages, contexts, API client
│   └── src-tauri/         # Windows Tauri v2 desktop wrapper
└── clipper-extension/     # Browser web clipper extension
```

## Prerequisites

- [Rust](https://rustup.rs/) (stable toolchain)
- [Node.js 20+](https://nodejs.org/)
- [Microsoft Edge WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (included on Windows 10/11)
- [Ollama](https://ollama.com/) (optional, for local AI chat & embeddings)

## Development & Testing

### Run Rust Backend Tests (WSL or Linux/Windows)

```bash
cd rust-backend
cargo test
cargo clippy --all-targets -- -D warnings
```

### Run Standalone Rust Server

```bash
cd rust-backend
cargo run --release --bin second-brain-server
# Listens on http://127.0.0.1:8000 by default
```

### Run Frontend Dev & Tests

```bash
cd frontend
npm install
npm run test:run
npm run build
```

### Build Windows Desktop Installer (`.msi` / `.exe`)

```bash
cd frontend
npm run tauri:build
```

## Configuration

Environment variables (optional):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `SECOND_BRAIN_API_HOST` | `127.0.0.1` | Standalone server bind host |
| `SECOND_BRAIN_API_PORT` | `8000` | Standalone server port (Tauri uses `31415`) |
| `SECOND_BRAIN_APP_DATA_DIR` | `./data` | SQLite database and attachments directory |
| `SECOND_BRAIN_OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Local Ollama endpoint |

## License

MIT — see [LICENSE](LICENSE).
