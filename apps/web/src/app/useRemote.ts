import { useEffect, useState } from 'react';
import { HttpError } from '../api';
import type { MessageKey } from '../i18n';

export type Remote<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; message: MessageKey; /** HTTP status of the failure (404 = «not found»), null when there was none */ http: number | null };

type Outcome<T> = { attempt: number; data: T } | { attempt: number; message: MessageKey; http: number | null };

/** What the person is told when loading fails: the kind of failure only, never the server's own text. */
export const failureMessage = (error: unknown): MessageKey =>
  error instanceof HttpError && (error.isNetwork || (error.code === 'unexpected_response' && error.status >= 500)) ? 'auth.errors.network' : 'auth.errors.generic';

/* Loads once when the page opens and again on `reload()`. `load` must be a stable function (declare it outside the component).
   An answer that belongs to an older attempt is never shown as the current one, and one that arrives after the page closed is dropped.
   A 401 does not come back here: the shared client sends the person to sign in. */
export function useRemote<T>(load: () => Promise<T>): { state: Remote<T>; reload: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome<T> | null>(null);

  useEffect(() => {
    let alive = true;
    load().then(
      (data) => alive && setOutcome({ attempt, data }),
      (error) => alive && setOutcome({ attempt, message: failureMessage(error), http: error instanceof HttpError ? error.status : null }),
    );
    return () => {
      alive = false;
    };
  }, [attempt, load]);

  const current = outcome && outcome.attempt === attempt ? outcome : null;
  const state: Remote<T> = current === null ? { status: 'loading' } : 'data' in current ? { status: 'ready', data: current.data } : { status: 'failed', message: current.message, http: current.http };
  return { state, reload: () => setAttempt((n) => n + 1) };
}
