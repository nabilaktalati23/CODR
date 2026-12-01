import type { Config } from '../config.js';
import { createOutboxMailer, oneLine, type Mailer } from './mailer.js';
import { buildRawMessage, NAMED_SENDER, toBase64Url } from './mime.js';

/* The real mail providers: Gmail through its HTTPS API with OAuth2 (createGmailApiMailer) or Resend through its HTTPS API (createResendMailer), both with the platform's own fetch
   (no SDK, no SMTP), or none at all when MAIL_ENABLED=false. Everything else about e-mail stays as it was: the Mailer interface, the templates (HTML with a plain-text twin, three
   languages), the links and their one-time tokens, the lifetimes. Invitations and password resets only know the Mailer interface, so whichever provider is chosen below serves both.

   WHAT `send()` MEANS. It resolves when the provider ACCEPTED the message (HTTP 200 with an id). That is not delivery: bounces and spam filtering happen afterwards, and nothing here
   learns about them. So «sent» is the strongest word that is true, and no code or message here says «delivered».

   NEVER AUTOMATICALLY AGAIN. A message is sent once. A timeout or a network error does not say whether the provider got it; a retry could mail the same one-time link twice, so there is
   none (a person can use «resend», which issues a NEW link and cancels the old one). The one exception is a Gmail access token that Google REFUSES (401): that request sent nothing, so
   it is repeated once with a renewed token.

   NOTHING PERSONAL IN ANY ERROR OR LOG. The API key, the OAuth client secret, the refresh token, the access token, the recipient, the subject, the text (it holds a live link) and the
   provider's own error text never appear in a thrown error or in a report. A failure is described by a fixed phrase, the HTTP status and, if it is a plain identifier, the error
   name the provider gives (for example «validation_error» or «invalid_grant»).

   PRODUCTION NEVER WRITES TO THE OUTBOX. With e-mail enabled but no provider (no MAIL_PROVIDER, no RESEND_API_KEY) a production process refuses to start (config.ts) and, should a
   Config get past that, createMailer refuses too. Development without a provider keeps writing the text files, as before; development WITH a provider really sends. */

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const USER_AGENT = 'codr-api/1.0'; // Resend rejects a request that has no User-Agent (403)
const DEFAULT_TIMEOUT_MS = 8_000;

const ADDRESS = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/; // the same rule as mailer.ts (a test keeps the two equal)
export const API_KEY_RULE = /^[\x21-\x7e]{8,256}$/; // the Resend key (config.ts uses the same rule)
const SAFE_CODE = /^[a-z][a-z0-9_]{2,60}$/; // a Resend error name such as «validation_error»: an identifier, never free text
const RESERVED = ['invalid', 'test', 'example', 'localhost', 'local', 'internal', 'example.com', 'example.org', 'example.net'];

const SENDER_SHAPE = 'must be an address («no-reply@your-domain») or «Name <no-reply@your-domain>»';
const SENDER_DOMAIN = 'must use a real domain of yours: a reserved name (.invalid, .test, example.com …) cannot be verified with the mail provider, so nothing could be sent from it';

/** Why a MAIL_FROM value cannot be used with the provider, or null. Checked before the server starts and before a mailer is built. */
export function senderProblem(from: string): string | null {
  const text = from.trim();
  const named = NAMED_SENDER.exec(text);
  const address = named ? named[2]! : text;
  if (named ? named[1]!.trim() === '' : !ADDRESS.test(address)) return SENDER_SHAPE;
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  return RESERVED.some((reserved) => domain === reserved || domain.endsWith(`.${reserved}`)) ? SENDER_DOMAIN : null;
}

/** The mail settings are missing or wrong. The message names the SETTING and the rule, never a value. */
export class MailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailConfigError';
  }
}

type ResendReason = 'http_error' | 'network_error' | 'timeout' | 'bad_response';

/** What a reader of the log may learn about a failed send. No address, no text, no key or secret, no provider wording. `status`: the HTTP status. */
export type MailFailure = { provider: 'resend' | 'gmail-api' | 'none'; reason: ResendReason | 'auth_failed' | 'disabled'; status?: number; code?: string };

