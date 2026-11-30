import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import styles from './Toast.module.css';
import { ToastContext, type ToastApi, type ToastOptions, type ToastTone } from './toastContext';

const MAX_VISIBLE = 3;
const DEFAULT_DURATION = 6000;
const GLYPH: Record<ToastTone, string> = { info: 'i', ok: '✓', warn: '!', bad: '✕' };

type Item = ToastOptions & { id: number; tone: ToastTone };

function ToastItem({ item, onDismiss }: { item: Item; onDismiss: (id: number) => void }) {
  const { t } = useT();
  const [paused, setPaused] = useState(false);
  const duration = item.duration ?? (item.tone === 'bad' ? 0 : DEFAULT_DURATION);

  // The countdown stops while the pointer or the keyboard focus is on the toast (WCAG 2.2.1: time to read and act), then restarts.
  useEffect(() => {
    if (duration <= 0 || paused) return;
    const timer = window.setTimeout(() => onDismiss(item.id), duration);
    return () => window.clearTimeout(timer);
  }, [duration, paused, item.id, onDismiss]);

  // Errors are announced assertively (role=alert); everything else politely (role=status).
  const role = item.tone === 'bad' ? 'alert' : 'status';
  return (
    <div
      role={role}
      className={styles.toast}
      data-tone={item.tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className={styles.glyph} aria-hidden="true">
        {GLYPH[item.tone]}
      </span>
      <div className={styles.message}>{item.message}</div>
      {item.action ? (
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            item.action?.onClick();
            onDismiss(item.id);
          }}
        >
          {item.action.label}
        </button>
      ) : null}
      <button type="button" className={styles.close} aria-label={t('toast.dismiss')} onClick={() => onDismiss(item.id)}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

/* Put once near the root. `useToast().show({ message, tone })` from anywhere below. The stack is rendered on <body> (above modals,
   and exempt from the modal's `inert`, so a toast raised from inside a Dialog is still announced) and shows at most 3. */
export default function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useT();
  const [items, setItems] = useState<Item[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setItems((list) => list.filter((item) => item.id !== id)), []);
  const show = useCallback((options: ToastOptions) => {
    const id = next.current++;
    setItems((list) => [...list, { ...options, id, tone: options.tone ?? 'info' }].slice(-MAX_VISIBLE));
    return id;
  }, []);
  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className={styles.region} role="region" aria-label={t('toast.region')} data-keep-active>
          {items.map((item) => (
            <ToastItem key={item.id} item={item} onDismiss={dismiss} />
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
