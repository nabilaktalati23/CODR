/* The project key (D-19): 2–6 capital letters A–Z, unique in the company, never changed. It begins every task number («ATL-142»). */
export const PROJECT_KEY = /^[A-Z]{2,6}$/;

const FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** A first guess from the project name: the initials of several words («Atlas E-Ticaret» → AET), the first three letters of one word
    («Atlas» → ATL). Turkish letters are folded to A–Z. Empty when the name gives fewer than two letters. */
export function suggestKey(name: string): string {
  const folded = [...name.toLocaleLowerCase('tr')].map((c) => FOLD[c] ?? c).join('');
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  const letters = words.length >= 2 ? words.map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3);
  return letters.slice(0, 6).toUpperCase().length >= 2 ? letters.slice(0, 6).toUpperCase() : '';
}
