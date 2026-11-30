/* The ONE place the web app talks to the server. Every request goes to `/api/...` on the SAME address as the page: in development
   Vite forwards it to the API, in production the reverse proxy does. Same address means the session cookie and the server's
   Origin check just work (no CORS). The session itself is an HttpOnly cookie the page can never read; the only secret this file
   holds is the CSRF token, kept in memory (a reload fetches a fresh one from GET /auth/session). Nothing here is ever logged. */

export type FieldIssue = { field: string; code: string };

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: FieldIssue[];
  readonly retryAfterSeconds: number | null;

  constructor(status: number, code: string, message: string, extra: { fields?: FieldIssue[]; retryAfterSeconds?: number | null } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.fields = extra.fields ?? [];
    this.retryAfterSeconds = extra.retryAfterSeconds ?? null;
  }

  /** The browser could not reach the server at all (offline, server stopped, proxy error). */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

export const API_BASE = '/api';
const TIMEOUT_MS = 20_000;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let csrfToken: string | null = null;
let fetchImpl: typeof fetch = (...args) => fetch(...args);
let sessionLostHandler: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

/** The screens register ONE handler that sends the person to the sign-in page when the server says the session is gone. */
export function onSessionLost(handler: (() => void) | null): void {
  sessionLostHandler = handler;
}

/** For tests only: replace the network. */
export function setFetchForTests(implementation: typeof fetch | null): void {
  fetchImpl = implementation ?? ((...args) => fetch(...args));
}

export type RequestOptions = {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Login-like calls answer 401 for a wrong password: that is NOT a lost session. */
  expectUnauthenticated?: boolean;
  /** A file as it is (not JSON): its bytes, its content type, and extra headers (the file name). */
  raw?: { body: Blob; contentType: string; headers?: Record<string, string> };
};

function url(path: string, query: RequestOptions['query']): string {
  if (!path.startsWith('/')) throw new TypeError('api paths start with «/»');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) params.set(key, String(value));
  const text = params.toString();
  return `${API_BASE}${path}${text ? `?${text}` : ''}`;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.raw) Object.assign(headers, { 'Content-Type': options.raw.contentType, ...options.raw.headers });
  if (UNSAFE.has(method) && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let response: Response;
  try {
    response = await fetchImpl(url(path, options.query), {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.raw ? { body: options.raw.body } : {}),
    });
  } catch (error) {
    if (error instanceof TypeError && error.message.includes('api paths')) throw error; // a programming mistake, not a network problem
    throw new HttpError(0, 'network', 'The server could not be reached.');
  }

  const data = await readJson(response);
  if (response.ok) return data as T;

  const envelope = (data as { error?: { code?: unknown; message?: unknown; fields?: unknown } } | undefined)?.error;
  const code = typeof envelope?.code === 'string' ? envelope.code : 'unexpected_response'; // e.g. an HTML error page from a proxy
  const message = typeof envelope?.message === 'string' ? envelope.message : 'The server answered with an unexpected error.';
  const fields = Array.isArray(envelope?.fields)
    ? (envelope.fields as unknown[]).filter((f): f is FieldIssue => typeof f === 'object' && f !== null && typeof (f as FieldIssue).field === 'string' && typeof (f as FieldIssue).code === 'string')
    : [];
  const retry = Number(response.headers.get('retry-after'));
  const error = new HttpError(response.status, code, message, { fields, retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? retry : null });

  if (response.status === 401 && code === 'unauthenticated' && !options.expectUnauthenticated) {
    csrfToken = null;
    sessionLostHandler?.();
  }
  throw error;
}
