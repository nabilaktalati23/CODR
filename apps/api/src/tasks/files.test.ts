import { describe, expect, it } from 'vitest';
import { ALLOWED_EXTENSIONS, cleanFileName, inspectFile, MAX_FILE_BYTES } from './files.js';

const bytes = (...values: number[]) => Uint8Array.from(values);
const text = (value: string) => new TextEncoder().encode(value);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);
const PDF = text('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const GIF = text('GIF89a\u0001\u0000');
const WEBP = Uint8Array.from([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), 0]);

describe('what may be attached (D-34): the CONTENT decides, not only the name', () => {
  it('accepts a real file of every allowed kind, with the type fixed by what it is', () => {
    expect(inspectFile('logo.png', PNG)).toMatchObject({ name: 'logo.png', contentType: 'image/png', size: PNG.length });
    expect(inspectFile('Foto.JPG', JPG)).toMatchObject({ name: 'Foto.JPG', contentType: 'image/jpeg' });
    expect(inspectFile('a.jpeg', JPG)).toMatchObject({ contentType: 'image/jpeg' });
    expect(inspectFile('anim.gif', GIF)).toMatchObject({ contentType: 'image/gif' });
    expect(inspectFile('pic.webp', WEBP)).toMatchObject({ contentType: 'image/webp' });
    expect(inspectFile('şartname.pdf', PDF)).toMatchObject({ name: 'şartname.pdf', contentType: 'application/pdf' });
    expect(inspectFile('notlar.txt', text('Merhaba dünya ğüşiöç'))).toMatchObject({ contentType: 'text/plain' });
    expect(inspectFile('README.md', text('# Başlık'))).toMatchObject({ contentType: 'text/markdown' });
    expect(inspectFile('veri.csv', text('a;b\n1;2'))).toMatchObject({ contentType: 'text/csv' });
    expect(inspectFile('ayar.json', text('{"a":1}'))).toMatchObject({ contentType: 'application/json' });
  });

  it('gives a size and a SHA-256 fingerprint', () => {
    const checked = inspectFile('x.txt', text('abc'));
    expect(checked).toMatchObject({ size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
  });

  it('refuses everything a browser could run or show as a page, whatever it contains', () => {
    for (const name of ['sayfa.html', 'cizim.svg', 'betik.js', 'arsiv.zip', 'program.exe', 'komut.sh', 'makro.docm', 'stil.css', 'php.php', 'noextension', 'ends.dot.', 'x.png.exe']) {
      expect(inspectFile(name, text('<html><script>alert(1)</script></html>')), name).toEqual({ error: 'type_not_allowed' });
    }
  });

  it('refuses a file whose content is not what its name says', () => {
    expect(inspectFile('foto.png', text('<script>alert(1)</script>'))).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('foto.png', bytes(0x4d, 0x5a, 0x90, 0x00))).toEqual({ error: 'content_mismatch' }); // a Windows program called .png
    expect(inspectFile('foto.jpg', PNG)).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('rapor.pdf', text('not a pdf'))).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('gif.gif', text('GIF90a'))).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('web.webp', text('RIFFxxxxWAVE'))).toEqual({ error: 'content_mismatch' });
  });

  it('text files must really be text: no NUL, valid UTF-8; JSON must parse', () => {
    expect(inspectFile('a.txt', bytes(0x41, 0x00, 0x42))).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('a.txt', bytes(0xff, 0xfe, 0xfd))).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('a.csv', PNG)).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('a.json', text('{broken'))).toEqual({ error: 'content_mismatch' });
    expect(inspectFile('a.json', text(''))).toEqual({ error: 'empty_file' });
  });

  it('refuses an empty file and one over 5 MB — exactly at the limit is fine', () => {
    expect(inspectFile('a.txt', new Uint8Array(0))).toEqual({ error: 'empty_file' });
    const atLimit = new Uint8Array(MAX_FILE_BYTES).fill(0x61);
    expect(inspectFile('a.txt', atLimit)).toMatchObject({ size: MAX_FILE_BYTES });
    expect(inspectFile('a.txt', new Uint8Array(MAX_FILE_BYTES + 1).fill(0x61))).toEqual({ error: 'too_large' });
  });

  it('refuses names that mislead or climb out: separators, control characters, a leading dot, right-to-left overrides, too long', () => {
    for (const name of ['../x.png', 'a/b.png', 'a\\b.png', 'x\u0000.png', 'x\n.png', '.hidden.png', '..', '.', '   ', '', `${'a'.repeat(197)}.png`, 'fdp.\u202Egnp', 'x\u2066y.png']) {
      expect(inspectFile(name, PNG), JSON.stringify(name)).toEqual({ error: 'invalid_name' });
    }
    expect(inspectFile(`${'a'.repeat(196)}.png`, PNG)).toMatchObject({ contentType: 'image/png' }); // exactly 200
  });

  it('cleans a name: trims and normalises; nothing else is rewritten', () => {
    expect(cleanFileName('  rapor.pdf  ')).toBe('rapor.pdf');
    expect(cleanFileName('Café.txt')).toBe('Café.txt');
    expect(cleanFileName('a b (1).png')).toBe('a b (1).png');
  });

  it('the allowed list is short and has no code or page type on it', () => {
    expect([...ALLOWED_EXTENSIONS].sort()).toEqual(['csv', 'gif', 'jpeg', 'jpg', 'json', 'md', 'pdf', 'png', 'txt', 'webp']);
  });
});
