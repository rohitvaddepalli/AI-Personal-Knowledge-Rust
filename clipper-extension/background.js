// Second Brain Clipper — Background Service Worker (MV3)

const DEFAULT_API = 'http://localhost:8000';

// ── Context menu setup ────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'clip-selection',
    title: 'Clip selection to Second Brain',
    contexts: ['selection'],
  });
  chrome.contextMenus.create({
    id: 'clip-page',
    title: 'Clip full page to Second Brain',
    contexts: ['page', 'frame'],
  });
  chrome.contextMenus.create({
    id: 'clip-link',
    title: 'Import link into Second Brain',
    contexts: ['link'],
  });
});

// ── Context menu click handler ────────────────────────────────────────────────

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const { apiUrl, apiKey } = await getSettings();

  if (info.menuItemId === 'clip-selection' && info.selectionText) {
    await clipText({
      title: tab.title || 'Clipped Selection',
      content: info.selectionText,
      source: tab.url,
      apiUrl,
      apiKey,
    });
  }

  if (info.menuItemId === 'clip-page' && isHttpUrl(tab.url)) {
    await importUrl({ url: tab.url, apiUrl, apiKey });
  }

  if (info.menuItemId === 'clip-link' && info.linkUrl && isHttpUrl(info.linkUrl)) {
    await importUrl({ url: info.linkUrl, apiUrl, apiKey });
  }
});

// ── Message handler (from popup / content script) ─────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  void (async () => {
    const { apiUrl, apiKey } = await getSettings();
    try {
      if (msg.type === 'CLIP_TEXT') {
        const result = await clipText({ ...msg.payload, apiUrl, apiKey });
        sendResponse({ ok: true, note: result });
      } else if (msg.type === 'CLIP_URL') {
        if (!isHttpUrl(msg.payload?.url)) {
          throw new Error('Only http:// and https:// URLs can be imported');
        }
        const result = await importUrl({ url: msg.payload.url, apiUrl, apiKey });
        sendResponse({ ok: true, note: result });
      } else if (msg.type === 'CLIP_FULL_PAGE') {
        const result = await clipText({ ...msg.payload, apiUrl, apiKey });
        sendResponse({ ok: true, note: result });
      } else {
        sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message || String(err) });
    }
  })();
  return true; // Keep channel open for async
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function isHttpUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeApiUrl(raw) {
  try {
    const parsed = new URL((raw || '').trim() || DEFAULT_API);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
  }
  return DEFAULT_API;
}

async function getSettings() {
  const [syncItems, localItems] = await Promise.all([
    new Promise((resolve) => {
      chrome.storage.sync.get({ apiUrl: DEFAULT_API }, (items) => resolve(items));
    }),
    new Promise((resolve) => {
      chrome.storage.local.get({ apiKey: '', apiKeyOrigin: '' }, (items) => resolve(items));
    }),
  ]);
  const apiUrl = normalizeApiUrl(syncItems.apiUrl);
  const rawKeyOrigin = (localItems.apiKeyOrigin || '').trim();
  const keyOrigin = rawKeyOrigin ? normalizeApiUrl(rawKeyOrigin) : '';
  const apiKey = keyOrigin === apiUrl ? (localItems.apiKey || '').trim() : '';
  return { apiUrl, apiKey };
}

function buildHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
}

async function clipText({ title, content, source, tags = [], apiUrl, apiKey }) {
  const res = await fetch(`${apiUrl}/api/notes`, {
    method: 'POST',
    headers: buildHeaders(apiKey),
    body: JSON.stringify({
      title: title || 'Clipped Note',
      content: content || '',
      source: source || '',
      source_type: 'clipper',
      tags,
    }),
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json();
}

async function importUrl({ url, apiUrl, apiKey }) {
  const res = await fetch(`${apiUrl}/api/import/url`, {
    method: 'POST',
    headers: buildHeaders(apiKey),
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json();
}
