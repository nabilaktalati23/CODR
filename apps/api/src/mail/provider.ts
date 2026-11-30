import type { Config } from '../config.js';
import { createOutboxMailer, oneLine, type Mailer } from './mailer.js';

/* The real mail provider: Resend, through its HTTPS API with the platform's own fetch (no SDK). Everything else about e-mail stays as it was: the Mailer interface, the
   templates (HTML with a plain-text twin, three languages), the links and their one-time tokens, the lifetimes.

   WHAT `send()` MEANS. It resolves when Resend ACCEPTED the message (HTTP 200 with an id). That is not delivery: bounces and spam filtering happen afterwards, and nothing here
   learns about them. So «sent» is the strongest word that is true, and no code or message here says «delivered».

   NEVER AUTOMATICALLY AGAIN. A message is sent once. A timeout or a network error does not say whether Resend got it; a retry could mail the same one-time link twice, so there is
   none (a person can use «resend», which issues a NEW link and cancels the old one).

   NOTHING PERSONAL IN ANY ERROR OR LOG. The API key, the recipient, the subject, the text (it holds a live link) and Resend's own error text never appear in a thrown error or in a
   report. A failure is described by a fixed phrase, the HTTP status and, if it is a plain identifier, the error name Resend gives (for example «validation_error»).

   PRODUCTION NEVER WRITES TO THE OUTBOX. Without RESEND_API_KEY a production process refuses to start (config.ts) and, should a Config get past that, createMailer refuses too.
   Development without a key keeps writing the text files, as before; development WITH a key really sends. */

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const USER_AGENT = 'codr-api/1.0'; // Resend rejects a request that has no User-Agent (403)
const DEFAULT_TIMEOUT_MS = 8_000;

const ADDRESS = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/; // the same rule as mailer.ts (a test keeps the two equal)
const NAMED_SENDER = /^([^<>\r\n"]{1,100})<([^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,})>$/; // «Name <address>»
const API_KEY_RULE = /^[\x21-\x7e]{8,256}$/;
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

/** What a reader of the log may learn about a failed send. No address, no text, no key, no provider wording. */
export type MailFailure = { provider: 'resend'; reason: 'http_error' | 'network_error' | 'timeout' | 'bad_response'; status?: number; code?: string };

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

  const MESSAGES: Record<MailFailure['reason'], string> = {
    http_error: 'the mail provider did not accept the message',
    network_error: 'the mail provider could not be reached',
    timeout: 'the mail provider did not answer in time',
    bad_response: 'the answer of the mail provider was not understood',
  };
  const fail = (reason: MailFailure['reason'], status?: number, code?: string): never => {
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

export type MailerSettings = Pick<Config, 'nodeEnv' | 'resendApiKey' | 'mailFrom' | 'mailOutboxDir'>;

/** The mailer the application uses when none is passed in: Resend whenever a key is set, the outbox only in development and test without one, never in production. */
export function createMailer(settings: MailerSettings, options: { report?: (failure: MailFailure) => void; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Mailer {
  if (settings.resendApiKey !== undefined) return createResendMailer({ apiKey: settings.resendApiKey, from: settings.mailFrom, ...options });
  if (settings.nodeEnv === 'production') throw new MailConfigError('RESEND_API_KEY is required in production: e-mails are never written to the outbox there');
  return createOutboxMailer(settings.mailOutboxDir, settings.mailFrom);
}
