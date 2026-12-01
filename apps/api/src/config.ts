import { z } from 'zod';
import { API_KEY_RULE as RESEND_API_KEY_RULE, GOOGLE_CLIENT_ID_RULE, GOOGLE_CLIENT_SECRET_RULE, GOOGLE_REFRESH_TOKEN_RULE, senderProblem } from './mail/provider.js';

/* All settings come from environment variables and are validated ONCE at start-up: a wrong value stops the server with a clear
   message instead of failing later in a strange way. The error text lists the names and the rule, never the values (a value may be a secret). */

const bool = z.enum(['true', 'false']).transform((value) => value === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).optional(), // when unset: loopback in development (exposing the API is a conscious act), every interface in production (see loadConfig); a loopback HOST is refused in production (checked below)
    PORT: z.coerce.number().int().min(1).max(65535).default(3001), // a hosting platform hands its port over in this variable
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    APP_ORIGIN: z.url().default('http://localhost:5173'),
    // Opt-in: ALSO accept `https://<one label>.<host of APP_ORIGIN>` as the web app's origin (preview and branch deployments of the same Cloudflare Pages project). See http/origin.ts.
    APP_PREVIEW_ORIGINS: bool.default(false),
    TRUST_PROXY: bool.default(false),
    // Shared secret of the trusted front proxy (http/clientAddress.ts): only a request that carries it may name its client's address. Never logged, never printed in an error.
    PROXY_SHARED_SECRET: z.string().regex(/^[\x21-\x7e]{32,256}$/, 'must be 32 to 256 printable characters without spaces (for example 64 hex characters)').optional(),
    // Opt-in: refuse (403) every request that does not carry the proxy secret, except GET/HEAD /health. Only valid together with PROXY_SHARED_SECRET (checked below).
    PROXY_REQUIRED: bool.default(false),
    // The limited application role's connection string (never logged, never printed in an error).
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a PostgreSQL address starting with postgresql:// (or postgres://)' }),
    // A session ends after this long without a request, and in any case after SESSION_MAX_HOURS (defaults: owner decision pending).
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(120),
    SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
    // Life of an activation / member-invitation link, and of a password-reset link (defaults: owner decision D-13/D-14 pending).
    INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(72),
    RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(60),
    // E-mail (mail/provider.ts). MAIL_ENABLED=false switches it off explicitly: nothing is sent (not even a token request), nothing is required, and NO other mail setting (provider, sender, keys)
    // is looked at or even kept in the configuration: the mail fields below are plain text and their rules run only while e-mail is enabled. Enabled (the default), ONE provider is chosen:
    // MAIL_PROVIDER=gmail-api (Gmail API over HTTPS with OAuth2: the three GOOGLE_* settings) or MAIL_PROVIDER=resend (RESEND_API_KEY). A lone RESEND_API_KEY still means «resend».
    // In production one provider is REQUIRED (checked below). With none, in development, every e-mail is written to MAIL_OUTBOX_DIR.
    MAIL_ENABLED: bool.default(true),
    MAIL_PROVIDER: z.string().optional(), // gmail-api | resend (checked below)
    MAIL_OUTBOX_DIR: z.string().min(1).max(300).default('.outbox'),
    MAIL_FROM: z.string().default('CODR <no-reply@codr.invalid>'), // 3 to 200 characters and a real domain while e-mail is enabled; with Gmail: the address of the authorised account (or one of its aliases)
    // The Google OAuth 2.0 client and the refresh token (scope gmail.send): secrets, never logged, never printed in an error. Their SHAPE is checked below, and only when e-mail is
    // enabled and MAIL_PROVIDER=gmail-api, so a leftover value cannot stop a server that has e-mail switched off.
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_REFRESH_TOKEN: z.string().optional(),
    // The Resend API key: a secret, never logged, never printed in an error. With a key set, e-mails are REALLY sent (also in development).
    RESEND_API_KEY: z.string().optional(), // 8 to 256 printable characters without spaces while e-mail is enabled (checked below)
  })
  .superRefine((env, ctx) => {
    if (!URL.canParse(env.APP_ORIGIN)) return; // the field rule above already reported it
    const origin = new URL(env.APP_ORIGIN);
    if (env.NODE_ENV === 'production' && origin.protocol !== 'https:') {
      ctx.addIssue({ code: 'custom', path: ['APP_ORIGIN'], message: 'must use https:// in production' });
    }
    if (origin.pathname !== '/' || origin.search !== '' || origin.hash !== '') {
      ctx.addIssue({ code: 'custom', path: ['APP_ORIGIN'], message: 'must be an origin only (no path, query or fragment)' });
    }
    // Previews are `https://<label>.<this host>`: that only means something for an https origin that is a NAMED host (not an address, not `localhost`) and has no port.
    if (env.APP_PREVIEW_ORIGINS === true && (origin.protocol !== 'https:' || origin.port !== '' || !origin.hostname.includes('.') || /^[\d.]+$/.test(origin.hostname) || origin.hostname.includes(':'))) {
      ctx.addIssue({ code: 'custom', path: ['APP_PREVIEW_ORIGINS'], message: 'can be true only with an https APP_ORIGIN that is a named host without a port (previews are https://<label>.<that host>)' });
    }
  })
  .superRefine((env, ctx) => {
    // A hosting platform's proxy can only reach a non-loopback interface: with HOST=127.0.0.1 (or localhost, ::1) in production the deployment looks alive but every request ends as a 502.
    if (env.NODE_ENV === 'production' && env.HOST !== undefined && /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(env.HOST)) {
      ctx.addIssue({ code: 'custom', path: ['HOST'], message: 'must not be a loopback address in production (a hosting platform cannot reach it): leave HOST unset to listen on every interface' });
    }
  })
  .superRefine((env, ctx) => {
    // Two ways to learn the client's address must not run together: TRUST_PROXY=true would let X-Forwarded-For decide it again.
    if (env.PROXY_SHARED_SECRET !== undefined && env.TRUST_PROXY === true) {
      ctx.addIssue({ code: 'custom', path: ['TRUST_PROXY'], message: 'must be false when PROXY_SHARED_SECRET is set (the client address then comes only from the verified proxy header)' });
    }
    if (env.PROXY_REQUIRED === true && env.PROXY_SHARED_SECRET === undefined) {
      ctx.addIssue({ code: 'custom', path: ['PROXY_REQUIRED'], message: 'can be true only when PROXY_SHARED_SECRET is set (without a secret no request could prove that it comes from the proxy)' });
    }
  })
  .superRefine((env, ctx) => {
    // Switched off on purpose: no mail setting is needed or checked (the rest of the configuration still is).
    if (!env.MAIL_ENABLED) return;
    // Production sends through ONE provider or does not start: it never falls back to writing the e-mails (which hold live links) into a folder. With a provider, the sender must be real.
    const production = env.NODE_ENV === 'production';
    if (env.MAIL_PROVIDER !== undefined && env.MAIL_PROVIDER !== 'gmail-api' && env.MAIL_PROVIDER !== 'resend') {
      ctx.addIssue({ code: 'custom', path: ['MAIL_PROVIDER'], message: 'must be gmail-api or resend' });
      return;
    }
    if (env.RESEND_API_KEY !== undefined && !RESEND_API_KEY_RULE.test(env.RESEND_API_KEY)) {
      ctx.addIssue({ code: 'custom', path: ['RESEND_API_KEY'], message: 'must be 8 to 256 printable characters without spaces (the key of your Resend account)' });
    }
    const provider = env.MAIL_PROVIDER ?? (env.RESEND_API_KEY !== undefined ? 'resend' : undefined);
    if (provider === undefined && production) {
      ctx.addIssue({ code: 'custom', path: ['MAIL_PROVIDER'], message: 'is required in production while MAIL_ENABLED is true: set MAIL_PROVIDER=gmail-api (with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) or RESEND_API_KEY, or MAIL_ENABLED=false (e-mails are never written to the outbox there)' });
    }
    if (env.MAIL_PROVIDER === 'gmail-api') {
      if (env.RESEND_API_KEY !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['RESEND_API_KEY'], message: 'cannot be set together with MAIL_PROVIDER=gmail-api: choose one mail provider' });
      }
      const google = [
        ['GOOGLE_CLIENT_ID', GOOGLE_CLIENT_ID_RULE, 'must be 10 to 256 printable characters without spaces (the OAuth client ID of your Google Cloud project)'],
        ['GOOGLE_CLIENT_SECRET', GOOGLE_CLIENT_SECRET_RULE, 'must be 8 to 256 printable characters without spaces (the OAuth client secret of your Google Cloud project)'],
        ['GOOGLE_REFRESH_TOKEN', GOOGLE_REFRESH_TOKEN_RULE, 'must be 20 to 2048 printable characters without spaces (the refresh token of the sending account)'],
      ] as const;
      for (const [name, rule, message] of google) {
        const value = env[name];
        if (value === undefined) ctx.addIssue({ code: 'custom', path: [name], message: 'is required when MAIL_PROVIDER=gmail-api' });
        else if (!rule.test(value)) ctx.addIssue({ code: 'custom', path: [name], message });
      }
    }
    if (env.MAIL_PROVIDER === 'resend' && env.RESEND_API_KEY === undefined) {
      ctx.addIssue({ code: 'custom', path: ['RESEND_API_KEY'], message: 'is required when MAIL_PROVIDER=resend' });
    }
    if (env.MAIL_FROM.length < 3 || env.MAIL_FROM.length > 200) {
      ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: 'must be 3 to 200 characters' });
    } else if (production || provider !== undefined) {
      const problem = senderProblem(env.MAIL_FROM);
      if (problem) ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: problem });
    }
  });

