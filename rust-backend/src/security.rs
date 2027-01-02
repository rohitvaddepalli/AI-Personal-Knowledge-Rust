use ring::{digest, hmac};
use std::{
    fs,
    io::Write,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::Path,
    time::Duration,
};

pub const MAX_URL_IMPORT_BYTES: usize = 2 * 1024 * 1024; // 2 MiB
pub const MAX_URL_REDIRECTS: usize = 5;
pub const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024; // 25 MiB

const CLOUD_HTTPS_REQUIRED_PROVIDERS: &[&str] =
    &["openai", "anthropic", "google", "openrouter", "groq"];

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn sha256_hex(input: &[u8]) -> String {
    let hash = digest::digest(&digest::SHA256, input);
    hex_encode(hash.as_ref())
}

pub fn hmac_sha256_verify_hex(secret: &[u8], payload: &[u8], header_value: &str) -> bool {
    let trimmed = header_value.trim();
    let hex_sig = trimmed
        .strip_prefix("sha256=")
        .or_else(|| trimmed.strip_prefix("SHA256="))
        .unwrap_or(trimmed);

    let Some(sig_bytes) = hex_decode(hex_sig) else {
        return false;
    };
    if sig_bytes.len() != digest::SHA256_OUTPUT_LEN {
        return false;
    }

    let key = hmac::Key::new(hmac::HMAC_SHA256, secret);
    hmac::verify(&key, payload, &sig_bytes).is_ok()
}

pub fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn hex_decode(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for chunk in bytes.as_chunks::<2>().0 {
        let hi = from_hex_digit(chunk[0])?;
        let lo = from_hex_digit(chunk[1])?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

fn from_hex_digit(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn write_secret_file(path: &Path, content: &[u8]) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        file.write_all(content)?;
        file.sync_all()?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(path)?;
        file.write_all(content)?;
        file.sync_all()?;
        Ok(())
    }
}

pub fn is_loopback_host(host: &str) -> bool {
    let normalized = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if normalized == "localhost" {
        return true;
    }
    normalized
        .parse::<IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

pub fn normalize_host_header(header_value: &str) -> Option<String> {
    let trimmed = header_value.trim();
    if trimmed.is_empty()
        || trimmed
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b == b'/' || b == b'@' || b == b'\\')
    {
        return None;
    }

    let host = if let Some(rest) = trimmed.strip_prefix('[') {
        let end = rest.find(']')?;
        let ipv6 = &rest[..end];
        let after = &rest[end + 1..];
        if !after.is_empty() {
            let port_str = after.strip_prefix(':')?;
            if port_str.is_empty() || !port_str.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
        }
        ipv6
    } else if let Some((h, port_str)) = trimmed.rsplit_once(':') {
        if port_str.is_empty() || !port_str.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        h
    } else {
        trimmed
    };

    if host.is_empty() {
        return None;
    }
    Some(host.to_ascii_lowercase())
}

pub fn is_allowed_browser_origin(origin: &str, allowed_origins: &[String]) -> bool {
    let trimmed = origin.trim().trim_end_matches('/');
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("null") {
        return false;
    }

    if allowed_origins
        .iter()
        .any(|allowed| allowed.trim_end_matches('/').eq_ignore_ascii_case(trimmed))
    {
        return true;
    }

    for prefix in ["chrome-extension://", "moz-extension://"] {
        if let Some(ext_id) = trimmed
            .get(..prefix.len())
            .filter(|p| p.eq_ignore_ascii_case(prefix))
            .map(|_| &trimmed[prefix.len()..])
        {
            return !ext_id.is_empty()
                && ext_id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        }
    }

    false
}

pub fn is_ip_global(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_ipv4_global(v4),
        IpAddr::V6(v6) => is_ipv6_global(v6),
    }
}

fn is_ipv4_global(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    // "This network" 0.0.0.0/8
    if o[0] == 0 {
        return false;
    }
    if ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
    {
        return false;
    }
    // CGNAT 100.64.0.0/10
    if o[0] == 100 && (64..=127).contains(&o[1]) {
        return false;
    }
    // Benchmarking 198.18.0.0/15
    if o[0] == 198 && (o[1] == 18 || o[1] == 19) {
        return false;
    }
    // Reserved / Future use 240.0.0.0/4
    if o[0] >= 240 {
        return false;
    }
    // IETF protocol assignments 192.0.0.0/24
    if o[0] == 192 && o[1] == 0 && o[2] == 0 {
        return false;
    }
    true
}

