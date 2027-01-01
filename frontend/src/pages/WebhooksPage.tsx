import React, { useState, useEffect, useCallback } from 'react';
import { useUI } from '../context/UIContext';
import { getApiBaseUrl } from '../lib/api';

interface Webhook {
  id: string;
  name: string;
  source_label: string;
  call_count: number;
  last_called?: string;
  created_at: string;
}

interface RegisterForm {
  name: string;
  source_label: string;
  secret: string;
  extract_title_field: string;
  extract_body_field: string;
}

const DEFAULTS: RegisterForm = {
  name: '',
  source_label: 'webhook',
  secret: '',
  extract_title_field: 'title',
  extract_body_field: 'body',
};

const WebhooksPage: React.FC = () => {
  const { showToast } = useUI();

  const [hooks, setHooks]           = useState<Webhook[]>([]);
  const [loading, setLoading]       = useState(true);
  const [showForm, setShowForm]     = useState(false);
  const [form, setForm]             = useState<RegisterForm>(DEFAULTS);
  const [submitting, setSubmitting] = useState(false);
  const [newHook, setNewHook]       = useState<{ token: string; ingest_url: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/webhooks');
      const data = await res.json();
      setHooks(data.webhooks || []);
    } catch {
      showToast('Failed to load webhooks', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { showToast('Name is required', 'error'); return; }
    setSubmitting(true);
    try {
      const res = await fetch('/api/webhooks/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, secret: form.secret || null }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setNewHook(data);
      setForm(DEFAULTS);
      setShowForm(false);
      load();
      showToast('Webhook registered ✓', 'success');
    } catch (err: any) {
      showToast(`Failed: ${err.message}`, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this webhook?')) return;
    try {
      await fetch(`/api/webhooks/${id}`, { method: 'DELETE' });
      setHooks(h => h.filter(x => x.id !== id));
      showToast('Webhook deleted', 'success');
    } catch {
      showToast('Delete failed', 'error');
    }
  };

  const copyToken = (token: string) => {
    navigator.clipboard.writeText(token).then(
      () => {
        showToast('Copied!', 'success');
      },
      () => {
        showToast('Failed to copy', 'error');
      },
    );
  };

  const apiBase = getApiBaseUrl();

  return (
    <div className="webhooks-page">
      <div className="wh-header">
        <div>
          <h1>⚡ Webhooks</h1>
          <p>Accept captures from any external tool — Zapier, n8n, Slack bots, iOS shortcuts, and more.</p>
        </div>
        <button className="btn-primary-sm" onClick={() => { setShowForm(f => !f); setNewHook(null); }}>
          {showForm ? '✕ Cancel' : '+ New Webhook'}
        </button>
      </div>

      {newHook && (
        <div className="hook-banner">
          <div className="hook-banner-title">✓ Webhook ready — copy your ingest URL</div>
          <div className="hook-url-row">
            <code className="hook-url">{apiBase}{newHook.ingest_url}</code>
            <button className="btn-copy" onClick={() => copyToken(`${apiBase}${newHook.ingest_url}`)}>Copy URL</button>
          </div>
          <div className="hook-token-row">
            <span className="hook-token-label">Token:</span>
            <code className="hook-token">{newHook.token}</code>
            <button className="btn-copy-sm" onClick={() => copyToken(newHook.token)}>copy</button>
          </div>
          <div className="hook-hint">POST JSON to the ingest URL. The <code>title</code> and <code>body</code> fields map to note title/content.</div>
        </div>
      )}

      {showForm && (
        <form className="hook-form" onSubmit={handleRegister}>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="webhook-name">Name *</label>
              <input
                id="webhook-name"
                type="text"
                placeholder="e.g. Zapier Capture"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="webhook-source-label">Source label</label>
              <input
                id="webhook-source-label"
                type="text"
                placeholder="webhook"
                value={form.source_label}
                onChange={e => setForm(f => ({ ...f, source_label: e.target.value }))}
              />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="webhook-title-field">Title field (JSON path)</label>
              <input
                id="webhook-title-field"
                type="text"
                value={form.extract_title_field}
                onChange={e => setForm(f => ({ ...f, extract_title_field: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label htmlFor="webhook-body-field">Body field (JSON path)</label>
              <input
                id="webhook-body-field"
                type="text"
                value={form.extract_body_field}
                onChange={e => setForm(f => ({ ...f, extract_body_field: e.target.value }))}
              />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="webhook-secret">HMAC secret (optional)</label>
            <input
              id="webhook-secret"
              type="password"
              placeholder="Leave blank for no signature verification"
              value={form.secret}
              onChange={e => setForm(f => ({ ...f, secret: e.target.value }))}
            />
          </div>
          <button type="submit" className="btn-submit" disabled={submitting}>
            {submitting ? 'Registering…' : 'Register Webhook'}
          </button>
        </form>
      )}

      {loading ? (
        <div className="wh-loading"><div className="spinner" />Loading webhooks…</div>
      ) : hooks.length === 0 ? (
        <div className="wh-empty">
          <div className="empty-icon">⚡</div>
          <div className="empty-title">No webhooks yet</div>
          <div className="empty-sub">Register your first webhook to start capturing from external tools.</div>
          <button className="btn-primary-sm" onClick={() => setShowForm(true)}>+ New Webhook</button>
        </div>
      ) : (
        <div className="hook-list">
          {hooks.map(h => (
            <div key={h.id} className="hook-card">
              <div className="hook-card-left">
                <div className="hook-name">{h.name}</div>
                <div className="hook-meta">
                  <span className="hook-tag">{h.source_label}</span>
                  <span className="hook-calls">{h.call_count} calls</span>
                  {h.last_called && <span className="hook-last">Last: {h.last_called.slice(0, 10)}</span>}
                </div>
                <code className="hook-id-display">{apiBase}/api/webhooks/ingest/…{h.id}</code>
              </div>
              <button className="btn-delete" onClick={() => handleDelete(h.id)} title="Delete webhook">🗑</button>
            </div>
          ))}
        </div>
      )}

      <style>{`
        .webhooks-page { max-width: 780px; margin: 0 auto; padding: 0.5rem 0; display: flex; flex-direction: column; gap: 1.5rem; }
        .wh-header    { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
        .wh-header h1 { font-family: var(--font-serif); font-size: 2.25rem; font-weight: 400; margin-bottom: .3rem; }
        .wh-header p  { color: var(--on-surface-variant); font-size: .9rem; }

        .btn-primary-sm { padding: .5rem 1rem; background: var(--primary); color: var(--on-primary);
                          border: none; border-radius: var(--radius-md); font-size: .8125rem; font-weight: 600;
                          cursor: pointer; white-space: nowrap; transition: filter 150ms; }
        .btn-primary-sm:hover { filter: brightness(1.08); }

        .hook-banner      { background: var(--primary-container); border: 1px solid var(--primary-dim);
                            border-radius: var(--radius-lg); padding: 1.25rem 1.5rem; display: flex; flex-direction: column; gap: .65rem; }
        .hook-banner-title{ font-weight: 600; color: var(--on-primary-container); }
        .hook-url-row     { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; }
        .hook-url         { font-size: .8rem; font-family: var(--font-mono); background: var(--surface-container-lowest); padding: .45rem .75rem;
                            border-radius: var(--radius-sm); border: 1px solid var(--outline-variant); color: var(--on-surface); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .btn-copy         { padding: .4rem .875rem; background: var(--primary); color: var(--on-primary);
                            border: none; border-radius: var(--radius-sm); font-size: .75rem; font-weight: 600; cursor: pointer; }
        .hook-token-row   { display: flex; align-items: center; gap: .5rem; font-size: .8125rem; }
        .hook-token-label { color: var(--on-surface-variant); }
        .hook-token       { background: var(--surface-container-lowest); font-family: var(--font-mono); border: 1px solid var(--outline-variant); padding: .25rem .6rem; border-radius: var(--radius-sm); font-size: .75rem; }
        .btn-copy-sm      { background: none; border: 1px solid var(--outline); color: var(--primary);
                            padding: .15rem .5rem; border-radius: var(--radius-sm); font-size: .7rem; cursor: pointer; }
        .hook-hint        { font-size: .8rem; color: var(--on-surface-variant); }

        .hook-form    { background: var(--surface-container); border: 1px solid var(--outline-variant);
                        border-radius: var(--radius-xl); padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem; box-shadow: var(--shadow-ambient); }
        .form-row     { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
        .form-group   { display: flex; flex-direction: column; gap: .35rem; }
        .form-group label { font-size: .78rem; color: var(--on-surface-variant); font-weight: 600; }
        .form-group input { padding: .55rem .875rem; background: var(--surface-container-lowest); border: 1px solid var(--outline-variant);
                            border-radius: var(--radius-md); color: var(--on-surface); font-size: .875rem; outline: none; transition: border-color 150ms; }
        .form-group input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-dim); }
        .btn-submit   { padding: .55rem 1.4rem; background: var(--primary); color: var(--on-primary); border: none;
                        border-radius: var(--radius-md); font-weight: 600; cursor: pointer; align-self: flex-start; }
        .btn-submit:disabled { opacity: .5; cursor: not-allowed; }

        .hook-list    { display: flex; flex-direction: column; gap: .75rem; }
        .hook-card    { background: var(--surface-container); border: 1px solid var(--outline-variant);
                        border-radius: var(--radius-lg); padding: 1rem 1.25rem; display: flex; align-items: center; justify-content: space-between; gap: 1rem; box-shadow: var(--shadow-ambient); }
        .hook-card-left { display: flex; flex-direction: column; gap: .3rem; min-width: 0; }
        .hook-name    { font-weight: 600; font-size: .9375rem; color: var(--on-surface); }
        .hook-meta    { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
        .hook-tag     { background: var(--secondary-container); color: var(--on-secondary-container); border-radius: 999px; padding: 1px 8px; font-size: .7rem; font-weight: 600; }
        .hook-calls, .hook-last { font-size: .72rem; font-family: var(--font-mono); color: var(--on-surface-dim); }
        .hook-id-display { font-size: .7rem; font-family: var(--font-mono); color: var(--on-surface-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .btn-delete   { background: none; border: 1px solid var(--outline-variant); border-radius: var(--radius-sm);
                        padding: .4rem .6rem; cursor: pointer; font-size: .875rem; transition: border-color 150ms; flex-shrink: 0; }
        .btn-delete:hover { border-color: var(--error); }

        .wh-empty     { text-align: center; padding: 4rem 2rem; display: flex; flex-direction: column; align-items: center; gap: .75rem; }
        .empty-icon   { font-size: 2.5rem; }
        .empty-title  { font-size: 1.125rem; font-weight: 600; color: var(--on-surface); }
        .empty-sub    { color: var(--on-surface-dim); max-width: 380px; font-size: .875rem; }

        .wh-loading   { display: flex; align-items: center; gap: .75rem; color: var(--on-surface-dim); padding: 2rem; }
        .spinner      { width: 20px; height: 20px; border: 2px solid var(--primary-dim);
                        border-top-color: var(--primary); border-radius: 50%; animation: spin 600ms linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media (max-width: 520px) { .form-row { grid-template-columns: 1fr; } }
      `}</style>
    </div>
  );
};

export default WebhooksPage;