export type Config = {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** Normalised: scheme + host (+ port), no trailing slash. */
  appOrigin: string;
  /** `.<host of APP_ORIGIN>` when APP_PREVIEW_ORIGINS=true (then `https://<one label>` + this is also an accepted origin, see http/origin.ts); otherwise `undefined`. */
  previewOriginSuffix: string | undefined;
  trustProxy: boolean;
  /** `undefined`: no trusted proxy; the client address is the connection's own. A secret: never log it, never put it in an error. */
  proxySharedSecret: string | undefined;
  /** `true`: every request without the proxy secret is refused (403) before any rate limit counts it, except GET/HEAD /health. Implies a secret. */
  proxyRequired: boolean;
  databaseUrl: string;
  sessionIdleMinutes: number;
  sessionMaxHours: number;
  inviteTtlHours: number;
  resetTtlMinutes: number;
  /** `false` (MAIL_ENABLED=false): nothing is sent and every send fails with a fixed error; no provider is needed. */
  mailEnabled: boolean;
  mailOutboxDir: string;
  mailFrom: string;
  /** The provider in use: MAIL_PROVIDER, or «resend» when only RESEND_API_KEY is set; `undefined` = none (development: the outbox) and always `undefined` while MAIL_ENABLED=false. */
  mailProvider: 'gmail-api' | 'resend' | undefined;
  /** The Google OAuth client and refresh token, only with e-mail enabled and MAIL_PROVIDER=gmail-api. All three are secrets: never log them, never put them in an error. */
  googleOAuth: { clientId: string; clientSecret: string; refreshToken: string } | undefined;
  /** A secret: never log it, never put it in an error. `undefined` when Resend is not used (Gmail, e-mail disabled, or the development outbox). */
  resendApiKey: string | undefined;
};

