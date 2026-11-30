import { createHash } from 'node:crypto';

/* What may be attached to a task (docs/decisions.md D-34), checked on the CONTENT and not only on the name: a file called «photo.png» that
   is really a script is refused. Allowed: a few image types, PDF and plain text formats. Everything that a browser could run or render as a
   page (html, svg, js, archives, executables…) is simply not on the list. Files are always downloaded as attachments (see the route). */

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_TASK = 10;

const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
};
export const ALLOWED_EXTENSIONS = Object.keys(TYPES);

export type FileError = 'empty_file' | 'too_large' | 'invalid_name' | 'type_not_allowed' | 'content_mismatch';
export type CheckedFile = { name: string; contentType: string; size: number; sha256: string };

// characters that make a name misleading or dangerous: path separators, control characters, and the «right-to-left override» family
const BAD_NAME = /[\\/\u0000-\u001f\u007f\u202A-\u202E\u2066-\u2069]/;

export function cleanFileName(raw: string): string | null {
  const name = raw.normalize('NFC').trim();
  if (name === '' || name.length > 200 || BAD_NAME.test(name) || name.startsWith('.') || name === '.' || name === '..') return null;
  return name;
}

const startsWith = (bytes: Uint8Array, signature: number[], at = 0) => signature.every((b, i) => bytes[at + i] === b);
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));

/** Is this really text (UTF-8, no NUL)? */
function isText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Does the content match the type its extension claims? */
function matches(extension: string, bytes: Uint8Array): boolean {
  switch (extension) {
    case 'png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpg':
    case 'jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case 'gif':
      return ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a';
    case 'webp':
      return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP';
    case 'pdf':
      return ascii(bytes, 0, Math.min(bytes.length, 1024)).includes('%PDF-');
    case 'json': {
      const text = isText(bytes);
      if (text === null) return false;
      try {
        JSON.parse(text);
        return true;
      } catch {
        return false;
      }
    }
    default:
      return isText(bytes) !== null; // txt, md, csv
  }
}

/** Everything the server checks before it keeps a file. */
export function inspectFile(rawName: string, bytes: Uint8Array): CheckedFile | { error: FileError } {
  const name = cleanFileName(rawName);
  if (name === null) return { error: 'invalid_name' };
  if (bytes.length === 0) return { error: 'empty_file' };
  if (bytes.length > MAX_FILE_BYTES) return { error: 'too_large' };
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  const contentType = TYPES[extension];
  if (!contentType) return { error: 'type_not_allowed' };
  if (!matches(extension, bytes)) return { error: 'content_mismatch' };
  return { name, contentType, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
