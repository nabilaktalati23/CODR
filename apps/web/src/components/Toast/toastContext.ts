import { createContext, useContext, type ReactNode } from 'react';

export type ToastTone = 'info' | 'ok' | 'warn' | 'bad';

export type ToastOptions = {
  message: ReactNode;
  tone?: ToastTone;
  /** Milliseconds before it goes away by itself. Default 6000; errors («bad») stay until dismissed. 0 = stay. */
  duration?: number;
  /** One optional action, e.g. «Geri al». */
  action?: { label: string; onClick: () => void };
};

export type ToastApi = {
  show: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
};

export const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
