import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/* Sending e-mail is behind ONE small interface, so choosing a real provider later (decision D-14) means writing one more
   implementation, nothing else. Until then every message is written to a folder — nothing leaves this computer. */

/** `text` is always there: the plain version, for clients that show no HTML and for people who read it that way. `html` is the designed version of the same message. */
export type Mail = { to: string; subject: string; text: string; html?: string };
export type Mailer = { send(mail: Mail): Promise<void> };

/** A header value must be ONE line: a newline inside a subject or address would let someone inject extra headers. */
const LINE_BREAKS = new RegExp('[\\r\\n' + String.fromCodePoint(0x2028, 0x2029) + ']+', 'g'); // CR, LF and the two Unicode line/paragraph separators
export const oneLine = (value: string): string => value.replace(LINE_BREAKS, ' ').trim();

const ADDRESS = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;

/** Writes `<outbox>/<time>-<id>.txt`, readable in any editor, and beside it `<time>-<id>.html` when the message has an HTML version (open it in a browser to see
    the designed message). The files contain LIVE one-time links: owner-only permissions on systems that support them, and the folder is git-ignored.
    The message text is never written to the application log. */
export function createOutboxMailer(directory: string, from: string): Mailer {
  return {
    async send(mail) {
      if (!ADDRESS.test(mail.to)) throw new Error('refusing to send: the recipient address is not valid');
      const folder = resolve(directory);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const name = `${stamp}-${randomUUID().slice(0, 8)}`;
      const body = [`From: ${oneLine(from)}`, `To: ${mail.to}`, `Subject: ${oneLine(mail.subject)}`, '', mail.text, ''].join('\n');
      await writeFile(resolve(folder, `${name}.txt`), body, { encoding: 'utf8', mode: 0o600 });
      if (mail.html !== undefined) await writeFile(resolve(folder, `${name}.html`), mail.html, { encoding: 'utf8', mode: 0o600 });
    },
  };
}

/** For tests: keeps the messages in memory so they can be read back. */
export function createMemoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(mail) {
      if (!ADDRESS.test(mail.to)) throw new Error('refusing to send: the recipient address is not valid');
      sent.push({ to: mail.to, subject: oneLine(mail.subject), text: mail.text, ...(mail.html !== undefined ? { html: mail.html } : {}) });
    },
  };
}
