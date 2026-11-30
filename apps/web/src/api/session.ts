import { HttpError, request, setCsrfToken } from './http';
import type { Session } from './types';

type SessionResponse = Session & { csrfToken: string };

function remember(response: SessionResponse): Session {
  const { csrfToken, ...session } = response;
  setCsrfToken(csrfToken);
  return session as Session;
}

/** Who is signed in, or `null` if nobody (the normal answer on the sign-in page). Also gives this page its CSRF token. */
export async function getSession(): Promise<Session | null> {
  try {
    return remember(await request<SessionResponse>('GET', '/auth/session', { expectUnauthenticated: true }));
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw error;
  }
}

/* The ONE door for every kind of account (the server finds out who it is). The answer also carries `space`, which this app does not need: it routes
   from `kind` and `role`, which GET /auth/session gives too, so a page reload and a fresh sign-in always land in the same place. */
type SignInResponse = SessionResponse & { space?: string };

export async function signIn(email: string, password: string): Promise<Session> {
  const response = await request<SignInResponse>('POST', '/auth/sign-in', { body: { email, password }, expectUnauthenticated: true });
  delete response.space;
  return remember(response);
}

export async function logout(): Promise<void> {
  try {
    await request<void>('POST', '/auth/logout', { expectUnauthenticated: true });
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 401)) throw error; // already signed out is fine
  } finally {
    setCsrfToken(null);
  }
}

/** Signs every other device out and keeps this one signed in (the server hands back a fresh session). */
export async function changePassword(currentPassword: string, newPassword: string): Promise<Session> {
  return remember(await request<SessionResponse>('POST', '/auth/change-password', { body: { currentPassword, newPassword } }));
}
