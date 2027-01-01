import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Sparkles, X, PenTool, Shuffle, Search, Brain, AlertCircle,
  Inbox, RefreshCw, Zap, ArrowRight, BookOpen, ArrowUpRight,
  Network, FileText,
} from 'lucide-react';
import { apiUrl } from '../lib/api';
import MomentumPanel from '../components/MomentumPanel';
import ResurfacingWidgets from '../components/ResurfacingWidgets';
import WeeklyDigest from '../components/WeeklyDigest';
import FocusModeBar from '../components/FocusModeBar';

function getErrorMessage(status: number) {
  if (status === 401) return 'Sign in required to load dashboard.';
  if (status === 403) return 'Access denied. Check API permissions.';
  return `Request failed with status ${status}.`;
}

function friendlyFetchError(err: unknown, fallback: string) {
  if (err instanceof TypeError || (err instanceof Error && /failed to fetch/i.test(err.message))) {
    return 'Local backend is offline. Start the Second Brain server to load your notes and insights.';
  }
  return err instanceof Error ? err.message : fallback;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatDateLabel(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function timeAgo(dateStr?: string): string {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  if (diff <= 0) return 'now';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [insights, setInsights] = useState<any[]>([]);
  const [showWeeklyDigest, setShowWeeklyDigest] = useState(false);
  const [recentNotes, setRecentNotes] = useState<any[]>([]);
  const [generating, setGenerating] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [recentNotesError, setRecentNotesError] = useState<string | null>(null);
  const [todayStats, setTodayStats] = useState<{
    captured_today: number;
    connected_notes: number;
    due_review: number;
    total_notes: number;
  } | null>(null);

  const greeting = useMemo(() => getGreeting(), []);
  const dateLabel = useMemo(() => formatDateLabel(), []);

  useEffect(() => {
    void fetchInsights();
    void fetchRecentNotes();
    fetch(apiUrl('/api/inbox/stats'))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setTodayStats(d); })
      .catch(console.error);
  }, []);

  const fetchInsights = async () => {
    try {
      const res = await fetch(apiUrl('/api/insights'));
      if (!res.ok) throw new Error(getErrorMessage(res.status));
      const data = await res.json();
      setInsights(Array.isArray(data) ? data : []);
      setInsightsError(null);
    } catch (e) {
      console.error(e);
      setInsights([]);
      setInsightsError(friendlyFetchError(e, 'Failed to load insights.'));
    }
  };

  const fetchRecentNotes = async () => {
    try {
      const res = await fetch(apiUrl('/api/notes?limit=10'));
      if (!res.ok) throw new Error(getErrorMessage(res.status));
      const data = await res.json();
      setRecentNotes(Array.isArray(data) ? data.slice(0, 8) : []);
      setRecentNotesError(null);
    } catch (e) {
      console.error(e);
      setRecentNotes([]);
      setRecentNotesError(friendlyFetchError(e, 'Failed to load recent notes.'));
    }
  };

  const generateDigest = async () => {
    setGenerating(true);
    try {
      await fetch(apiUrl('/api/insights/generate'), { method: 'POST' });
      await fetchInsights();
      setTimeout(() => setGenerating(false), 1600);
    } catch (e) {
      console.error(e);
      setGenerating(false);
    }
  };

  const dismissInsight = async (id: number) => {
    try {
      await fetch(apiUrl(`/api/insights/${id}`), { method: 'DELETE' });
      await fetchInsights();
    } catch (e) {
      console.error(e);
    }
  };

  const handleSurprise = async () => {
    try {
      const res = await fetch(apiUrl('/api/notes?limit=50'));
      if (!res.ok) throw new Error('Failed to fetch notes');
      const notes = await res.json();
      if (!Array.isArray(notes) || notes.length === 0) {
        navigate('/notes');
        return;
      }
      const rand = notes[Math.floor(Math.random() * notes.length)];
      navigate(`/notes/${rand.id}`);
    } catch {
      if (recentNotes.length > 0) {
        navigate(`/notes/${recentNotes[Math.floor(Math.random() * recentNotes.length)].id}`);
      } else {
        navigate('/notes');
      }
    }
  };

  const quickActions = [
    {
      icon: PenTool,
      label: 'Capture Thought',
      desc: 'Open block editor',
      shortcut: 'Ctrl N',
      accent: 'var(--primary)',
      bg: 'var(--primary-container)',
      action: () => navigate('/notes/new'),
    },
    {
      icon: Brain,
      label: 'Ask Your Brain',
      desc: 'Synthesize with AI',
      shortcut: 'AI RAG',
      accent: 'var(--secondary)',
      bg: 'var(--secondary-container)',
      action: () => navigate('/ask'),
    },
    {
      icon: Search,
      label: 'Search Vault',
      desc: 'FTS5 + semantic',
      shortcut: 'Ctrl K',
      accent: 'var(--tertiary)',
      bg: 'var(--tertiary-container)',
      action: () => navigate('/notes'),
    },
    {
      icon: Shuffle,
      label: 'Serendipity',
      desc: 'Resurface a note',
      shortcut: 'Random',
      accent: 'var(--on-surface)',
      bg: 'var(--surface-container-high)',
      action: handleSurprise,
    },
  ];

  const nextAction = useMemo(() => {
    if (!todayStats) return null;
    if (todayStats.captured_today > 0 && todayStats.connected_notes === 0) {
      return {
        icon: <Inbox size={15} />,
        label: 'You have unprocessed notes waiting in Inbox.',
        href: '/inbox',
        cta: 'Triage Inbox',
      };
    }
    if (todayStats.due_review > 0) {
      return {
        icon: <RefreshCw size={15} />,
        label: `${todayStats.due_review} note${todayStats.due_review > 1 ? 's' : ''} ready for spaced repetition review.`,
        href: '/review',
        cta: 'Review Now',
      };
    }
    if (todayStats.captured_today > 0) {
      return {
        icon: <Brain size={15} />,
        label: 'Connect or interrogate today’s captures with Ask Brain.',
        href: '/ask',
        cta: 'Ask Brain',
      };
    }
    return {
      icon: <PenTool size={15} />,
      label: 'Start a fresh note to build momentum in your vault today.',
      href: '/notes/new',
      cta: 'Write Note',
    };
  }, [todayStats]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, maxWidth: 1280, width: '100%', margin: '0 auto' }}>
      {/* ═══ Editorial Hero Masthead ═══ */}
      <section
        className="nv-bento-card"
        style={{
          padding: '28px 32px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: 20,
          background:
            'linear-gradient(125deg, var(--primary-container) 0%, var(--surface-container) 48%, var(--surface-container) 100%)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div style={{ maxWidth: 620, position: 'relative', zIndex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <span className="label-xs" style={{ color: 'var(--primary)' }}>
              {dateLabel}
            </span>
            {todayStats && (
              <span
                className="mono"
                style={{
                  fontSize: '0.625rem',
                  color: 'var(--on-surface-dim)',
                  padding: '2px 8px',
                  borderRadius: 'var(--radius-full)',
                  background: 'var(--surface-container-lowest)',
                  border: '1px solid var(--outline-variant)',
                }}
              >
                {todayStats.total_notes} notes indexed
              </span>
            )}
          </div>
          <h1
            style={{
              fontFamily: 'var(--font-serif)',
              fontSize: 'clamp(2.1rem, 3.6vw, 3rem)',
              fontWeight: 400,
              lineHeight: 1.04,
              letterSpacing: '-0.02em',
              marginBottom: 8,
            }}
          >
            {greeting}, <em style={{ fontStyle: 'italic', color: 'var(--primary)' }}>thinker.</em>
          </h1>
          <p style={{ fontSize: '0.9rem', color: 'var(--on-surface-variant)', maxWidth: 520 }}>
            A quiet, local-first sanctuary for capturing ideas, linking concepts, and revisiting what matters.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', position: 'relative', zIndex: 1 }}>
          <FocusModeBar />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowWeeklyDigest(true)}
            style={{ borderRadius: 'var(--radius-full)', padding: '6px 14px', fontSize: '0.75rem' }}
          >
            <BookOpen size={13} /> Weekly Digest
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => navigate('/notes/new')}
            style={{ borderRadius: 'var(--radius-full)', padding: '7px 16px', fontSize: '0.75rem' }}
          >
            <PenTool size={13} /> New Note
          </button>
        </div>
      </section>

      {/* Error Banner */}
      {(insightsError || recentNotesError) && (
        <div
          style={{
            borderRadius: 'var(--radius-lg)',
            padding: '12px 16px',
            background: 'var(--error-container)',
            border: '1px solid var(--error)',
            fontSize: '0.8125rem',
            color: 'var(--on-surface)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <AlertCircle size={15} style={{ color: 'var(--error)', flexShrink: 0 }} />
          <span style={{ flex: 1 }}>{insightsError ?? recentNotesError}</span>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => { void fetchInsights(); void fetchRecentNotes(); }}
            style={{ fontSize: '0.75rem', flexShrink: 0 }}
          >
            Retry
          </button>
        </div>
      )}

      {/* ═══ Quick Action Studio Strip ═══ */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 12,
        }}
      >
        {quickActions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.label}
              type="button"
              onClick={action.action}
              className="nv-bento-card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                gap: 12,
                padding: '16px 18px',
                cursor: 'pointer',
                textAlign: 'left',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.borderColor = 'var(--primary)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.borderColor = 'var(--outline-variant)';
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    background: action.bg,
                    color: action.accent,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    border: '1px solid var(--outline-variant)',
                  }}
                >
                  <Icon size={17} strokeWidth={1.9} />
                </div>
                <span className="kbd-chip">{action.shortcut}</span>
              </div>
              <div style={{ minWidth: 0, width: '100%' }}>
                <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--on-surface)', marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {action.label}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--on-surface-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {action.desc}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* ═══ Row 1 Bento: Daily Pipeline + Momentum ═══ */}
      <div className="nv-bento-grid">
        {todayStats && (
          <div
            className="nv-bento-card"
            style={{
              gridColumn: 'span 7 / span 7',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid var(--outline-variant)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Zap size={15} style={{ color: 'var(--primary)' }} />
              <span style={{ fontWeight: 600, fontSize: '0.84375rem' }}>
                Today’s Knowledge Flow
              </span>
              <span
                className="mono"
                style={{
                  marginLeft: 'auto',
                  fontSize: '0.6875rem',
                  color: 'var(--on-surface-dim)',
                }}
              >
                {todayStats.total_notes} total
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto 1fr auto 1fr',
                padding: '22px 24px 18px',
                gap: 10,
                alignItems: 'center',
                flex: 1,
              }}
            >
              {/* Capture */}
              <button
                type="button"
                onClick={() => navigate('/notes/new')}
                style={{
                  textAlign: 'center',
                  cursor: 'pointer',
                  background: 'transparent',
                  border: 'none',
                  padding: 8,
                  borderRadius: 'var(--radius-md)',
                }}
              >
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    margin: '0 auto 10px',
                    background: todayStats.captured_today > 0 ? 'var(--primary)' : 'var(--surface-container-high)',
                    color: todayStats.captured_today > 0 ? 'var(--on-primary)' : 'var(--on-surface-dim)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: todayStats.captured_today > 0 ? 'var(--shadow-glow)' : 'none',
                    transition: 'transform 180ms',
                  }}
                >
                  <PenTool size={20} />
                </div>
                <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--on-surface)', marginBottom: 2 }}>
                  Capture
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: '0.6875rem',
                    color: todayStats.captured_today > 0 ? 'var(--secondary)' : 'var(--on-surface-dim)',
                  }}
                >
                  {todayStats.captured_today > 0 ? `${todayStats.captured_today} today` : '+ Add note'}
                </div>
              </button>

              <ArrowRight size={15} style={{ color: 'var(--on-surface-dim)', opacity: 0.45 }} />

              {/* Connect */}
              <button
                type="button"
                onClick={() => navigate('/graph')}
                style={{
                  textAlign: 'center',
                  cursor: 'pointer',
                  background: 'transparent',
                  border: 'none',
                  padding: 8,
                  borderRadius: 'var(--radius-md)',
                }}
              >
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    margin: '0 auto 10px',
                    background: todayStats.connected_notes > 0 ? 'var(--secondary)' : 'var(--surface-container-high)',
                    color: todayStats.connected_notes > 0 ? 'var(--on-secondary)' : 'var(--on-surface-dim)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'transform 180ms',
                  }}
                >
                  <Network size={20} />
                </div>
                <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--on-surface)', marginBottom: 2 }}>
                  Connect
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: '0.6875rem',
                    color: todayStats.connected_notes > 0 ? 'var(--secondary)' : 'var(--on-surface-dim)',
                  }}
                >
                  {todayStats.connected_notes > 0 ? `${todayStats.connected_notes} linked` : 'Link ideas'}
                </div>
              </button>

              <ArrowRight size={15} style={{ color: 'var(--on-surface-dim)', opacity: 0.45 }} />

              {/* Review */}
              <button
                type="button"
                onClick={() => navigate('/review')}
                style={{
                  textAlign: 'center',
                  cursor: 'pointer',
                  background: 'transparent',
                  border: 'none',
                  padding: 8,
                  borderRadius: 'var(--radius-md)',
                }}
              >
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 14,
                    margin: '0 auto 10px',
                    background: todayStats.due_review === 0 ? 'var(--secondary-container)' : 'var(--primary-container)',
                    color: todayStats.due_review === 0 ? 'var(--on-secondary-container)' : 'var(--primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid var(--outline-variant)',
                    transition: 'transform 180ms',
                  }}
                >
                  <RefreshCw size={20} />
                </div>
                <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--on-surface)', marginBottom: 2 }}>
                  Review
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: '0.6875rem',
                    color: todayStats.due_review > 0 ? 'var(--primary)' : 'var(--secondary)',
                  }}
                >
                  {todayStats.due_review > 0 ? `${todayStats.due_review} due` : 'Caught up'}
                </div>
              </button>
            </div>

            {nextAction && (
              <div
                style={{
                  margin: '0 18px 18px',
                  padding: '11px 14px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--primary-container)',
                  border: '1px solid var(--primary-dim)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <span style={{ color: 'var(--primary)', display: 'flex' }}>{nextAction.icon}</span>
                <span
                  style={{
                    flex: 1,
                    fontSize: '0.8125rem',
                    color: 'var(--on-primary-container)',
                    fontWeight: 500,
                  }}
                >
                  {nextAction.label}
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => navigate(nextAction.href)}
                  style={{ fontSize: '0.72rem', padding: '6px 12px' }}
                >
                  {nextAction.cta} <ArrowRight size={12} />
                </button>
              </div>
            )}
          </div>
        )}

        <div style={{ gridColumn: todayStats ? 'span 5 / span 5' : 'span 12 / span 12', minWidth: 0 }}>
          <MomentumPanel />
        </div>
      </div>

      {/* ═══ Row 2 Bento: Recent Notes + Deep Insights ═══ */}
      <div className="nv-bento-grid">
        {/* Recent Notes — Archival Index Cards */}
        <section style={{ gridColumn: 'span 7 / span 7', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 2px' }}>
            <div>
              <span className="label-xs" style={{ color: 'var(--primary)', display: 'block', marginBottom: 2 }}>
                Vault Index
              </span>
              <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.65rem', fontWeight: 400 }}>
                Recent Notes
              </h2>
            </div>
            <Link
              to="/notes"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '0.78125rem',
                color: 'var(--primary)',
                fontWeight: 600,
              }}
            >
              Browse all <ArrowUpRight size={14} />
            </Link>
          </div>

          {recentNotes.length === 0 ? (
            <div
              className="nv-bento-card"
              style={{
                padding: '48px 24px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: 'var(--primary-container)',
                  color: 'var(--primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <FileText size={20} />
              </div>
              <div style={{ fontWeight: 600, fontSize: '0.9375rem' }}>Your vault is quiet for now</div>
              <p style={{ fontSize: '0.8125rem', color: 'var(--on-surface-dim)', maxWidth: 320 }}>
                Capture your first thought, meeting note, or research snippet to bring your knowledge graph to life.
              </p>
              <button type="button" className="btn" onClick={() => navigate('/notes/new')} style={{ marginTop: 6 }}>
                <PenTool size={13} /> Create First Note
              </button>
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                gap: 10,
              }}
            >
              {recentNotes.map((note) => (
                <Link
                  key={note.id}
                  to={`/notes/${note.id}`}
                  className="nv-bento-card"
                  style={{
                    textDecoration: 'none',
                    color: 'inherit',
                    padding: '16px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    borderRadius: 'var(--radius-lg)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = 'var(--primary)';
                    e.currentTarget.style.transform = 'translateY(-2px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = 'var(--outline-variant)';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span className="mono" style={{ fontSize: '0.625rem', color: 'var(--on-surface-dim)' }}>
                      {timeAgo(note.updated_at || note.created_at) || 'Note'}
                    </span>
                    <ArrowUpRight size={13} style={{ color: 'var(--on-surface-dim)', opacity: 0.6 }} />
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '0.9rem',
                      color: 'var(--on-surface)',
                      lineHeight: 1.3,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {note.title || 'Untitled Note'}
                  </div>
                  <div
                    style={{
                      fontSize: '0.78125rem',
                      color: 'var(--on-surface-variant)',
                      lineHeight: 1.48,
                      overflow: 'hidden',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical' as const,
                    }}
                  >
                    {note.content?.replace(/[#*`>]/g, '').substring(0, 140) || 'Empty note'}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Right Rail: Deep Insights + Resurfacing */}
        <aside style={{ gridColumn: 'span 5 / span 5', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 2px' }}>
            <div>
              <span className="label-xs" style={{ color: 'var(--secondary)', display: 'block', marginBottom: 2 }}>
                AI Synthesis
              </span>
              <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.65rem', fontWeight: 400 }}>
                Deep Insights
              </h2>
            </div>
            {insights.length > 0 && (
              <button
                type="button"
                className="btn-ghost"
                onClick={generateDigest}
                disabled={generating}
                style={{ fontSize: '0.72rem', color: 'var(--secondary)' }}
              >
                <Sparkles size={12} /> {generating ? 'Synthesizing…' : 'Refresh'}
              </button>
            )}
          </div>

          <div
            className="nv-bento-card"
            style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            {generating && (
              <div style={{ height: 3, borderRadius: 99, background: 'var(--surface-container-low)', overflow: 'hidden' }}>
                <div
                  className="dashboard-progress-bar"
                  style={{ height: '100%', width: '100%', background: 'linear-gradient(90deg, var(--secondary), var(--primary))' }}
                />
              </div>
            )}

            {insights.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '22px 12px' }}>
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    background: 'var(--secondary-container)',
                    color: 'var(--secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 12px',
                  }}
                >
                  <Sparkles size={19} />
                </div>
                <p style={{ fontSize: '0.84375rem', fontWeight: 600, color: 'var(--on-surface)', marginBottom: 4 }}>
                  No insights synthesized yet
                </p>
                <p style={{ fontSize: '0.78125rem', color: 'var(--on-surface-dim)', marginBottom: 16 }}>
                  Let your local LLM surface hidden themes and bridges across your notes.
                </p>
                <button type="button" className="btn-secondary" onClick={generateDigest} disabled={generating}>
                  <Sparkles size={13} style={{ color: 'var(--secondary)' }} />
                  {generating ? 'Processing…' : 'Synthesize Ideas'}
                </button>
              </div>
            ) : (
              insights.map((ins) => (
                <div
                  key={ins.id}
                  className="animate-fade-in"
                  style={{
                    position: 'relative',
                    padding: '14px 16px',
                    background: 'var(--surface-container-low)',
                    borderRadius: 'var(--radius-md)',
                    borderLeft: '2.5px solid var(--secondary)',
                  }}
                >
                  <button
                    type="button"
                    aria-label="Dismiss insight"
                    onClick={() => dismissInsight(ins.id)}
                    style={{
                      position: 'absolute',
                      top: 8,
                      right: 8,
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--on-surface-dim)',
                      cursor: 'pointer',
                      padding: 4,
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <X size={13} />
                  </button>
                  <div className="label-xs" style={{ color: 'var(--secondary)', marginBottom: 6 }}>
                    {ins.insight_type.replace(/_/g, ' ')}
                  </div>
                  <div
                    style={{
                      fontSize: '0.8125rem',
                      lineHeight: 1.58,
                      color: 'var(--on-surface-variant)',
                      whiteSpace: 'pre-wrap',
                      paddingRight: 18,
                    }}
                  >
                    {ins.content.replace(/(\*\*|##)/g, '')}
                  </div>
                </div>
              ))
            )}
          </div>

          <ResurfacingWidgets />
        </aside>
      </div>

      {/* ═══ Weekly Digest Modal ═══ */}
      {showWeeklyDigest && (
        <WeeklyDigest onClose={() => setShowWeeklyDigest(false)} />
      )}
    </div>
  );
}
