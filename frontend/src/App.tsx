import { BrowserRouter as Router, Routes, Route, Link, useNavigate, useLocation } from 'react-router-dom';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, PenTool, RefreshCw, LayoutTemplate, Network,
  Sparkles, Layers, CheckSquare, Trash2,
  Settings as SettingsIcon, HelpCircle, Plus, Menu, X,
  Database, BookMarked, Puzzle, Brain,
  Inbox, ChevronDown, Search, GraduationCap, Upload,
  Sun, Moon, BarChart2, Newspaper, Sprout, CalendarDays, FileInput, Webhook,
  type LucideIcon,
} from 'lucide-react';
import { useDesktopRuntime } from './context/DesktopRuntimeContext';
import { DownloadProvider, useDownload } from './context/DownloadContext';
import CommandPalette from './components/CommandPalette';
import OnboardingModal from './components/OnboardingModal';
import OnboardingTour from './components/OnboardingTour';
import FileUploadModal from './components/FileUploadModal';
import ResourceMonitorWidget from './components/ResourceMonitorWidget';
import { UIProvider } from './context/UIContext';
import { sanitizeApiToken, setApiToken } from './lib/api';
import './index.css';

const Dashboard        = lazy(() => import('./pages/Dashboard'));
const NoteList         = lazy(() => import('./pages/NoteList'));
const NoteEditor       = lazy(() => import('./pages/NoteEditor'));
const NoteDetail       = lazy(() => import('./pages/NoteDetail'));
const KnowledgeGraph   = lazy(() => import('./pages/KnowledgeGraph'));
const AskBrain         = lazy(() => import('./pages/AskBrain'));
const Collections      = lazy(() => import('./pages/Collections'));
const Tasks            = lazy(() => import('./pages/Tasks'));
const Settings         = lazy(() => import('./pages/Settings'));
const Trash            = lazy(() => import('./pages/Trash'));
const Templates        = lazy(() => import('./pages/Templates'));
const Review           = lazy(() => import('./pages/Review'));
const DatabaseView     = lazy(() => import('./pages/DatabaseView'));
const PromptsLibrary   = lazy(() => import('./pages/PromptsLibrary'));
const PluginsPage      = lazy(() => import('./pages/PluginsPage'));
const InboxPage        = lazy(() => import('./pages/InboxPage'));
const FlashcardsPage   = lazy(() => import('./pages/FlashcardsPage'));
const AnalyticsPage    = lazy(() => import('./pages/AnalyticsPage'));
const DigestPage       = lazy(() => import('./pages/DigestPage'));
const GardenPage       = lazy(() => import('./pages/GardenPage'));
const DailyNotes       = lazy(() => import('./pages/DailyNotes'));
const ImportExportPage = lazy(() => import('./pages/ImportExportPage'));
const WebhooksPage     = lazy(() => import('./pages/WebhooksPage'));

interface NavEntry {
  path: string;
  label: string;
  icon: LucideIcon;
  badge?: 'inbox';
}

const WORKSPACE_ITEMS: NavEntry[] = [
  { path: '/',       label: 'Dashboard',   icon: BookOpen },
  { path: '/inbox',  label: 'Inbox',       icon: Inbox, badge: 'inbox' },
  { path: '/notes',  label: 'Notes',       icon: PenTool },
  { path: '/daily',  label: 'Daily Notes', icon: CalendarDays },
  { path: '/ask',    label: 'Ask Brain',   icon: Sparkles },
];

const KNOWLEDGE_ITEMS: NavEntry[] = [
  { path: '/graph',       label: 'Graph',       icon: Network },
  { path: '/collections', label: 'Collections', icon: Layers },
  { path: '/garden',      label: 'Garden',      icon: Sprout },
  { path: '/review',      label: 'Review',      icon: RefreshCw },
  { path: '/flashcards',  label: 'Flashcards',  icon: GraduationCap },
];

const TOOLS_ITEMS: NavEntry[] = [
  { path: '/tasks',         label: 'Tasks',         icon: CheckSquare },
  { path: '/templates',     label: 'Templates',     icon: LayoutTemplate },
  { path: '/digest',        label: 'Daily Digest',  icon: Newspaper },
  { path: '/analytics',     label: 'Analytics',     icon: BarChart2 },
  { path: '/database',      label: 'Database',      icon: Database },
  { path: '/prompts',       label: 'Prompts',       icon: BookMarked },
  { path: '/import-export', label: 'Import/Export', icon: FileInput },
  { path: '/webhooks',      label: 'Webhooks',      icon: Webhook },
  { path: '/plugins',       label: 'Plugins',       icon: Puzzle },
];

