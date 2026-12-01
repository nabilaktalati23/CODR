import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { ConfigError, loadConfig } from '../config.js';
import type { Database } from '../db/database.js';
import { createMemoryMailer, type Mail } from './mailer.js';
import { createMailer, createResendMailer, MailConfigError, MailDeliveryError, RESEND_ENDPOINT, senderProblem, type MailFailure } from './provider.js';
import { activationMail, memberInviteMail, resetMail, type Language } from './templates.js';

/* C2: Resend as the real mail provider. EVERY network call here is a mock: the global fetch is replaced by a stub that fails the test if anything uses it by accident, and the
   mailers are given their own fake fetch. No real e-mail is sent, no database is used. Every key, address and token below is made up. */

const KEY = 're_MadeUpKey_0123456789abcdefABCDEF';
const FROM = 'CODR <no-reply@mail.codr-demo.dev>';
const TO = 'person@example.com';
const TOKEN = 'TOKEN-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFG';
const LINK = `https://codr.pages.dev/activate#token=${TOKEN}`;
const MAIL: Mail = { to: TO, subject: 'Activate your account', text: `Open this link:\n${LINK}\nIt is valid for 72 hours.` };

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
const fakeFetch = (answer: () => Response | Promise<Response>): typeof fetch =>
  (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return answer();
  }) as typeof fetch;
/** A provider that never answers: it gives up only when its request is aborted, as the real fetch does. */
const hangUntilAborted = (): typeof fetch =>
  ((url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
  }) as typeof fetch;
const accepted = () => new Response(JSON.stringify({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }), { status: 200, headers: { 'content-type': 'application/json' } });
const refused = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const sentPayload = () => JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
const headerOf = (name: string) => new Headers(calls[0]!.init.headers).get(name);

const logged: string[] = [];
const folders: string[] = [];
beforeEach(() => {
  calls.length = 0;
  logged.length = 0;
  vi.stubGlobal('fetch', async () => {
    throw new Error('the real network was used: every fetch in these tests must be a mock');
  });
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});
const tempFolder = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'codr-mail-'));
  folders.push(folder);
  return folder;
};
const resend = (options: { answer?: () => Response | Promise<Response>; report?: (failure: MailFailure) => void; timeoutMs?: number } = {}) =>
  createResendMailer({ apiKey: KEY, from: FROM, fetchImpl: fakeFetch(options.answer ?? accepted), ...(options.report ? { report: options.report } : {}), ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) });

