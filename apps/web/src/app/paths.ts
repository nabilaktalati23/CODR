import type { Session } from '../api';

/* Addresses of the web app. Turkish words, like the rest of the product's interface. */
export const PATHS = {
  home: '/',
  /** The ONE sign-in page, for every kind of account (Owner, PM, Developer, platform administrator). */
  login: '/giris',
  /** Not a page any more: it only forwards to «login» (old bookmarks and links keep working). */
  legacyPlatformLogin: '/platform/giris',
  platformHome: '/platform',
  memberHome: '/panel',
  memberProjects: '/panel/projeler',
  memberMyTasks: '/panel/gorevlerim',
} as const;

/** Where to go after signing in. Only a place INSIDE the platform area is accepted, so a crafted link can never bounce the
    person to another site, and the old sign-in address is never the destination. */
export function safePlatformTarget(candidate: unknown): string {
  if (typeof candidate !== 'string') return PATHS.platformHome;
  const ok = /^\/platform(\/[A-Za-z0-9._~\-/]*)?(\?[A-Za-z0-9._~\-=&%]*)?$/.test(candidate) && !candidate.includes('//') && !candidate.includes('..');
  const legacy = PATHS.legacyPlatformLogin;
  if (!ok || candidate === legacy || candidate.startsWith(`${legacy}?`) || candidate.startsWith(`${legacy}/`)) return PATHS.platformHome;
  return candidate;
}

/** Same rule for the company workspace: only a place INSIDE «/panel» is accepted, never another site, never the sign-in page. */
export function safeMemberTarget(candidate: unknown): string {
  if (typeof candidate !== 'string') return PATHS.memberHome;
  const ok = /^\/panel(\/[A-Za-z0-9._~\-/]*)?(\?[A-Za-z0-9._~\-=&%]*)?$/.test(candidate) && !candidate.includes('//') && !candidate.includes('..');
  return ok ? candidate : PATHS.memberHome;
}

/** The home of each kind of account: Platform Admin → the platform dashboard, Owner → the company dashboard, PM → project management,
    Developer → their own tasks. It is read from the session the SERVER answered with (kind and role) — never from the browser's storage
    or from anything the person typed. */
export function homeFor(session: Session): string {
  if (session.kind === 'platform_admin') return PATHS.platformHome;
  switch (session.user.role) {
    case 'pm':
      return PATHS.memberProjects;
    case 'developer':
      return PATHS.memberMyTasks;
    default:
      return PATHS.memberHome;
  }
}

/** Where a person goes after signing in, or when they open the sign-in page while already signed in: back to the place they were heading
    to if it is a specific place INSIDE their own space (`from`), otherwise the home of their kind of account. */
export function landingFor(session: Session, from?: unknown): string {
  if (session.kind === 'platform_admin') return safePlatformTarget(from);
  const target = safeMemberTarget(from);
  return target === PATHS.memberHome ? homeFor(session) : target;
}