fn is_ipv6_global(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_ipv4_global(v4);
    }
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return false;
    }
    let seg = ip.segments();
    // IPv4-compatible IPv6 ::/96 and IPv4-translated SIIT ::ffff:0:0/96
    if (seg[0] == 0 && seg[1] == 0 && seg[2] == 0 && seg[3] == 0 && seg[4] == 0 && seg[5] == 0)
        || (seg[0] == 0 && seg[1] == 0 && seg[2] == 0 && seg[3] == 0 && seg[4] == 0xffff && seg[5] == 0)
    {
        return false;
    }
    // Discard-Only 100::/64
    if seg[0] == 0x0100 && seg[1] == 0 && seg[2] == 0 && seg[3] == 0 {
        return false;
    }
    // NAT64 well-known 64:ff9b::/96 and local-use 64:ff9b:1::/48
    if seg[0] == 0x0064
        && seg[1] == 0xff9b
        && ((seg[2] == 0 && seg[3] == 0 && seg[4] == 0 && seg[5] == 0) || seg[2] == 0x0001)
    {
        return false;
    }
    // Teredo 2001::/32 and Benchmarking 2001:2::/48
    if seg[0] == 0x2001 && (seg[1] == 0 || (seg[1] == 0x0002 && seg[2] == 0)) {
        return false;
    }
    // 6to4 2002::/16
    if seg[0] == 0x2002 {
        return false;
    }
    // Unique local fc00::/7
    if (seg[0] & 0xfe00) == 0xfc00 {
        return false;
    }
    // Link-local fe80::/10
    if (seg[0] & 0xffc0) == 0xfe80 {
        return false;
    }
    // Documentation 2001:db8::/32
    if seg[0] == 0x2001 && seg[1] == 0x0db8 {
        return false;
    }
    true
}

pub fn validate_external_url_syntax(raw: &str) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(raw.trim()).map_err(|e| format!("Invalid URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("Unsupported URL scheme: {other}")),
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with embedded credentials are not allowed".into());
    }
    if parsed.host_str().map(str::is_empty).unwrap_or(true) {
        return Err("URL must include a valid host".into());
    }
    Ok(parsed)
}

pub fn validate_provider_base_url(provider: &str, raw: &str) -> Result<reqwest::Url, String> {
    let parsed = validate_external_url_syntax(raw)?;
    let raw_host = parsed.host_str().unwrap_or("");
    let host = raw_host.trim_start_matches('[').trim_end_matches(']');
    let provider_lc = provider.to_ascii_lowercase();

    if provider_lc == "ollama" {
        let allow_remote = std::env::var("SECOND_BRAIN_ALLOW_REMOTE_OLLAMA")
            .is_ok_and(|v| v.eq_ignore_ascii_case("true"));
        if !allow_remote && !is_loopback_host(host) {
            return Err("Ollama base_url must use a loopback host unless SECOND_BRAIN_ALLOW_REMOTE_OLLAMA=true".into());
        }
    } else if CLOUD_HTTPS_REQUIRED_PROVIDERS.contains(&provider_lc.as_str()) {
        if parsed.scheme() != "https" {
            return Err(format!("Provider '{provider}' base_url must use https://"));
        }
        if is_loopback_host(host) {
            return Err(format!(
                "Provider '{provider}' base_url cannot target loopback hosts"
            ));
        }
        if let Ok(ip) = host.parse::<IpAddr>() {
            if !is_ip_global(ip) {
                return Err(format!(
                    "Provider '{provider}' base_url cannot target private or reserved IPs"
                ));
            }
        }
    } else {
        if parsed.scheme() != "https" && !is_loopback_host(host) {
            return Err(format!(
                "Provider '{provider}' base_url must use https:// for non-loopback hosts"
            ));
        }
        if !is_loopback_host(host) {
            if let Ok(ip) = host.parse::<IpAddr>() {
                if !is_ip_global(ip) {
                    return Err(format!(
                        "Provider '{provider}' base_url cannot target private or reserved IPs"
                    ));
                }
            }
        }
    }

    Ok(parsed)
}

