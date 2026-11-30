import { useEffect } from 'react';
import { useLocation } from 'react-router';

const TOKEN = /^[A-Za-z0-9_-]{43}$/; // 256 random bits, base64url: anything else cannot be a link we issued

/* The one-time token of an e-mailed link lives after the «#» (…/activate#token=…): a browser never sends that part to any server and
   never puts it in a Referer. This hook reads it from the router's location and, once, takes it out of the visible address and the
   history entry, so it is not left in the address bar, a screenshot, or a bookmark. A token of the wrong shape counts as «no token». */
export function useLinkToken(): { token: string | null; present: boolean } {
  const { hash, pathname, search } = useLocation();
  const raw = new URLSearchParams(hash.replace(/^#/, '')).get('token');

  useEffect(() => {
    if (raw !== null && window.location.hash !== '') window.history.replaceState(null, '', `${pathname}${search}`);
  }, [raw, pathname, search]);

  // `present`: the address carried a «#token=» at all (even a malformed one) — that is a link attempt, not a plain visit
  return { token: raw !== null && TOKEN.test(raw) ? raw : null, present: raw !== null };
}
