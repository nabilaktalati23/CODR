import { existsSync } from 'node:fs';
import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { ConfigError, loadConfig, type Config } from '../config.js';
import type { Database } from '../db/database.js';
import { createInvitationService } from '../invitations/service.js';
import type { Mail } from './mailer.js';
import { createDisabledMailer, createGmailApiMailer, createMailer, GMAIL_SEND_ENDPOINT, GOOGLE_TOKEN_ENDPOINT, MailConfigError, MailDeliveryError, RESEND_ENDPOINT, type MailFailure } from './provider.js';

/* Gmail API with OAuth2. Nothing here talks to Google or holds a real credential: every ID, secret and token below is made up, and every call goes to a fake `fetch`. */

const DB = 'postgresql://stub:stub@127.0.0.1:5432/stub';
const CLIENT_ID = 'made-up-client-id-0001.apps.googleusercontent.invalid';
const CLIENT_SECRET = 'MADE-UP-client-secret-for-tests-0001';
const REFRESH = '1//made-up-refresh-token-for-tests-only-0001-abcdefghij';
const ACCESS = 'ya29.made-up-access-token-0001';
const ACCESS_2 = 'ya29.made-up-access-token-0002';
const FROM = 'CODR <codr.sender.test@gmail.com>';
const TO = 'ayse.owner@atlas.example';
const LINK_TOKEN = 'SECRETLINKTOKEN0123456789';
const MAIL: Mail = { to: TO, subject: 'Davet', text: `Merhaba. https://codr.pages.dev/activate#token=${LINK_TOKEN}`, html: `<p>https://codr.pages.dev/activate#token=${LINK_TOKEN}</p>` };
const GOOGLE_ERROR_TEXT = 'Token has been expired or revoked for made-up-account-detail';
const GMAIL_ENV = { MAIL_PROVIDER: 'gmail-api', GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: CLIENT_SECRET, GOOGLE_REFRESH_TOKEN: REFRESH, MAIL_FROM: FROM };
const PROD = { NODE_ENV: 'production', APP_ORIGIN: 'https://codr.pages.dev' };
const OAUTH = { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH };

const rejection = async <T extends Error>(promise: Promise<unknown>): Promise<T> => {
  try {
    await promise;
  } catch (error) {
    return error as T;
  }
  throw new Error('expected the promise to reject');
};
const without = (env: Record<string, string>, ...names: string[]) => Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));
const problemsOf = (env: Record<string, string>) => {
  try {
    loadConfig({ DATABASE_URL: DB, ...env });
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  return null;
};
/** Everything of the made-up secrets, the recipient, the link and Google's own wording that shows up in a value. */
const leaks = (value: unknown) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return [CLIENT_ID, CLIENT_SECRET, REFRESH, ACCESS, ACCESS_2, 'made-up-', TO, LINK_TOKEN, 'Token has been expired', 'account-detail'].filter((secret) => text.includes(secret));
};
const leaksInError = (error: Error) => leaks(`${error.name}|${error.message}|${error.stack ?? ''}|${JSON.stringify(Object.entries(error))}|${String((error as { cause?: unknown }).cause ?? '')}`);

type Call = { url: string; init: RequestInit; headers: Record<string, string>; body: string };
function fakeFetch(handler: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), String(value)]));
    const call: Call = { url: String(input), init: init ?? {}, headers, body: String(init?.body ?? '') };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  return { calls, impl, tokens: () => calls.filter((call) => call.url === GOOGLE_TOKEN_ENDPOINT), sends: () => calls.filter((call) => call.url === GMAIL_SEND_ENDPOINT) };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tokenOk = (access = ACCESS, extra: Record<string, unknown> = {}) => json(200, { access_token: access, expires_in: 3599, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/gmail.send', ...extra });
const sendOk = () => json(200, { id: 'msg-1', threadId: 'thread-1', labelIds: ['SENT'] });
const googleError = (status: number, name: string) => json(status, { error: { code: status, message: GOOGLE_ERROR_TEXT, status: name, errors: [{ message: GOOGLE_ERROR_TEXT, reason: 'made-up-reason' }] } });
/** A fake that answers the token endpoint with `token` and the send endpoint with `send`. */
const google = (token: (call: Call, n: number) => Response = () => tokenOk(), send: (call: Call, n: number) => Response = () => sendOk()) => {
  let tokenCount = 0;
  let sendCount = 0;
  return fakeFetch((call) => (call.url === GOOGLE_TOKEN_ENDPOINT ? token(call, tokenCount++) : send(call, sendCount++)));
};
const decodeRaw = (call: Call): string => Buffer.from((JSON.parse(call.body) as { raw: string }).raw, 'base64url').toString('utf8');
const bodies = (message: string): string[] =>
  [...message.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]*?)(?=\r\n--|\r\n$|$)/g)].map((match) => Buffer.from(match[1]!.replace(/\r\n/g, ''), 'base64').toString('utf8'));

