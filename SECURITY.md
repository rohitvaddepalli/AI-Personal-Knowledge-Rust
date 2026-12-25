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
- **Single-user localhost mode** (default): No auth required; API binds to `127.0.0.1` only
- **Multi-user mode** (opt-in): JWT access tokens (15 min) + refresh tokens (7 days) in `httpOnly` cookies
- CSRF protection via double-submit cookie pattern
- Passwords hashed with bcrypt

### Input Sanitisation
- All user content sanitised before injection into LLM prompts (prompt injection defence)
- DOMPurify client-side for Markdown rendering
- File uploads validated for type and size (default: 25 MB max)
- SSRF protection on URL import (blocks private IP ranges, localhost, DNS rebinding)

### HTTP Security Headers
- `Content-Security-Policy` restricting script/connect sources
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Strict-Transport-Security` (when HTTPS is used)

### Rate Limiting
- AI endpoints: 30 requests/minute per IP
- Ingestion endpoints: 20 requests/minute per IP
- Auth endpoints: 20 requests/minute per IP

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

