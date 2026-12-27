# Security Configuration

Second Brain is designed with a privacy-first, local-by-default security model.

## Authentication Modes

### Desktop mode (Tauri)
Automatically generates a 256-bit random per-launch token passed from the Tauri shell to the embedded backend and required via `X-API-Key` or `Authorization: Bearer`.

### Standalone mode
The API binds to `127.0.0.1` by default. Set `SECOND_BRAIN_API_KEY` to enforce API key / Bearer token authentication on protected routes.

> **Note:** Multi-user JWT cookie auth and CSRF enforcement are not yet implemented in the Rust backend. Do not expose the backend directly to untrusted networks without placing it behind an authenticated reverse proxy with HTTPS.

## Production Checklist

- [ ] Set a strong `SECOND_BRAIN_API_KEY`
- [ ] Configure `SECOND_BRAIN_ALLOWED_ORIGINS` only for trusted origins
- [ ] Enable HTTPS via nginx or a reverse proxy
- [ ] Review rate limit env vars (`SECOND_BRAIN_RATE_LIMIT_AI_PER_MINUTE`, `SECOND_BRAIN_RATE_LIMIT_INGEST_PER_MINUTE`)
- [ ] Configure firewall rules

## Security Headers

The backend automatically adds these headers to all responses:

| Header | Value |
|--------|-------|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` |

## Known Gaps

The Rust backend does not yet enforce SSRF IP/DNS validation on `/api/import/url`, webhook token/HMAC signature verification, or strict server-side upload type/size limits. Do not import untrusted URLs or expose webhook endpoints publicly until those protections are added.

## Reporting Vulnerabilities

See [SECURITY.md](https://github.com/your-org/second-brain/blob/main/SECURITY.md) for the responsible disclosure policy.