describe('the request to Resend', () => {
  it('is ONE POST to https://api.resend.com/emails with the key as a Bearer token, a JSON body and a User-Agent (Resend refuses a request without one)', async () => {
    await resend().send(MAIL);
    expect(calls).toHaveLength(1);
    expect(RESEND_ENDPOINT).toBe('https://api.resend.com/emails');
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.init.method).toBe('POST');
    expect(headerOf('authorization')).toBe(`Bearer ${KEY}`);
    expect(headerOf('content-type')).toBe('application/json');
    expect(headerOf('user-agent')).toMatch(/^codr-api\//);
    expect(calls[0]!.init.redirect).toBe('error'); // a redirect is never followed: the key cannot be sent anywhere else
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal); // there is a time limit
  });

  it('maps the message exactly: the configured sender, one recipient, the subject and the plain text (no html, no extras)', async () => {
    await resend().send(MAIL);
    expect(sentPayload()).toEqual({ from: FROM, to: [TO], subject: MAIL.subject, text: MAIL.text });
    expect(Object.keys(sentPayload()).sort()).toEqual(['from', 'subject', 'text', 'to']); // no html, bcc, cc, reply_to, headers, tags, attachments
  });

  it('the key and the link travel only where they must: the key in the Authorization header, the link in the text, nowhere else', async () => {
    await resend().send(MAIL);
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(String(calls[0]!.init.body)).not.toContain(KEY);
    expect([...new Headers(calls[0]!.init.headers)].filter(([name, value]) => name !== 'authorization' && (value.includes(KEY) || value.includes(TOKEN)))).toEqual([]);
    expect(String(calls[0]!.init.body)).toContain(TOKEN);
  });

  it('keeps the subject on one line (no header injection), exactly as the other mailers do', async () => {
    await resend().send({ ...MAIL, subject: 'Hello\r\nBcc: boss@x.example' });
    expect(sentPayload().subject).toBe('Hello Bcc: boss@x.example');
  });

  it.each(['', 'nobody', 'a@b', 'a b@c.example', 'a@b.example, c@d.example', '"x"@y.example', 'a@b.example\nBcc: c@d.example', 'a@b.example', 'ayşe@atlas.example', 'x@y.co'])(
    'accepts or refuses the recipient «%s» exactly as the existing mailers do, and sends nothing for a refused one',
    async (address) => {
      const memory = await createMemoryMailer().send({ ...MAIL, to: address }).then(() => true, () => false);
      calls.length = 0;
      const withResend = await resend().send({ ...MAIL, to: address }).then(() => true, () => false);
      expect(withResend).toBe(memory);
      expect(calls).toHaveLength(withResend ? 1 : 0);
    },
  );

  it('sends the HTML version beside the text when the message has one (and nothing extra when it has not)', async () => {
    const html = `<p><a href="${LINK}">Open</a></p>`;
    await resend().send({ ...MAIL, html });
    expect(sentPayload()).toEqual({ from: FROM, to: [TO], subject: MAIL.subject, text: MAIL.text, html });
    expect(Object.keys(sentPayload()).sort()).toEqual(['from', 'html', 'subject', 'text', 'to']);
  });
});

describe('the real e-mails through Resend: the templates, links and languages are untouched', () => {
  const LANGUAGES: Language[] = ['tr', 'en', 'ar'];
  const built = (language: Language) => ({
    invitation: memberInviteMail(language, TO, { name: 'Ayşe Tan', company: 'Atlas Yazılım', inviter: 'Mehmet Kaya', role: 'developer', link: LINK, ttlHours: 72 }),
    activation: activationMail(language, TO, { name: 'Ayşe Tan', company: 'Atlas Yazılım', link: LINK, ttlHours: 72 }),
    reset: resetMail(language, TO, { name: 'Ayşe Tan', link: `https://codr.pages.dev/reset-password#token=${TOKEN}`, ttlMinutes: 60 }),
  });

  it.each(LANGUAGES.flatMap((language) => (['invitation', 'activation', 'reset'] as const).map((kind) => [language, kind] as const)))('(%s) %s e-mail: subject, text, html and recipient reach Resend exactly as the template wrote them', async (language, kind) => {
    const mail = built(language)[kind];
    await resend().send(mail);
    const payload = sentPayload();
    expect(payload).toEqual({ from: FROM, to: [TO], subject: mail.subject, text: mail.text, html: mail.html });
    expect(typeof payload.html).toBe('string'); // every real template sends its designed version too
    expect(String(payload.text).split('\n').filter((line) => line.includes(TOKEN))).toHaveLength(1); // the one-time link, once, on its own line
  });

  it('Arabic text survives the JSON round trip with its right-to-left isolates intact', async () => {
    const mail = built('ar').activation;
    await resend().send(mail);
    const text = String(sentPayload().text);
    expect(text).toBe(mail.text);
    expect(text).toContain(String.fromCodePoint(0x2067)); // RLI
    expect(text).toContain(String.fromCodePoint(0x2069)); // PDI
  });
});

