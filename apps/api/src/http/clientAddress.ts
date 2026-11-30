import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { isIP, isIPv4, isIPv6 } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { ApiHttpError } from './errors.js';

/* WHICH address is «the client». It feeds the per-address request limits, the sign-in lock-out (e-mail + address) and the log lines, so a client must never be able to choose it.

   Behind a front proxy (the planned Cloudflare Pages Function, C1) the socket's address is the proxy's, so the real one has to be handed over in a header, and a header is
   only worth believing when the sender is PROVEN to be the proxy. The proof is a shared secret that only the proxy and this server know:
     X-CODR-Proxy-Secret  the secret          X-CODR-Client-IP  the address the proxy saw (Cloudflare: CF-Connecting-IP), one plain IPv4 or IPv6 address
   Rules (every one of them fails toward the socket's address, never toward a value the sender chose):
   - no PROXY_SHARED_SECRET configured → both headers are ignored, and so is X-Forwarded-For (Fastify's trustProxy stays off);
   - secret missing, wrong or sent twice → a direct call, or an attacker: the socket's address;
   - secret right, address missing or malformed (a list, a port, a zone, a name, spaces…) → the socket's address too (the value is never «repaired»);
   - the secret is compared in constant time and is never logged, echoed or put in an error. X-Forwarded-For is never read in this mode.
   Without PROXY_REQUIRED a direct caller therefore lands in the budget of the socket's address (behind a platform edge: one shared budget for all direct callers) and
   can neither borrow nor poison another client's budget or lock-out. The legacy TRUST_PROXY=true is a separate mode (config.ts refuses to combine the two).

   PROXY_REQUIRED=true (opt-in, needs the secret) goes one step further: a request without the right secret is refused with 403 BEFORE any rate limit counts it, so it
   costs no budget; the only exception is GET / HEAD on exactly /health (a platform's health check carries no secret). Both rules use the SAME secret check below. */

export const PROXY_SECRET_HEADER = 'x-codr-proxy-secret';
export const PROXY_CLIENT_IP_HEADER = 'x-codr-client-ip';

const MAX_ADDRESS_LENGTH = 45; // the longest textual IPv6 address (with an embedded IPv4 tail)

declare module 'fastify' {
  interface FastifyRequest {
    /** The address that counts as the client's (see the rules above). Use THIS, never `request.ip`, for limits, lock-outs and logs. */
    readonly clientIp: string;
  }
}

/** One plain IPv4 or IPv6 address, or `undefined`: nothing else is accepted (no list, port, brackets, zone, spaces, name). IPv6 is lower-cased. */
export function parseClientAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ADDRESS_LENGTH) return undefined;
  if (value.includes('%')) return undefined; // an IPv6 zone («fe80::1%eth0») is a local detail, never a client
  return isIP(value) === 0 ? undefined : value.toLowerCase();
}

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export type ClientAddressSource = { ip: string; headers: IncomingHttpHeaders };

/** Does the request carry the proxy secret? The ONE place the secret is compared. No secret configured → never (nothing can prove anything). */
export function createProxyCheck(secret: string | undefined): (headers: IncomingHttpHeaders) => boolean {
  if (secret === undefined) return () => false;
  const expected = digest(secret);
  return (headers) => {
    const given = headers[PROXY_SECRET_HEADER];
    // Equal-length digests: the comparison neither throws on a different length nor tells how much of the secret was right.
    return typeof given === 'string' && given !== '' && timingSafeEqual(digest(given), expected);
  };
}

/** `secret` undefined → the socket's address always (`request.ip`; with trustProxy off that is the connection itself). */
export function createClientAddress(secret: string | undefined): (request: ClientAddressSource) => string {
  if (secret === undefined) return (request) => request.ip;
  const fromProxy = createProxyCheck(secret);
  return (request) => {
    if (!fromProxy(request.headers)) return request.ip;
    return parseClientAddress(request.headers[PROXY_CLIENT_IP_HEADER]) ?? request.ip;
  };
}

/** The platform's health check: GET or HEAD on exactly `/health` (a query string does not change the path). Nothing else, whatever its spelling. */
export function isHealthCheck(request: { method: string; url: string }): boolean {
  return (request.method === 'GET' || request.method === 'HEAD') && request.url.split('?', 1)[0] === '/health';
}

/** Teaches every request `request.clientIp`, and with PROXY_REQUIRED refuses what does not come from the proxy. The refusal is an instance-level `onRequest` hook; the
    rate limiter (@fastify/rate-limit) puts its check into each ROUTE's own `onRequest` list, which Fastify runs after every instance-level hook, so a refused request
    never touches a budget (the tests prove it: the same gate as a later `preHandler` hook would be counted). */
export function registerClientAddress(app: FastifyInstance, config: Pick<Config, 'proxySharedSecret' | 'proxyRequired'>): void {
  const resolve = createClientAddress(config.proxySharedSecret);
  app.decorateRequest('clientIp', {
    getter(this: FastifyRequest) {
      return resolve(this);
    },
  });

  if (!config.proxyRequired) return;
  const fromProxy = createProxyCheck(config.proxySharedSecret); // without a secret (config.ts forbids it) this refuses everything but /health: it fails closed
  app.addHook('onRequest', async (request) => {
    if (fromProxy(request.headers) || isHealthCheck(request)) return;
    throw new ApiHttpError(403, 'untrusted_source', 'This request does not come from an accepted source.');
  });
}

const hex = (group: number): string => group.toString(16);

// «::ffff:a.b.c.d» and the like → the eight 16-bit groups. The input was already checked with isIPv6, so it is well-formed.
function ipv6Groups(address: string): number[] {
  let text = (address.split('%')[0] ?? '').toLowerCase();
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = [Number(tail[1]), Number(tail[2]), Number(tail[3]), Number(tail[4])] as [number, number, number, number];
    text = `${text.slice(0, text.length - tail[0].length)}${hex((a << 8) | b)}:${hex((c << 8) | d)}`;
  }
  const [head = '', rest] = text.split('::');
  const first = head === '' ? [] : head.split(':');
  const last = rest === undefined || rest === '' ? [] : rest.split(':');
  const zeros = rest === undefined ? 0 : 8 - first.length - last.length;
  return [...first, ...Array<string>(zeros).fill('0'), ...last].map((group) => parseInt(group, 16));
}

/** The rate-limit bucket of an address: an IPv4 address as it is, an IPv4-mapped IPv6 address as its IPv4 form, any other IPv6 address as its /56 network.
    The /56 is what @fastify/rate-limit does by default for `request.ip`; a custom keyGenerator replaces that, so it is kept here (one person owns a whole /64
    and could otherwise rotate through 2^64 addresses to get a fresh budget each time). */
export function rateLimitKey(address: string): string {
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return address.toLowerCase();
  const g = ipv6Groups(address) as [number, number, number, number, number, number, number, number];
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  return `${hex(g[0])}:${hex(g[1])}:${hex(g[2])}:${hex(g[3] & 0xff00)}::/56`;
}
