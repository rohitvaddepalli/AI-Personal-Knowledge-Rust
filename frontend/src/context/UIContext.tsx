import { createContext, useContext, useState, ReactNode, useCallback } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

type ToastType = 'success' | 'error' | 'info';

interface ToastMessage {
  id: string;
  message: string;
  type: ToastType;
}

interface UIContextType {
  showToast: (message: string, type?: ToastType) => void;
}

const UIContext = createContext<UIContextType | undefined>(undefined);

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((message: string, type: ToastType = 'info') => {
    const id = Math.random().toString(36).slice(2, 11);
    setToasts((prev) => [...prev, { id, message, type }]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  return (
    <UIContext.Provider value={{ showToast }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          zIndex: 9999,
          pointerEvents: 'none',
          maxWidth: 380,
        }}
      >
        {toasts.map((t) => {
          const accent =
            t.type === 'error' ? 'var(--error)' :
            t.type === 'success' ? 'var(--secondary)' :
            'var(--primary)';
          const Icon =
            t.type === 'error' ? AlertCircle :
            t.type === 'success' ? CheckCircle2 :
            Info;
          return (
            <div
              key={t.id}
              className="glass-panel animate-slide-up"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '11px 14px',
                borderLeft: `3px solid ${accent}`,
                color: 'var(--on-surface)',
                fontSize: '0.8125rem',
                fontWeight: 500,
                pointerEvents: 'auto',
              }}
            >
              <Icon size={16} style={{ color: accent, flexShrink: 0 }} />
              <span style={{ flex: 1, lineHeight: 1.4 }}>{t.message}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(t.id)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--on-surface-dim)',
                  cursor: 'pointer',
                  padding: 2,
                  display: 'flex',
                  borderRadius: 4,
                }}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </UIContext.Provider>
  );
}

export function useUI() {
  const context = useContext(UIContext);
  if (context === undefined) {
    throw new Error('useUI must be used within a UIProvider');
  }
  return context;
}
