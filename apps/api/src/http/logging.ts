/* What a request line in the log may say about the URL. A query string can carry things that must never be written down: the one-time
   token of a link (`GET /auth/invitation?token=…`) and whatever a future route or a careless client puts there. So the rule fails
   closed: only the parameters listed in LOGGED_PARAMS keep their value, every other value becomes «[redacted]». Method, path, host and
   address are kept as they are. A NEW parameter stays hidden in the log until someone decides it is harmless and lists it here.

   The serializer copies a CLOSED set of six fields, never a header, a cookie, a body or a query object: a secret sent in a header or in the body
   (the review-link token will be, docs/CLIENT_REVIEW_PLAN.md RC-5) cannot reach the log through the request line. The PATH is logged as it is: no
   route carries a secret in its path today, and one that ever must has to be given a rule here first. */

const LOGGED_PARAMS = new Set(['status', 'period', 'limit', 'before', 'action', 'companyId']);
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,31}$/;
const PLAIN_VALUE = /^[A-Za-z0-9._:-]{0,80}$/;
const REDACTED = '[redacted]';

function redactParam(param: string): string {
  const equals = param.indexOf('=');
  if (equals === -1) return REDACTED; // a bare word could itself be the secret
  const name = param.slice(0, equals);
  if (!PLAIN_NAME.test(name)) return REDACTED; // an encoded or oddly shaped name is not trusted either
  const value = param.slice(equals + 1);
  return `${name}=${LOGGED_PARAMS.has(name) && PLAIN_VALUE.test(value) ? value : REDACTED}`;
}

/** The URL as it may appear in a log: same path, parameter names kept, values hidden unless listed. A «#fragment» is never logged. */
export function redactUrl(url: string): string {
  const hash = url.indexOf('#');
  const withoutFragment = hash === -1 ? url : url.slice(0, hash);
  const mark = withoutFragment.indexOf('?');
  if (mark === -1) return withoutFragment;
  const params = withoutFragment
    .slice(mark + 1)
    .split('&')
    .filter((param) => param !== '')
    .map(redactParam);
  const path = withoutFragment.slice(0, mark);
  return params.length > 0 ? `${path}?${params.join('&')}` : path;
}

type LoggedRequest = { method?: string; url?: string; headers?: Record<string, unknown>; host?: string; ip?: string; clientIp?: string; socket?: { remotePort?: number } };

/** The `req` serializer of the logger: the same fields Fastify logs by default, with the URL redacted. */
export function serializeRequest(req: LoggedRequest) {
  const version = req.headers?.['accept-version'];
  return {
    method: req.method,
    url: req.url === undefined ? undefined : redactUrl(req.url),
    version: typeof version === 'string' ? version : undefined,
    host: req.host,
    remoteAddress: req.clientIp ?? req.ip, // the address that counts (http/clientAddress.ts), not a header the client chose
    remotePort: req.socket ? req.socket.remotePort : undefined,
  };
}