function gmail(fake: ReturnType<typeof fakeFetch>, extra: { report?: (failure: MailFailure) => void; now?: () => number; timeoutMs?: number } = {}) {
  return createGmailApiMailer({ ...OAUTH, from: FROM, fetchImpl: fake.impl, ...extra });
}

describe('configuration: MAIL_ENABLED, MAIL_PROVIDER and the GOOGLE_* settings', () => {
  it('Gmail API: production starts with the three Google settings and a sender, and needs neither Resend nor any SMTP setting', () => {
    const config = loadConfig({ DATABASE_URL: DB, ...PROD, ...GMAIL_ENV, MAIL_ENABLED: 'true' });
    expect(config.mailEnabled).toBe(true);
    expect(config.mailProvider).toBe('gmail-api');
    expect(config.googleOAuth).toEqual(OAUTH);
    expect(config.resendApiKey).toBeUndefined();
    expect(config.mailFrom).toBe(FROM);
    expect(config.appOrigin).toBe('https://codr.pages.dev');
  });

  it('MAIL_ENABLED=false: production starts with NO mail setting at all, and the flag is false (even a half-set Google configuration is not looked at)', () => {
    for (const extra of [{}, { MAIL_PROVIDER: 'gmail-api' }, { MAIL_PROVIDER: 'gmail-api', GOOGLE_CLIENT_ID: 'short' }]) {
      const config = loadConfig({ DATABASE_URL: DB, ...PROD, MAIL_ENABLED: 'false', ...extra });
      expect(config.mailEnabled).toBe(false);
      expect(config.googleOAuth).toBeUndefined();
    }
  });

  it('MAIL_ENABLED=false: leftovers of a previous setup cannot stop the server (malformed Resend key, unknown provider, empty sender), and none of them is carried in the configuration', () => {
    for (const extra of [{ RESEND_API_KEY: 'x' }, { RESEND_API_KEY: 're key with spaces' }, { MAIL_PROVIDER: 'smtp' }, { MAIL_FROM: '' }, { MAIL_FROM: 'not an address' }, { MAIL_PROVIDER: 'resend' }]) {
      const config = loadConfig({ DATABASE_URL: DB, ...PROD, MAIL_ENABLED: 'false', ...extra });
      expect(config.mailEnabled).toBe(false);
      expect(config.mailProvider).toBeUndefined();
      expect(config.googleOAuth).toBeUndefined();
      expect(config.resendApiKey).toBeUndefined();
    }
    // even a COMPLETE, valid set of credentials is not kept while e-mail is off: nothing could use it
    const complete = loadConfig({ DATABASE_URL: DB, ...PROD, ...GMAIL_ENV, MAIL_ENABLED: 'false' });
    expect([complete.mailProvider, complete.googleOAuth, complete.resendApiKey]).toEqual([undefined, undefined, undefined]);
    expect(loadConfig({ DATABASE_URL: DB, ...PROD, MAIL_ENABLED: 'false', RESEND_API_KEY: 're_made_up_key_for_tests_only' }).resendApiKey).toBeUndefined();
  });

  it('MAIL_ENABLED=true checks every mail setting strictly, with the same leftovers: unknown provider, malformed Resend key, empty or too long sender', () => {
    expect(problemsOf({ ...PROD, MAIL_PROVIDER: 'smtp', MAIL_FROM: FROM })!.problems).toEqual(['MAIL_PROVIDER: must be gmail-api or resend']);
    expect(problemsOf({ ...PROD, RESEND_API_KEY: 'short', MAIL_FROM: FROM })!.problems).toEqual(['RESEND_API_KEY: must be 8 to 256 printable characters without spaces (the key of your Resend account)']);
    expect(problemsOf({ ...PROD, ...GMAIL_ENV, MAIL_FROM: '' })!.problems).toEqual(['MAIL_FROM: must be 3 to 200 characters']);
    expect(problemsOf({ ...PROD, ...GMAIL_ENV, MAIL_FROM: `CODR <${'a'.repeat(200)}@gmail.com>` })!.problems).toEqual(['MAIL_FROM: must be 3 to 200 characters']);
    expect(problemsOf({ MAIL_ENABLED: 'true', RESEND_API_KEY: 'x'.repeat(300) })!.problems.some((problem) => problem.startsWith('RESEND_API_KEY:'))).toBe(true); // also in development
  });

  it('MAIL_ENABLED itself is never guessed: only the exact words true and false are accepted (a typo stops the server by name, instead of silently sending or not sending)', () => {
    for (const value of ['False', 'FALSE', '0', 'no', 'off', '', ' false']) {
      expect(problemsOf({ ...PROD, MAIL_ENABLED: value })!.problems.some((problem) => problem.startsWith('MAIL_ENABLED:'))).toBe(true);
    }
  });

  it('MAIL_ENABLED=false does NOT relax anything else: the https origin and the proxy rules are still checked', () => {
    expect(problemsOf({ ...PROD, APP_ORIGIN: 'http://codr.pages.dev', MAIL_ENABLED: 'false' })!.problems).toEqual(['APP_ORIGIN: must use https:// in production']);
    expect(problemsOf({ ...PROD, ...GMAIL_ENV, APP_ORIGIN: 'http://codr.pages.dev' })!.problems).toEqual(['APP_ORIGIN: must use https:// in production']);
    expect(problemsOf({ ...PROD, MAIL_ENABLED: 'false', PROXY_REQUIRED: 'true' })!.problems[0]).toMatch(/^PROXY_REQUIRED:/);
  });

  it('enabled in production with no provider does not start, naming MAIL_PROVIDER, RESEND_API_KEY and MAIL_ENABLED (Google settings alone are not a choice)', () => {
    for (const env of [{ MAIL_FROM: FROM }, { MAIL_FROM: FROM, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: CLIENT_SECRET, GOOGLE_REFRESH_TOKEN: REFRESH }] as Record<string, string>[]) {
      const error = problemsOf({ ...PROD, ...env })!;
      expect(error.problems).toHaveLength(1);
      expect(error.problems[0]).toMatch(/^MAIL_PROVIDER: is required in production/);
      expect(error.problems[0]).toContain('RESEND_API_KEY');
      expect(error.problems[0]).toContain('MAIL_ENABLED=false');
    }
  });

  it.each(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN'])('MAIL_PROVIDER=gmail-api without %s does not start, by name', (name) => {
    expect(problemsOf({ ...PROD, ...without(GMAIL_ENV, name) })!.problems).toEqual([`${name}: is required when MAIL_PROVIDER=gmail-api`]);
  });

  it('Gmail API and Resend cannot be combined: one provider only; MAIL_PROVIDER=resend needs its key; a lone RESEND_API_KEY still means «resend»', () => {
    expect(problemsOf({ ...PROD, ...GMAIL_ENV, RESEND_API_KEY: 're_made_up_key_for_tests_only' })!.problems).toEqual(['RESEND_API_KEY: cannot be set together with MAIL_PROVIDER=gmail-api: choose one mail provider']);
    expect(problemsOf({ ...PROD, MAIL_PROVIDER: 'resend', MAIL_FROM: FROM })!.problems).toEqual(['RESEND_API_KEY: is required when MAIL_PROVIDER=resend']);
    const config = loadConfig({ DATABASE_URL: DB, ...PROD, MAIL_FROM: FROM, RESEND_API_KEY: 're_made_up_key_for_tests_only' });
    expect(config.mailProvider).toBe('resend');
    expect(config.googleOAuth).toBeUndefined();
  });

  it('the placeholder sender is refused as soon as a provider is chosen', () => {
    expect(problemsOf({ ...PROD, ...GMAIL_ENV, MAIL_FROM: 'CODR <no-reply@codr.invalid>' })!.problems[0]).toMatch(/^MAIL_FROM: must use a real domain/);
  });

  it.each([
    ['MAIL_ENABLED', 'yes'],
    ['MAIL_PROVIDER', 'smtp'],
    ['GOOGLE_CLIENT_ID', 'short'],
    ['GOOGLE_CLIENT_SECRET', 'a secret with spaces in it'],
    ['GOOGLE_REFRESH_TOKEN', '1//has a space in the middle of the token'],
    ['GOOGLE_REFRESH_TOKEN', ''],
  ])('%s=%j is refused, by name and rule', (name, value) => {
    expect(problemsOf({ ...GMAIL_ENV, [name]: value })!.problems.some((problem) => problem.startsWith(`${name}:`))).toBe(true);
  });

  it('there is no SMTP setting any more: MAIL_HOST, MAIL_USER and MAIL_PASSWORD are not read, so they cannot start a provider', () => {
    const error = problemsOf({ ...PROD, MAIL_FROM: FROM, MAIL_HOST: 'smtp.gmail.com', MAIL_USER: 'x@gmail.com', MAIL_PASSWORD: 'abcd efgh ijkl mnop' })!;
    expect(error.problems[0]).toMatch(/^MAIL_PROVIDER: is required in production/);
  });

  it('a configuration error never prints a secret, a token, the client ID or any other value', () => {
    for (const env of [{ ...GMAIL_ENV, GOOGLE_CLIENT_ID: 'bad id' }, { ...PROD, ...GMAIL_ENV, RESEND_API_KEY: 're_made_up_key_for_tests_only' }, { ...PROD, ...GMAIL_ENV, MAIL_FROM: 'bad' }, { ...GMAIL_ENV, GOOGLE_REFRESH_TOKEN: '1//has a space and the rest of the made-up token' }]) {
      const error = problemsOf(env)!;
      expect(error).toBeInstanceOf(ConfigError);
      expect([CLIENT_SECRET, REFRESH, CLIENT_ID, 're_made_up_key', 'has a space', 'bad id'].filter((value) => error.message.includes(value))).toEqual([]);
    }
  });
});

