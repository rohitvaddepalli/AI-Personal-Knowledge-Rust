let apiBaseUrl = (import.meta as any).env?.VITE_API_BASE_URL || 'http://localhost:8000';
let apiToken: string | null = (import.meta as any).env?.VITE_API_KEY || null;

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

export function setApiToken(token: string | null): void {
  apiToken = token && token.trim() ? token.trim() : null;
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (normalizedPath.startsWith('http://') || normalizedPath.startsWith('https://')) {
    return normalizedPath;
  }
  return `${apiBaseUrl}${normalizedPath}`;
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

    if (isApiRequest && apiToken) {
      const headers = new Headers(init?.headers);
      if (!headers.has('x-api-key') && !headers.has('authorization')) {
        headers.set('x-api-key', apiToken);
      }
      return originalFetch(rewrittenInput, { ...init, headers });
    }

    return originalFetch(rewrittenInput, init);
  };
}