/** A message was NOT accepted by the provider (or it could not be confirmed). The text is fixed; it carries no personal data. */
export class MailDeliveryError extends Error {
  readonly reason: MailFailure['reason'];
  readonly status: number | undefined;

  constructor(reason: MailFailure['reason'], status: number | undefined, message: string) {
    super(message);
    this.name = 'MailDeliveryError';
    this.reason = reason;
    this.status = status;
  }
}

export type ResendOptions = {
  apiKey: string;
  from: string;
  /** For tests. Default: the platform's fetch, looked up at the moment of sending. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Told about every failure (once), without personal data. app.ts passes the application log. */
  report?: (failure: MailFailure) => void;
};

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createResendMailer(options: ResendOptions): Mailer {
  if (!API_KEY_RULE.test(options.apiKey)) throw new MailConfigError('RESEND_API_KEY is missing or not valid');
  const problem = senderProblem(options.from);
  if (problem) throw new MailConfigError(`MAIL_FROM ${problem}`);
  const apiKey = options.apiKey;
  const sender = oneLine(options.from);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const MESSAGES: Record<ResendReason, string> = {
    http_error: 'the mail provider did not accept the message',
    network_error: 'the mail provider could not be reached',
    timeout: 'the mail provider did not answer in time',
    bad_response: 'the answer of the mail provider was not understood',
  };
  const fail = (reason: ResendReason, status?: number, code?: string): never => {
    const failure: MailFailure = { provider: 'resend', reason };
    if (status !== undefined) failure.status = status;
    if (code !== undefined) failure.code = code;
    try {
      options.report?.(failure);
    } catch {
      // reporting must never change the outcome
    }
    throw new MailDeliveryError(reason, status, status === undefined ? MESSAGES[reason] : `${MESSAGES[reason]} (HTTP ${status})`);
  };

  return {
    async send(mail) {
      if (!ADDRESS.test(mail.to)) throw new Error('refusing to send: the recipient address is not valid');
      let response: Response;
      try {
        // One attempt. redirect: 'error': a redirect is never followed, so the key can never be sent to another address.
        response = await (options.fetchImpl ?? fetch)(RESEND_ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
          body: JSON.stringify({ from: sender, to: [mail.to], subject: oneLine(mail.subject), text: mail.text, ...(mail.html !== undefined ? { html: mail.html } : {}) }),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
        return fail(timedOut ? 'timeout' : 'network_error');
      }
      const answer = await response.text().catch(() => '');
      const body = parseObject(answer);
      if (!response.ok) {
        const name = body?.name;
        return fail('http_error', response.status, typeof name === 'string' && SAFE_CODE.test(name) ? name : undefined);
      }
      if (typeof body?.id !== 'string' || body.id === '') return fail('bad_response', response.status); // accepted is only what comes back with an id
    },
  };
}

/** MAIL_ENABLED=false: every send is refused with a fixed error, nothing is written anywhere and no provider is contacted. The callers already treat a failed send as
    «delivered:false» (invitations) or ignore it (password reset), so nothing is ever reported as sent. */
export function createDisabledMailer(options: { report?: (failure: MailFailure) => void } = {}): Mailer {
  return {
    async send() {
      try {
        options.report?.({ provider: 'none', reason: 'disabled' });
      } catch {
        // reporting must never change the outcome
      }
      throw new MailDeliveryError('disabled', undefined, 'e-mail is switched off (MAIL_ENABLED=false): nothing was sent');
    },
  };
}

export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
/** The scopes that allow «send»; gmail.send is the one CODR asks for (it cannot read the mailbox). */
const SEND_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.modify', 'https://mail.google.com/'];
const TOKEN_MARGIN_MS = 60_000; // an access token that ends within a minute is renewed before it is used
const OAUTH_ERROR = /^[a-z][a-z_]{2,40}$/; // Google's OAuth error name such as «invalid_grant»: an identifier, never free text
const GOOGLE_STATUS = /^[A-Z][A-Z_]{2,40}$/; // Google's API status such as «PERMISSION_DENIED»
export const GOOGLE_CLIENT_ID_RULE = /^[\x21-\x7e]{10,256}$/;
export const GOOGLE_CLIENT_SECRET_RULE = /^[\x21-\x7e]{8,256}$/;
export const GOOGLE_REFRESH_TOKEN_RULE = /^[\x21-\x7e]{20,2048}$/;

export type GoogleOAuth = { clientId: string; clientSecret: string; refreshToken: string };
export type GmailApiOptions = GoogleOAuth & {
  from: string;
  /** For tests. Default: the platform's fetch, looked up at the moment of sending. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** For tests: the clock (milliseconds) that decides when the access token has run out. */
  now?: () => number;
  /** Told about every failure (once), without personal data. app.ts passes the application log. */
  report?: (failure: MailFailure) => void;
};
export type GmailApiMailer = Mailer & { /** Asks Google for an access token (proves the client ID, the secret and the refresh token) and sends nothing. Throws the same MailDeliveryError as send(). */ verify(): Promise<void> };

/** Gmail through its HTTPS API with OAuth2 (no SDK, no SMTP). The refresh token is exchanged for a short-lived access token, which is kept in memory only and renewed shortly before
    it ends; a token Google refuses (401) is renewed and the message offered ONCE more, which cannot send it twice because a refused request sent nothing. Every other failure is
    final: a timeout or a network error does not say whether Google got the message. «Sent» means Gmail ACCEPTED it (HTTP 200 with an id). Nothing is requested at start-up. */
export function createGmailApiMailer(options: GmailApiOptions): GmailApiMailer {
  if (!GOOGLE_CLIENT_ID_RULE.test(options.clientId)) throw new MailConfigError('GOOGLE_CLIENT_ID is missing or not valid');
  if (!GOOGLE_CLIENT_SECRET_RULE.test(options.clientSecret)) throw new MailConfigError('GOOGLE_CLIENT_SECRET is missing or not valid');
  if (!GOOGLE_REFRESH_TOKEN_RULE.test(options.refreshToken)) throw new MailConfigError('GOOGLE_REFRESH_TOKEN is missing or not valid');
  const problem = senderProblem(options.from);
  if (problem) throw new MailConfigError(`MAIL_FROM ${problem}`);
  const { clientId, clientSecret, refreshToken } = options;
  const sender = oneLine(options.from);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? Date.now;

  type GmailReason = ResendReason | 'auth_failed';
  const MESSAGES: Record<GmailReason, string> = {
    http_error: 'Gmail did not accept the message',
    network_error: 'Google could not be reached',
    timeout: 'Google did not answer in time',
    bad_response: 'the answer of Google was not understood',
    auth_failed: 'Google refused the sign-in (check GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN)',
  };
  const fail = (reason: GmailReason, status?: number, code?: string): never => {
    const failure: MailFailure = { provider: 'gmail-api', reason };
    if (status !== undefined) failure.status = status;
    if (code !== undefined) failure.code = code;
    try {
      options.report?.(failure);
    } catch {
      // reporting must never change the outcome
    }
    throw new MailDeliveryError(reason, status, status === undefined ? MESSAGES[reason] : `${MESSAGES[reason]} (HTTP ${status})`);
  };

  /** One HTTPS call. A redirect is never followed, so no credential can be sent to another address. */
  async function call(url: string, init: { headers: Record<string, string>; body: string }): Promise<{ status: number; ok: boolean; body: Record<string, unknown> | null }> {
    let response: Response;
    try {
      response = await (options.fetchImpl ?? fetch)(url, { method: 'POST', ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      return fail(timedOut ? 'timeout' : 'network_error');
    }
    return { status: response.status, ok: response.ok, body: parseObject(await response.text().catch(() => '')) };
  }

  type AccessToken = { token: string; expiresAt: number; scope: string | undefined };
  let cached: AccessToken | null = null;
  let renewing: Promise<AccessToken> | null = null;

  async function renew(): Promise<AccessToken> {
    const answer = await call(GOOGLE_TOKEN_ENDPOINT, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': USER_AGENT },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }).toString(),
    });
    if (!answer.ok) {
      const name = answer.body?.error;
      return fail(answer.status === 400 || answer.status === 401 ? 'auth_failed' : 'http_error', answer.status, typeof name === 'string' && OAUTH_ERROR.test(name) ? name : undefined);
    }
    const { access_token: token, expires_in: lifetime, scope } = answer.body ?? {};
    if (typeof token !== 'string' || token === '' || typeof lifetime !== 'number' || !(lifetime > 0)) return fail('bad_response', answer.status);
    return { token, expiresAt: now() + lifetime * 1000, scope: typeof scope === 'string' ? scope : undefined };
  }

  /** The access token in memory, or a new one. Callers that arrive while a renewal runs share it: one request to Google, not one each. */
  function accessToken(force = false): Promise<AccessToken> {
    if (!force && cached !== null && now() < cached.expiresAt - TOKEN_MARGIN_MS) return Promise.resolve(cached);
    renewing ??= renew()
      .then(
        (fresh) => (cached = fresh),
        (error: unknown) => {
          cached = null;
          throw error;
        },
      )
      .finally(() => {
        renewing = null;
      });
    return renewing;
  }

  const post = (token: string, raw: string) =>
    call(GMAIL_SEND_ENDPOINT, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT }, body: JSON.stringify({ raw }) });

  return {
    async send(mail) {
      if (!ADDRESS.test(mail.to)) throw new Error('refusing to send: the recipient address is not valid');
      const raw = toBase64Url(buildRawMessage({ from: sender, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html }));
      let answer = await post((await accessToken()).token, raw);
      if (answer.status === 401) answer = await post((await accessToken(true)).token, raw); // the token was refused, so nothing was sent: renew it and offer the message once more
      if (!answer.ok) {
        const detail = answer.body?.error;
        const status = typeof detail === 'object' && detail !== null ? (detail as { status?: unknown }).status : undefined;
        return fail(answer.status === 401 || answer.status === 403 ? 'auth_failed' : 'http_error', answer.status, typeof status === 'string' && GOOGLE_STATUS.test(status) ? status : undefined);
      }
      if (typeof answer.body?.id !== 'string' || answer.body.id === '') return fail('bad_response', answer.status); // accepted is only what comes back with an id
    },
    async verify() {
      const fresh = await accessToken(true);
      if (fresh.scope !== undefined && !fresh.scope.split(' ').some((scope) => SEND_SCOPES.includes(scope))) fail('auth_failed', undefined, 'INSUFFICIENT_SCOPE'); // the token cannot send
    },
  };
}

