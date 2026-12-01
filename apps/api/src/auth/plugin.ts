import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import { rateLimitKey } from '../http/clientAddress.js';
import { originAllowed } from '../http/origin.js';
import { ApiHttpError, parseBody } from '../http/errors.js';
import { createPasswordService, existingPassword, MAX_PASSWORD_INPUT, type PasswordService } from './password.js';
import { can, type Action } from './policy.js';
import { describe, type Principal } from './principal.js';
import { createAuthService, type AuthService } from './service.js';
import { LoginThrottle } from './throttle.js';
import { csrfMatches, csrfTokenFor } from './tokens.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the `authenticated` guard; `null` on routes that do not use it. */
    principal: Principal | null;
    /** The raw session cookie value, only on authenticated requests. */
    sessionToken: string | null;
  }
  interface FastifyInstance {
    auth: AuthKit;
  }
}

export type AuthKit = {
  service: AuthService;
  /** preHandler: a valid session is required (and, for requests that change data, the CSRF token). */
  authenticated: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  /** preHandler factory: authenticated AND allowed to perform `action`. */
  allowed: (action: Action) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  cookieName: string;
  /** Sets / clears the hardened session cookie (shared by login, activation and password change). */
  setSessionCookie: (reply: FastifyReply, token: string) => void;
  clearSessionCookie: (reply: FastifyReply) => void;
  passwords: PasswordService;
  now: () => Date;
};

export type AuthOptions = { db: Database; passwords?: PasswordService; throttle?: LoginThrottle; now?: () => Date };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const credentials = z.object({ email: z.string().min(3).max(254), password: existingPassword }).strict();
const passwordChange = z.object({ currentPassword: existingPassword, newPassword: z.string().min(1).max(MAX_PASSWORD_INPUT) }).strict();

export async function registerAuth(app: FastifyInstance, config: Config, options: AuthOptions): Promise<AuthKit> {
  const production = config.nodeEnv === 'production';
  // `__Host-` makes browsers refuse the cookie unless it is Secure, host-only and Path=/ — only possible on https.
  const cookieName = production ? '__Host-codr_session' : 'codr_session';
  const now = options.now ?? (() => new Date());
  const passwords = options.passwords ?? (await createPasswordService());
  const service = createAuthService({ db: options.db, config, passwords, throttle: options.throttle ?? new LoginThrottle(), now });

  await app.register(cookie);
  // A generous ceiling for every route. The budget belongs to the CLIENT's address (http/clientAddress.ts), never to a header the client chose.
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute', keyGenerator: (request) => rateLimitKey(request.clientIp) });

  app.decorateRequest('principal', null);
  app.decorateRequest('sessionToken', null);

  // CSRF layer 1: a request that changes data must come from OUR web app (browsers always send Origin on such requests).
  app.addHook('onRequest', async (request) => {
    if (SAFE_METHODS.has(request.method)) return;
    if (!originAllowed(request.headers.origin, config)) {
      // Server log only (the answer stays generic): which origin arrived and which one is configured; the usual cause is the web app on another address or port.
      request.log.warn({ origin: String(request.headers.origin ?? '').slice(0, 200) || null, expected: config.appOrigin }, 'origin refused');
      throw new ApiHttpError(403, 'bad_origin', 'This request does not come from the application.');
    }
  });

  const setSessionCookie = (reply: FastifyReply, token: string): void => {
    reply.setCookie(cookieName, token, { httpOnly: true, secure: production, sameSite: 'strict', path: '/' });
  };
  const clearSessionCookie = (reply: FastifyReply): void => {
    reply.clearCookie(cookieName, { httpOnly: true, secure: production, sameSite: 'strict', path: '/' });
  };

  const authenticated: AuthKit['authenticated'] = async (request, reply) => {
    const token = request.cookies[cookieName];
    const principal = await service.authenticate(token);
    if (!principal || typeof token !== 'string') {
      clearSessionCookie(reply);
      throw new ApiHttpError(401, 'unauthenticated', 'Authentication is required.');
    }
    // CSRF layer 2: changing data also needs the token that only our page (holding the session) can compute.
    if (!SAFE_METHODS.has(request.method) && !csrfMatches(token, request.headers['x-csrf-token'])) {
      throw new ApiHttpError(403, 'bad_csrf_token', 'The security token is missing or wrong. Reload the page.');
    }
    request.principal = principal;
    request.sessionToken = token;
  };

  const allowed: AuthKit['allowed'] = (action) => async (request, reply) => {
    await authenticated(request, reply);
    if (!request.principal || !can(request.principal, action)) throw new ApiHttpError(403, 'forbidden', 'You are not allowed to do this.');
  };

  const meta = (request: FastifyRequest) => ({ ip: request.clientIp, userAgent: request.headers['user-agent'], previousToken: request.cookies[cookieName] });
  const loginLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.post('/auth/login', loginLimit, async (request, reply) => {
    const body = parseBody(credentials, request.body);
    const { principal, token } = await service.loginMember(body.email, body.password, meta(request));
    setSessionCookie(reply, token);
    return describe(principal, csrfTokenFor(token));
  });

  app.post('/platform/auth/login', loginLimit, async (request, reply) => {
    const body = parseBody(credentials, request.body);
    const { principal, token } = await service.loginPlatform(body.email, body.password, meta(request));
    setSessionCookie(reply, token);
    return describe(principal, csrfTokenFor(token));
  });

  // UA-1: ONE door for every kind of account. The answer is the usual «who you are» plus `space`, the part of the product this person works in
  // (the server decides it from the account, never from the request); the web app will use it to route after sign-in.
  app.post('/auth/sign-in', loginLimit, async (request, reply) => {
    const body = parseBody(credentials, request.body);
    const { principal, token, space } = await service.signIn(body.email, body.password, meta(request));
    setSessionCookie(reply, token);
    return { ...describe(principal, csrfTokenFor(token)), space };
  });

  app.get('/auth/session', { preHandler: authenticated }, async (request) => describe(request.principal!, csrfTokenFor(request.sessionToken!)));

  app.post('/auth/logout', { preHandler: authenticated }, async (request, reply) => {
    await service.logout(request.principal!, request.sessionToken!);
    clearSessionCookie(reply);
    return reply.status(204).send();
  });

  app.post('/auth/change-password', { preHandler: authenticated, ...loginLimit }, async (request, reply) => {
    const body = parseBody(passwordChange, request.body);
    const { principal, token } = await service.changePassword(request.principal!, body.currentPassword, body.newPassword, meta(request));
    setSessionCookie(reply, token);
    return describe(principal, csrfTokenFor(token));
  });

  const kit: AuthKit = { service, authenticated, allowed, cookieName, setSessionCookie, clearSessionCookie, passwords, now };
  app.decorate('auth', kit);
  return kit;
}
