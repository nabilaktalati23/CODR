/* CODR API proxy: the Cloudflare Pages Worker that answers «/api/*» on the SAME address as the app and forwards it to the API on Railway (C1).

   Why: the app calls «/api/...» on its own address (src/api/http.ts), so the HttpOnly session cookie, the API's Origin check and its CSRF token just work, with no CORS.
   In development Vite does the same job (vite.config.ts); in production this Worker does. Like the Vite proxy it REMOVES the «/api» prefix: the API's routes are
   «/auth/login», «/health», … (apps/api), never «/api/…».

   It is the single trusted proxy of the H3 design: it adds the shared secret and the visitor's address, and nothing the browser sent can reach the API as one of those.
     X-CODR-Proxy-Secret  the secret, from a server-side Pages SECRET. The browser never sees it; a browser-sent copy is dropped (it is not on the request allow-list).
     X-CODR-Client-IP     the visitor's address from Cloudflare's own CF-Connecting-IP header, only if it is one plain IPv4/IPv6 address; otherwise the header is left
                          out and the API falls back to the address of its own connection (apps/api/src/http/clientAddress.ts). X-Forwarded-For and every other
                          forwarding header of the browser are never passed on, and the API never reads them in this mode.

   Settings (Pages project → Settings → Variables and Secrets; names only, no value is written anywhere in the repository):
     API_ORIGIN           plain variable: the API's address, https://… with no path (for example the Railway domain). Not a secret.
     PROXY_SHARED_SECRET  SECRET: the same text as PROXY_SHARED_SECRET on the API (32 to 256 printable characters, no spaces).
   Missing or malformed → nothing is forwarded and the answer is 503: forwarding without the secret would silently give every visitor the address of the platform.

   How it is deployed: Cloudflare «advanced mode»: this file is copied to dist-pages/_worker.js (scripts/addApiProxy.mjs, after `npm run build:pages`) and dist-pages/_routes.json
   makes ONLY «/api» and «/api/*» run it; every other address stays a plain static file, so the landing, the app and their _redirects are exactly as before (H4). It must stay ONE
   file with no import and no named export: that is what has been verified of the advanced mode (the addApiProxy script refuses anything else).

   Never logged, never answered: secrets, cookies, tokens, the address, the query string (a link token is in it), headers. A log line is one fixed word. */

const API_PREFIX = '/api';
const PROXY_SECRET_HEADER = 'x-codr-proxy-secret';
const CLIENT_IP_HEADER = 'x-codr-client-ip';
const CLOUDFLARE_CLIENT_IP_HEADER = 'cf-connecting-ip';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const MAX_BODY_BYTES = 5 * 1024 * 1024 + 4096; // the API's own largest body: a 5 MB attachment plus 4 KB (apps/api/src/tasks/detailRoutes.ts)
const UPSTREAM_TIMEOUT_MS = 25_000;
const SECRET_RULE = /^[\x21-\x7e]{32,256}$/; // the same rule as the API's PROXY_SHARED_SECRET (apps/api/src/config.ts)
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const EMPTY_STATUSES = new Set([204, 205, 304]);

// The ONLY headers of the browser's request that are passed on (everything the API reads: apps/api/src). Anything else, X-CODR-* and X-Forwarded-* included, is dropped.
const REQUEST_HEADERS = ['accept', 'accept-language', 'content-type', 'cookie', 'origin', 'user-agent', 'x-csrf-token', 'x-file-name'];
// The ONLY headers of the API's answer that are passed back (Set-Cookie is handled on its own: there can be several). The platform's own headers never reach the browser.
const RESPONSE_HEADERS = [
  'content-type', 'content-disposition', 'content-security-policy', 'x-content-type-options', 'cache-control', 'retry-after', 'vary', 'x-request-id',
  'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset',
];

const log = (word) => console.error(`[api-proxy] ${word}`); // one fixed word: never a URL, a header, a value or an error text

const answer = (status, code, message, extra = {}) =>
  new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

/** The API's origin from API_ORIGIN, or null: https only, no credentials, no path, no query; never this machine. */
function upstreamOrigin(value) {
  if (typeof value !== 'string') return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '') return null;
  const host = url.hostname;
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '[::1]' || /^127\./.test(host)) return null;
  return url.origin;
}

