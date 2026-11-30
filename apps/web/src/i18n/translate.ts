import { DEFAULT_LOCALE, MESSAGES, type Locale, type MessageKey, type MessageParams } from './messages';

const warned = new Set<string>();

/* A message may choose its wording by a number: «{count, plural, one {{count} task} other {{count} tasks}}».
   The branch comes from `Intl.PluralRules` of the active language, so every language gets the forms it really has — English: one / other;
   Arabic: zero / one / two / few (3–10) / many (11–99) / other (100…); Turkish never changes the noun after a number, so its messages simply have no plural.
   Selectors are the CLDR names (zero, one, two, few, many, other); a form a message does not spell out falls back to `other`.
   Inside a branch, normal {placeholders} work as everywhere. The number is read from the parameter, which may already be formatted («1.234»):
   only its digits count. Without a usable number the `other` form is used. A broken expression is left exactly as written. */
export const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
const PLURAL_START = /\{(\w+),\s*plural,\s*/;
const rules = new Map<Locale, Intl.PluralRules>();

function formOf(locale: Locale, count: number): string {
  let rule = rules.get(locale);
  if (!rule) {
    rule = new Intl.PluralRules(locale);
    rules.set(locale, rule);
  }
  return rule.select(count);
}

/** The text between the `{` at `from` and its matching `}`, and the index after that `}`; `null` if the braces never close. */
function braced(text: string, from: number): [string, number] | null {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return [text.slice(from + 1, i), i + 1];
  }
  return null;
}

function expandPlurals(locale: Locale, text: string, params: MessageParams): string {
  let out = '';
  let rest = text;
  for (;;) {
    const start = PLURAL_START.exec(rest);
    if (!start) return out + rest;
    // branches: «one {…} other {…}» up to the brace that closes the whole expression
    const branches = new Map<string, string>();
    let at = start.index + start[0].length;
    let end = -1;
    for (;;) {
      while (rest[at] === ' ') at++;
      if (rest[at] === '}') {
        end = at + 1;
        break;
      }
      const selector = /^\w+/.exec(rest.slice(at))?.[0];
      if (!selector) break;
      at += selector.length;
      while (rest[at] === ' ') at++;
      const branch = rest[at] === '{' ? braced(rest, at) : null;
      if (!branch) break;
      branches.set(selector, branch[0]);
      at = branch[1];
    }
    if (end < 0 || !branches.has('other')) return out + rest; // broken: leave the rest as written
    const given = params[start[1]!];
    const digits = given === undefined ? '' : typeof given === 'number' ? String(Math.trunc(Math.abs(given))) : given.replace(/\D/g, '');
    const form = digits === '' ? 'other' : formOf(locale, Number(digits));
    out += rest.slice(0, start.index) + (branches.get(form) ?? branches.get('other')!);
    rest = rest.slice(end);
  }
}

/* A name, a title or a reason that a person typed is data and keeps its own language, so inside an Arabic sentence it gets its own
   bidi isolate (FSI…PDI): its punctuation and word order stay with it, and a Latin-script title never scrambles the Arabic around it
   («Parola sıfırlama» wrapping onto a second line, a trailing full stop jumping to the wrong end). Only Latin-script text needs this:
   Arabic text and numbers already run in the paragraph direction. */
const LATIN = /\p{Script=Latin}/u;
const isolate = (locale: Locale, value: string): string => (locale === 'ar' && LATIN.test(value) ? `⁨${value}⁩` : value);

/* Looks the key up in the chosen language, then in TR, then falls back to the key itself (and warns once).
   `{name}` placeholders are replaced from `params`; a placeholder without a value is left as written. */
export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const raw = MESSAGES[locale][key] || MESSAGES[DEFAULT_LOCALE][key];
  if (!raw) {
    if (!warned.has(key)) {
      warned.add(key);
      console.warn(`[i18n] missing key: ${key}`);
    }
    return key;
  }
  const text = PLURAL_START.test(raw) ? expandPlurals(locale, raw, params ?? {}) : raw;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : isolate(locale, String(value));
  });
}