fn is_valid_xml_1_0_char(ch: char) -> bool {
    matches!(
        ch as u32,
        0x9 | 0xA | 0xD | 0x20..=0xD7FF | 0xE000..=0xFFFD | 0x10000..=0x10FFFF
    )
}

pub fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if !is_valid_xml_1_0_char(ch) {
            continue;
        }
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn sanitize_attachment_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|&c| !c.is_control() && c != '"')
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        "attachment.bin".into()
    } else {
        trimmed.chars().take(180).collect()
    }
}

pub fn safe_download_content_type(raw_mime: &str) -> &'static str {
    let base = raw_mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "text/plain" => "text/plain; charset=utf-8",
        "text/markdown" => "text/markdown; charset=utf-8",
        "text/csv" => "text/csv; charset=utf-8",
        "application/pdf" => "application/pdf",
        "application/json" => "application/json",
        "application/zip" => "application/zip",
        "image/png" => "image/png",
        "image/jpeg" => "image/jpeg",
        "image/gif" => "image/gif",
        "image/webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

pub fn is_valid_model_name(name: &str) -> bool {
    let trimmed = name.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 128
        && !trimmed.contains("..")
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b':' | b'/'))
}

pub async fn resolve_and_validate_addrs(url: &reqwest::Url) -> Result<(String, Vec<SocketAddr>), String> {
    let raw_host = url.host_str().ok_or_else(|| "Missing host".to_string())?;
    let host = raw_host.trim_start_matches('[').trim_end_matches(']');
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "Missing port".to_string())?;

    if let Ok(ip) = host.parse::<IpAddr>() {
        if !is_ip_global(ip) {
            return Err("Access to private, loopback, or reserved IP addresses is blocked".into());
        }
        return Ok((host.to_string(), vec![SocketAddr::new(ip, port)]));
    }

    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| format!("DNS resolution failed: {e}"))?
        .collect();

    if addrs.is_empty() {
        return Err("DNS resolution returned no addresses".into());
    }

    for addr in &addrs {
        if !is_ip_global(addr.ip()) {
            return Err("Target host resolves to a private, loopback, or reserved IP address".into());
        }
    }

    Ok((host.to_string(), addrs))
}

pub async fn fetch_url_ssrf_safe(
    raw_url: &str,
    max_bytes: usize,
    max_redirects: usize,
) -> Result<(reqwest::Url, String), String> {
    let mut current_url = validate_external_url_syntax(raw_url)?;

    for hop in 0..=max_redirects {
        let (host, safe_addrs) = resolve_and_validate_addrs(&current_url).await?;

        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .resolve_to_addrs(&host, &safe_addrs)
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

        let mut resp = client
            .get(current_url.clone())
            .send()
            .await
            .map_err(|e| format!("Failed to fetch URL: {e}"))?;

        let status = resp.status();
        if status.is_redirection() {
            if hop == max_redirects {
                return Err("Too many redirects".into());
            }
            let location = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "Redirect response missing Location header".to_string())?;
            let next_url = current_url
                .join(location)
                .map_err(|e| format!("Invalid redirect URL: {e}"))?;
            current_url = validate_external_url_syntax(next_url.as_str())?;
            continue;
        }

        if !status.is_success() {
            return Err(format!("Remote server returned HTTP {status}"));
        }

        if let Some(len) = resp.content_length() {
            if len as usize > max_bytes {
                return Err(format!(
                    "Remote response exceeds maximum allowed size ({max_bytes} bytes)"
                ));
            }
        }

        let mut buf: Vec<u8> = Vec::new();
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Failed reading response body: {e}"))?
        {
            if buf.len().saturating_add(chunk.len()) > max_bytes {
                return Err(format!(
                    "Remote response exceeds maximum allowed size ({max_bytes} bytes)"
                ));
            }
            buf.extend_from_slice(&chunk);
        }

        return Ok((current_url, String::from_utf8_lossy(&buf).into_owned()));
    }

    Err("Too many redirects".into())
}
