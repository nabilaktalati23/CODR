import { describe, expect, it } from 'vitest';
import { buildRawMessage, formatSender, headerText, toBase64Url } from './mime.js';

const DATE = new Date('2026-12-01T10:00:00Z');
const BOUNDARY = '=_codr_test';
const FROM = 'CODR <codr.sender.test@gmail.com>';
const TO = 'ayse.owner@atlas.example';

/** The text of every base64 body in a message, decoded. */
const bodies = (message: string): string[] =>
  [...message.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]*?)(?=\r\n--|\r\n$|$)/g)].map((match) => Buffer.from(match[1]!.replace(/\r\n/g, ''), 'base64').toString('utf8'));
/** An RFC 2047 header value (folded encoded words) back to text. */
const decodeWords = (value: string): string =>
  value
    .replace(/\r\n /g, '')
    .replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g, (_all, word: string) => Buffer.from(word, 'base64').toString('utf8'));
const headerBlock = (message: string) => message.slice(0, message.indexOf('\r\n\r\n'));
const headerValue = (message: string, name: string) => new RegExp(`^${name}: ((?:.|\\r\\n )*)`, 'm').exec(headerBlock(message))?.[1];

describe('buildRawMessage', () => {
  it('plain text only: one text/plain part, base64, CRLF line ends, fixed date', () => {
    const message = buildRawMessage({ from: FROM, to: TO, subject: 'Davet', text: 'Merhaba\nDünya' }, { date: DATE });
    expect(headerBlock(message)).toBe(['From: "CODR" <codr.sender.test@gmail.com>', `To: ${TO}`, 'Subject: Davet', 'Date: Tue, 01 Dec 2026 10:00:00 +0000', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'].join('\r\n'));
    expect(bodies(message)).toEqual(['Merhaba\nDünya']);
    expect(message.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/); // no bare line feed anywhere
  });

  it('with HTML: multipart/alternative, text first and HTML second, closed boundary', () => {
    const message = buildRawMessage({ from: FROM, to: TO, subject: 'Davet', text: 'plain ✓', html: '<p>html ✓</p>' }, { date: DATE, boundary: BOUNDARY });
    expect(headerBlock(message)).toContain(`Content-Type: multipart/alternative; boundary="${BOUNDARY}"`);
    expect(bodies(message)).toEqual(['plain ✓', '<p>html ✓</p>']);
    expect(message.indexOf('text/plain')).toBeLessThan(message.indexOf('text/html'));
    expect(message.endsWith(`--${BOUNDARY}--\r\n`)).toBe(true);
    expect(message.split(`--${BOUNDARY}`)).toHaveLength(4); // before, text, html, closing «--»
  });

  it('a body of any length is folded into base64 lines of at most 76 characters and survives the round trip', () => {
    const text = 'Şirket daveti ve bağlantı. '.repeat(300);
    const message = buildRawMessage({ from: FROM, to: TO, subject: 'x', text }, { date: DATE });
    expect(Math.max(...message.split('\r\n').map((line) => line.length))).toBeLessThanOrEqual(76);
    expect(bodies(message)).toEqual([text]);
  });

  it('the boundary is random per message when none is given, and never appears inside a body', () => {
    const a = buildRawMessage({ from: FROM, to: TO, subject: 'x', text: 'a', html: 'b' });
    const b = buildRawMessage({ from: FROM, to: TO, subject: 'x', text: 'a', html: 'b' });
    expect(/boundary="([^"]+)"/.exec(a)![1]).not.toBe(/boundary="([^"]+)"/.exec(b)![1]);
    expect(/boundary="([^"]+)"/.exec(a)![1]).toMatch(/^=_codr_[0-9a-f]{32}$/);
  });
});

describe('header safety', () => {
  it('a line break in the subject cannot add a header', () => {
    const message = buildRawMessage({ from: FROM, to: TO, subject: 'Davet\r\nBcc: someone@evil.example\nX-Evil: 1', text: 't' }, { date: DATE });
    expect(headerBlock(message).split('\r\n').filter((line) => /^(Bcc|X-Evil):/i.test(line))).toEqual([]);
    expect(decodeWords(headerValue(message, 'Subject')!)).toBe('Davet Bcc: someone@evil.example X-Evil: 1');
  });

  it('a Turkish subject is sent as encoded words, each short enough, and reads back exactly', () => {
    const subject = 'Şirket daveti: İçerik ve görsellerin hazırlanması için ğüşöçı bağlantınız hazır';
    const value = headerText(subject);
    expect(value.startsWith('=?UTF-8?B?')).toBe(true);
    for (const line of value.split('\r\n')) expect(line.trim().length).toBeLessThanOrEqual(75);
    expect(decodeWords(value)).toBe(subject);
  });

  it('a character is never cut in half between two encoded words (emoji and Turkish letters at the boundary)', () => {
    const subject = `${'a'.repeat(43)}ğ😀${'ş'.repeat(40)}`;
    expect(decodeWords(headerText(subject))).toBe(subject);
  });

  it('plain short ASCII stays as it is; long ASCII, «=?» and control characters are encoded, never sent raw', () => {
    expect(headerText('Davet')).toBe('Davet');
    expect(headerText('x'.repeat(200)).includes('\r\n ')).toBe(true);
    expect(headerText('a =?UTF-8?B?eA==?= b').startsWith('=?UTF-8?B?')).toBe(true);
    const control = headerText('a\u0000b\u0007c');
    expect(control).not.toMatch(/[\x00-\x08]/);
    expect(decodeWords(control)).toBe('a\u0000b\u0007c');
  });

  it('the sender: a name in quotes (or encoded words when it is not ASCII), a plain address untouched', () => {
    expect(formatSender('CODR <codr.sender.test@gmail.com>')).toBe('"CODR" <codr.sender.test@gmail.com>');
    expect(formatSender('codr.sender.test@gmail.com')).toBe('codr.sender.test@gmail.com');
    expect(formatSender('A\\B <a@b.co>')).toBe('"A\\\\B" <a@b.co>');
    const encoded = formatSender('Şirket Platformu <a@b.co>');
    expect(encoded.endsWith(' <a@b.co>')).toBe(true);
    expect(decodeWords(encoded.slice(0, -' <a@b.co>'.length))).toBe('Şirket Platformu');
  });

  it('a name with a line break (it cannot come from MAIL_FROM, but still) cannot add a header', () => {
    const message = buildRawMessage({ from: 'Bad\r\nBcc: x@evil.example <a@b.co>', to: TO, subject: 's', text: 't' }, { date: DATE });
    expect(headerBlock(message).split('\r\n').some((line) => /^Bcc:/i.test(line))).toBe(false);
  });
});

describe('the recipient', () => {
  it.each(['ayse.owner@atlas.example', 'can+dev@sub.atlas-yazilim.com.tr', 'a_b-c@x.co'])('%s is one plain address', (to) => {
    expect(headerValue(buildRawMessage({ from: FROM, to, subject: 's', text: 't' }), 'To')).toBe(to);
  });

  it.each(['a,b@x.example', 'a@b.co,c@d.co', 'a@b.co;c@d.co', 'a b@x.co', 'a@b.co\r\nBcc: x@y.co', '"x"@y.co', 'a@b.co>', '<a@b.co>', 'a(b)@x.co', 'a@b..', '', 'no-at-sign', 'a@b.co (comment)'])('%j is refused before anything is built', (to) => {
    expect(() => buildRawMessage({ from: FROM, to, subject: 's', text: 't' })).toThrow('recipient address is not valid');
  });
});

describe('toBase64Url', () => {
  it('uses the URL alphabet without padding and reads back exactly', () => {
    const message = buildRawMessage({ from: FROM, to: TO, subject: 'Şirket ??>>', text: '???>>>~~~ ✓', html: '<p>✓</p>' }, { date: DATE, boundary: BOUNDARY });
    const raw = toBase64Url(message);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(raw, 'base64url').toString('utf8')).toBe(message);
  });
});