export type MailerSettings = Pick<Config, 'nodeEnv' | 'resendApiKey' | 'mailFrom' | 'mailOutboxDir'> & Partial<Pick<Config, 'mailEnabled' | 'mailProvider' | 'googleOAuth'>>;
export type MailerOptions = { report?: (failure: MailFailure) => void; fetchImpl?: typeof fetch; timeoutMs?: number; now?: () => number };

/** The mailer the application uses when none is passed in. MAIL_ENABLED=false: none (every send fails and nothing, not even a token request, leaves the process). Otherwise the
    provider named by MAIL_PROVIDER («gmail-api» or «resend»; a lone RESEND_API_KEY means «resend», as before) and, only in development and test without any, the outbox.
    Production never writes to the outbox and never has no provider. */
export function createMailer(settings: MailerSettings, options: MailerOptions = {}): Mailer {
  if (settings.mailEnabled === false) return createDisabledMailer(options);
  const provider = settings.mailProvider ?? (settings.resendApiKey !== undefined ? 'resend' : undefined);
  if (provider === 'gmail-api') {
    if (settings.resendApiKey !== undefined) throw new MailConfigError('MAIL_PROVIDER=gmail-api and RESEND_API_KEY cannot both be set: choose one mail provider');
    if (settings.googleOAuth === undefined) throw new MailConfigError('GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN are required when MAIL_PROVIDER=gmail-api');
    return createGmailApiMailer({ ...settings.googleOAuth, from: settings.mailFrom, ...options });
  }
  if (provider === 'resend') {
    if (settings.resendApiKey === undefined) throw new MailConfigError('RESEND_API_KEY is required when MAIL_PROVIDER=resend');
    return createResendMailer({ apiKey: settings.resendApiKey, from: settings.mailFrom, report: options.report, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}) });
  }
  if (settings.nodeEnv === 'production') throw new MailConfigError('a mail provider is required in production: set MAIL_PROVIDER=gmail-api (with the GOOGLE_* settings) or RESEND_API_KEY, or MAIL_ENABLED=false; e-mails are never written to the outbox there');
  return createOutboxMailer(settings.mailOutboxDir, settings.mailFrom);
}
