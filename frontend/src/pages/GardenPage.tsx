import React, { useState, useEffect, useCallback } from 'react';
import { useUI } from '../context/UIContext';
import { getApiBaseUrl } from '../lib/api';

interface PublicNote {
  id: string;
  title: string;
  slug: string;
  tags: string[];
  created_at: string;
  excerpt: string;
  is_public: boolean;
}

interface Note {
  id: string;
  title: string;
  tags: string[];
  created_at: string;
  is_public?: boolean;
}

const GardenPage: React.FC = () => {
  const { showToast } = useUI();

  const [tab, setTab]             = useState<'manage' | 'preview'>('manage');
  const [notes, setNotes]         = useState<Note[]>([]);
  const [publicSlugs, setPublicSlugs] = useState<Set<string>>(new Set());
  const [loading, setLoading]     = useState(true);
  const [toggling, setToggling]   = useState<string | null>(null);
  const [search, setSearch]       = useState('');
  const [gardenNotes, setGardenNotes] = useState<PublicNote[]>([]);

  const apiBase = getApiBaseUrl();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [notesRes, gardenRes] = await Promise.all([
        fetch('/api/notes?limit=500'),
        fetch('/api/garden', { headers: { Accept: 'application/json' } }),
      ]);
      const notesData  = await notesRes.json();
      const gardenData = await gardenRes.json();

      const allNotes: Note[] = Array.isArray(notesData) ? notesData : (notesData.notes || []);
      const gNotes: PublicNote[] = Array.isArray(gardenData) ? gardenData : [];

      setNotes(allNotes);
      setGardenNotes(gNotes);
      setPublicSlugs(new Set(gNotes.map(n => n.id)));
    } catch {
      showToast('Failed to load notes', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);

  const togglePublic = async (note: Note) => {
    const isPublic = publicSlugs.has(note.id);
    setToggling(note.id);
    try {
      const endpoint = isPublic
        ? `/api/garden/note/${note.id}/unpublish`
        : `/api/garden/note/${note.id}/publish`;
      const res = await fetch(endpoint, { method: 'PUT' });
      if (!res.ok) throw new Error(await res.text());

      setPublicSlugs(prev => {
        const next = new Set(prev);
        if (isPublic) next.delete(note.id); else next.add(note.id);
        return next;
      });
      showToast(isPublic ? 'Note unpublished' : '🌱 Note published to garden', 'success');
      load();
    } catch (err: any) {
      showToast(`Failed: ${err.message}`, 'error');
    } finally {
      setToggling(null);
    }
  };

  const filtered = notes.filter(n =>
    (n.title || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="garden-page">
      <div className="gd-header">
        <div>
          <h1>🌱 Public Garden</h1>
          <p>Selectively share notes as a public digital garden — with RSS, sitemap, and clean HTML.</p>
        </div>
        <a
          href={`${apiBase}/api/garden`}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-view-garden"
        >
          View Garden ↗
        </a>
      </div>

      <div className="gd-stats">
        <div className="stat-card">
          <div className="stat-num">{notes.length}</div>
          <div className="stat-label">Total notes</div>
        </div>
        <div className="stat-card accent">
          <div className="stat-num">{publicSlugs.size}</div>
          <div className="stat-label">Published</div>
        </div>
        <div className="stat-card">
          <div className="stat-num">{notes.length - publicSlugs.size}</div>
          <div className="stat-label">Private</div>
        </div>
        <a
          href={`${apiBase}/api/garden/rss`}
          target="_blank"
          rel="noopener noreferrer"
          className="stat-card link-card"
        >
          <div className="stat-num">📡</div>
          <div className="stat-label">RSS Feed</div>
        </a>
      </div>

      <div className="gd-tabs">
        {(['manage', 'preview'] as const).map(t => (
          <button
            key={t}
            className={`gd-tab ${tab === t ? 'active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'manage' ? '⚙ Manage' : '👁 Preview Garden'}
          </button>
        ))}
      </div>

      {tab === 'manage' && (
        <>
          <input
            className="gd-search"
            type="search"
            placeholder="Search notes…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {loading ? (
            <div className="gd-loading"><div className="spinner" />Loading notes…</div>
          ) : (
            <div className="gd-note-list">
              {filtered.map(n => {
                const isPublic = publicSlugs.has(n.id);
                return (
                  <div key={n.id} className={`gd-note-row ${isPublic ? 'public' : ''}`}>
                    <div className="gd-note-info">
                      <span className="gd-note-title">{n.title || 'Untitled'}</span>
                      {isPublic && <span className="pub-badge">🌱 Public</span>}
                    </div>
                    <button
                      className={`toggle-btn ${isPublic ? 'published' : ''}`}
                      onClick={() => togglePublic(n)}
                      disabled={toggling === n.id}
                    >
                      {toggling === n.id
                        ? '…'
                        : isPublic ? 'Unpublish' : 'Publish'}
                    </button>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <div className="gd-empty-list">No notes match "{search}"</div>
              )}
            </div>
          )}
        </>
      )}

      {tab === 'preview' && (
        <div className="gd-preview">
          {gardenNotes.length === 0 ? (
            <div className="gd-empty">
              <div className="empty-icon">🌱</div>
              <div className="empty-title">Your garden is empty</div>
              <div className="empty-sub">Switch to Manage and publish some notes to see them here.</div>
            </div>
          ) : (
            <div className="preview-grid">
              {gardenNotes.map(n => (
                <a
                  key={n.id}
                  href={`${apiBase}/api/garden/${n.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="preview-card"
                >
                  <div className="preview-title">{n.title}</div>
                  <div className="preview-excerpt">{n.excerpt}</div>
                  <div className="preview-tags">
                    {n.tags.slice(0, 3).map(t => (
                      <span key={t} className="preview-tag">{t}</span>
                    ))}
                  </div>
                  <div className="preview-date">{(n.created_at || '').slice(0, 10)}</div>
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      <style>{`
        .garden-page  { max-width: 820px; margin: 0 auto; padding: 0.5rem 0; display: flex; flex-direction: column; gap: 1.5rem; }
        .gd-header    { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
        .gd-header h1 { font-family: var(--font-serif); font-size: 2.25rem; font-weight: 400; margin-bottom: .3rem; }
        .gd-header p  { color: var(--on-surface-variant); font-size: .9rem; max-width: 500px; }
        .btn-view-garden { padding: .5rem 1rem; background: var(--surface-container-lowest); border: 1px solid var(--outline);
                           border-radius: var(--radius-md); color: var(--primary); font-size: .8125rem; font-weight: 600;
                           text-decoration: none; white-space: nowrap; transition: border-color 150ms, background 150ms; }
        .btn-view-garden:hover { border-color: var(--primary); background: var(--primary-dim); }

        .gd-stats  { display: grid; grid-template-columns: repeat(4, 1fr); gap: .75rem; }
        .stat-card { background: var(--surface-container); border: 1px solid var(--outline-variant);
                     border-radius: var(--radius-lg); padding: 1rem; text-align: center; box-shadow: var(--shadow-ambient); }
        .stat-card.accent { border-color: var(--primary-dim); background: var(--primary-container); }
        .stat-card.link-card { text-decoration: none; color: inherit; transition: border-color 150ms; cursor: pointer; }
        .stat-card.link-card:hover { border-color: var(--primary); }
        .stat-num  { font-family: var(--font-serif); font-size: 2rem; font-weight: 400; color: var(--primary); line-height: 1.1; }
        .stat-label{ font-size: .72rem; font-family: var(--font-mono); text-transform: uppercase; letter-spacing: .06em; color: var(--on-surface-dim); margin-top: .25rem; }

        .gd-tabs   { display: flex; gap: .5rem; }
        .gd-tab    { padding: .45rem 1.15rem; border-radius: var(--radius-full); border: 1px solid var(--outline-variant);
                     background: var(--surface-container); color: var(--on-surface-variant);
                     font-size: .8125rem; font-weight: 600; cursor: pointer; transition: all 150ms; }
        .gd-tab.active { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }

        .gd-search { width: 100%; padding: .6rem 1rem; background: var(--surface-container-lowest);
                     border: 1px solid var(--outline-variant); border-radius: var(--radius-full);
                     color: var(--on-surface); font-size: .875rem; outline: none; transition: border-color 150ms; }
        .gd-search:focus { border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-dim); }

        .gd-note-list { display: flex; flex-direction: column; gap: .5rem; }
        .gd-note-row  { display: flex; align-items: center; justify-content: space-between; gap: 1rem;
                        padding: .8rem 1rem; background: var(--surface-container);
                        border: 1px solid var(--outline-variant); border-radius: var(--radius-md); transition: border-color 150ms; }
        .gd-note-row.public { border-color: var(--secondary-dim); }
        .gd-note-info { display: flex; align-items: center; gap: .6rem; min-width: 0; flex: 1; }
        .gd-note-title{ font-size: .9rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--on-surface); }
        .pub-badge    { background: var(--secondary-container); color: var(--on-secondary-container); border-radius: 999px; padding: 1px 8px; font-size: .6875rem; font-weight: 600; flex-shrink: 0; }
        .toggle-btn   { padding: .35rem .875rem; border-radius: var(--radius-sm); border: 1px solid var(--outline);
                        background: var(--surface-container-lowest); color: var(--on-surface); font-size: .78rem;
                        font-weight: 600; cursor: pointer; white-space: nowrap; transition: all 150ms; }
        .toggle-btn:hover    { border-color: var(--primary); color: var(--primary); }
        .toggle-btn.published{ background: var(--error-container); border-color: var(--error); color: var(--error); }
        .toggle-btn:disabled { opacity: .5; cursor: not-allowed; }
        .gd-empty-list{ text-align: center; padding: 2rem; color: var(--on-surface-dim); font-size: .875rem; }

        .preview-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .875rem; }
        .preview-card { display: flex; flex-direction: column; gap: .45rem; padding: 1rem 1.125rem;
                        background: var(--surface-container); border: 1px solid var(--outline-variant);
                        border-radius: var(--radius-lg); text-decoration: none; color: inherit; transition: border-color 150ms, transform 150ms; }
        .preview-card:hover { border-color: var(--primary); transform: translateY(-2px); }
        .preview-title  { font-weight: 600; font-size: .9375rem; color: var(--on-surface); }
        .preview-excerpt{ font-size: .8rem; color: var(--on-surface-variant); display: -webkit-box;
                          -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        .preview-tags   { display: flex; gap: .35rem; flex-wrap: wrap; }
        .preview-tag    { background: var(--primary-container); color: var(--on-primary-container); border-radius: 999px;
                          padding: 1px 7px; font-size: .65rem; font-weight: 600; }
        .preview-date   { font-size: .7rem; font-family: var(--font-mono); color: var(--on-surface-dim); margin-top: auto; }

        .gd-empty      { text-align: center; padding: 4rem 2rem; display: flex; flex-direction: column; align-items: center; gap: .75rem; }
        .empty-icon    { font-size: 2.5rem; }
        .empty-title   { font-size: 1.125rem; font-weight: 600; color: var(--on-surface); }
        .empty-sub     { color: var(--on-surface-dim); max-width: 360px; font-size: .875rem; }

        .gd-loading { display: flex; align-items: center; gap: .75rem; color: var(--on-surface-dim); padding: 2rem; }
        .spinner    { width: 20px; height: 20px; border: 2px solid var(--primary-dim);
                      border-top-color: var(--primary); border-radius: 50%; animation: spin 600ms linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media (max-width: 540px) { .gd-stats { grid-template-columns: repeat(2, 1fr); } .preview-grid { grid-template-columns: 1fr; } }
      `}</style>
    </div>
  );
};

export default GardenPage;
