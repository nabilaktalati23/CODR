/* Initials for an avatar: the first LETTER of the first and of the last word («Ayşe Tan» → AT, «Nur» → N).
   Works on grapheme clusters (so «İ», combining marks and Arabic with tashkeel stay whole) and upper-cases with the active
   language («ilker» → «İ» in Turkish, «I» in English). Words that do not start with a letter («(QA)», «#3», «-») are ignored. */
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

function firstGrapheme(word: string): string {
  if (segmenter) {
    for (const part of segmenter.segment(word)) return part.segment;
    return '';
  }
  return Array.from(word)[0] ?? '';
}

export function initialsOf(name: string, locale: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word));
  if (words.length === 0) return '';
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  return (firstGrapheme(first) + (last ? firstGrapheme(last) : '')).toLocaleUpperCase(locale);
}

/* A small, stable number from a name: the same person gets the same colour on every screen. */
export function hashOf(name: string): number {
  let hash = 0;
  for (const char of name.trim().toLowerCase()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}