/** One plain IPv4 or IPv6 address (lower-cased), or null. A list, a port, brackets, a zone or a name is not an address. The API checks it again. */
function plainAddress(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 45) return null;
  if (IPV4.test(value)) return value;
  if (!value.includes(':') || !/^[0-9a-fA-F:.]+$/.test(value)) return null;
  try {
    new URL(`http://[${value}]/`); // the URL parser is strict about IPv6 (compression, groups, the IPv4 tail)
  } catch {
    return null;
  }
  return value.toLowerCase();
}

/** The request body, or null when it is larger than `limit`. Read before anything is sent, so a body that is too large never reaches the API. */
async function readAtMost(request, limit) {
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function requestHeadersFor(request, secret) {
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set(PROXY_SECRET_HEADER, secret);
  const address = plainAddress(request.headers.get(CLOUDFLARE_CLIENT_IP_HEADER));
  if (address !== null) headers.set(CLIENT_IP_HEADER, address);
  return headers;
}

function responseFor(upstream, method) {
  const headers = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie); // each cookie on its own, exactly as the API wrote it
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store'); // personal data: never kept by a cache
  const empty = method === 'HEAD' || EMPTY_STATUSES.has(upstream.status);
  return new Response(empty ? null : upstream.body, { status: upstream.status, headers });
}

async function proxy(request, env, url) {
  if (!METHODS.has(request.method)) return answer(405, 'method_not_allowed', 'This method is not allowed here.', { allow: [...METHODS].join(', ') });

  const origin = upstreamOrigin(env.API_ORIGIN);
  const secret = typeof env.PROXY_SHARED_SECRET === 'string' ? env.PROXY_SHARED_SECRET : '';
  if (origin === null || !SECRET_RULE.test(secret)) {
    log(origin === null ? 'api_origin_invalid' : 'proxy_secret_invalid');
    return answer(503, 'proxy_not_configured', 'The service is not available right now.');
  }
  if (new URL(origin).host === url.host) {
    log('api_origin_is_this_site');
    return answer(503, 'proxy_not_configured', 'The service is not available right now.');
  }

  // «/api/auth/login?x=1» → «<origin>/auth/login?x=1». Built by text, never by resolving against the origin: «/api//evil.example/x» must stay a path of the API.
  const rest = url.pathname.slice(API_PREFIX.length);
  const target = `${origin}${rest === '' ? '/' : rest}${url.search}`;
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return answer(400, 'bad_request', 'The request is not valid.');
  }
  if (parsed.origin !== origin) return answer(400, 'bad_request', 'The request is not valid.');

  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return answer(413, 'payload_too_large', 'The request body is too large.');
    const bytes = await readAtMost(request, MAX_BODY_BYTES);
    if (bytes === null) return answer(413, 'payload_too_large', 'The request body is too large.');
    if (bytes.byteLength > 0) body = bytes;
  }

  let upstream;
  try {
    // redirect: 'manual': a redirect is never followed, so the secret can never be sent to the place it points at.
    upstream = await fetch(target, { method: request.method, headers: requestHeadersFor(request, secret), ...(body === undefined ? {} : { body }), redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch (error) {
    const timedOut = typeof error === 'object' && error !== null && (error.name === 'TimeoutError' || error.name === 'AbortError');
    log(timedOut ? 'upstream_timeout' : 'upstream_unreachable');
    return timedOut ? answer(504, 'upstream_timeout', 'The service took too long to answer.') : answer(502, 'upstream_unavailable', 'The service is temporarily unavailable.');
  }

  if (REDIRECT_STATUSES.has(upstream.status)) {
    // The API never redirects. If something does, the browser is NOT sent along (it would leave this address for the API's own): a plain error, no Location.
    await upstream.body?.cancel().catch(() => undefined);
    log('upstream_redirect');
    return answer(502, 'upstream_redirect', 'The service answered in an unexpected way.');
  }
  return responseFor(upstream, request.method);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === API_PREFIX || url.pathname.startsWith(`${API_PREFIX}/`)) return proxy(request, env ?? {}, url);
    // Not reached while _routes.json is in place (only /api runs this Worker). A Worker must hand everything else to the static assets, so it does.
    return env?.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
};
