/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommandPalette from '../components/CommandPalette';
import OnboardingTour from '../components/OnboardingTour';
import { VoiceMemo } from '../components/VoiceMemo';
import WeeklyDigest from '../components/WeeklyDigest';
import { getApiBaseUrl, setApiBaseUrl } from '../lib/api';
import { UIProvider } from '../context/UIContext';
import AskBrain from '../pages/AskBrain';
import FlashcardsPage from '../pages/FlashcardsPage';
import ImportExportPage from '../pages/ImportExportPage';
import InboxPage from '../pages/InboxPage';
import NoteList from '../pages/NoteList';
import WebhooksPage from '../pages/WebhooksPage';
import WritingAssistant from '../components/WritingAssistant';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-path">{location.pathname}</output>;
}

describe('SonarCloud accessibility and promise fixes', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;

  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('CommandPalette closes on native backdrop button click without closing on panel click', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <CommandPalette open onClose={onClose} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByPlaceholderText('Search notes or run a command...'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close command palette' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('OnboardingTour closes via native backdrop button with and without target element', () => {
    const onClose = vi.fn();
    const { unmount } = render(<OnboardingTour open onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close onboarding tour' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const target = document.createElement('div');
    target.dataset.tour = 'quick-capture';
    target.getBoundingClientRect = () =>
      ({ top: 10, left: 10, width: 100, height: 30, right: 110, bottom: 40, x: 10, y: 10, toJSON: () => ({}) });
    document.body.appendChild(target);

    try {
      const onCloseSpotlight = vi.fn();
      render(<OnboardingTour open onClose={onCloseSpotlight} />);
      fireEvent.click(screen.getByRole('button', { name: 'Close onboarding tour' }));
      expect(onCloseSpotlight).toHaveBeenCalledTimes(1);
    } finally {
      target.remove();
    }
  });

  it('WeeklyDigest renders notes as native buttons and navigates on click', async () => {
    const onClose = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          period: 'Last 7 days',
          captured: [{ id: 'note-42', title: 'Pinned Action Note', snippet: 'Details', created_at: null }],
          connected: [],
          to_revisit: [],
          stats: { captured_count: 1, connected_count: 0, revisit_count: 0 },
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/']}>
        <LocationProbe />
        <WeeklyDigest onClose={onClose} />
      </MemoryRouter>,
    );

    const noteButton = await screen.findByRole('button', { name: /Pinned Action Note/i });
    fireEvent.click(noteButton);

    expect(screen.getByTestId('location-path')).toHaveTextContent('/notes/note-42');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('WritingAssistant focuses custom input via ref without autoFocus and handles Enter submission', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ result: 'Improved text' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <WritingAssistant
        noteId="note-1"
        selection="Original text"
        onAccept={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    const input = screen.getByPlaceholderText('e.g. Make it more formal…');
    expect(input).not.toHaveAttribute('autofocus');
    expect(input).toHaveFocus();

    fireEvent.change(input, { target: { value: 'Make concise' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(screen.getByText('Improved text')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('VoiceMemo handles clipboard writeText resolution and rejection safely', async () => {
    const trackStop = vi.fn();
    vi.stubGlobal('navigator', {
      ...window.navigator,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: trackStop }],
        }),
      },
      clipboard: {
        writeText: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied')),
      },
    });

    class MockMediaRecorder {
      state = 'inactive';
      stream: { getTracks: () => Array<{ stop: () => void }> };
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(stream: { getTracks: () => Array<{ stop: () => void }> }) {
        this.stream = stream;
      }
      start() {
        this.state = 'recording';
        this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', MockMediaRecorder);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ text: 'Hello transcript' }),
      }),
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<VoiceMemo />);

    fireEvent.click(screen.getByRole('button', { name: /Start Recording/i }));
    const stopButton = await screen.findByRole('button', { name: /Stop & Transcribe/i });
    fireEvent.click(stopButton);

    await screen.findByText('Hello transcript');

    fireEvent.click(screen.getByRole('button', { name: /Copy/i }));
    await screen.findByText('Copied!');

    fireEvent.click(screen.getByRole('button', { name: /Copied!/i }));
    await waitFor(() => expect(consoleError).toHaveBeenCalledWith('Failed to copy transcription:', expect.any(Error)));
  });

  it('setApiBaseUrl strips trailing slashes linearly without regex backtracking', () => {
    const previous = getApiBaseUrl();
    try {
      setApiBaseUrl('http://localhost:8000///');
      expect(getApiBaseUrl()).toBe('http://localhost:8000');

      setApiBaseUrl('http://localhost:8000/api');
      expect(getApiBaseUrl()).toBe('http://localhost:8000/api');

      setApiBaseUrl('///');
      expect(getApiBaseUrl()).toBe('');
    } finally {
      setApiBaseUrl(previous);
    }
  });

  it('AskBrain RenameDialog and ConfirmDialog close via native backdrop buttons without autoFocus', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/chat/sessions')) {
          return Promise.resolve({
            ok: true,
            json: async () => [{ id: 7, title: 'Session Seven' }],
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => [],
        });
      }),
    );

    render(
      <MemoryRouter>
        <AskBrain />
      </MemoryRouter>,
    );

    await screen.findByText('Session Seven');

    fireEvent.click(screen.getByTitle('Rename'));
    const renameInput = screen.getByDisplayValue('Session Seven');
    expect(renameInput).not.toHaveAttribute('autofocus');
    expect(renameInput).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Close rename dialog' }));
    expect(screen.queryByRole('button', { name: 'Close rename dialog' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Delete'));
    expect(screen.getByRole('button', { name: 'Close confirmation dialog' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close confirmation dialog' }));
    expect(screen.queryByRole('button', { name: 'Close confirmation dialog' })).not.toBeInTheDocument();
  });

  it('FlashcardsPage associates labels with select and count controls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/flashcards/stats')) {
          return Promise.resolve({ ok: true, json: async () => ({ total: 0, due: 0 }) });
        }
        if (url.includes('/api/notes')) {
          return Promise.resolve({ ok: true, json: async () => [{ id: 'n1', title: 'Alpha Note' }] });
        }
        return Promise.resolve({ ok: true, json: async () => [] });
      }),
    );

    render(<FlashcardsPage />);

    const select = await screen.findByLabelText('Select note');
    const count = screen.getByLabelText('Count');
    expect(select.tagName).toBe('SELECT');
    expect(count).toHaveAttribute('type', 'number');
  });

  it('ImportExportPage drop zone is a native button that triggers the file input', () => {
    render(
      <UIProvider>
        <ImportExportPage />
      </UIProvider>,
    );

    const fileInput = screen.getByLabelText('Import File') as HTMLInputElement;
    const inputClick = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
    const dropZone = screen.getByRole('button', { name: /Drop file here or browse/i });
    fireEvent.click(dropZone);

    expect(inputClick).toHaveBeenCalledTimes(1);
  });

  it('InboxPage TagInput focuses input via ref without autoFocus attribute', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          { id: 'in-1', title: 'Inbox Item', content: 'Body', tags: [], source_type: null, created_at: '2026-12-01T00:00:00Z' },
        ],
      }),
    );

    render(
      <MemoryRouter>
        <InboxPage />
      </MemoryRouter>,
    );

    await screen.findByText('Inbox Item');
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));

    const tagInput = screen.getByPlaceholderText('tag1, tag2, tag3');
    expect(tagInput).not.toHaveAttribute('autofocus');
    expect(tagInput).toHaveFocus();
  });

  it('WebhooksPage associates all form labels with their inputs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ webhooks: [] }),
      }),
    );

    render(
      <UIProvider>
        <WebhooksPage />
      </UIProvider>,
    );

    const newWebhookBtn = await screen.findByRole('button', { name: '+ New Webhook' });
    fireEvent.click(newWebhookBtn);

    expect(screen.getByLabelText('Name *')).toBeInTheDocument();
    expect(screen.getByLabelText('Source label')).toBeInTheDocument();
    expect(screen.getByLabelText('Title field (JSON path)')).toBeInTheDocument();
    expect(screen.getByLabelText('Body field (JSON path)')).toBeInTheDocument();
    expect(screen.getByLabelText('HMAC secret (optional)')).toBeInTheDocument();
  });

  it('NoteList capture modal closes via native backdrop button without closing on panel click', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [],
      }),
    );

    render(
      <MemoryRouter>
        <NoteList />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Capture URL/i }));
    fireEvent.click(screen.getByText('Capture Knowledge'));
    expect(screen.getByRole('button', { name: 'Close capture modal' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close capture modal' }));
    expect(screen.queryByRole('button', { name: 'Close capture modal' })).not.toBeInTheDocument();
  });
});
