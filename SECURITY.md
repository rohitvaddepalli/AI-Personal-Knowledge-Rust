# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.x     | :white_check_mark: |
| < 1.0   | :x:                |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

To report a security issue, please email the maintainers or use GitHub's private vulnerability reporting:

1. Go to the **Security** tab of this repository
2. Click **"Report a vulnerability"**
3. Fill in the form with as much detail as possible

We will acknowledge receipt within **48 hours** and provide a detailed response within **7 days**, including a plan to address the issue.

## Security Design Principles

Second Brain is designed with **privacy-first, local-first** principles:

### Network Isolation
- All AI inference runs locally via [Ollama](https://ollama.com/) — **no data leaves your machine** unless you explicitly enable cloud providers
- ChromaDB, PostgreSQL, and Redis are **never exposed** outside the Docker network
- Ollama is bound to the internal Docker network only

### Authentication
- **Desktop mode (Tauri)**: Generates a random 256-bit per-launch session token and requires it via `X-API-Key` or `Authorization: Bearer` on protected routes.
- **Standalone localhost mode** (default): Binds to `127.0.0.1` only. Set `SECOND_BRAIN_API_KEY` to enforce API key / Bearer authentication on protected routes.
- **CORS**: Restricted to explicit localhost and Tauri origins (configurable via `SECOND_BRAIN_ALLOWED_ORIGINS`; wildcard `*` is ignored).
- **Secret Handling**: Provider `api_key` values are redacted from `GET /api/system/settings` and `GET /api/system/status` responses (returning `has_api_key` only), and `runtime_settings.json` is written with `0600` permissions on Unix.
- Multi-user JWT/cookie auth with CSRF protection is **not yet implemented** in the Rust backend.

### Input Sanitisation
- Untrusted note/context content passed to LLM prompts is sanitized and wrapped in `<untrusted_note>` / `<untrusted_context>` delimiters with explicit system role separation where supported.
- Markdown preview skips raw HTML by default (`skipHtml = true`).
- **Known gaps (in progress)**: SSRF IP/DNS validation on `/api/import/url`, webhook token/HMAC verification, strict upload MIME/size enforcement, and XML escaping in `/api/garden/rss` are not yet implemented in the Rust backend.

### HTTP Security Headers
- `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`

### Rate Limiting
- AI endpoints: 30 requests/minute per IP (`SECOND_BRAIN_RATE_LIMIT_AI_PER_MINUTE`)
- Ingestion endpoints: 20 requests/minute per IP (`SECOND_BRAIN_RATE_LIMIT_INGEST_PER_MINUTE`)

## Configuration Checklist for Production Deployment

Before exposing Second Brain to a network:

- [ ] Set a strong `SECOND_BRAIN_AUTH_SECRET_KEY` (`openssl rand -hex 32`)
- [ ] Set `SECOND_BRAIN_AUTH_MODE=multi_user` and create user accounts
- [ ] Set `SECOND_BRAIN_AUTH_COOKIE_SECURE=true` (requires HTTPS)
- [ ] Place behind a reverse proxy (Nginx/Caddy) with HTTPS
- [ ] Set `SECOND_BRAIN_ALLOW_REMOTE_CLIENTS=true` only after the above
- [ ] Change default PostgreSQL password in `docker-compose.yml`
- [ ] Optionally set `SECOND_BRAIN_API_KEY` for an additional auth layer
- [ ] Do **not** expose ports 5432 (Postgres), 6379 (Redis), 8001 (ChromaDB), 11434 (Ollama) to the internet