describe('what Resend answers', () => {
  it('a 200 with an id means «accepted»: send() resolves with nothing, after ONE request (nothing is retried, nothing claims delivery)', async () => {
    await expect(resend().send(MAIL)).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it.each([
    [400, 'validation_error'],
    [401, 'missing_api_key'],
    [401, 'validation_error'],
    [403, 'validation_error'],
    [403, 'restricted_api_key'],
    [403, 'suspended_api_key'],
    [422, 'missing_required_field'],
    [429, 'rate_limit_exceeded'],
    [429, 'daily_quota_exceeded'],
    [500, 'application_error'],
    [503, 'service_unavailable'],
  ])('HTTP %i «%s» is a refusal: it throws a plain error, tells the report only the status and the error name, and is NOT retried', async (status, name) => {
    const events: MailFailure[] = [];
    const error = await resend({ answer: () => refused(status, { statusCode: status, name, message: `a sentence about ${TO} and ${KEY}` }, status === 429 ? { 'retry-after': '1' } : {}), report: (event) => events.push(event) })
      .send(MAIL)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as MailDeliveryError).message).toBe(`the mail provider did not accept the message (HTTP ${status})`);
    expect((error as MailDeliveryError).status).toBe(status);
    expect(events).toEqual([{ provider: 'resend', reason: 'http_error', status, code: name }]);
    expect(calls).toHaveLength(1);
  });

  it('a platform error page (HTML) and a hostile or unusual error body are still just a refusal: no code that is not a plain identifier, no text copied', async () => {
    const events: MailFailure[] = [];
    for (const body of ['<html>Bad Gateway</html>', '', '[]', '{"name":"Bad Name With Spaces person@example.com"}', '{"name":"UPPER_CASE"}', `{"name":"${'a'.repeat(200)}"}`, '{"name":42}']) {
      const error = await resend({ answer: () => refused(502, body), report: (event) => events.push(event) }).send(MAIL).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(MailDeliveryError);
    }
    expect(events).toHaveLength(7);
    for (const event of events) expect(event).toEqual({ provider: 'resend', reason: 'http_error', status: 502 }); // no code at all
  });

  it('a redirect answer is a refusal too (and the request asked never to follow one)', async () => {
    const events: MailFailure[] = [];
    await expect(resend({ answer: () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }), report: (event) => events.push(event) }).send(MAIL)).rejects.toBeInstanceOf(MailDeliveryError);
    expect(events).toEqual([{ provider: 'resend', reason: 'http_error', status: 302 }]);
    expect(calls).toHaveLength(1);
  });

  it.each([['no id', '{"ok":true}'], ['an empty id', '{"id":""}'], ['a numeric id', '{"id":42}'], ['not JSON', 'OK'], ['an empty body', '']])('a 200 that comes back with %s is NOT treated as accepted', async (_name, body) => {
    const events: MailFailure[] = [];
    await expect(resend({ answer: () => new Response(body, { status: 200 }), report: (event) => events.push(event) }).send(MAIL)).rejects.toMatchObject({ reason: 'bad_response' });
    expect(events).toEqual([{ provider: 'resend', reason: 'bad_response', status: 200 }]);
  });
});

describe('network failure and timeout', () => {
  it('a network error is a plain error with a fixed text (the underlying message, which may hold an address or the key, is dropped), after ONE attempt', async () => {
    const events: MailFailure[] = [];
    const error = await resend({ answer: () => Promise.reject(new TypeError(`fetch failed: connect ECONNREFUSED api.resend.com ${KEY} ${TO}`)), report: (event) => events.push(event) })
      .send(MAIL)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as Error).message).toBe('the mail provider could not be reached');
    expect(events).toEqual([{ provider: 'resend', reason: 'network_error' }]);
    expect(calls).toHaveLength(1);
  });

  it('an answer that does not come is given up after the time limit: «did not answer in time», after ONE attempt', async () => {
    const events: MailFailure[] = [];
    const started = Date.now();
    const error = await createResendMailer({ apiKey: KEY, from: FROM, fetchImpl: hangUntilAborted(), timeoutMs: 30, report: (event) => events.push(event) }).send(MAIL).catch((thrown: unknown) => thrown);
    expect((error as Error).message).toBe('the mail provider did not answer in time');
    expect(events).toEqual([{ provider: 'resend', reason: 'timeout' }]);
    expect(calls).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('a report function that itself fails changes nothing: the send still fails the same way', async () => {
    const error = await resend({ answer: () => refused(500, {}), report: () => { throw new Error('the log is broken'); } }).send(MAIL).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(MailDeliveryError);
  });
});

