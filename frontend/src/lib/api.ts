let apiBaseUrl = (import.meta as any).env?.VITE_API_BASE_URL || 'http://localhost:8000';

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function setApiBaseUrl(url: string): void {
  apiBaseUrl = url.replace(/\/+$/, '');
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
      const info = await invoke<{ apiBaseUrl: string; appDataDir: string }>('get_desktop_runtime');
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
    if (typeof input === 'string') {
      if (input.startsWith('/api')) {
        input = apiUrl(input);
      } else if (input.startsWith('http://localhost:8000/api')) {
        input = apiUrl(input.replace('http://localhost:8000', ''));
      }
    }
    return originalFetch(input, init);
  };
}

