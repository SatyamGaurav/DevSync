import React, { createContext, useContext, useState, useCallback } from 'react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const showToast = useCallback((message, type = 'info', duration = 3800) => {
    const id = Math.random().toString(36).slice(2);
    const item = { id, message: String(message || ''), type };
    setToasts(prev => [...prev, item]);

    if (duration > 0) {
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, duration);
    }
  }, []);

  const removeToast = useCallback(id => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, toast: showToast }}>
      {children}
      <div id="toast-stack" className="toast-stack" aria-live="polite">
        {toasts.map(t => (
          <div
            key={t.id}
            className={`toast-item toast-${t.type} is-visible`}
            onClick={() => removeToast(t.id)}
            role="alert"
          >
            <span className="toast-icon">
              {t.type === 'error' ? '✕' : t.type === 'success' ? '✓' : 'ℹ'}
            </span>
            <span className="toast-text">{t.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="Dismiss toast"
              onClick={e => {
                e.stopPropagation();
                removeToast(t.id);
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