describe('configuration is checked before anything is sent', () => {
  it.each([['empty', ''], ['too short', 're_x'], ['with a space', 're_my key value 1234'], ['with a new line', 're_abcdefgh\n12345678']])('a mailer cannot be built with a key that is %s: it names RESEND_API_KEY and never the value', (_name, apiKey) => {
    const build = () => createResendMailer({ apiKey, from: FROM, fetchImpl: fakeFetch(accepted) });
    expect(build).toThrow(MailConfigError);
    expect(build).toThrow('RESEND_API_KEY');
    try {
      build();
    } catch (error) {
      if (apiKey.trim() !== '') expect((error as Error).message).not.toContain(apiKey.trim());
    }
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['empty', ''],
    ['not an address', 'nobody'],
    ['an empty name', ' <no-reply@mail.codr-demo.dev>'],
    ['a name without an address', 'CODR <>'],
    ['the development placeholder', 'CODR <no-reply@codr.invalid>'],
    ['example.com', 'no-reply@example.com'],
    ['a .test domain', 'CODR <no-reply@mail.test>'],
    ['localhost', 'no-reply@localhost'],
    ['a header injection', 'CODR <no-reply@mail.codr-demo.dev>\r\nBcc: x@y.example'],
  ])('a mailer cannot be built with a sender that is %s: it names MAIL_FROM', (_name, from) => {
    expect(senderProblem(from)).not.toBeNull();
    expect(() => createResendMailer({ apiKey: KEY, from, fetchImpl: fakeFetch(accepted) })).toThrow(MailConfigError);
    expect(() => createResendMailer({ apiKey: KEY, from, fetchImpl: fakeFetch(accepted) })).toThrow('MAIL_FROM');
  });

  it.each(['no-reply@mail.codr-demo.dev', 'CODR <no-reply@mail.codr-demo.dev>', '  CODR  <no-reply@mail.codr-demo.dev>  ', 'CODR Support <help@codr.app>'])('accepts the sender «%s»', (from) => {
    expect(senderProblem(from)).toBeNull();
  });

  it('startup (loadConfig): production with e-mail enabled but no provider (no MAIL_PROVIDER, no RESEND_API_KEY) does not start, naming the settings and no value', () => {
    const production = { DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', NODE_ENV: 'production', APP_ORIGIN: 'https://codr.pages.dev', MAIL_FROM: FROM };
    const error = (() => { try { loadConfig(production); } catch (thrown) { return thrown as ConfigError; } return null; })();
    expect(error).toBeInstanceOf(ConfigError);
    expect(error!.problems).toEqual(['MAIL_PROVIDER: is required in production while MAIL_ENABLED is true: set MAIL_PROVIDER=gmail-api (with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) or RESEND_API_KEY, or MAIL_ENABLED=false (e-mails are never written to the outbox there)']);
  });

  it('startup: production with the key but WITHOUT a real MAIL_FROM does not start (the placeholder sender cannot send)', () => {
    const error = (() => { try { loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', NODE_ENV: 'production', APP_ORIGIN: 'https://codr.pages.dev', RESEND_API_KEY: KEY }); } catch (thrown) { return thrown as ConfigError; } return null; })();
    expect(error!.problems).toHaveLength(1);
    expect(error!.problems[0]).toMatch(/^MAIL_FROM: must use a real domain/);
    expect(error!.message).not.toContain(KEY);
  });

  it('startup: a malformed key is reported by rule only, never by value', () => {
    const bad = 're_this key has spaces 123';
    const error = (() => { try { loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', RESEND_API_KEY: bad }); } catch (thrown) { return thrown as ConfigError; } return null; })();
    expect(error!.problems.some((problem) => problem.startsWith('RESEND_API_KEY: must be 8 to 256 printable characters'))).toBe(true);
    expect(error!.message).not.toContain('this key has spaces');
  });

  it('startup: production with the key and a real sender starts, and the key is in the config', () => {
    const config = loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', NODE_ENV: 'production', APP_ORIGIN: 'https://codr.pages.dev', RESEND_API_KEY: KEY, MAIL_FROM: FROM });
    expect(config.resendApiKey).toBe(KEY);
    expect(config.mailFrom).toBe(FROM);
  });

  it('startup: with a key set, even in development, a placeholder sender is refused (real mail needs a real sender)', () => {
    const error = (() => { try { loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', RESEND_API_KEY: KEY }); } catch (thrown) { return thrown as ConfigError; } return null; })();
    expect(error!.problems[0]).toMatch(/^MAIL_FROM:/);
  });
});

describe('production never falls back to the outbox', () => {
  it('createMailer in production without a key throws, and writes nothing anywhere', async () => {
    const outbox = join(await tempFolder(), 'outbox');
    expect(() => createMailer({ nodeEnv: 'production', resendApiKey: undefined, mailFrom: FROM, mailOutboxDir: outbox })).toThrow(MailConfigError);
    expect(() => createMailer({ nodeEnv: 'production', resendApiKey: undefined, mailFrom: FROM, mailOutboxDir: outbox })).toThrow('RESEND_API_KEY');
    expect(existsSync(outbox)).toBe(false);
  });

  it('createMailer in production with a key sends through Resend and never creates the outbox', async () => {
    const outbox = join(await tempFolder(), 'outbox');
    const mailer = createMailer({ nodeEnv: 'production', resendApiKey: KEY, mailFrom: FROM, mailOutboxDir: outbox }, { fetchImpl: fakeFetch(accepted) });
    await mailer.send(MAIL);
    expect(calls).toHaveLength(1);
    expect(existsSync(outbox)).toBe(false);
  });

  it('even a failing provider does not make production write the e-mail (with its live link) into the outbox', async () => {
    const outbox = join(await tempFolder(), 'outbox');
    const mailer = createMailer({ nodeEnv: 'production', resendApiKey: KEY, mailFrom: FROM, mailOutboxDir: outbox }, { fetchImpl: fakeFetch(() => refused(500, {})) });
    await expect(mailer.send(MAIL)).rejects.toBeInstanceOf(MailDeliveryError);
    expect(existsSync(outbox)).toBe(false);
  });

  it('the application itself refuses to be built in production without a key (a Config that skipped the start-up check is stopped here)', async () => {
    const noDb: Database = { run: async () => { throw new Error('no database in this test'); }, close: async () => undefined };
    const config = loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub', NODE_ENV: 'production', APP_ORIGIN: 'https://codr.pages.dev', RESEND_API_KEY: KEY, MAIL_FROM: FROM, LOG_LEVEL: 'silent' });
    await expect(buildApp({ ...config, resendApiKey: undefined }, { db: noDb })).rejects.toThrow('RESEND_API_KEY');
    const app = await buildApp(config, { db: noDb }); // the same config WITH its key builds fine
    await app.close();
    expect(calls).toHaveLength(0); // building the application sends nothing
  });
});

describe('local development keeps working without a Resend key', () => {
  it.each(['development', 'test'] as const)('(%s) with no key: the e-mail is written to the outbox, as before, and the network is never used', async (nodeEnv) => {
    const outbox = join(await tempFolder(), 'outbox');
    await createMailer({ nodeEnv, resendApiKey: undefined, mailFrom: 'CODR <no-reply@codr.invalid>', mailOutboxDir: outbox }).send(MAIL);
    const [file] = await readdir(outbox);
    expect(file).toBeDefined();
    const content = await readFile(join(outbox, file!), 'utf8');
    expect(content).toContain('From: CODR <no-reply@codr.invalid>');
    expect(content).toContain(`To: ${TO}`);
    expect(content).toContain(LINK);
    expect(calls).toHaveLength(0);
  });

  it('the default configuration of a developer (no variables) has no key and the placeholder sender, and starts', () => {
    const config = loadConfig({ DATABASE_URL: 'postgresql://stub:stub@127.0.0.1:5432/stub' });
    expect(config.resendApiKey).toBeUndefined();
    expect(config.mailFrom).toBe('CODR <no-reply@codr.invalid>');
    expect(config.mailOutboxDir).toBe('.outbox');
  });

  it('with a key set in development the mails REALLY go to Resend (and not to the outbox): that is what setting a key means', async () => {
    const outbox = join(await tempFolder(), 'outbox');
    await createMailer({ nodeEnv: 'development', resendApiKey: KEY, mailFrom: FROM, mailOutboxDir: outbox }, { fetchImpl: fakeFetch(accepted) }).send(MAIL);
    expect(calls).toHaveLength(1);
    expect(existsSync(outbox)).toBe(false);
  });

  it('without an injected fetch the mailer uses the platform\'s fetch, looked up when it sends', async () => {
    vi.stubGlobal('fetch', fakeFetch(accepted));
    await createMailer({ nodeEnv: 'production', resendApiKey: KEY, mailFrom: FROM, mailOutboxDir: '.outbox' }).send(MAIL);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(RESEND_ENDPOINT);
  });
});

describe('nothing sensitive leaks: errors, reports, logs', () => {
  it('across every kind of failure, the key, the recipient, the subject, the text and the one-time link never appear in a thrown error, a report or a log line', async () => {
    const SENSITIVE = [KEY, TO, TOKEN, 'Open this link', 'Activate your account', LINK, '<a href'];
    const MAIL_HTML: Mail = { ...MAIL, html: `<p><a href="${LINK}">${MAIL.subject}</a></p>` }; // the designed version holds the live link too
    const events: MailFailure[] = [];
    const outcomes: string[] = [];
    const attempt = async (answer: () => Response | Promise<Response>, timeoutMs?: number) => {
      const mailer = createResendMailer({ apiKey: KEY, from: FROM, fetchImpl: timeoutMs ? hangUntilAborted() : fakeFetch(answer), report: (event) => events.push(event), ...(timeoutMs ? { timeoutMs } : {}) });
      const error = await mailer.send(MAIL_HTML).catch((thrown: unknown) => thrown as Error);
      if (error instanceof Error) outcomes.push(`${error.name}: ${error.message}\n${error.stack ?? ''}`);
    };
    await attempt(() => refused(401, { name: 'missing_api_key', message: `bad key ${KEY}` }));
    await attempt(() => refused(403, { name: 'validation_error', message: `the domain of ${TO} is not verified; text was: ${MAIL.text}` }));
    await attempt(() => refused(422, `<html>${TO} ${KEY} ${TOKEN}</html>`));
    await attempt(() => refused(429, { name: 'rate_limit_exceeded', message: TOKEN }, { 'retry-after': '5' }));
    await attempt(() => refused(500, { name: 'application_error', message: MAIL.subject }));
    await attempt(() => Promise.reject(new TypeError(`connect failed for ${TO} with ${KEY} while sending ${MAIL.text}`)));
    await attempt(() => new Response(`{"id":""} ${TO} ${KEY}`, { status: 200 }));
    await attempt(() => new Promise<Response>(() => undefined), 20); // never answers: timeout
    await createResendMailer({ apiKey: KEY, from: FROM, fetchImpl: fakeFetch(accepted) }).send({ ...MAIL, to: 'broken' }).catch((thrown: Error) => outcomes.push(thrown.message));
    await createResendMailer({ apiKey: KEY, from: FROM, fetchImpl: fakeFetch(accepted) }).send(MAIL); // a success writes nothing either

    expect(outcomes.length).toBeGreaterThanOrEqual(9);
    expect(events).toHaveLength(8);
    for (const event of events) expect(Object.keys(event).every((key) => ['provider', 'reason', 'status', 'code'].includes(key))).toBe(true);
    const everything = [...outcomes, ...events.map((event) => JSON.stringify(event)), ...logged];
    for (const value of SENSITIVE) for (const text of everything) expect(text, value).not.toContain(value);
    expect(logged).toEqual([]); // the provider code does not log by itself at all: only the report function it was given hears of a failure
  });
});