describe('OAuth token refresh', () => {
  it('exchanges the refresh token at Google\'s token endpoint (POST, form body, https) and uses the access token it gets', async () => {
    const fake = google();
    await gmail(fake).send(MAIL);
    expect(fake.tokens()).toHaveLength(1);
    const [token] = fake.tokens();
    expect(token!.url).toBe('https://oauth2.googleapis.com/token');
    expect(token!.init.method).toBe('POST');
    expect(token!.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(token!.body))).toEqual({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: REFRESH, grant_type: 'refresh_token' });
    expect(token!.url).not.toContain(CLIENT_SECRET); // credentials are in the body, never in the address
    expect(fake.sends()[0]!.headers.authorization).toBe(`Bearer ${ACCESS}`);
  });

  it('the access token is kept in memory: a second message within its lifetime asks Google for nothing more', async () => {
    const fake = google();
    const mailer = gmail(fake);
    await mailer.send(MAIL);
    await mailer.send(MAIL);
    expect(fake.tokens()).toHaveLength(1);
    expect(fake.sends()).toHaveLength(2);
  });

  it('it is renewed automatically once it is about to end (a minute before), and the NEW token is the one used', async () => {
    let clock = 1_000_000;
    const fake = google((_call, n) => tokenOk(n === 0 ? ACCESS : ACCESS_2));
    const mailer = gmail(fake, { now: () => clock });
    await mailer.send(MAIL);
    clock += 3599_000 - 61_000; // 61 s before the end: still good
    await mailer.send(MAIL);
    expect(fake.tokens()).toHaveLength(1);
    clock += 2_000; // 59 s before the end: renewed
    await mailer.send(MAIL);
    expect(fake.tokens()).toHaveLength(2);
    expect(fake.sends().map((call) => call.headers.authorization)).toEqual([`Bearer ${ACCESS}`, `Bearer ${ACCESS}`, `Bearer ${ACCESS_2}`]);
  });

  it('messages that arrive while a renewal is running share it: one request to Google, not one each', async () => {
    const fake = google();
    const mailer = gmail(fake);
    await Promise.all([mailer.send(MAIL), mailer.send(MAIL), mailer.send(MAIL)]);
    expect(fake.tokens()).toHaveLength(1);
    expect(fake.sends()).toHaveLength(3);
  });

  it('a 401 from Gmail (token refused) renews the token and offers the message ONCE more; a second 401 ends it (never a loop)', async () => {
    const recovered = google((_c, n) => tokenOk(n === 0 ? ACCESS : ACCESS_2), (_c, n) => (n === 0 ? googleError(401, 'UNAUTHENTICATED') : sendOk()));
    await gmail(recovered).send(MAIL);
    expect(recovered.tokens()).toHaveLength(2);
    expect(recovered.sends().map((call) => call.headers.authorization)).toEqual([`Bearer ${ACCESS}`, `Bearer ${ACCESS_2}`]);

    const events: MailFailure[] = [];
    const refused = google(undefined, () => googleError(401, 'UNAUTHENTICATED'));
    const error = await rejection<MailDeliveryError>(gmail(refused, { report: (failure) => events.push(failure) }).send(MAIL));
    expect(error.reason).toBe('auth_failed');
    expect(refused.sends()).toHaveLength(2);
    expect(events).toEqual([{ provider: 'gmail-api', reason: 'auth_failed', status: 401, code: 'UNAUTHENTICATED' }]);
  });

  it.each([
    ['invalid_grant (expired or revoked refresh token)', 400, { error: 'invalid_grant', error_description: GOOGLE_ERROR_TEXT }, 'auth_failed', 'invalid_grant'],
    ['invalid_client (wrong client ID or secret)', 401, { error: 'invalid_client', error_description: GOOGLE_ERROR_TEXT }, 'auth_failed', 'invalid_client'],
    ['a server error', 503, { error: 'backend_error', error_description: GOOGLE_ERROR_TEXT }, 'http_error', 'backend_error'],
    ['an error name that is not an identifier', 400, { error: `bad name ${REFRESH}` }, 'auth_failed', undefined],
  ] as const)('the token endpoint answers %s: nothing is sent, the failure is reported once, and no secret or Google text escapes', async (_label, status, body, reason, code) => {
    const events: MailFailure[] = [];
    const fake = google(() => json(status, body));
    const error = await rejection<MailDeliveryError>(gmail(fake, { report: (failure) => events.push(failure) }).send(MAIL));
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect(error.reason).toBe(reason);
    expect(fake.sends()).toHaveLength(0); // no token, no message
    expect(events).toEqual([{ provider: 'gmail-api', reason, status, ...(code ? { code } : {}) }]);
    expect(leaks(events)).toEqual([]);
    expect(leaksInError(error)).toEqual([]);
  });

  it('after a refused renewal the next message tries again (a failure is not remembered as a token)', async () => {
    const fake = google((_c, n) => (n === 0 ? json(503, { error: 'backend_error' }) : tokenOk()));
    const mailer = gmail(fake);
    await rejection(mailer.send(MAIL));
    await mailer.send(MAIL);
    expect(fake.tokens()).toHaveLength(2);
    expect(fake.sends()).toHaveLength(1);
  });

  it.each([
    ['no access_token', { expires_in: 3599 }],
    ['an empty access_token', { access_token: '', expires_in: 3599 }],
    ['no lifetime', { access_token: ACCESS }],
    ['a lifetime of zero', { access_token: ACCESS, expires_in: 0 }],
  ])('a token answer with %s is «bad_response», not a token', async (_label, body) => {
    const error = await rejection<MailDeliveryError>(gmail(google(() => json(200, body))).send(MAIL));
    expect(error.reason).toBe('bad_response');
    expect(leaksInError(error)).toEqual([]);
  });

  it('verify() asks for a token and sends nothing; it also refuses a token whose scope cannot send', async () => {
    const ok = google();
    await gmail(ok).verify();
    expect(ok.tokens()).toHaveLength(1);
    expect(ok.sends()).toHaveLength(0);

    await gmail(google(() => tokenOk(ACCESS, { scope: undefined }))).verify(); // an answer without a scope field is accepted
    const events: MailFailure[] = [];
    const readOnly = google(() => tokenOk(ACCESS, { scope: 'openid https://www.googleapis.com/auth/userinfo.email' }));
    const error = await rejection<MailDeliveryError>(gmail(readOnly, { report: (failure) => events.push(failure) }).verify());
    expect(error.reason).toBe('auth_failed');
    expect(events).toEqual([{ provider: 'gmail-api', reason: 'auth_failed', code: 'INSUFFICIENT_SCOPE' }]);

    const bad = google(() => json(400, { error: 'invalid_grant', error_description: GOOGLE_ERROR_TEXT }));
    expect(leaksInError(await rejection<MailDeliveryError>(gmail(bad).verify()))).toEqual([]);
  });
});