const SYSTEM_ITEMS: NavEntry[] = [
  { path: '/trash',    label: 'Trash',    icon: Trash2 },
  { path: '/settings', label: 'Settings', icon: SettingsIcon },
];

const ALL_NAV_META = [...WORKSPACE_ITEMS, ...KNOWLEDGE_ITEMS, ...TOOLS_ITEMS, ...SYSTEM_ITEMS];

function getRouteTitle(pathname: string): { section: string; title: string } {
  if (pathname === '/notes/new') return { section: 'Workspace', title: 'New Note' };
  if (pathname.startsWith('/notes/')) return { section: 'Workspace', title: 'Note Studio' };
  const exact = ALL_NAV_META.find((i) => i.path === pathname);
  if (exact) {
    const section = WORKSPACE_ITEMS.includes(exact)
      ? 'Workspace'
      : KNOWLEDGE_ITEMS.includes(exact)
      ? 'Knowledge'
      : TOOLS_ITEMS.includes(exact)
      ? 'Tools'
      : 'System';
    return { section, title: exact.label };
  }
  return { section: 'Studio', title: 'Second Brain' };
}

function PageWrapper({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`flex-1 min-h-0 animate-fade-in ${className || ''}`}>{children}</div>;
}

const routeLoadingFallback = (
  <div className="flex-1 min-h-0 flex items-center justify-center" style={{ color: 'var(--on-surface-dim)' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <div
        style={{
          width: 18,
          height: 18,
          borderRadius: '50%',
          border: '2px solid var(--primary-dim)',
          borderTopColor: 'var(--primary)',
          animation: 'spin 0.75s linear infinite',
        }}
      />
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', letterSpacing: '0.06em' }}>
        LOADING…
      </span>
    </div>
  </div>
);

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <Suspense fallback={routeLoadingFallback}>
      <Routes location={location}>
        <Route path="/"              element={<PageWrapper><Dashboard /></PageWrapper>} />
        <Route path="/inbox"         element={<PageWrapper><InboxPage /></PageWrapper>} />
        <Route path="/notes"         element={<PageWrapper><NoteList /></PageWrapper>} />
        <Route path="/notes/new"     element={<PageWrapper><NoteEditor /></PageWrapper>} />
        <Route path="/notes/:id"     element={<PageWrapper><NoteDetail /></PageWrapper>} />
        <Route path="/review"        element={<PageWrapper><Review /></PageWrapper>} />
        <Route path="/templates"     element={<PageWrapper><Templates /></PageWrapper>} />
        <Route path="/graph"         element={<PageWrapper className="h-full"><KnowledgeGraph /></PageWrapper>} />
        <Route path="/ask"           element={<PageWrapper className="h-full"><AskBrain /></PageWrapper>} />
        <Route path="/collections"   element={<PageWrapper><Collections /></PageWrapper>} />
        <Route path="/tasks"         element={<PageWrapper><Tasks /></PageWrapper>} />
        <Route path="/database"      element={<PageWrapper><DatabaseView /></PageWrapper>} />
        <Route path="/prompts"       element={<PageWrapper><PromptsLibrary /></PageWrapper>} />
        <Route path="/plugins"       element={<PageWrapper><PluginsPage /></PageWrapper>} />
        <Route path="/flashcards"    element={<PageWrapper><FlashcardsPage /></PageWrapper>} />
        <Route path="/trash"         element={<PageWrapper><Trash /></PageWrapper>} />
        <Route path="/settings"      element={<PageWrapper><Settings /></PageWrapper>} />
        <Route path="/analytics"     element={<PageWrapper><AnalyticsPage /></PageWrapper>} />
        <Route path="/digest"        element={<PageWrapper><DigestPage /></PageWrapper>} />
        <Route path="/garden"        element={<PageWrapper><GardenPage /></PageWrapper>} />
        <Route path="/daily"         element={<PageWrapper><DailyNotes /></PageWrapper>} />
        <Route path="/import-export" element={<PageWrapper><ImportExportPage /></PageWrapper>} />
        <Route path="/webhooks"      element={<PageWrapper><WebhooksPage /></PageWrapper>} />
      </Routes>
    </Suspense>
  );
}

