import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Pin, Trash2, CheckSquare, X, Link2, FileText, Plus, AlertCircle, ArrowUpRight, Sparkles } from 'lucide-react';
import { apiUrl } from '../lib/api';
import { getActiveModel } from '../lib/models';
import FileUploadModal from '../components/FileUploadModal';

interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  created_at: string;
  is_pinned: boolean;
}

function ConfirmDialog({
  message,
  confirmLabel = 'Delete',
  onConfirm,
  onCancel,
}: {
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Confirm action"
      style={{
        position: 'fixed', inset: 0, zIndex: 200,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <button
        type="button"
        aria-label="Close confirmation dialog"
        onClick={onCancel}
        style={{
          position: 'fixed', inset: 0, width: '100%', height: '100%',
          border: 'none', padding: 0,
          background: 'rgba(10,9,8,0.62)', backdropFilter: 'blur(8px)',
        }}
      />
      <div
        className="animate-slide-up nv-bento-card"
        style={{ position: 'relative', zIndex: 1, padding: 28, maxWidth: 400, width: '90%', border: '1px solid var(--outline)' }}
      >
        <div style={{ display: 'flex', gap: 12, marginBottom: 20 }}>
          <AlertCircle size={20} style={{ color: 'var(--error)', flexShrink: 0, marginTop: 2 }} />
          <p style={{ fontSize: '0.875rem', lineHeight: 1.6, color: 'var(--on-surface)' }}>{message}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className="btn"
            style={{ background: 'var(--error)', color: '#fff', boxShadow: 'none' }}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function Toast({ message, type = 'error' }: { message: string; type?: 'error' | 'success' | 'info' }) {
  const color = type === 'error' ? 'var(--error)' : type === 'success' ? 'var(--secondary)' : 'var(--primary)';
  return (
    <div
      className="animate-fade-in glass-panel"
      style={{
        position: 'fixed', bottom: 24, right: 24, zIndex: 300,
        padding: '11px 16px',
        borderLeft: `3px solid ${color}`,
        color: 'var(--on-surface)', fontSize: '0.8125rem',
        display: 'flex', alignItems: 'center', gap: 8, maxWidth: 360,
      }}
    >
      <AlertCircle size={14} style={{ color, flexShrink: 0 }} />
      {message}
    </div>
  );
}

function getErrorMessage(status: number) {
  if (status === 401) return 'Sign in required.';
  if (status === 403) return 'Access denied.';
  return `Request failed with status ${status}.`;
}

function timeAgo(dateStr: string) {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  if (diff <= 0) return 'Just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function NoteList() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [importUrlStr, setImportUrlStr] = useState('');
  const [importing, setImporting] = useState(false);
  const [collections, setCollections] = useState<any[]>([]);
  const [selectedCol, setSelectedCol] = useState('');
  const [selectedNotes, setSelectedNotes] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [captureTab, setCaptureTab] = useState('url');
  const [aiSummarize, setAiSummarize] = useState(true);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const [confirmDeleteNote, setConfirmDeleteNote] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'error' | 'success' | 'info' } | null>(null);

  const showToast = (msg: string, type: 'error' | 'success' | 'info' = 'info') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  const fetchCollections = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/collections'));
      if (!res.ok) throw new Error(getErrorMessage(res.status));
      const data = await res.json();
      setCollections(Array.isArray(data) ? data : []);
      setCollectionsError(null);
    } catch (e) {
      console.error(e);
      setCollections([]);
      setCollectionsError(e instanceof Error ? e.message : 'Failed to load collections.');
    }
  }, []);

  const fetchNotes = useCallback(async (query?: string) => {
    if (query && query.trim()) {
      try {
        const res = await fetch(apiUrl('/api/search'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, limit: 20 }),
        });
        if (!res.ok) throw new Error(getErrorMessage(res.status));
        const data = await res.json();
        setNotes(Array.isArray(data) ? data : []);
        setNotesError(null);
      } catch (e) {
        console.error(e);
        setNotes([]);
        setNotesError(e instanceof Error ? e.message : 'Search failed.');
      }
    } else {
      try {
        const res = await fetch(apiUrl('/api/notes'));
        if (!res.ok) throw new Error(getErrorMessage(res.status));
        const data = await res.json();
        setNotes(Array.isArray(data) ? data : []);
        setNotesError(null);
      } catch (err) {
        console.error(err);
        setNotes([]);
        setNotesError(err instanceof Error ? err.message : 'Failed to load notes.');
      }
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q');
    if (q) { setSearchQuery(q); setDebouncedQuery(q); }
    fetchCollections();
  }, [fetchCollections]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => { fetchNotes(debouncedQuery); }, [debouncedQuery, fetchNotes]);

  const handleImport = async () => {
    if (!importUrlStr.trim()) return;
    setImporting(true);
    try {
      const res = await fetch(apiUrl('/api/import/url'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: importUrlStr,
          model: getActiveModel(),
          ai_summarize: aiSummarize,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      setImportUrlStr('');
      setShowCaptureModal(false);
      await fetchNotes(debouncedQuery);
      showToast('URL imported successfully!', 'success');
    } catch (e: any) {
      showToast(`Import failed: ${e.message}`, 'error');
    } finally {
      setImporting(false);
    }
  };

  const deleteNote = async (id: string) => {
    try {
      const res = await fetch(apiUrl(`/api/notes/${id}`), { method: 'DELETE' });
      if (res.ok) {
        fetchNotes(debouncedQuery);
        showToast('Note moved to trash.', 'success');
      }
    } catch (e) {
      console.error(e);
      showToast('Failed to delete note.', 'error');
    }
  };

  const togglePin = async (id: string, isPinned: boolean) => {
    try {
      const res = await fetch(apiUrl(`/api/notes/${id}`), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_pinned: !isPinned }),
      });
      if (res.ok) fetchNotes(debouncedQuery);
    } catch (e) { console.error(e); }
  };

  const toggleNoteSelection = (id: string) => {
    const newSelected = new Set(selectedNotes);
    if (newSelected.has(id)) newSelected.delete(id); else newSelected.add(id);
    setSelectedNotes(newSelected);
  };

  const selectAll = () => setSelectedNotes(new Set(sortedNotes.map((n) => n.id)));
  const deselectAll = () => setSelectedNotes(new Set());

  const bulkDelete = async () => {
    const results = await Promise.allSettled(
      Array.from(selectedNotes).map((id) =>
        fetch(apiUrl(`/api/notes/${id}`), { method: 'DELETE' })
      )
    );
    const failed = results.filter((r) => r.status === 'rejected' || (r.status === 'fulfilled' && !r.value.ok)).length;
    if (failed === 0) {
      showToast(`${selectedNotes.size} notes moved to trash.`, 'success');
    } else if (failed < selectedNotes.size) {
      showToast(`${selectedNotes.size - failed} moved, ${failed} failed.`, 'error');
    } else {
      showToast('Failed to delete notes.', 'error');
    }
    setSelectedNotes(new Set());
    setConfirmBulkDelete(false);
    fetchNotes(debouncedQuery);
  };

  const bulkPin = async (pin: boolean) => {
    const results = await Promise.allSettled(
      Array.from(selectedNotes).map((id) =>
        fetch(apiUrl(`/api/notes/${id}`), {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_pinned: pin }),
        })
      )
    );
    const failed = results.filter((r) => r.status === 'rejected' || (r.status === 'fulfilled' && !r.value.ok)).length;
    if (failed > 0) {
      showToast(`${failed} note${failed > 1 ? 's' : ''} failed to ${pin ? 'pin' : 'unpin'}.`, 'error');
    }
    setSelectedNotes(new Set());
    fetchNotes(debouncedQuery);
  };

  const collectionLookup = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const collection of Array.isArray(collections) ? collections : []) {
      map.set(collection.id.toString(), new Set((collection.notes ?? []).map((cn: any) => cn.id)));
    }
    return map;
  }, [collections]);

  const filteredNotes = useMemo(() => {
    if (!selectedCol) return notes;
    const noteIds = collectionLookup.get(selectedCol);
    if (!noteIds) return notes;
    return notes.filter((n) => noteIds.has(n.id));
  }, [collectionLookup, notes, selectedCol]);

  const sortedNotes = useMemo(
    () =>
      [...filteredNotes].sort((a, b) => {
        if (a.is_pinned && !b.is_pinned) return -1;
        if (!a.is_pinned && b.is_pinned) return 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }),
    [filteredNotes]
  );

  return (
    <>
      {confirmDeleteNote && (
        <ConfirmDialog
          message="Move this note to trash? You can restore it later."
          confirmLabel="Move to Trash"
          onConfirm={() => { void deleteNote(confirmDeleteNote); setConfirmDeleteNote(null); }}
          onCancel={() => setConfirmDeleteNote(null)}
        />
      )}
      {confirmBulkDelete && (
        <ConfirmDialog
          message={`Move ${selectedNotes.size} note${selectedNotes.size > 1 ? 's' : ''} to trash? You can restore them later.`}
          confirmLabel="Move to Trash"
          onConfirm={bulkDelete}
          onCancel={() => setConfirmBulkDelete(false)}
        />
      )}
      {toast && <Toast message={toast.msg} type={toast.type} />}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 1280, width: '100%', margin: '0 auto' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
          <div>
            <span className="label-xs" style={{ color: 'var(--primary)', display: 'block', marginBottom: 4 }}>
              Knowledge Vault
            </span>
            <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '2.4rem', fontWeight: 400, lineHeight: 1.05, marginBottom: 4 }}>
              Notes
            </h1>
            <p className="mono" style={{ fontSize: '0.72rem', color: 'var(--on-surface-dim)' }}>
              {sortedNotes.length > 0 ? `${sortedNotes.length} note${sortedNotes.length !== 1 ? 's' : ''} indexed` : 'Empty vault'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn-secondary" disabled={sortedNotes.length === 0} onClick={() => setBulkMode(!bulkMode)}>
              <CheckSquare size={14} />
              {bulkMode ? 'Done' : 'Select'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setShowCaptureModal(true)}>
              <Plus size={14} /> Capture URL
            </button>
            <Link to="/notes/new" className="btn" style={{ textDecoration: 'none' }}>
              <FileText size={14} /> New Note
            </Link>
          </div>
        </div>

        {/* Bulk toolbar */}
        {bulkMode && selectedNotes.size > 0 && (
          <div
            className="nv-bento-card"
            style={{
              display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap',
              padding: '10px 16px',
              background: 'var(--primary-container)',
              borderColor: 'var(--primary-dim)',
            }}
          >
            <span className="mono" style={{ color: 'var(--on-primary-container)', fontSize: '0.75rem', fontWeight: 600, marginRight: 6 }}>
              {selectedNotes.size} selected
            </span>
            <button type="button" className="btn-ghost" onClick={selectAll} style={{ fontSize: '0.75rem' }}>All</button>
            <button type="button" className="btn-ghost" onClick={deselectAll} style={{ fontSize: '0.75rem' }}>Clear</button>
            <button type="button" className="btn-ghost" onClick={() => bulkPin(true)} style={{ fontSize: '0.75rem' }}>
              <Pin size={12} /> Pin
            </button>
            <button type="button" className="btn-ghost" onClick={() => bulkPin(false)} style={{ fontSize: '0.75rem' }}>Unpin</button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setConfirmBulkDelete(true)}
              style={{ fontSize: '0.75rem', color: 'var(--error)', marginLeft: 'auto' }}
            >
              <Trash2 size={12} /> Trash
            </button>
          </div>
        )}

        {/* Search & filter bar */}
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 10,
              background: 'var(--surface-container-lowest)',
              border: '1px solid var(--outline-variant)',
              borderRadius: 'var(--radius-full)', padding: '9px 16px',
              flex: '1 1 280px',
            }}
          >
            <Search size={16} style={{ color: 'var(--on-surface-dim)', flexShrink: 0 }} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search semantic meaning + keywords…"
              style={{
                background: 'transparent', border: 'none', outline: 'none',
                color: 'var(--on-surface)', fontSize: '0.84375rem',
                fontFamily: 'var(--font-body)', width: '100%',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                style={{ background: 'transparent', border: 'none', color: 'var(--on-surface-dim)', cursor: 'pointer', padding: 2 }}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <select
            className="input"
            value={selectedCol}
            onChange={(e) => setSelectedCol(e.target.value)}
            style={{ width: 200, fontSize: '0.78125rem', padding: '9px 14px', borderRadius: 'var(--radius-full)' }}
          >
            <option value="">All Collections</option>
            {collections.map((c) => <option key={c.id} value={c.id.toString()}>{c.name}</option>)}
          </select>
        </div>

        {(collectionsError || notesError) && (
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '12px 16px', borderRadius: 'var(--radius-lg)',
              background: 'var(--error-container)', border: '1px solid var(--error)',
              fontSize: '0.8125rem', color: 'var(--on-surface)',
            }}
          >
            <AlertCircle size={15} style={{ color: 'var(--error)', flexShrink: 0 }} />
            <span>{notesError ?? collectionsError}</span>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => { fetchNotes(debouncedQuery); fetchCollections(); }}
              style={{ marginLeft: 'auto', fontSize: '0.75rem' }}
            >
              Retry
            </button>
          </div>
        )}

        {/* Notes Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
            gap: 14,
          }}
        >
          {sortedNotes.length === 0 ? (
            <div
              className="nv-bento-card"
              style={{
                gridColumn: '1 / -1', padding: '56px 24px', textAlign: 'center',
                color: 'var(--on-surface-dim)', fontSize: '0.875rem',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
              }}
            >
              <Sparkles size={22} style={{ color: 'var(--primary)', opacity: 0.7 }} />
              <div style={{ color: 'var(--on-surface)', fontWeight: 600 }}>
                {searchQuery ? 'No matching notes found' : 'No notes yet'}
              </div>
              <p style={{ maxWidth: 340, fontSize: '0.8125rem' }}>
                {searchQuery ? 'Try broadening your keywords or checking another collection.' : 'Start building your second brain with your first captured thought.'}
              </p>
              {!searchQuery && (
                <Link to="/notes/new" className="btn" style={{ marginTop: 6, textDecoration: 'none' }}>
                  <FileText size={13} /> Create First Note
                </Link>
              )}
            </div>
          ) : (
            sortedNotes.map((note) => (
              <article
                key={note.id}
                className="animate-fade-in nv-bento-card"
                style={{
                  position: 'relative',
                  padding: '16px 18px',
                  borderRadius: 'var(--radius-lg)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  borderColor: note.is_pinned ? 'var(--tertiary)' : 'var(--outline-variant)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = note.is_pinned ? 'var(--tertiary)' : 'var(--primary)';
                  e.currentTarget.style.transform = 'translateY(-2px)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = note.is_pinned ? 'var(--tertiary)' : 'var(--outline-variant)';
                  e.currentTarget.style.transform = 'translateY(0)';
                }}
              >
                {/* Top metadata & action row (no overlap with title!) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {bulkMode && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${note.title}`}
                      checked={selectedNotes.has(note.id)}
                      onChange={() => toggleNoteSelection(note.id)}
                      style={{ width: 15, height: 15, cursor: 'pointer', accentColor: 'var(--primary)' }}
                    />
                  )}
                  <span className="mono" style={{ fontSize: '0.625rem', color: 'var(--on-surface-dim)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {note.is_pinned && <Pin size={10} style={{ color: 'var(--tertiary)' }} />}
                    {note.created_at ? timeAgo(note.created_at) : 'Note'}
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 2 }}>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); void togglePin(note.id, note.is_pinned); }}
                      aria-label={note.is_pinned ? 'Unpin note' : 'Pin note'}
                      title={note.is_pinned ? 'Unpin' : 'Pin'}
                      style={{
                        background: 'transparent', border: 'none',
                        color: note.is_pinned ? 'var(--tertiary)' : 'var(--on-surface-dim)',
                        cursor: 'pointer', padding: 4, borderRadius: 5,
                        opacity: note.is_pinned ? 1 : 0.65,
                      }}
                    >
                      <Pin size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteNote(note.id); }}
                      aria-label="Move note to trash"
                      title="Move to trash"
                      style={{
                        background: 'transparent', border: 'none',
                        color: 'var(--error)', cursor: 'pointer', padding: 4, borderRadius: 5,
                        opacity: 0.65,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Body Link */}
                <Link to={`/notes/${note.id}`} style={{ textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                  <h3 style={{
                    fontSize: '0.96875rem', fontWeight: 600, color: 'var(--on-surface)',
                    lineHeight: 1.3, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8,
                  }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{note.title || 'Untitled'}</span>
                    <ArrowUpRight size={14} style={{ color: 'var(--on-surface-dim)', flexShrink: 0, marginTop: 2, opacity: 0.6 }} />
                  </h3>
                  <p style={{
                    fontSize: '0.8125rem', color: 'var(--on-surface-variant)',
                    lineHeight: 1.52, overflow: 'hidden', display: '-webkit-box',
                    WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as const,
                    flex: 1,
                  }}>
                    {note.content ? note.content.replace(/[#*`>]/g, '').substring(0, 150) : 'Empty note'}
                  </p>
                  {note.tags && note.tags.length > 0 && (
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 2 }}>
                      {note.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="tag" style={{ fontSize: '0.625rem', padding: '1px 7px' }}>
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </Link>
              </article>
            ))
          )}
        </div>
      </div>

      {/* Capture Modal */}
      {showCaptureModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Capture Knowledge"
          style={{
            position: 'fixed', inset: 0, zIndex: 100,
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
        >
          <button
            type="button"
            aria-label="Close capture modal"
            onClick={() => setShowCaptureModal(false)}
            style={{
              position: 'fixed', inset: 0, width: '100%', height: '100%',
              border: 'none', padding: 0,
              background: 'rgba(10, 9, 8, 0.65)', backdropFilter: 'blur(10px)',
            }}
          />
          <div
            className="animate-slide-up nv-bento-card"
            style={{
              width: '100%', maxWidth: 540,
              borderRadius: 'var(--radius-xl)', padding: 28, position: 'relative', zIndex: 1,
              border: '1px solid var(--outline)',
            }}
          >
            <button
              type="button"
              aria-label="Close modal"
              onClick={() => setShowCaptureModal(false)}
              style={{
                position: 'absolute', top: 16, right: 16,
                background: 'transparent', border: 'none',
                color: 'var(--on-surface-dim)', cursor: 'pointer', padding: 4,
              }}
            >
              <X size={18} />
            </button>

            <span className="label-xs" style={{ color: 'var(--primary)', display: 'block', marginBottom: 4 }}>
              Web Clipper
            </span>
            <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.85rem', fontWeight: 400, marginBottom: 16 }}>
              Capture Knowledge
            </h2>

            <div style={{ display: 'flex', gap: 6, marginBottom: 20, borderBottom: '1px solid var(--outline-variant)', paddingBottom: 10 }}>
              {[
                { key: 'url', label: 'Article URL' },
                { key: 'youtube', label: 'YouTube' },
                { key: 'upload', label: 'File Upload' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    if (tab.key === 'upload') {
                      setShowCaptureModal(false);
                      setUploadModalOpen(true);
                    } else {
                      setCaptureTab(tab.key);
                    }
                  }}
                  style={{
                    background: captureTab === tab.key ? 'var(--primary-container)' : 'transparent',
                    border: 'none', borderRadius: 'var(--radius-full)',
                    color: captureTab === tab.key ? 'var(--on-primary-container)' : 'var(--on-surface-variant)',
                    fontWeight: captureTab === tab.key ? 600 : 500,
                    fontSize: '0.78125rem', cursor: 'pointer', padding: '5px 14px',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {(captureTab === 'url' || captureTab === 'youtube') && (
              <div>
                <span className="label-sm" style={{ marginBottom: 8, display: 'block' }}>
                  {captureTab === 'youtube' ? 'YouTube Link' : 'Source Link'}
                </span>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8, flex: 1,
                    background: 'var(--surface-container-lowest)',
                    border: '1px solid var(--outline-variant)',
                    borderRadius: 'var(--radius-md)', padding: '10px 14px',
                  }}>
                    <Link2 size={16} style={{ color: 'var(--on-surface-dim)', flexShrink: 0 }} />
                    <input
                      value={importUrlStr}
                      onChange={(e) => setImportUrlStr(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void handleImport(); }}
                      placeholder={captureTab === 'youtube' ? 'https://youtube.com/watch?v=...' : 'https://example.com/article-to-save'}
                      style={{
                        background: 'transparent', border: 'none', outline: 'none',
                        color: 'var(--on-surface)', fontSize: '0.84375rem',
                        fontFamily: 'var(--font-body)', width: '100%',
                      }}
                    />
                  </div>
                  <button type="button" className="btn" onClick={handleImport} disabled={importing || !importUrlStr.trim()} style={{ padding: '10px 16px' }}>
                    {importing ? 'Fetching…' : 'Import'}
                  </button>
                </div>

                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--outline-variant)',
                  flexWrap: 'wrap', gap: 12,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div
                      role="switch"
                      aria-checked={aiSummarize}
                      tabIndex={0}
                      onClick={() => setAiSummarize(!aiSummarize)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAiSummarize(!aiSummarize); } }}
                      style={{
                        width: 36, height: 20, borderRadius: 10,
                        background: aiSummarize ? 'var(--secondary)' : 'var(--surface-container-highest)',
                        padding: 2, cursor: 'pointer', transition: 'background 200ms',
                      }}
                    >
                      <div style={{
                        width: 16, height: 16, borderRadius: '50%',
                        background: 'white', marginLeft: aiSummarize ? 16 : 0,
                        transition: 'margin 200ms',
                      }} />
                    </div>
                    <span style={{ fontSize: '0.8125rem', color: 'var(--on-surface-variant)' }}>
                      AI will summarize on import
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn-ghost" onClick={() => setShowCaptureModal(false)}>Cancel</button>
                    <button type="button" className="btn" onClick={handleImport} disabled={importing || !importUrlStr.trim()}>
                      Save to Inbox
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {uploadModalOpen && (
        <FileUploadModal onClose={() => setUploadModalOpen(false)} />
      )}
    </>
  );
}
