import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, X } from 'lucide-react';
import { DEFAULT_EMBEDDING_MODEL, DEFAULT_LLM_MODEL } from '../lib/models';

export interface TourStep {
  id: string;
  target: string;
  title: string;
  description: string;
  hint?: string;
  preferredSide?: 'right' | 'left' | 'bottom' | 'top';
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'quick-capture',
    target: '[data-tour="quick-capture"]',
    title: 'Quick Capture',
    description: 'Create a new note anytime to capture ideas, meeting notes, snippets, or daily thoughts.',
    hint: 'Shortcut: Ctrl+N',
    preferredSide: 'right',
  },
  {
    id: 'workspace',
    target: '[data-tour="workspace-nav"]',
    title: 'Your Daily Workspace',
    description: 'Move between your Dashboard, Inbox, Notes library, Daily Notes, and Ask Brain from here.',
    preferredSide: 'right',
  },
  {
    id: 'knowledge',
    target: '[data-tour="knowledge-nav"]',
    title: 'Connect & Remember',
    description: 'Link notes using [[wikilinks]] to visualize them in the 2D Graph, organize Collections, tend your Garden, and review Flashcards.',
    preferredSide: 'right',
  },
  {
    id: 'search',
    target: '[data-tour="search"]',
    title: 'Instant Command Palette',
    description: 'Search your whole vault with hybrid keyword + semantic search, jump to any page, or trigger actions fast.',
    hint: 'Shortcut: Ctrl+K',
    preferredSide: 'bottom',
  },
  {
    id: 'ask-ai',
    target: '[data-tour="ask-ai"]',
    title: 'Ask Your Second Brain',
    description: `Chat privately with your notes using local AI (${DEFAULT_LLM_MODEL} + ${DEFAULT_EMBEDDING_MODEL} via Ollama), or connect optional cloud keys.`,
    preferredSide: 'bottom',
  },
  {
    id: 'import',
    target: '[data-tour="import"]',
    title: 'Import Notes & Switch Theme',
    description: 'Bring in existing Markdown, PDF, or text files in one click, and toggle between Obsidian Dark and Alabaster Light modes.',
    preferredSide: 'top',
  },
  {
    id: 'settings',
    target: '[data-tour="settings"]',
    title: 'Settings & Local Models',
    description: `Download or switch Ollama models (${DEFAULT_LLM_MODEL} & ${DEFAULT_EMBEDDING_MODEL}), tune low-resource mode, or replay this tour anytime.`,
    preferredSide: 'right',
  },
];

interface OnboardingTourProps {
  open: boolean;
  onClose: () => void;
  onEnsureSidebarOpen?: (shouldOpen: boolean) => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const CARD_WIDTH = 340;
const CARD_HEIGHT_ESTIMATE = 220;
const VIEWPORT_MARGIN = 16;
const SPOTLIGHT_PADDING = 6;

function computeCardPosition(rect: SpotlightRect | null, preferredSide: TourStep['preferredSide']) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);

  if (!rect) {
    return {
      top: Math.max(VIEWPORT_MARGIN, (vh - CARD_HEIGHT_ESTIMATE) / 2),
      left: Math.max(VIEWPORT_MARGIN, (vw - width) / 2),
      width,
    };
  }

  const gap = 14;
  const candidates: Array<{ side: 'right' | 'left' | 'bottom' | 'top'; top: number; left: number; fits: boolean }> = [
    {
      side: 'right',
      top: rect.top,
      left: rect.left + rect.width + gap,
      fits: rect.left + rect.width + gap + width <= vw - VIEWPORT_MARGIN,
    },
    {
      side: 'left',
      top: rect.top,
      left: rect.left - gap - width,
      fits: rect.left - gap - width >= VIEWPORT_MARGIN,
    },
    {
      side: 'bottom',
      top: rect.top + rect.height + gap,
      left: rect.left + rect.width / 2 - width / 2,
      fits: rect.top + rect.height + gap + CARD_HEIGHT_ESTIMATE <= vh - VIEWPORT_MARGIN,
    },
    {
      side: 'top',
      top: rect.top - gap - CARD_HEIGHT_ESTIMATE,
      left: rect.left + rect.width / 2 - width / 2,
      fits: rect.top - gap - CARD_HEIGHT_ESTIMATE >= VIEWPORT_MARGIN,
    },
  ];

  const preferred = preferredSide ? candidates.find((c) => c.side === preferredSide && c.fits) : undefined;
  const chosen = preferred || candidates.find((c) => c.fits) || {
    top: Math.max(VIEWPORT_MARGIN, (vh - CARD_HEIGHT_ESTIMATE) / 2),
    left: Math.max(VIEWPORT_MARGIN, (vw - width) / 2),
  };

  return {
    top: Math.min(Math.max(VIEWPORT_MARGIN, chosen.top), vh - CARD_HEIGHT_ESTIMATE - VIEWPORT_MARGIN),
    left: Math.min(Math.max(VIEWPORT_MARGIN, chosen.left), vw - width - VIEWPORT_MARGIN),
    width,
  };
}

