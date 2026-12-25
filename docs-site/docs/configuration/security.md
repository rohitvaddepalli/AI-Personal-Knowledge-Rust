# Security Configuration

Second Brain is designed with a privacy-first, local-by-default security model.

## Authentication Modes

### `localhost` mode (default)
No authentication required. The API only accepts connections from `127.0.0.1`. Safe for single-user desktop use.

### `multi_user` mode
JWT-based cookie authentication. Required when exposing to a network.

```dotenv
SECOND_BRAIN_AUTH_MODE=multi_user
SECOND_BRAIN_AUTH_SECRET_KEY=<openssl rand -hex 32>
```

## Production Checklist

- [ ] Change `SECOND_BRAIN_AUTH_SECRET_KEY` from default
- [ ] Set `SECOND_BRAIN_AUTH_MODE=multi_user` if network-exposed
- [ ] Enable HTTPS via nginx or a reverse proxy
- [ ] Set `SECOND_BRAIN_ALLOW_REMOTE_CLIENTS=true` only if needed
- [ ] Review rate limit settings
- [ ] Configure firewall rules

## Security Headers

The backend automatically adds these headers to all responses:

| Header | Value |
|--------|-------|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Strict-Transport-Security` | `max-age=31536000` |
| `Content-Security-Policy` | Restricts to `self` |

## SSRF Protection

The URL import feature (`/api/import`) includes robust SSRF protection:
- Blocks private IP ranges (10.x, 192.168.x, 172.16-31.x)
- Blocks loopback and link-local addresses
- Validates DNS resolution before connection
- Follows up to 3 redirects with re-validation

## Reporting Vulnerabilities

See [SECURITY.md](https://github.com/your-org/second-brain/blob/main/SECURITY.md) for the responsible disclosure policy.
