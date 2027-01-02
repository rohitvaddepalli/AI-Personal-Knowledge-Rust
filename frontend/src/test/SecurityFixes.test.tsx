/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { MarkdownPreview } from '../components/Markdown';
import { DesktopRuntimeProvider } from '../context/DesktopRuntimeContext';
import { DownloadProvider } from '../context/DownloadContext';
import { getApiToken, installApiFetchShim, sanitizeApiToken, setApiToken } from '../lib/api';
import { sanitizeUrl } from '../lib/sanitize';
import FlashcardsPage from '../pages/FlashcardsPage';
import NoteDetail from '../pages/NoteDetail';
import Settings from '../pages/Settings';

describe('Security fixes — XSS and URL sanitization', () => {
  beforeAll(async () => {
    await import('@uiw/react-md-editor');
  }, 30000);
  it('sanitizeUrl rejects dangerous schemes and allows safe URLs', () => {
    expect(sanitizeUrl('https://example.com/path')).toBe('https://example.com/path');
    expect(sanitizeUrl('http://localhost:8000/api/health')).toBe('http://localhost:8000/api/health');
    expect(sanitizeUrl('mailto:user@example.com')).toBe('mailto:user@example.com');
    expect(sanitizeUrl('/notes/123')).toBe('/notes/123');
    expect(sanitizeUrl('#heading')).toBe('#heading');

    expect(sanitizeUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeUrl('  JaVaScRiPt:alert(1)')).toBe('');
    expect(sanitizeUrl('java\nscript:alert(1)')).toBe('');
    expect(sanitizeUrl('vbscript:msgbox(1)')).toBe('');
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
    expect(sanitizeUrl('//evil.example/payload')).toBe('');
    expect(sanitizeUrl('\\\\evil.example/payload')).toBe('');
    expect(sanitizeUrl('/\\evil.example/payload')).toBe('');
    expect(sanitizeUrl('\\/evil.example/payload')).toBe('');

    expect(sanitizeUrl('data:image/png;base64,iVBORw0KGgo=', { allowDataImage: true })).toBe(
      'data:image/png;base64,iVBORw0KGgo=',
    );
    expect(sanitizeUrl('data:image/svg+xml;base64,PHN2Zz4=', { allowDataImage: true })).toBe('');
  });

  it('MarkdownPreview with skipHtml=false strips XSS payloads while preserving TipTap HTML', async () => {
    const payload = [
      '<h1>Safe Heading</h1>',
      '<p onclick="alert(1)">Hello <strong>world</strong></p>',
      '<script>window.__xss = true;</script>',
      '<svg onload="alert(1)"><circle r="10"></circle></svg>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="https://example.com/pic.png" onerror="alert(1)" alt="pic">',
      '<a href="javascript:alert(1)">bad-html-link</a>',
      '[bad-md-link](javascript:alert(1))',
      '[good-link](https://example.com)',
      'Text with attr injection {onclick=alert(1)}',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked></label><div><p>Task</p></div></li></ul>',
    ].join('\n\n');

    const { container } = render(<MarkdownPreview source={payload} skipHtml={false} />);

    await waitFor(
      () => {
        expect(container.querySelector('.wmde-markdown')).toBeTruthy();
        expect(container.querySelector('h1')).toHaveTextContent('Safe Heading');
      },
      { timeout: 8000 },
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('svg:not(.octicon):not(.octicon-copy):not(.octicon-check)')).toBeNull();

    const paragraph = Array.from(container.querySelectorAll('p')).find((p) => p.textContent?.includes('Hello'));
    expect(paragraph).toBeTruthy();
    expect(paragraph?.getAttribute('onclick')).toBeNull();

    const img = container.querySelector('img');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('src')).toBe('https://example.com/pic.png');
    expect(img?.getAttribute('onerror')).toBeNull();

    const links = Array.from(container.querySelectorAll('a'));
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      expect(href.toLowerCase()).not.toContain('javascript:');
    }
    const goodLink = links.find((a) => a.textContent === 'good-link');
    expect(goodLink?.getAttribute('href')).toBe('https://example.com');
    expect(goodLink?.getAttribute('rel')).toContain('noopener');

    const checkbox = container.querySelector('input[type="checkbox"]');
    expect(checkbox).toBeTruthy();
  }, 15000);

  it('MarkdownPreview with skipHtml=true blocks raw HTML tags and javascript links', async () => {
    const payload = '<script>alert(1)</script>\n\n[xss](javascript:alert(1))\n\nSafe text';
    const { container } = render(<MarkdownPreview source={payload} skipHtml={true} />);

    await waitFor(
      () => {
        expect(container.querySelector('.wmde-markdown')).toBeTruthy();
        expect(container.querySelector('a')).toBeTruthy();
      },
      { timeout: 8000 },
    );

    expect(container.querySelector('script')).toBeNull();
    const xssLink = Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'xss');
    expect(xssLink).toBeTruthy();
    expect(xssLink?.getAttribute('href') || '').toBe('');
  });
});

