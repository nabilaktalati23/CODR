import { request, setCsrfToken } from './http';
import type { LinkInfo, Session } from './types';

/* One-time links from an e-mail (/activate#token=…, /reset-password#token=…). The page reads the token from the address after «#»,
   passes it HERE, and then removes it from the address bar (see readLinkToken). No call here needs a session. */

/** Reads the token from `#token=…` and takes it out of the visible address and the history entry. Returns null if there is none. */
export function readLinkToken(location: Pick<Location, 'hash' | 'pathname' | 'search'>, history: Pick<History, 'replaceState'>): string | null {
  const token = new URLSearchParams(location.hash.replace(/^#/, '')).get('token');
  if (token) history.replaceState(null, '', `${location.pathname}${location.search}`);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

/** Who the link is for. Every kind of bad link gives the same `invalid_link` error. */
export const describeLink = (token: string) => request<LinkInfo>('GET', '/auth/invitation', { query: { token } });

/** Chooses the first password and signs the person in. */
export async function activate(token: string, password: string): Promise<Session> {
  const { csrfToken, ...session } = await request<Session & { csrfToken: string }>('POST', '/auth/activate', { body: { token, password } });
  setCsrfToken(csrfToken);
  return session as Session;
}

/** Always succeeds from the caller's point of view (the server answers 202 for any address): never tell the person whether it existed. */
export async function requestPasswordReset(email: string, area: 'member' | 'platform'): Promise<void> {
  await request('POST', area === 'platform' ? '/platform/auth/password-reset/request' : '/auth/password-reset/request', { body: { email } });
}

/** Sets the new password. Nobody is signed in by it: send the person to the sign-in page afterwards. */
export async function confirmPasswordReset(token: string, password: string): Promise<void> {
  await request('POST', '/auth/password-reset/confirm', { body: { token, password } });
}
