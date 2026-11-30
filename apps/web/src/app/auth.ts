import { createContext, useContext } from 'react';
import type { Session } from '../api';

/* Who is signed in, as far as this page knows. `loading` only lasts until the first answer of GET /auth/session. An anonymous visitor may carry the
   reason they are anonymous: `expired` (the server ended the session mid-use) or `signed-out` (they chose to leave). */
export type AuthState = { status: 'loading' } | { status: 'anonymous'; reason?: 'expired' | 'signed-out' } | { status: 'signed-in'; session: Session };

export type AuthApi = {
  state: AuthState;
  /** The ONE sign-in, for every kind of account: the server decides who the person is. Resolves with the session it opened (the caller routes by its kind
      and role); rejects with the HttpError of the server (wrong password, locked, offline…). A frozen or expired company answers 403 only AFTER a correct password. */
  signIn: (email: string, password: string) => Promise<Session>;
  /** Takes over a session the server has just opened for this person (an activation link signs the new member in). */
  adopt: (session: Session) => void;
  /** Signs out on the server FIRST; only then does the page forget the person (a failed sign-out is reported, never hidden). */
  signOut: () => Promise<void>;
};

export const AuthContext = createContext<AuthApi | null>(null);

export function useAuth(): AuthApi {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth() must be used inside <AuthProvider>');
  return value;
}

/** True only for a signed-in PLATFORM administrator (a company member's session does not open the platform area). */
export function isPlatformAdmin(state: AuthState): boolean {
  return state.status === 'signed-in' && state.session.kind === 'platform_admin';
}

/** True only for a signed-in COMPANY MEMBER (the platform administrator has no company workspace). */
export function isMember(state: AuthState): boolean {
  return state.status === 'signed-in' && state.session.kind === 'user';
}
