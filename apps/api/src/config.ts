import { z } from 'zod';
import { senderProblem } from './mail/provider.js';

/* All settings come from environment variables and are validated ONCE at start-up: a wrong value stops the server with a clear
   message instead of failing later in a strange way. The error text lists the names and the rule, never the values (a value may be a secret). */

const bool = z.enum(['true', 'false']).transform((value) => value === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).optional(), // when unset: loopback in development (exposing the API is a conscious act), every interface in production (see loadConfig)
    PORT: z.coerce.number().int().min(1).max(65535).default(3001), // a hosting platform hands its port over in this variable
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    APP_ORIGIN: z.url().default('http://localhost:5173'),
    TRUST_PROXY: bool.default(false),
    // Shared secret of the trusted front proxy (http/clientAddress.ts): only a request that carries it may name its client's address. Never logged, never printed in an error.
    PROXY_SHARED_SECRET: z.string().regex(/^[\x21-\x7e]{32,256}$/, 'must be 32 to 256 printable characters without spaces (for example 64 hex characters)').optional(),
    // Opt-in: refuse (403) every request that does not carry the proxy secret, except GET/HEAD /health. Only valid together with PROXY_SHARED_SECRET (checked below).
    PROXY_REQUIRED: bool.default(false),
    // The limited application role's connection string (never logged, never printed in an error).
    DATABASE_URL: z.url(),
    // A session ends after this long without a request, and in any case after SESSION_MAX_HOURS (defaults: owner decision pending).
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(120),
    SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
    // Life of an activation / member-invitation link, and of a password-reset link (defaults: owner decision D-13/D-14 pending).
    INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(72),
    RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(60),
    // E-mail goes through Resend (mail/provider.ts) when RESEND_API_KEY is set, and ALWAYS in production (checked below). Without a key, in development, every e-mail is written to this folder.
    MAIL_OUTBOX_DIR: z.string().min(1).max(300).default('.outbox'),
    MAIL_FROM: z.string().min(3).max(200).default('CODR <no-reply@codr.invalid>'),
    // The Resend API key: a secret, never logged, never printed in an error. With a key set, e-mails are REALLY sent (also in development).
    RESEND_API_KEY: z.string().regex(/^[\x21-\x7e]{8,256}$/, 'must be 8 to 256 printable characters without spaces (the key of your Resend account)').optional(),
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
    // Production sends through Resend or does not start: it never falls back to writing the e-mails (which hold live links) into a folder. With a key, the sender must be real.
    const production = env.NODE_ENV === 'production';
    if (production && env.RESEND_API_KEY === undefined) {
      ctx.addIssue({ code: 'custom', path: ['RESEND_API_KEY'], message: 'is required in production (e-mails are never written to the outbox there)' });
    }
    if (production || env.RESEND_API_KEY !== undefined) {
      const problem = typeof env.MAIL_FROM === 'string' ? senderProblem(env.MAIL_FROM) : null;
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
  mailOutboxDir: string;
  mailFrom: string;
  /** A secret: never log it, never put it in an error. `undefined` only outside production; then the e-mails are written to the outbox. */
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
  return {
    nodeEnv: value.NODE_ENV,
    // In production the process runs behind the platform's proxy, which can only reach it on a non-loopback interface; an explicit HOST always wins.
    host: value.HOST ?? (value.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
    port: value.PORT,
    logLevel: value.LOG_LEVEL,
    appOrigin: new URL(value.APP_ORIGIN).origin,
    trustProxy: value.TRUST_PROXY,
    proxySharedSecret: value.PROXY_SHARED_SECRET,
    proxyRequired: value.PROXY_REQUIRED,
    databaseUrl: value.DATABASE_URL,
    sessionIdleMinutes: value.SESSION_IDLE_MINUTES,
    sessionMaxHours: value.SESSION_MAX_HOURS,
    inviteTtlHours: value.INVITE_TTL_HOURS,
    resetTtlMinutes: value.RESET_TTL_MINUTES,
    mailOutboxDir: value.MAIL_OUTBOX_DIR,
    mailFrom: value.MAIL_FROM,
    resendApiKey: value.RESEND_API_KEY,
  };
}