export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.') || '(config)'}: ${issue.message}`));
  }
  const value = parsed.data;
  // With e-mail off no provider and no credential is carried any further. With it on, an unknown MAIL_PROVIDER or a malformed key has already been refused above.
  const mailProvider: Config['mailProvider'] = !value.MAIL_ENABLED ? undefined : value.MAIL_PROVIDER === 'gmail-api' || value.MAIL_PROVIDER === 'resend' ? value.MAIL_PROVIDER : value.RESEND_API_KEY !== undefined ? 'resend' : undefined;
  return {
    nodeEnv: value.NODE_ENV,
    // In production the process runs behind the platform's proxy, which can only reach it on a non-loopback interface (a loopback HOST is refused above); in development an explicit HOST wins.
    host: value.HOST ?? (value.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
    port: value.PORT,
    logLevel: value.LOG_LEVEL,
    appOrigin: new URL(value.APP_ORIGIN).origin,
    previewOriginSuffix: value.APP_PREVIEW_ORIGINS ? `.${new URL(value.APP_ORIGIN).hostname}` : undefined,
    trustProxy: value.TRUST_PROXY,
    proxySharedSecret: value.PROXY_SHARED_SECRET,
    proxyRequired: value.PROXY_REQUIRED,
    databaseUrl: value.DATABASE_URL,
    sessionIdleMinutes: value.SESSION_IDLE_MINUTES,
    sessionMaxHours: value.SESSION_MAX_HOURS,
    inviteTtlHours: value.INVITE_TTL_HOURS,
    resetTtlMinutes: value.RESET_TTL_MINUTES,
    mailEnabled: value.MAIL_ENABLED,
    mailOutboxDir: value.MAIL_OUTBOX_DIR,
    mailFrom: value.MAIL_FROM,
    mailProvider,
    googleOAuth:
      mailProvider === 'gmail-api' && value.GOOGLE_CLIENT_ID !== undefined && value.GOOGLE_CLIENT_SECRET !== undefined && value.GOOGLE_REFRESH_TOKEN !== undefined
        ? { clientId: value.GOOGLE_CLIENT_ID, clientSecret: value.GOOGLE_CLIENT_SECRET, refreshToken: value.GOOGLE_REFRESH_TOKEN }
        : undefined,
    resendApiKey: value.MAIL_ENABLED ? value.RESEND_API_KEY : undefined,
  };
}