export default function OnboardingTour({ open, onClose, onEnsureSidebarOpen }: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);

  const step = TOUR_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const finish = useCallback(() => {
    localStorage.setItem('tourDone', '1');
    onEnsureSidebarOpen?.(false);
    setStepIndex(0);
    onClose();
  }, [onClose, onEnsureSidebarOpen]);

  const measureTarget = useCallback(() => {
    if (!open || !step) return;
    const el = document.querySelector<HTMLElement>(step.target);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
      setRect(null);
      return;
    }
    setRect({
      top: Math.max(4, r.top - SPOTLIGHT_PADDING),
      left: Math.max(4, r.left - SPOTLIGHT_PADDING),
      width: r.width + SPOTLIGHT_PADDING * 2,
      height: r.height + SPOTLIGHT_PADDING * 2,
    });
  }, [open, step]);

  useEffect(() => {
    if (!open) {
      setStepIndex(0);
      setRect(null);
      return;
    }
    const isSidebarStep = ['quick-capture', 'workspace', 'knowledge', 'import', 'settings'].includes(step.id);
    if (window.innerWidth < 1024 && onEnsureSidebarOpen) {
      onEnsureSidebarOpen(isSidebarStep);
    }

    const el = document.querySelector<HTMLElement>(step.target);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });

    const timer = window.setTimeout(measureTarget, 80);
    return () => window.clearTimeout(timer);
  }, [open, step, measureTarget, onEnsureSidebarOpen]);

  useLayoutEffect(() => {
    if (!open) return;
    measureTarget();
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [open, measureTarget]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (isLast) finish();
        else setStepIndex((i) => i + 1);
      } else if (e.key === 'ArrowLeft' && !isFirst) {
        e.preventDefault();
        setStepIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, isFirst, isLast, finish]);

  if (!open || !step) return null;

  const cardPos = computeCardPosition(rect, step.preferredSide);

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 900, pointerEvents: 'auto' }}
      role="dialog"
      aria-modal="true"
      aria-label={`Onboarding tour step ${stepIndex + 1} of ${TOUR_STEPS.length}: ${step.title}`}
    >
      {/* Click-outside backdrop when centered (no target) */}
      {!rect && (
        <button
          type="button"
          aria-label="Close onboarding tour"
          onClick={finish}
          style={{
            position: 'fixed',
            inset: 0,
            width: '100%',
            height: '100%',
            border: 'none',
            padding: 0,
            background: 'rgba(0, 0, 0, 0.62)',
            backdropFilter: 'blur(3px)',
          }}
        />
      )}

      {/* Spotlight cutout overlay */}
      {rect && (
        <>
          <button
            type="button"
            aria-label="Close onboarding tour"
            onClick={finish}
            style={{
              position: 'fixed',
              inset: 0,
              width: '100%',
              height: '100%',
              border: 'none',
              padding: 0,
              background: 'transparent',
            }}
          />
          <div
            style={{
              position: 'fixed',
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
              borderRadius: 'var(--radius-lg)',
              border: '2px solid var(--primary)',
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62), 0 0 24px color-mix(in srgb, var(--primary) 45%, transparent)',
              pointerEvents: 'none',
              transition: 'top 220ms ease, left 220ms ease, width 220ms ease, height 220ms ease',
            }}
          />
        </>
      )}

      {/* Floating Tour Card */}
      <div
        className="nv-bento-card animate-fade-in"
        style={{
          position: 'fixed',
          top: cardPos.top,
          left: cardPos.left,
          width: cardPos.width,
          padding: 20,
          borderRadius: 'var(--radius-xl)',
          border: '1px solid var(--outline)',
          boxShadow: 'var(--shadow-float)',
          background: 'var(--surface-container)',
          zIndex: 901,
          transition: 'top 220ms ease, left 220ms ease',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: 'var(--radius-md)',
                background: 'var(--primary-container)',
                color: 'var(--on-primary-container)',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Compass size={15} />
            </div>
            <div>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.625rem',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--primary)',
                }}
              >
                Tour {stepIndex + 1} / {TOUR_STEPS.length}
              </div>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', fontWeight: 600, margin: 0, color: 'var(--on-surface)' }}>
                {step.title}
              </h3>
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={finish}
            aria-label="Close tour"
            style={{ padding: 4, minWidth: 0, color: 'var(--on-surface-dim)' }}
          >
            <X size={15} />
          </button>
        </div>

        <p style={{ fontSize: '0.84375rem', lineHeight: 1.55, color: 'var(--on-surface-variant)', margin: '0 0 12px' }}>
          {step.description}
        </p>

        {step.hint && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '3px 8px',
              marginBottom: 14,
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface-container-high)',
              border: '1px solid var(--outline-variant)',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.6875rem',
              color: 'var(--on-surface)',
            }}
          >
            {step.hint}
          </div>
        )}

        {/* Progress dots */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 14 }}>
          {TOUR_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Go to step ${idx + 1}: ${s.title}`}
              onClick={() => setStepIndex(idx)}
              style={{
                width: idx === stepIndex ? 18 : 6,
                height: 6,
                borderRadius: 99,
                border: 'none',
                padding: 0,
                cursor: 'pointer',
                background: idx === stepIndex ? 'var(--primary)' : idx < stepIndex ? 'var(--secondary)' : 'var(--outline-variant)',
                transition: 'width 180ms ease, background 180ms ease',
              }}
            />
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <button
            type="button"
            className="btn-ghost"
            onClick={finish}
            style={{ fontSize: '0.75rem', padding: '6px 8px', color: 'var(--on-surface-dim)' }}
          >
            Skip tour
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {!isFirst && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setStepIndex((i) => i - 1)}
                style={{ fontSize: '0.75rem', padding: '6px 10px', gap: 4 }}
              >
                <ArrowLeft size={13} /> Back
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => (isLast ? finish() : setStepIndex((i) => i + 1))}
              style={{ fontSize: '0.75rem', padding: '6px 12px', gap: 4 }}
            >
              {isLast ? 'Finish' : 'Next'} {!isLast && <ArrowRight size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