describe('Gmail API send', () => {
  it('posts {raw} as JSON to users/me/messages/send with the bearer token; raw is the base64url message with sender, recipient, subject, text and HTML', async () => {
    const fake = google();
    await gmail(fake).send({ ...MAIL, subject: 'Şirket daveti' });
    const [send] = fake.sends();
    expect(send!.url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect(send!.init.method).toBe('POST');
    expect(send!.headers['content-type']).toBe('application/json');
    expect(send!.headers.authorization).toBe(`Bearer ${ACCESS}`);
    const payload = JSON.parse(send!.body) as { raw: string };
    expect(Object.keys(payload)).toEqual(['raw']);
    expect(payload.raw).toMatch(/^[A-Za-z0-9_-]+$/);
    const message = decodeRaw(send!);
    expect(message).toContain('From: "CODR" <codr.sender.test@gmail.com>');
    expect(message).toContain(`\r\nTo: ${TO}\r\n`);
    expect(message).toContain('multipart/alternative');
    expect(bodies(message)).toEqual([MAIL.text, MAIL.html]);
    expect(/Subject: ((?:.|\r\n )*)/.exec(message)![1]!.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_a, word: string) => Buffer.from(word, 'base64').toString('utf8'))).toBe('Şirket daveti');
  });

  it('without HTML it sends plain text only', async () => {
    const fake = google();
    await gmail(fake).send({ to: TO, subject: 'Davet', text: 'sadece metin' });
    const message = decodeRaw(fake.sends()[0]!);
    expect(message).not.toContain('multipart');
    expect(bodies(message)).toEqual(['sadece metin']);
  });

  it('a recipient that is not one plain address is refused before ANY network call (not even the token)', async () => {
    const fake = google();
    for (const to of ['a@b.co, other@evil.example', 'a,b@evil.example', 'not an address', 'a@b.co\r\nBcc: x@y.co']) {
      await expect(gmail(fake).send({ ...MAIL, to })).rejects.toThrow('recipient address is not valid');
    }
    expect(fake.calls).toHaveLength(0);
  });

  it('requests never follow a redirect and always carry a time limit', async () => {
    const fake = google();
    await gmail(fake).send(MAIL);
    for (const call of fake.calls) {
      expect(call.init.redirect).toBe('error');
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it.each([
    ['403 PERMISSION_DENIED (scope or API not allowed)', 403, 'PERMISSION_DENIED', 'auth_failed'],
    ['429 RESOURCE_EXHAUSTED (quota)', 429, 'RESOURCE_EXHAUSTED', 'http_error'],
    ['400 INVALID_ARGUMENT (message refused)', 400, 'INVALID_ARGUMENT', 'http_error'],
    ['500 INTERNAL', 500, 'INTERNAL', 'http_error'],
  ] as const)('%s: reported once with the status and the identifier, never repeated, no secret or Google text escapes', async (_label, status, name, reason) => {
    const events: MailFailure[] = [];
    const fake = google(undefined, () => googleError(status, name));
    const error = await rejection<MailDeliveryError>(gmail(fake, { report: (failure) => events.push(failure) }).send(MAIL));
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect(error.reason).toBe(reason);
    expect(error.status).toBe(status);
    expect(fake.sends()).toHaveLength(1);
    expect(events).toEqual([{ provider: 'gmail-api', reason, status, code: name }]);
    expect(leaks(events)).toEqual([]);
    expect(leaksInError(error)).toEqual([]);
  });

  it('only a 200 WITH an id is «sent»; a 200 without one, or with text that is not JSON, is bad_response', async () => {
    for (const answer of [json(200, {}), json(200, { id: '' }), new Response('<html>ok</html>', { status: 200 })]) {
      const error = await rejection<MailDeliveryError>(gmail(google(undefined, () => answer)).send(MAIL));
      expect(error.reason).toBe('bad_response');
    }
  });

  it('a network error and a timeout are told apart, are final (no repeat) and carry nothing personal', async () => {
    for (const [thrown, reason] of [[Object.assign(new Error(`connect ECONNREFUSED ${TO}`), { cause: new Error(ACCESS) }), 'network_error'], [Object.assign(new Error('timed out'), { name: 'TimeoutError' }), 'timeout']] as const) {
      const events: MailFailure[] = [];
      let sendAttempts = 0;
      const fake = fakeFetch((call) => {
        if (call.url === GOOGLE_TOKEN_ENDPOINT) return tokenOk();
        sendAttempts++;
        throw thrown;
      });
      const error = await rejection<MailDeliveryError>(gmail(fake, { report: (failure) => events.push(failure) }).send(MAIL));
      expect(error.reason).toBe(reason);
      expect(sendAttempts).toBe(1);
      expect(events).toEqual([{ provider: 'gmail-api', reason }]);
      expect(leaksInError(error)).toEqual([]);
    }
  });

  it('a reporter that throws cannot change the outcome', async () => {
    const error = await rejection<MailDeliveryError>(gmail(google(undefined, () => googleError(500, 'INTERNAL')), { report: () => { throw new Error('boom'); } }).send(MAIL));
    expect(error).toBeInstanceOf(MailDeliveryError);
  });

  it('a mailer cannot be built from wrong settings, and the error names the setting only', () => {
    const build = (override: Partial<Parameters<typeof createGmailApiMailer>[0]>) => () => createGmailApiMailer({ ...OAUTH, from: FROM, fetchImpl: google().impl, ...override });
    expect(build({ clientId: 'short' })).toThrow('GOOGLE_CLIENT_ID');
    expect(build({ clientSecret: 'a b c d e f g h' })).toThrow('GOOGLE_CLIENT_SECRET');
    expect(build({ refreshToken: 'x' })).toThrow('GOOGLE_REFRESH_TOKEN');
    expect(build({ from: 'CODR <no-reply@codr.invalid>' })).toThrow('MAIL_FROM');
    try {
      build({ refreshToken: 'bad token with spaces and the made-up secret' })();
    } catch (error) {
      expect(error).toBeInstanceOf(MailConfigError);
      expect((error as Error).message).not.toContain('made-up');
    }
  });
});

describe('MAIL_ENABLED=false: no attempt to send', () => {
  const settings = { nodeEnv: 'production', resendApiKey: undefined, mailFrom: FROM, mailOutboxDir: '.outbox-must-not-exist', mailEnabled: false, mailProvider: 'gmail-api', googleOAuth: OAUTH } as const;

  it('every send fails with a fixed error and is reported once; no request leaves the process (not even for a token) and nothing is written', async () => {
    const events: MailFailure[] = [];
    const fake = google();
    const spy = vi.spyOn(globalThis, 'fetch');
    const mailer = createMailer(settings, { report: (failure) => events.push(failure), fetchImpl: fake.impl });
    const error = await rejection<MailDeliveryError>(mailer.send(MAIL));
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect(error.reason).toBe('disabled');
    expect(error.message).toBe('e-mail is switched off (MAIL_ENABLED=false): nothing was sent');
    expect(events).toEqual([{ provider: 'none', reason: 'disabled' }]);
    expect(fake.calls).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
    expect(existsSync('.outbox-must-not-exist')).toBe(false);
    spy.mockRestore();
  });

  it('createDisabledMailer survives a reporter that throws', async () => {
    await expect(createDisabledMailer({ report: () => { throw new Error('boom'); } }).send(MAIL)).rejects.toMatchObject({ reason: 'disabled' });
  });
});

describe('createMailer: which provider answers', () => {
  const settings = (override: Partial<Parameters<typeof createMailer>[0]> = {}): Parameters<typeof createMailer>[0] => ({ nodeEnv: 'production', resendApiKey: undefined, mailFrom: FROM, mailOutboxDir: '.outbox-must-not-exist', mailEnabled: true, mailProvider: 'gmail-api', googleOAuth: OAUTH, ...override });

  it('gmail-api: production sends through Gmail (one token request, one send), never through Resend, never into the outbox', async () => {
    const fake = google();
    await createMailer(settings(), { fetchImpl: fake.impl }).send(MAIL);
    expect(fake.calls.map((call) => call.url)).toEqual([GOOGLE_TOKEN_ENDPOINT, GMAIL_SEND_ENDPOINT]);
    expect(existsSync('.outbox-must-not-exist')).toBe(false);
  });

  it('a lone Resend key still sends through Resend, exactly as before', async () => {
    const fake = fakeFetch(() => json(200, { id: 'resend-1' }));
    await createMailer(settings({ mailProvider: undefined, googleOAuth: undefined, resendApiKey: 're_made_up_key_for_tests_only' }), { fetchImpl: fake.impl }).send(MAIL);
    expect(fake.calls.map((call) => call.url)).toEqual([RESEND_ENDPOINT]);
  });

  it('refuses a configuration that skipped the start-up check: both providers, gmail-api without its settings, no provider in production', () => {
    expect(() => createMailer(settings({ resendApiKey: 're_made_up_key_for_tests_only' }))).toThrow('cannot both be set');
    expect(() => createMailer(settings({ googleOAuth: undefined }))).toThrow('GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN are required');
    expect(() => createMailer(settings({ mailProvider: undefined, googleOAuth: undefined }))).toThrow(MailConfigError);
    expect(() => createMailer(settings({ mailProvider: undefined, googleOAuth: undefined }))).toThrow('MAIL_PROVIDER');
    expect(existsSync('.outbox-must-not-exist')).toBe(false);
  });
});

/* Invitations and password resets: the real service and the real createMailer(config); only the database and `fetch` are fakes. */
describe('invitations and password reset use the same configured mailer', () => {
  const COMPANY = '11111111-1111-4111-8111-111111111111';
  const ADMIN = '44444444-4444-4444-8444-444444444444';
  const company = { id: COMPANY, name: 'Atlas Yazılım', language: 'tr', status: 'active' };
  const owner = { id: '22222222-2222-4222-8222-222222222222', companyId: COMPANY, email: TO, name: 'Ayşe', role: 'owner', state: 'invited' };
  const developer = { ...owner, id: '33333333-3333-4333-8333-333333333333', email: 'can.dev@atlas.example', name: 'Can', role: 'developer' };
  const config = (extra: Record<string, string> = {}): Config => loadConfig({ DATABASE_URL: DB, ...PROD, ...GMAIL_ENV, ...extra });

  function fakeDb(person: typeof owner) {
    const audits: { action: string; details?: unknown }[] = [];
    const tx = {
      company: { findUnique: async () => company, findFirst: async () => company },
      user: { findFirst: async () => person },
      platformAdmin: { findFirst: async () => ({ id: person.id, email: person.email, name: person.name, state: person.state }) },
      invitation: { updateMany: async () => ({ count: 0 }), create: async () => ({ id: 'i1' }) },
      auditLog: { create: async ({ data }: { data: { action: string; details?: unknown } }) => { audits.push(data); return { id: 'a1' }; } },
    };
    return { audits, db: { run: async (_ctx: unknown, work: (t: typeof tx) => unknown) => work(tx), close: async () => undefined } as unknown as Database };
  }
  function service(person: typeof owner, fake: ReturnType<typeof fakeFetch>, cfg: Config = config()) {
    const { db, audits } = fakeDb(person);
    const failures: MailFailure[] = [];
    const mailer = createMailer(cfg, { fetchImpl: fake.impl, report: (failure) => failures.push(failure) });
    return { audits, failures, invitations: createInvitationService({ db, config: cfg, mailer, passwords: {} as never, now: () => new Date('2026-12-01T10:00:00Z') }) };
  }

  it('company activation (platform administrator → owner): sent through Gmail API to the owner, with the activation link, delivered:true, audited as sent', async () => {
    const fake = google();
    const { invitations, audits } = service(owner, fake);
    const result = await invitations.issueOwnerActivation(ADMIN, COMPANY);
    expect(result).toMatchObject({ sentTo: TO, delivered: true });
    expect(fake.sends()).toHaveLength(1);
    const message = decodeRaw(fake.sends()[0]!);
    expect(message).toContain(`To: ${TO}`);
    expect(bodies(message)[0]).toContain('https://codr.pages.dev/activate#token=');
    expect(audits.map((entry) => entry.action)).toEqual(['invitation.sent']);
  });

  it('member invitation (owner → developer): the same mailer, the member\'s own address, the existing template', async () => {
    const fake = google();
    const { invitations, audits } = service(developer, fake);
    const result = await invitations.issueMemberInvitation({ userId: owner.id, companyId: COMPANY, name: 'Ayşe' }, developer.id);
    expect(result).toMatchObject({ sentTo: 'can.dev@atlas.example', delivered: true });
    const message = decodeRaw(fake.sends()[0]!);
    expect(message).toContain('To: can.dev@atlas.example');
    expect(message).toContain('multipart/alternative'); // the designed HTML and its text twin, as before
    expect(bodies(message)[0]).toContain('https://codr.pages.dev/activate#token=');
    expect(audits.map((entry) => entry.action)).toEqual(['invitation.sent']);
  });

  it('password reset (member and platform administrator): the same mailer, the link points at /reset-password on the https origin', async () => {
    for (const area of ['member', 'platform'] as const) {
      const fake = google();
      const { invitations, audits } = service({ ...owner, state: 'active' }, fake);
      await invitations.sendReset(TO, area);
      expect(fake.sends()).toHaveLength(1);
      const message = decodeRaw(fake.sends()[0]!);
      expect(message).toContain(`To: ${TO}`);
      expect(bodies(message)[0]).toContain('https://codr.pages.dev/reset-password#token=');
      expect(audits.map((entry) => entry.action)).toContain('invitation.sent');
    }
  });

  it('a refused refresh token: the invitation is delivered:false and audited as a failure, and neither the report nor the audit holds a secret or Google\'s words', async () => {
    const fake = google(() => json(400, { error: 'invalid_grant', error_description: GOOGLE_ERROR_TEXT }));
    const { invitations, audits, failures } = service(owner, fake);
    const result = await invitations.issueOwnerActivation(ADMIN, COMPANY);
    expect(result.delivered).toBe(false);
    expect(audits.map((entry) => entry.action)).toEqual(['invitation.delivery_failed']);
    expect(failures).toEqual([{ provider: 'gmail-api', reason: 'auth_failed', status: 400, code: 'invalid_grant' }]);
    expect(leaks({ failures, audits })).toEqual([]); // `result.sentTo` is the recipient's own address, returned to the caller on purpose: it is not a log
  });

  it('MAIL_ENABLED=false: an invitation is never reported as delivered, a reset sends nothing, and not one request leaves (not even a token request)', async () => {
    const fake = google();
    const off = config({ MAIL_ENABLED: 'false' });
    const invited = service(owner, fake, off);
    expect((await invited.invitations.issueOwnerActivation(ADMIN, COMPANY)).delivered).toBe(false);
    expect(invited.audits.map((entry) => entry.action)).toEqual(['invitation.delivery_failed']);
    const active = service({ ...owner, state: 'active' }, fake, off);
    await active.invitations.sendReset(TO, 'member'); // answers like always; the e-mail simply cannot be sent
    expect(active.audits.map((entry) => entry.action)).toEqual(['auth.password_reset_requested', 'invitation.delivery_failed']);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('the application log', () => {
  const noDb: Database = { run: async () => { throw new Error('no database in this test'); }, close: async () => undefined };
  const logTo = (lines: string[]) => new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done(); } });

  it('building the application with Gmail API settings makes no request at all and writes no secret to the log', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(globalThis, 'fetch');
    const app = await buildApp(loadConfig({ DATABASE_URL: DB, ...PROD, ...GMAIL_ENV, LOG_LEVEL: 'trace' }), { db: noDb, logStream: logTo(lines) });
    await app.inject({ method: 'GET', url: '/health' });
    await app.close();
    expect(spy).not.toHaveBeenCalled();
    expect(leaks(lines.join('\n'))).toEqual([]);
    spy.mockRestore();
  });

  it('a failing send, reported through the application logger exactly as app.ts does, leaves no secret, token, recipient or link in the log', async () => {
    const lines: string[] = [];
    const config = loadConfig({ DATABASE_URL: DB, ...PROD, ...GMAIL_ENV, LOG_LEVEL: 'trace' });
    const app = await buildApp(config, { db: noDb, logStream: logTo(lines) });
    for (const answer of [() => json(400, { error: 'invalid_grant', error_description: GOOGLE_ERROR_TEXT }), () => tokenOk()]) {
      const fake = google(answer, () => googleError(403, 'PERMISSION_DENIED'));
      const mailer = createMailer(config, { fetchImpl: fake.impl, report: (failure) => app.log.warn(failure, 'the e-mail provider did not accept a message') });
      const error = await rejection<MailDeliveryError>(mailer.send(MAIL));
      app.log.error({ err: error }, 'owner invitation failed'); // what platform/routes.ts does with a thrown error
    }
    await app.close();
    const text = lines.join('\n');
    expect(text).toContain('the e-mail provider did not accept a message');
    expect(text).toContain('invalid_grant');
    expect(leaks(text)).toEqual([]);
  });
});
