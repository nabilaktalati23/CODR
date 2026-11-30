/* The line-editing rules of the hidden password prompt, kept pure so they can be tested without a terminal.
   `chunk` is whatever the terminal delivered in one go (one key, or a whole pasted text). */

export type EditResult = { buffer: string; done: boolean; aborted: boolean };

export function editLine(buffer: string, chunk: string): EditResult {
  let text = buffer;
  for (const char of chunk) {
    if (char === '\r' || char === '\n') return { buffer: text, done: true, aborted: false };
    if (char === '\u0003' || char === '\u0004') return { buffer: '', done: false, aborted: true }; // Ctrl+C, Ctrl+D
    if (char === '\u007f' || char === '\b') {
      text = [...text].slice(0, -1).join(''); // delete one whole character (not half of an emoji or an Arabic letter)
      continue;
    }
    if (char < ' ') continue; // other control characters (arrows, Tab…) are ignored
    text += char;
  }
  return { buffer: text, done: false, aborted: false };
}