describe('Security fixes — API key session handling and 401 notification', () => {
  const originalFetch = window.fetch;

  beforeEach(() => {
    sessionStorage.clear();
    setApiToken(null);
  });

  afterEach(() => {
    window.fetch = originalFetch;
    sessionStorage.clear();
    setApiToken(null);
    vi.restoreAllMocks();
  });

  it('persists API token in sessionStorage and dispatches sb:auth-required on 401', async () => {
    setApiToken('my-secret-token');
    expect(getApiToken()).toBe('my-secret-token');
    expect(sessionStorage.getItem('sb_api_token')).toBe('my-secret-token');

    const mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    window.fetch = mockFetch;
    installApiFetchShim();

    const authEvents: Event[] = [];
    const listener = (e: Event) => authEvents.push(e);
    window.addEventListener('sb:auth-required', listener);

    try {
      await fetch('/api/notes');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const sentHeaders = new Headers(mockFetch.mock.calls[0][1]?.headers);
      expect(sentHeaders.get('x-api-key')).toBe('my-secret-token');
      expect(authEvents).toHaveLength(1);
    } finally {
      window.removeEventListener('sb:auth-required', listener);
    }
  });

  it('ignores delayed 401 responses from an earlier token generation', async () => {
    setApiToken('old-token');

    let resolveStale!: (res: Response) => void;
    const stalePromise = new Promise<Response>((resolve) => {
      resolveStale = resolve;
    });
    const mockFetch = vi.fn().mockReturnValueOnce(stalePromise);
    window.fetch = mockFetch;
    installApiFetchShim();

    const authEvents: Event[] = [];
    const listener = (e: Event) => authEvents.push(e);
    window.addEventListener('sb:auth-required', listener);

    try {
      const pending = fetch('/api/notes');
      setApiToken('fresh-token');
      resolveStale(new Response(null, { status: 401 }));
      await pending;
      expect(authEvents).toHaveLength(0);
    } finally {
      window.removeEventListener('sb:auth-required', listener);
    }
  });

  it('Settings export buttons catch download failures and display an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/system/status')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                apiBaseUrl: 'http://localhost:8000',
                appDataDir: './data',
                ollamaBaseUrl: 'http://127.0.0.1:11434',
                ollamaReachable: false,
                sidecarMode: false,
                runtime: {
                  ollama_base_url: 'http://127.0.0.1:11434',
                  low_resource_mode: true,
                  model_ram_tier: '8gb',
                  max_ai_concurrency: 1,
                  ai_context_window: 2048,
                  battery_saver_mode: false,
                  reduced_animations: false,
                  resource_monitor_enabled: false,
                  resource_monitor_corner: 'bottom-right',
                  auth_mode: 'localhost',
                  llm: {
                    default_provider: 'ollama',
                    default_model: 'qwen3.5:2b',
                    cloud_opt_in: false,
                    fallback_chain: ['ollama'],
                    feature_routing: {},
                    providers: {},
                  },
                },
                metrics: {
                  cpuPercent: 0,
                  ramPercent: 0,
                  processMemoryMb: 0,
                  cpuHistory: [],
                  ramHistory: [],
                  queueDepth: 0,
                  activeTasks: [],
                  activeModel: 'qwen3.5:2b',
                  activeProvider: 'ollama',
                  warnings: { cpu: 'normal', ram: 'normal' },
                },
                providerHealth: {},
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes('/api/ask/models')) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        if (url.includes('/api/export/all/zip')) {
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
      }),
    );

    render(
      <DesktopRuntimeProvider>
        <DownloadProvider>
          <Settings />
        </DownloadProvider>
      </DesktopRuntimeProvider>,
    );

    const exportBtn = await screen.findByRole('button', { name: 'Export All (ZIP)' });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByText(/Export failed: Download failed \(500\)/)).toBeInTheDocument();
    });
  });

  it('App auth dialog traps focus, sets background inert, restores focus on dismiss, and emits sb:auth-unlocked on unlock', async () => {
    localStorage.setItem('onboardingDone', '1');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/system/status')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                apiBaseUrl: 'http://localhost:8000',
                appDataDir: './data',
                ollamaBaseUrl: 'http://127.0.0.1:11434',
                ollamaReachable: false,
                sidecarMode: false,
                runtime: {
                  ollama_base_url: 'http://127.0.0.1:11434',
                  low_resource_mode: true,
                  model_ram_tier: '8gb',
                  max_ai_concurrency: 1,
                  ai_context_window: 2048,
                  battery_saver_mode: false,
                  reduced_animations: false,
                  resource_monitor_enabled: false,
                  resource_monitor_corner: 'bottom-right',
                  auth_mode: 'localhost',
                  llm: {
                    default_provider: 'ollama',
                    default_model: 'qwen3.5:2b',
                    cloud_opt_in: false,
                    fallback_chain: ['ollama'],
                    feature_routing: {},
                    providers: {},
                  },
                },
                metrics: {
                  cpuPercent: 0,
                  ramPercent: 0,
                  processMemoryMb: 0,
                  cpuHistory: [],
                  ramHistory: [],
                  queueDepth: 0,
                  activeTasks: [],
                  activeModel: 'qwen3.5:2b',
                  activeProvider: 'ollama',
                  warnings: { cpu: 'normal', ram: 'normal' },
                },
                providerHealth: {},
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }),
    );

    const { container } = render(
      <DesktopRuntimeProvider>
        <App />
      </DesktopRuntimeProvider>,
    );

    const searchBtn = await screen.findByRole('button', { name: 'Search vault' });
    searchBtn.focus();
    expect(document.activeElement).toBe(searchBtn);

    window.dispatchEvent(new CustomEvent('sb:auth-required'));

    const input = await screen.findByPlaceholderText('Paste API key');
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });

    const shellEl = container.firstElementChild as HTMLElement & { inert?: boolean };
    expect(shellEl.inert).toBe(true);

    // Shift+Tab from first control wraps to last control (Dismiss when Unlock is disabled)
    const dismissBtn = screen.getByRole('button', { name: 'Dismiss' });
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(dismissBtn);

    // Escape closes and restores focus to previously focused control
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'API Key Authentication' })).not.toBeInTheDocument();
    });
    expect(shellEl.inert).toBe(false);
    expect(document.activeElement).toBe(searchBtn);

    // Reopen and unlock emits sb:auth-unlocked
    const unlockedEvents: Event[] = [];
    const onUnlocked = (e: Event) => unlockedEvents.push(e);
    window.addEventListener('sb:auth-unlocked', onUnlocked);
    try {
      window.dispatchEvent(new CustomEvent('sb:auth-required'));
      const reopenInput = await screen.findByPlaceholderText('Paste API key');
      fireEvent.change(reopenInput, { target: { value: 'valid-secret-key' } });
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
      await waitFor(() => {
        expect(unlockedEvents).toHaveLength(1);
      });
    } finally {
      window.removeEventListener('sb:auth-unlocked', onUnlocked);
    }
  });

  it('FlashcardsPage resets review index and cancels pending rating timer on sb:auth-unlocked', async () => {
    const twoCards = [
      {
        id: 'card-1',
        note_id: 'note-1',
        question: 'First Question',
        answer: 'First Answer',
        ease_factor: 2.5,
        interval: 1,
        repetitions: 1,
        next_review_at: '2027-01-02T00:00:00Z',
        last_reviewed_at: null,
        created_at: '2027-01-01T00:00:00Z',
      },
      {
        id: 'card-2',
        note_id: 'note-1',
        question: 'Second Question',
        answer: 'Second Answer',
        ease_factor: 2.5,
        interval: 1,
        repetitions: 1,
        next_review_at: '2027-01-02T00:00:00Z',
        last_reviewed_at: null,
        created_at: '2027-01-01T00:00:00Z',
      },
    ];
    let unlocked = false;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/flashcards/stats')) {
          return Promise.resolve(
            new Response(JSON.stringify({ total: 2, due: unlocked ? 1 : 2 }), { status: 200 }),
          );
        }
        if (url.includes('/api/flashcards/due')) {
          const cards = unlocked
            ? [{ ...twoCards[0], id: 'card-refreshed', question: 'Refreshed Question' }]
            : twoCards;
          return Promise.resolve(new Response(JSON.stringify(cards), { status: 200 }));
        }
        if (url.includes('/api/notes')) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }),
    );

    render(<FlashcardsPage />);

    const reviewBtn = await screen.findByRole('button', { name: /Review 2 due/i });
    fireEvent.click(reviewBtn);
    expect(await screen.findByText('First Question')).toBeInTheDocument();

    // Advance cleanly to card index 1
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/i }));
    fireEvent.click(screen.getByRole('button', { name: /Good/i }));
    await waitFor(() => {
      expect(screen.getByText('Second Question')).toBeInTheDocument();
    });

    // Reveal and rate card 2 (queues the 400ms timer that would otherwise mark session done),
    // then immediately trigger unlock returning a shorter 1-card queue.
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/i }));
    fireEvent.click(screen.getByRole('button', { name: /Good/i }));

    unlocked = true;
    window.dispatchEvent(new CustomEvent('sb:auth-unlocked'));

    expect(await screen.findByText('Refreshed Question')).toBeInTheDocument();
    expect(screen.getByText('1 / 1')).toBeInTheDocument();

    // Wait past 400ms to confirm the old rating timer was cancelled and did not end the session
    await new Promise((r) => setTimeout(r, 500));
    expect(screen.getByText('Refreshed Question')).toBeInTheDocument();
  });

  it('NoteDetail preserves active draft title and content across sb:auth-unlocked', async () => {
    let unlocked = false;
    const putBodies: Array<{ title?: string; content?: string }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (url.endsWith('/api/notes/n-1') && init?.method === 'PUT') {
          putBodies.push(JSON.parse(String(init.body || '{}')));
          if (!unlocked) {
            return Promise.resolve(new Response(null, { status: 401 }));
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: 'n-1',
                title: 'Unsaved Draft Title',
                content: 'Original content',
                tags: [],
                is_pinned: false,
                backlinks: [],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith('/api/notes/n-1') && (!init?.method || init.method === 'GET')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: 'n-1',
                title: unlocked ? 'Server Refreshed Title' : 'Original Title',
                content: unlocked ? 'Server refreshed content' : 'Original content',
                tags: [],
                is_pinned: false,
                backlinks: [],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes('/connections')) {
          return Promise.resolve(
            new Response(JSON.stringify({ outgoing: [], backlinks: [] }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }),
    );

    render(
      <MemoryRouter initialEntries={['/notes/n-1']}>
        <Routes>
          <Route path="/notes/:id" element={<NoteDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'Original Title' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Edit/i }));
    const titleInput = screen.getByDisplayValue('Original Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Unsaved Draft Title' } });

    // Simulate failed save (401), then unlock -> reloadAll({ preserveDraft: true }) runs
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => {
      expect(putBodies).toHaveLength(1);
    });

    unlocked = true;
    window.dispatchEvent(new CustomEvent('sb:auth-unlocked'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Unsaved Draft Title')).toBeInTheDocument();
    });
    expect(screen.queryByDisplayValue('Server Refreshed Title')).not.toBeInTheDocument();

    // Retry save now succeeds with the preserved draft title and original content
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => {
      expect(putBodies).toHaveLength(2);
    });
    expect(putBodies[1]).toEqual({
      title: 'Unsaved Draft Title',
      content: 'Original content',
    });
  });

  it('sanitizeApiToken and setApiToken reject unsafe characters without writing sessionStorage', () => {
    setApiToken('initial-safe-token');
    expect(sessionStorage.getItem('sb_api_token')).toBe('initial-safe-token');

    expect(sanitizeApiToken('<script>alert(1)</script>')).toBeNull();
    expect(sanitizeApiToken('token with spaces')).toBeNull();
    expect(sanitizeApiToken('token\nnewline')).toBeNull();

    setApiToken('<script>alert(1)</script>');
    expect(getApiToken()).toBeNull();
    expect(sessionStorage.getItem('sb_api_token')).toBeNull();

    setApiToken('safe.token_1+2/3=4~-abc', { persist: false });
    expect(getApiToken()).toBe('safe.token_1+2/3=4~-abc');
    expect(sessionStorage.getItem('sb_api_token')).toBeNull();
  });
});