function NavItem({
  path, label, icon: Icon, active, onClick, inboxCount,
}: NavEntry & { active: boolean; onClick: () => void; inboxCount?: number }) {
  return (
    <Link
      to={path}
      onClick={onClick}
      className={`nv-nav-item ${active ? 'active' : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      <Icon size={16} strokeWidth={active ? 2.1 : 1.7} />
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      {inboxCount != null && inboxCount > 0 && (
        <span
          style={{
            padding: '1px 7px',
            borderRadius: 'var(--radius-full)',
            background: active ? 'var(--primary)' : 'var(--primary-container)',
            color: active ? 'var(--on-primary)' : 'var(--on-primary-container)',
            fontFamily: 'var(--font-mono)',
            fontSize: '0.625rem',
            fontWeight: 600,
          }}
        >
          {inboxCount > 99 ? '99+' : inboxCount}
        </span>
      )}
    </Link>
  );
}

function AppContent() {
  const navigate = useNavigate();
  const location = useLocation();
  const { error, initializing, isDesktop, refreshStatus, retryStartup } = useDesktopRuntime();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [inboxCount, setInboxCount] = useState(0);
  const shellRef = useRef<HTMLDivElement>(null);
  const authDialogRef = useRef<HTMLDivElement>(null);
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasAuthOpenRef = useRef(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(
    () => (localStorage.getItem('nv_theme') as 'light' | 'dark') || 'dark'
  );
  const { pulling, pullResult, pullProgress } = useDownload();

  const routeMeta = useMemo(() => getRouteTitle(location.pathname), [location.pathname]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-color-mode', theme);
    localStorage.setItem('nv_theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0E0D0C' : '#F4EFE6');
  }, [theme]);

  useEffect(() => {
    const startTour = () => setShowTour(true);
    window.addEventListener('sb:start-tour', startTour);
    return () => window.removeEventListener('sb:start-tour', startTour);
  }, []);

  useEffect(() => {
    if (isDesktop) return;
    const onAuthRequired = () => setAuthRequired(true);
    window.addEventListener('sb:auth-required', onAuthRequired);
    return () => window.removeEventListener('sb:auth-required', onAuthRequired);
  }, [isDesktop]);

  const submitApiKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const sanitized = sanitizeApiToken(apiKeyInput);
    if (!sanitized) {
      setAuthError('Invalid API key format.');
      return;
    }
    setAuthError(null);
    setApiToken(sanitized, { persist: false });
    try {
      await refreshStatus();
      setApiToken(sanitized);
      setAuthRequired(false);
      setApiKeyInput('');
      window.dispatchEvent(new CustomEvent('sb:auth-unlocked'));
    } catch {
      setApiToken(null);
      setAuthError('Invalid API key or backend unreachable.');
    }
  };

  useEffect(() => {
    const dialogOpen = authRequired && !isDesktop;
    const shell = shellRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (shell) {
      shell.inert = dialogOpen;
    }

    if (dialogOpen) {
      if (!wasAuthOpenRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      wasAuthOpenRef.current = true;
      const frame = window.requestAnimationFrame(() => {
        apiKeyInputRef.current?.focus();
      });

      const handleDialogKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setAuthRequired(false);
          return;
        }
        if (e.key !== 'Tab' || !authDialogRef.current) {
          return;
        }
        const focusable = Array.from(
          authDialogRef.current.querySelectorAll<HTMLElement>(
            'input:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      };

      window.addEventListener('keydown', handleDialogKeyDown);
      return () => {
        window.cancelAnimationFrame(frame);
        window.removeEventListener('keydown', handleDialogKeyDown);
      };
    }

    if (wasAuthOpenRef.current) {
      wasAuthOpenRef.current = false;
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    }
  }, [authRequired, isDesktop]);

  useEffect(() => {
    const done = localStorage.getItem('onboardingDone');
    if (!done) {
      const timer = setTimeout(() => setShowOnboarding(true), 800);
      return () => clearTimeout(timer);
    }
  }, []);

  const refreshInboxCount = useCallback(() => {
    fetch('/api/inbox')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        if (Array.isArray(d)) setInboxCount(d.length);
      })
      .catch(() => {
        // Silently degrade when local API is not attached
      });
  }, []);

  useEffect(() => {
    refreshInboxCount();
  }, [location.pathname, refreshInboxCount]);

  useEffect(() => {
    window.addEventListener('sb:auth-unlocked', refreshInboxCount);
    return () => window.removeEventListener('sb:auth-unlocked', refreshInboxCount);
  }, [refreshInboxCount]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(true);
      }
      if (meta && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        navigate('/notes/new');
      }
      if (e.key === 'Escape' && mobileOpen) {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, mobileOpen]);

  useEffect(() => {
    if (TOOLS_ITEMS.some((i) => location.pathname.startsWith(i.path))) {
      setToolsOpen(true);
    }
  }, [location.pathname]);

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    if (path === '/notes') {
      return location.pathname === '/notes' || (location.pathname.startsWith('/notes/') && location.pathname !== '/notes/new');
    }
    return location.pathname.startsWith(path);
  };

  const isFluidPage = ['/ask', '/graph'].includes(location.pathname);

  if (isDesktop && initializing) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: 'var(--surface)' }}>
        <div
          className="nv-bento-card"
          style={{ maxWidth: 420, width: '90%', padding: 44, textAlign: 'center' }}
        >
          <div className="nv-sidebar-brand-icon" style={{ margin: '0 auto 18px', width: 44, height: 44 }}>
            <Brain size={20} strokeWidth={2.2} style={{ color: 'var(--on-primary)' }} />
          </div>
          <div className="label-xs" style={{ color: 'var(--primary)', marginBottom: 10 }}>Second Brain · Local</div>
          <h1 style={{ fontSize: '2rem', marginBottom: 10 }}>Preparing your sanctuary</h1>
          <p style={{ fontSize: '0.875rem', color: 'var(--on-surface-variant)' }}>
            Booting local SQLite index, FTS5 search, and vector embeddings.
          </p>
          <div style={{ marginTop: 26, height: 3, borderRadius: 99, background: 'var(--surface-container-low)', overflow: 'hidden' }}>
            <div
              className="dashboard-progress-bar"
              style={{ height: '100%', width: '100%', background: 'linear-gradient(90deg, var(--primary), var(--secondary))' }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (isDesktop && error) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: 'var(--surface)' }}>
        <div className="nv-bento-card" style={{ maxWidth: 420, width: '90%', padding: 40, textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.85rem', marginBottom: 10 }}>Startup failed</h1>
          <p style={{ fontSize: '0.875rem', color: 'var(--on-surface-variant)', marginBottom: 24 }}>{error}</p>
          <button className="btn" onClick={() => void retryStartup()}>Retry startup</button>
        </div>
      </div>
    );
  }

  return (
    <>
    <div ref={shellRef} className="flex h-screen overflow-hidden" style={{ background: 'transparent', color: 'var(--on-surface)' }}>
      {/* Overlays */}
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
      {showOnboarding && (
        <OnboardingModal
          onDone={(startTour) => {
            setShowOnboarding(false);
            if (startTour) setShowTour(true);
          }}
        />
      )}
      <OnboardingTour
        open={showTour}
        onClose={() => setShowTour(false)}
        onEnsureSidebarOpen={setMobileOpen}
      />
      {showUpload && <FileUploadModal onClose={() => setShowUpload(false)} />}
      <ResourceMonitorWidget />

      {/* Mobile backdrop */}
      <button
        type="button"
        aria-label="Close navigation menu"
        className={`nv-mobile-backdrop ${mobileOpen ? 'open' : ''}`}
        onClick={() => setMobileOpen(false)}
      />

      {/* Mobile open toggle (hidden when drawer is open to avoid occlusion) */}
      {!mobileOpen && (
        <button
          type="button"
          aria-label="Open navigation menu"
          className="lg:hidden fixed top-2 left-3 z-50"
          onClick={() => setMobileOpen(true)}
          style={{
            width: 36,
            height: 36,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface-container)',
            border: '1px solid var(--outline)',
            color: 'var(--on-surface)',
            cursor: 'pointer',
          }}
        >
          <Menu size={17} />
        </button>
      )}

      {/* ═══ Sidebar ═══ */}
      <aside className={`nv-sidebar ${mobileOpen ? 'open' : ''}`}>
        {/* Brand */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <Link to="/" onClick={() => setMobileOpen(false)} className="nv-sidebar-brand" style={{ textDecoration: 'none', marginBottom: 0, flex: 1, minWidth: 0 }}>
            <div className="nv-sidebar-brand-icon">
              <Brain size={18} strokeWidth={2.2} style={{ color: 'var(--on-primary)' }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <h1 className="sr-only">Second Brain</h1>
              <h2>Second Brain</h2>
              <span className="nv-subtitle">Knowledge Studio</span>
            </div>
          </Link>
          <button
            type="button"
            aria-label="Close navigation menu"
            className="lg:hidden"
            onClick={() => setMobileOpen(false)}
            style={{
              width: 30,
              height: 30,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 'var(--radius-sm)',
              background: 'transparent',
              border: '1px solid var(--outline-variant)',
              color: 'var(--on-surface-variant)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Primary Capture Button */}
        <div style={{ marginBottom: 12 }}>
          <button
            data-tour="quick-capture"
            className="nv-quick-capture"
            onClick={() => { navigate('/notes/new'); setMobileOpen(false); }}
          >
            <Plus size={15} strokeWidth={2.4} />
            Quick Capture
          </button>
        </div>

        {/* Grouped Navigation */}
        <nav className="nv-nav" aria-label="Primary navigation">
          {/* Workspace */}
          <div className="nv-nav-group" data-tour="workspace-nav">
            <div className="nv-nav-group-label">Workspace</div>
            {WORKSPACE_ITEMS.map((item) => (
              <NavItem
                key={item.path}
                {...item}
                active={isActive(item.path)}
                onClick={() => setMobileOpen(false)}
                inboxCount={item.badge === 'inbox' ? inboxCount : undefined}
              />
            ))}
          </div>

          {/* Knowledge */}
          <div className="nv-nav-group" data-tour="knowledge-nav">
            <div className="nv-nav-group-label">Knowledge</div>
            {KNOWLEDGE_ITEMS.map((item) => (
              <NavItem
                key={item.path}
                {...item}
                active={isActive(item.path)}
                onClick={() => setMobileOpen(false)}
              />
            ))}
          </div>

          {/* Tools (collapsible) */}
          <div className="nv-nav-group">
            <button
              type="button"
              onClick={() => setToolsOpen(!toolsOpen)}
              className="nv-nav-group-label"
              style={{
                width: '100%',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                padding: '4px 10px',
                borderRadius: 6,
                transition: 'color 160ms',
              }}
              aria-expanded={toolsOpen}
            >
              <span>Tools &amp; Extensions</span>
              <ChevronDown
                size={13}
                style={{
                  transform: toolsOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 200ms var(--ease-out)',
                }}
              />
            </button>
            {toolsOpen && TOOLS_ITEMS.map((item) => (
              <NavItem
                key={item.path}
                {...item}
                active={isActive(item.path)}
                onClick={() => setMobileOpen(false)}
              />
            ))}
          </div>

          {/* System */}
          <div className="nv-nav-group" data-tour="settings">
            <div className="nv-nav-group-label">System</div>
            {SYSTEM_ITEMS.map((item) => (
              <NavItem
                key={item.path}
                {...item}
                active={isActive(item.path)}
                onClick={() => setMobileOpen(false)}
              />
            ))}
          </div>
        </nav>

        {/* Bottom Utility Dock */}
        <div className="nv-sidebar-bottom">
          {pulling && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--surface-container)',
                border: '1px solid var(--outline-variant)',
                fontSize: '0.75rem',
              }}
            >
              <div style={{ color: 'var(--primary)', fontWeight: 600, marginBottom: 6, display: 'flex', justifyContent: 'space-between' }}>
                <span>Syncing AI Model</span>
                <span className="mono">{Math.round(pullProgress)}%</span>
              </div>
              <div style={{ height: 3, borderRadius: 99, background: 'var(--surface-container-low)', overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${pullProgress}%`,
                    background: 'linear-gradient(90deg, var(--primary), var(--secondary))',
                    transition: 'width 200ms linear',
                  }}
                />
              </div>
              <div style={{ marginTop: 4, color: 'var(--on-surface-dim)', fontSize: '0.625rem' }}>{pullResult}</div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 6 }} data-tour="import">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowUpload(true)}
              style={{ flex: 1, fontSize: '0.75rem', padding: '7px 10px' }}
            >
              <Upload size={13} /> Import
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={theme === 'dark' ? 'Switch to Alabaster Light mode' : 'Switch to Obsidian Dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              style={{ padding: '7px 10px' }}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 6px 0' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.625rem', color: 'var(--on-surface-dim)', fontFamily: 'var(--font-mono)' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--secondary)', boxShadow: '0 0 8px var(--secondary)' }} />
              Local-First Vault
            </span>
            <span style={{ fontSize: '0.625rem', color: 'var(--on-surface-dim)', fontFamily: 'var(--font-mono)', opacity: 0.7 }}>
              v1.0
            </span>
          </div>
        </div>
      </aside>

      {/* ═══ Main Content Area ═══ */}
      <main className={`flex-1 relative flex flex-col min-w-0 ${isFluidPage ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        {/* Ambient Top Bar */}
        <header className="nv-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexShrink: 1 }}>
            <span className="label-xs nv-topbar-crumb-prefix" style={{ color: 'var(--on-surface-dim)' }}>
              {routeMeta.section}
            </span>
            <span className="nv-topbar-crumb-prefix" style={{ color: 'var(--on-surface-dim)', opacity: 0.4, fontSize: '0.75rem' }}>/</span>
            <span style={{ fontSize: '0.84375rem', fontWeight: 600, color: 'var(--on-surface)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {routeMeta.title}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              data-tour="search"
              onClick={() => setCmdOpen(true)}
              className="nv-topbar-search"
              aria-label="Search vault"
            >
              <Search size={13} />
              <span className="nv-topbar-search-label" style={{ flex: 1, textAlign: 'left' }}>Search vault…</span>
              <span className="kbd-chip">Ctrl K</span>
            </button>

            <button
              type="button"
              data-tour="ask-ai"
              className="btn-ghost"
              onClick={() => navigate('/ask')}
              title="Ask Brain AI"
              style={{ padding: '6px 10px', fontSize: '0.75rem', color: 'var(--secondary)' }}
            >
              <Sparkles size={14} />
              <span className="hidden sm:inline">Ask AI</span>
            </button>

            <button
              type="button"
              className="btn-ghost"
              onClick={() => setShowTour(true)}
              title="Start guided tour"
              aria-label="Start guided tour"
              style={{ padding: '6px 8px', fontSize: '0.75rem', color: 'var(--on-surface-dim)' }}
            >
              <HelpCircle size={15} />
            </button>
          </div>
        </header>

        <div
          className={`flex-1 flex flex-col min-h-0 ${isFluidPage ? 'overflow-hidden' : 'overflow-y-auto'}`}
          style={{ padding: isFluidPage ? '0' : '28px 32px 72px' }}
        >
          <AnimatedRoutes />
        </div>
      </main>
    </div>
    {authRequired && !isDesktop && (
      <div
        ref={authDialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="API Key Authentication"
        style={{
          position: 'fixed', inset: 0, zIndex: 700,
          background: 'rgba(10, 9, 8, 0.72)', backdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}
      >
        <form
          onSubmit={submitApiKey}
          className="nv-bento-card"
          style={{ width: '100%', maxWidth: 420, padding: 28, display: 'grid', gap: 14 }}
        >
          <h2 style={{ fontFamily: 'var(--font-display)', margin: 0 }}>API Key Required</h2>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--on-surface-variant)' }}>
            This Second Brain server requires <code>SECOND_BRAIN_API_KEY</code>. The key is stored in session memory only.
          </p>
          <input
            ref={apiKeyInputRef}
            type="password"
            className="input"
            autoComplete="off"
            placeholder="Paste API key"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
          />
          {authError && (
            <div style={{ fontSize: '0.8rem', color: 'var(--error)' }}>{authError}</div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={() => setAuthRequired(false)}>
              Dismiss
            </button>
            <button type="submit" className="btn" disabled={!apiKeyInput.trim()}>
              Unlock
            </button>
          </div>
        </form>
      </div>
    )}
    </>
  );
}

function App() {
  return (
    <UIProvider>
      <DownloadProvider>
        <Router>
          <AppContent />
        </Router>
      </DownloadProvider>
    </UIProvider>
  );
}

export default App;
