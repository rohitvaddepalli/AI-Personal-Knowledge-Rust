const SESSION_API_TOKEN_KEY = 'sb_api_token';
const SAFE_API_TOKEN_RE = /^[A-Za-z0-9._~+/=-]{1,512}$/;

export function sanitizeApiToken(token: string | null | undefined): string | null {
  if (typeof token !== 'string') {
    return null;
  }
  const trimmed = token.trim();
  if (!SAFE_API_TOKEN_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function readInitialApiToken(): string | null {
  const envToken = sanitizeApiToken((import.meta as any).env?.VITE_API_KEY);
  if (envToken) {
    return envToken;
  }
  if (typeof sessionStorage !== 'undefined') {
    return sanitizeApiToken(sessionStorage.getItem(SESSION_API_TOKEN_KEY));
  }
  return null;
}

let apiBaseUrl = (import.meta as any).env?.VITE_API_BASE_URL || 'http://localhost:8000';
let apiToken: string | null = readInitialApiToken();
let tokenGeneration = 0;

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function setApiBaseUrl(url: string): void {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') {
    end -= 1;
  }
  apiBaseUrl = url.slice(0, end);
}

export function getApiToken(): string | null {
  return apiToken;
}

export function setApiToken(token: string | null, options?: { persist?: boolean }): void {
  const sanitized = sanitizeApiToken(token);
  if (sanitized !== apiToken) {
    tokenGeneration += 1;
  }
  apiToken = sanitized;
  if (!isDesktopRuntime() && typeof sessionStorage !== 'undefined') {
    if (options?.persist === false) {
      return;
    }
    if (sanitized && SAFE_API_TOKEN_RE.test(sanitized)) {
      sessionStorage.setItem(SESSION_API_TOKEN_KEY, sanitized);
    } else {
      sessionStorage.removeItem(SESSION_API_TOKEN_KEY);
    }
  }
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (normalizedPath.startsWith('http://') || normalizedPath.startsWith('https://')) {
    return normalizedPath;
  }
  return `${apiBaseUrl}${normalizedPath}`;
}

export async function downloadApiFile(path: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(apiUrl(path));
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fallbackFilename;
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function resolveDesktopRuntime(): Promise<{ apiBaseUrl: string; isDesktop: boolean }> {
  const desktop = isDesktopRuntime();
  if (desktop) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const info = await invoke<{ apiBaseUrl: string; appDataDir: string; apiToken?: string }>('get_desktop_runtime');
      if (info?.apiToken) {
        setApiToken(info.apiToken);
      }
      if (info?.apiBaseUrl) {
        setApiBaseUrl(info.apiBaseUrl);
        return { apiBaseUrl: getApiBaseUrl(), isDesktop: true };
      }
    } catch {
      // Fallback to default URL if Tauri invoke fails
    }
  }
  return {
    apiBaseUrl: getApiBaseUrl(),
    isDesktop: desktop,
  };
}

export function installApiFetchShim(): void {
  if (typeof window === 'undefined') return;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let rewrittenInput = input;
    let isApiRequest = false;
    if (typeof input === 'string') {
      if (input.startsWith('/api')) {
        rewrittenInput = apiUrl(input);
        isApiRequest = true;
      } else if (input.startsWith('http://localhost:8000/api')) {
        rewrittenInput = apiUrl(input.replace('http://localhost:8000', ''));
        isApiRequest = true;
      } else if (input.startsWith(`${apiBaseUrl}/api`)) {
        isApiRequest = true;
      }
    }

    const requestTokenGeneration = tokenGeneration;
    let response: Response;
    if (isApiRequest && apiToken) {
      const headers = new Headers(init?.headers);
      if (!headers.has('x-api-key') && !headers.has('authorization')) {
        headers.set('x-api-key', apiToken);
      }
      response = await originalFetch(rewrittenInput, { ...init, headers });
    } else {
      response = await originalFetch(rewrittenInput, init);
    }

    if (
      isApiRequest &&
      response.status === 401 &&
      !isDesktopRuntime() &&
      requestTokenGeneration === tokenGeneration
    ) {
      window.dispatchEvent(new CustomEvent('sb:auth-required'));
    }

    return response;
  };
}

