import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSession, logout, onSessionLost, signIn as signInRequest, type Session } from '../api';
import { AuthContext, type AuthApi, type AuthState } from './auth';

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  // First question of every page load: «am I still signed in?» (an HttpOnly cookie, so only the server knows).
  useEffect(() => {
    let alive = true;
    getSession()
      .then((session) => alive && setState(session ? { status: 'signed-in', session } : { status: 'anonymous' }))
      .catch(() => alive && setState({ status: 'anonymous' })); // server unreachable: show the sign-in page; its own request will say so
    // Later, any request answered «unauthenticated» (session ended, company frozen…) sends the person back to sign in.
    onSessionLost(() => setState((now) => (now.status === 'signed-in' ? { status: 'anonymous', reason: 'expired' } : now.status === 'loading' ? { status: 'anonymous' } : now)));
    return () => {
      alive = false;
      onSessionLost(null);
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const session = await signInRequest(email, password);
    setState({ status: 'signed-in', session });
    return session;
  }, []);

  const adopt = useCallback((session: Session) => setState({ status: 'signed-in', session }), []);

  const signOut = useCallback(async () => {
    await logout();
    setState({ status: 'anonymous', reason: 'signed-out' });
  }, []);

  const value = useMemo<AuthApi>(() => ({ state, signIn, adopt, signOut }), [state, signIn, adopt, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
