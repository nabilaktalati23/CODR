import { randomBytes } from 'node:crypto';
import { oneLine } from './mailer.js';

/* The e-mail as the text the Gmail API wants in `raw` (an RFC 5322 message, base64url): plain text, or plain text plus the designed HTML (multipart/alternative).
   Nothing here talks to a network. What it guarantees:
   - every header value is ONE line (a line break in a subject or a name cannot add a header), and anything that is not plain printable ASCII is sent as RFC 2047 encoded words;
   - the bodies are base64, so no line is too long and the boundary (which contains «_», not in the base64 alphabet) can never appear inside a body;
   - the recipient must be ONE plain address: Gmail takes the recipients from the To header, and «a,b@x.example» would be two of them. */

export const NAMED_SENDER = /^([^<>\r\n"]{1,100})<([^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,})>$/; // «Name <address>»

/** One address of letters, digits and the usual punctuation, no comma, semicolon, parenthesis, quote or space. */
const SINGLE_RECIPIENT = /^[A-Za-z0-9.!#$%&*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const PLAIN = /^[\x20-\x7e]*$/;
const CRLF = '\r\n';

export type RawMail = { from: string; to: string; subject: string; text: string; html?: string | undefined };

/** RFC 2047 «B» words, each of at most 45 bytes of UTF-8 (75 characters with the framing), never cutting a character in half. */
function encodedWords(value: string): string[] {
  const words: string[] = [];
  let current = '';
  let size = 0;
  for (const character of value) {
    const bytes = Buffer.byteLength(character, 'utf8');
    if (size + bytes > 45) {
      words.push(current);
      current = '';
      size = 0;
    }
    current += character;
    size += bytes;
  }
  if (current !== '') words.push(current);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`);
}

/** A header value as ONE logical line: as it is when it is short plain ASCII, folded encoded words otherwise (control characters included). */
export function headerText(value: string): string {
  const line = oneLine(value);
  if (PLAIN.test(line) && line.length <= 72 && !line.includes('=?')) return line;
  return encodedWords(line).join(`${CRLF} `);
}

/** «Name <address>» → `"Name" <address>` (or encoded words for a name that is not ASCII); a plain address stays as it is. The caller has checked it with senderProblem. */
export function formatSender(from: string): string {
  const text = oneLine(from);
  const named = NAMED_SENDER.exec(text);
  if (!named) return text;
  const name = named[1]!.trim();
  const shown = PLAIN.test(name) ? `"${name.replace(/[\\"]/g, '\\$&')}"` : encodedWords(name).join(`${CRLF} `);
  return `${shown} <${named[2]!}>`;
}

const base64Lines = (text: string): string => (Buffer.from(text, 'utf8').toString('base64').match(/.{1,76}/g) ?? ['']).join(CRLF);

/** The message, CRLF line ends. `options` exist for tests (a fixed date and boundary). */
export function buildRawMessage(mail: RawMail, options: { date?: Date; boundary?: string } = {}): string {
  const to = oneLine(mail.to);
  if (!SINGLE_RECIPIENT.test(to)) throw new Error('refusing to send: the recipient address is not valid');
  const date = (options.date ?? new Date()).toUTCString().replace(/GMT$/, '+0000');
  const head = [`From: ${formatSender(mail.from)}`, `To: ${to}`, `Subject: ${headerText(mail.subject)}`, `Date: ${date}`, 'MIME-Version: 1.0'];
  const part = (type: string, body: string) => [`Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', base64Lines(body)];

  if (mail.html === undefined) return [...head, ...part('text/plain', mail.text), ''].join(CRLF);
  const boundary = options.boundary ?? `=_codr_${randomBytes(16).toString('hex')}`;
  return [
    ...head,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...part('text/plain', mail.text),
    `--${boundary}`,
    ...part('text/html', mail.html),
    `--${boundary}--`,
    '',
  ].join(CRLF);
}

/** What the Gmail API wants in the `raw` field. */
export const toBase64Url = (message: string): string => Buffer.from(message, 'utf8').toString('base64url');
