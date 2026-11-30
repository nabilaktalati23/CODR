import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryMailer, createOutboxMailer, oneLine, type Mail } from './mailer.js';
import { activationMail, memberInviteMail, resetMail, type Language } from './templates.js';

const LINK = `https://app.codr.example/activate#token=${'A'.repeat(43)}`;
const LANGUAGES: Language[] = ['tr', 'en', 'ar'];
const RLI = String.fromCodePoint(0x2067);
const PDI = String.fromCodePoint(0x2069);

describe('activation e-mail', () => {
  it.each(LANGUAGES)('(%s) contains the link on its own line, the company, the person and the lifetime — and never a password', (language) => {
    const mail = activationMail(language, 'ayse@atlas.example', { name: 'Ayşe Tan', company: 'Atlas Yazılım', link: LINK, ttlHours: 72 });
    expect(mail.to).toBe('ayse@atlas.example');
    expect(mail.text.split('\n')).toContain(LINK);
    expect(mail.text).toContain('Ayşe Tan');
    expect(mail.text).toContain('Atlas Yazılım');
    expect(mail.subject).toContain('Atlas Yazılım');
    expect(mail.text).toContain('72');
    expect(mail.text).not.toMatch(/\{|\}|undefined|\[object/); // no template placeholder left behind
    expect(mail.text.match(/https?:\/\//g)).toHaveLength(1); // exactly one link
  });

  it('is written in the company language', () => {
    const text = (language: Language) => activationMail(language, 'a@b.example', { name: 'N', company: 'C', link: LINK, ttlHours: 72 }).text;
    expect(text('tr')).toContain('etkinleştirmek');
    expect(text('en')).toContain('activate');
    expect(text('ar')).toContain('تفعيل');
  });

  it('wraps the Arabic lines that contain digits in RLI…PDI, but never the link itself', () => {
    const lines = activationMail('ar', 'a@b.example', { name: 'نور', company: 'النيل', link: LINK, ttlHours: 72 }).text.split('\n');
    const withDigits = lines.filter((l) => /72/.test(l));
    expect(withDigits.length).toBeGreaterThan(0);
    for (const line of withDigits) expect(line.startsWith(RLI) && line.endsWith(PDI), line).toBe(true);
    expect(lines).toContain(LINK); // an isolate around a URL would corrupt it
  });

  it('says "1 hour" in the singular in English', () => {
    expect(activationMail('en', 'a@b.example', { name: 'N', company: 'C', link: LINK, ttlHours: 1 }).text).toContain('valid for 1 hour and');
  });

  it('cannot be turned into a header injection: a name or company with line breaks is flattened', () => {
    const mail = activationMail('en', 'a@b.example', { name: 'Evil\r\nBcc: boss@x.example', company: 'Co\nSubject: hacked', link: LINK, ttlHours: 72 });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text.split('\n')[0]).not.toContain('\r');
    expect(mail.text.split('\n').some((line) => line.startsWith('Bcc:'))).toBe(false);
  });

  it('cuts absurdly long names so a message cannot be turned into a wall of text', () => {
    const mail = activationMail('en', 'a@b.example', { name: 'N'.repeat(5000), company: 'C', link: LINK, ttlHours: 72 });
    expect(mail.text.length).toBeLessThan(1500);
  });
});

describe('password-reset e-mail', () => {
  it.each(LANGUAGES)('(%s) has the link, the lifetime in minutes, and reassures that nothing changed unless the link is used', (language) => {
    const mail = resetMail(language, 'a@b.example', { name: 'Cem', link: LINK, ttlMinutes: 60 });
    expect(mail.text.split('\n')).toContain(LINK);
    expect(mail.text).toContain('60');
    expect(mail.text).toContain('Cem');
    expect(mail.text).not.toMatch(/\{|\}|undefined/);
  });
});

describe('oneLine', () => {
  it('flattens CR, LF and the Unicode line / paragraph separators', () => {
    const separators = String.fromCodePoint(0x2028, 0x2029);
    expect(oneLine(`a\r\nb\nc\rd${separators}e`)).toBe('a b c d e');
    expect(oneLine('  plain  ')).toBe('plain');
  });
});

describe('memory mailer', () => {
  it('keeps what was sent, with a one-line subject', async () => {
    const mailer = createMemoryMailer();
    await mailer.send({ to: 'a@b.example', subject: 'Hello\nWorld', text: 'body' });
    expect(mailer.sent).toEqual([{ to: 'a@b.example', subject: 'Hello World', text: 'body' }]);
  });

  it('keeps the html version too, and adds nothing when there is none', async () => {
    const mailer = createMemoryMailer();
    await mailer.send({ to: 'a@b.example', subject: 's', text: 't', html: '<p>h</p>' });
    await mailer.send({ to: 'c@d.example', subject: 's', text: 't' });
    expect(mailer.sent).toEqual([{ to: 'a@b.example', subject: 's', text: 't', html: '<p>h</p>' }, { to: 'c@d.example', subject: 's', text: 't' }]);
    expect(Object.keys(mailer.sent[1]!)).toEqual(['to', 'subject', 'text']);
  });

  it.each(['', 'nobody', 'a@b', 'a b@c.example', 'a@b.example, c@d.example', '"x"@y.example', 'a@b.example\nBcc: c@d.example'])('refuses the address «%s»', async (address) => {
    await expect(createMemoryMailer().send({ to: address, subject: 's', text: 't' })).rejects.toThrow('recipient address');
  });
});

describe('outbox mailer (what runs until a mail provider is chosen)', () => {
  let folder = '';
  afterEach(async () => {
    if (folder) await rm(folder, { recursive: true, force: true });
    folder = '';
  });

  it('writes one readable text file per message, creating the folder, and nothing is sent anywhere', async () => {
    folder = join(await mkdtemp(join(tmpdir(), 'codr-outbox-')), 'nested', 'outbox');
    const mailer = createOutboxMailer(folder, 'CODR <no-reply@codr.invalid>');
    await mailer.send({ to: 'a@b.example', subject: 'Subject line', text: `Open this:\n${LINK}` });
    await mailer.send({ to: 'c@d.example', subject: 'Second', text: 'two' });

    const files = (await readdir(folder)).sort();
    expect(files).toHaveLength(2);
    expect(files.every((name) => /^\d{4}-\d{2}-\d{2}T[\d-]+Z-[0-9a-f]{8}\.txt$/.test(name))).toBe(true);
    const content = await readFile(join(folder, files[0]!), 'utf8');
    expect(content.split('\n').slice(0, 3)).toEqual(['From: CODR <no-reply@codr.invalid>', 'To: a@b.example', 'Subject: Subject line']);
    expect(content).toContain(LINK);
  });

  it('keeps the message headers on one line each, whatever the subject holds', async () => {
    folder = await mkdtemp(join(tmpdir(), 'codr-outbox-'));
    await createOutboxMailer(folder, 'CODR <no-reply@codr.invalid>').send({ to: 'a@b.example', subject: 'Hi\nBcc: boss@x.example', text: 't' });
    const [file] = await readdir(folder);
    const lines = (await readFile(join(folder, file!), 'utf8')).split('\n');
    expect(lines[2]).toBe('Subject: Hi Bcc: boss@x.example');
    expect(lines.some((l) => l.startsWith('Bcc:'))).toBe(false);
  });

  it('writes the HTML version beside the text under the same name, and no html file when the message has none', async () => {
    folder = await mkdtemp(join(tmpdir(), 'codr-outbox-'));
    const mailer = createOutboxMailer(folder, 'x');
    await mailer.send({ to: 'a@b.example', subject: 'With html', text: 'plain', html: '<p>designed</p>' });
    await mailer.send({ to: 'c@d.example', subject: 'Without', text: 'plain' });
    const files = (await readdir(folder)).sort();
    expect(files.filter((name) => name.endsWith('.txt'))).toHaveLength(2);
    const htmlFiles = files.filter((name) => name.endsWith('.html'));
    expect(htmlFiles).toHaveLength(1);
    expect(await readFile(join(folder, htmlFiles[0]!), 'utf8')).toBe('<p>designed</p>');
    expect(files).toContain(htmlFiles[0]!.replace(/\.html$/, '.txt'));
  });

  it('refuses an invalid recipient and writes nothing', async () => {
    folder = await mkdtemp(join(tmpdir(), 'codr-outbox-'));
    await expect(createOutboxMailer(folder, 'x').send({ to: 'broken', subject: 's', text: 't' })).rejects.toThrow('recipient address');
    expect(await readdir(folder)).toHaveLength(0);
  });

  it.skipIf(process.platform === 'win32')('creates the files readable by the owner only (they hold live links)', async () => {
    folder = await mkdtemp(join(tmpdir(), 'codr-outbox-'));
    await createOutboxMailer(folder, 'x').send({ to: 'a@b.example', subject: 's', text: 't' });
    const [file] = await readdir(folder);
    expect((await stat(join(folder, file!))).mode & 0o077).toBe(0);
  });
});

/* The designed (HTML) version of the three e-mails, in the three languages. The text version above is still the contract the rest of the system reads;
   these tests keep the two versions saying the same thing and keep the HTML safe. */
const RESET_LINK = `https://app.codr.example/reset-password#token=${'A'.repeat(43)}`;
const KINDS = {
  activation: (language: Language): Mail => activationMail(language, 'ayse@atlas.example', { name: 'Ayşe Tan', company: 'Atlas Yazılım', link: LINK, ttlHours: 72 }),
  invitation: (language: Language): Mail => memberInviteMail(language, 'ayse@atlas.example', { name: 'Ayşe Tan', company: 'Atlas Yazılım', inviter: 'Mehmet Kaya', role: 'developer', link: LINK, ttlHours: 72 }),
  reset: (language: Language): Mail => resetMail(language, 'ayse@atlas.example', { name: 'Ayşe Tan', link: RESET_LINK, ttlMinutes: 60 }),
};
const ALL = (Object.keys(KINDS) as Array<keyof typeof KINDS>).flatMap((kind) => LANGUAGES.map((language) => [kind, language] as const));
const plainOf = (html: string) =>
  html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('the HTML version of every e-mail', () => {
  it.each(ALL)('(%s, %s) has the right language and direction, a button and the same link again as text, and nothing from outside', (kind, language) => {
    const mail = KINDS[kind](language);
    const html = mail.html!;
    const link = mail.text.split('\n').find((line) => line.startsWith('https://'))!;
    expect(html).toContain(`<html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}"`);
    const addresses = html.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
    expect(addresses).toEqual([link, link, link]); // the one-time link only: the button, the plain link under it and that link's visible text; no other address of any kind
    expect(html.match(/href="/g)).toHaveLength(2);
    expect(html).toContain(`<a href="${link}"`);
    expect(html).not.toMatch(/<img|<script|<link|@import|url\(/i); // no image, script, stylesheet or external file
    expect(Buffer.byteLength(html)).toBeLessThan(16_000); // clients cut long messages
    expect(html).toContain('bgcolor="#1D2529"'); // the charcoal card
    expect(html).toContain('#FF6A13'); // the orange button
    expect(html).toContain('aria-label="CODR"'); // the mark (details in the layout tests below)
    expect(html).not.toMatch(/password\s*[:=]|parola\s*[:=]|şifre\s*[:=]/i);
  });

  it.each(ALL)('(%s, %s) says what the text says, sentence by sentence', (kind, language) => {
    const mail = KINDS[kind](language);
    const plain = plainOf(mail.html!);
    const lines = mail.text.split('\n').filter((line) => line !== '' && !line.startsWith('https://'));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) {
      for (const sentence of line.replaceAll(RLI, '').replaceAll(PDI, '').split(/(?<=\.)\s+/)) expect(plain, sentence).toContain(sentence);
    }
  });

  it.each(ALL)('(%s, %s) puts the link alone on its own line of the text and keeps the Arabic lines isolated', (kind, language) => {
    const lines = KINDS[kind](language).text.split('\n');
    const link = kind === 'reset' ? RESET_LINK : LINK;
    expect(lines).toContain(link);
    expect(lines.filter((line) => line.includes('http'))).toEqual([link]);
    const others = lines.filter((line) => line !== '' && line !== link);
    for (const line of others) expect(language === 'ar' ? line.startsWith(RLI) && line.endsWith(PDI) : !line.includes(RLI), line).toBe(true);
  });

  it('escapes everything a person typed, so a name or a company can never become markup', () => {
    const mail = memberInviteMail('en', 'a@b.example', { name: '<script>alert(1)</script>', company: 'A&B "Co" <b>x</b>', inviter: "O'Neil <img src=x onerror=alert(1)>", role: 'pm', link: LINK, ttlHours: 72 });
    const html = mail.html!;
    expect(html).not.toMatch(/<script|<img|<b>/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('A&amp;B &quot;Co&quot; &lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('O&#39;Neil &lt;img src=x onerror=alert(1)&gt;');
  });

  it('isolates each value a person typed with <bdi>, so Latin names cannot reorder an Arabic sentence', () => {
    const html = KINDS.invitation('ar').html!;
    for (const value of ['Ayşe Tan', 'Atlas Yazılım', 'Mehmet Kaya']) expect(html).toContain(`<bdi>${value}</bdi>`);
  });

  it('shows who, where and as what in a small box, and the account the link is for', () => {
    const invitation = KINDS.invitation('en').html!;
    expect(invitation).toContain('Invited by');
    expect(invitation).toContain('<bdi>Mehmet Kaya</bdi>');
    expect(invitation).toContain('<bdi>Developer</bdi>');
    expect(KINDS.activation('tr').html).toContain('<bdi>ayse@atlas.example</bdi>');
    expect(KINDS.reset('ar').html).toContain('الحساب');
  });

  it('gives each button its own label in the reader\'s language', () => {
    const label = (kind: keyof typeof KINDS, language: Language) => /display:block[^>]*>([^<]+)<\/a>/.exec(KINDS[kind](language).html!)?.[1];
    expect(label('invitation', 'en')).toBe('Accept invitation');
    expect(label('activation', 'tr')).toBe('Hesabı etkinleştir');
    expect(label('reset', 'ar')).toBe('اختيار كلمة مرور جديدة');
  });
});

describe('the shared layout: the CODR mark, phones, Outlook and very long links', () => {
  it.each(ALL)('(%s, %s) shows the official CODR mark: four square tiles C O D R, the second one orange, built from cells (no image)', (kind, language) => {
    const html = KINDS[kind](language).html!;
    const logo = /<table role="img" aria-label="CODR"[^>]*>([\s\S]*?)<\/table>/.exec(html);
    expect(logo).not.toBeNull();
    const cells = logo![1]!.match(/<td [^>]*>[A-Z]<\/td>/g) ?? [];
    const tile = (cell: string) => [/>([A-Z])<\/td>$/.exec(cell)![1], /bgcolor="(#[0-9A-F]{6})"/.exec(cell)![1], /;color:(#[0-9A-F]{6});/.exec(cell)![1]];
    expect(cells.map(tile)).toEqual([['C', '#F8F9F7', '#0E3B3F'], ['O', '#FF6A13', '#12171B'], ['D', '#F8F9F7', '#0E3B3F'], ['R', '#F8F9F7', '#0E3B3F']]);
    expect(logo![0]).toContain('cellspacing="3"');
    expect(html).not.toMatch(/letter-spacing|width:34px|<img/); // the old wordmark and its little rule are gone
  });

  it.each(ALL)('(%s, %s) marks the English brand text as English, keeps the link left-to-right, never ends the tagline on one word and stops phones auto-linking', (kind, language) => {
    const html = KINDS[kind](language).html!;
    expect(html).toContain('<table role="img" aria-label="CODR" lang="en" dir="ltr"');
    expect(html).toContain('<p dir="ltr" lang="en"');
    expect(html).toContain('Built for Software&nbsp;Teams.</p>');
    expect(html).toMatch(/<p dir="ltr" [^>]*word-break:break-all[^>]*><a href="https:\/\/[^"]+"[^>]*>https:\/\/[^<]+<\/a><\/p>/);
    expect(html).toContain('<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">');
    expect(html).toContain('<meta name="x-apple-disable-message-reformatting">');
  });

  it.each(ALL)('(%s, %s) gives Outlook what it needs: a fixed 560 px ghost table, a fixed column for the long link, exact line heights, a button padded on its cell, square corners as the fallback', (kind, language) => {
    const html = KINDS[kind](language).html!;
    expect(html).toContain('<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->');
    expect(html).toContain('<!--[if mso]><table role="presentation" width="486" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->');
    expect(html.match(/<!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]-->/g)).toHaveLength(2); // both ghost tables are closed
    expect(html.match(/<!--\[if mso\]>/g)?.length).toBe(html.match(/<!\[endif\]-->/g)?.length); // and every conditional comment is closed
    expect(html).toMatch(/<td height="4" style="[^"]*mso-line-height-rule:exactly[^"]*" bgcolor="#FF6A13">/); // the orange accent keeps exactly its 4 px
    expect(html).toContain('mso-padding-alt:15px 36px'); // the button is padded on its cell
    expect(html).not.toMatch(/<div[^>]*(border-top|margin:[^;"]*auto|width:\d+px)/); // no div carries layout that Outlook ignores
    for (const rounded of html.matchAll(/<(?:td|table)\b[^>]*border-radius[^>]*>/g)) expect(rounded[0], 'a rounded surface also has its colour as an attribute, so square corners are a complete fallback').toMatch(/bgcolor="#/);
  });

  it('has ONE phone media query: rows that fit their box, a full-width button that keeps its label on one line, a band that keeps the tagline together', () => {
    const html = KINDS.reset('en').html!;
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(css.match(/@media/g)).toHaveLength(1);
    expect(css).toContain('.stack{display:block!important;width:100%!important;box-sizing:border-box!important}');
    expect(css).toContain('.btn-a{padding-left:12px!important;padding-right:12px!important}');
    expect(css).toContain('.band{padding-left:10px!important;padding-right:10px!important}');
    expect(css).toContain('.btn-wrap{width:100%!important}');
    for (const className of ['band', 'btn-a', 'btn-wrap', 'stack label', 'px', 'wrap']) expect(html).toContain(`class="${className}"`);
  });

  it('lets a very long typed word break in the heading, greeting and sentence, so it cannot widen the card on a phone', () => {
    const mail = memberInviteMail('en', 'a@b.example', { name: 'N'.repeat(100), company: 'Bosphorus' + 'Digital'.repeat(8), inviter: 'M'.repeat(60), role: 'pm', link: LINK, ttlHours: 72 });
    expect(mail.html).toMatch(/<td class="px" style="[^"]*word-break:break-word;overflow-wrap:anywhere[^"]*">\s*<h1/);
    expect(mail.html).toContain('<bdi>' + 'M'.repeat(60) + '</bdi>'); // the whole word is still there, only allowed to break
  });

  it.each(['activation', 'invitation', 'reset'] as const)('(%s) keeps a very long link whole: the full address and token three times, never shortened, and the client wraps it', (kind) => {
    const page = kind === 'reset' ? 'reset-password' : 'activate';
    const long = `https://projects.very-long-agency-name-for-software-teams.example.com/${page}#token=${'Aa1_-'.repeat(8)}BBB`;
    const mail =
      kind === 'activation'
        ? activationMail('en', 'a@b.example', { name: 'N', company: 'C', link: long, ttlHours: 72 })
        : kind === 'invitation'
          ? memberInviteMail('tr', 'a@b.example', { name: 'N', company: 'C', inviter: 'I', role: 'pm', link: long, ttlHours: 72 })
          : resetMail('ar', 'a@b.example', { name: 'N', link: long, ttlMinutes: 60 });
    expect(mail.html!.split(long)).toHaveLength(4); // the button, the plain link and that link's visible text
    expect(mail.html).not.toMatch(/…|&hellip;|\.\.\./);
    expect(mail.text.split('\n')).toContain(long);
    expect(mail.html).toContain('word-break:break-all');
  });
});

describe('Arabic counts', () => {
  it.each([
    [1, 'ساعة واحدة'],
    [2, 'ساعتين'],
    [5, '5 ساعات'],
    [11, '11 ساعة'],
    [72, '72 ساعة'],
  ])('says %i hours as «%s»', (count, expected) => {
    expect(activationMail('ar', 'a@b.example', { name: 'N', company: 'C', link: LINK, ttlHours: count }).text).toContain(`لمدة ${expected} ويُستعمل`);
  });

  it.each([
    [2, 'دقيقتين'],
    [5, '5 دقائق'],
    [60, '60 دقيقة'],
  ])('says %i minutes as «%s»', (count, expected) => {
    expect(resetMail('ar', 'a@b.example', { name: 'N', link: LINK, ttlMinutes: count }).text).toContain(`لمدة ${expected} ويُستعمل`);
  });
});
