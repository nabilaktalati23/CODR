import ar from './locales/ar.json';
import en from './locales/en.json';
import tr from './locales/tr.json';

/* Supported languages. TR is the reference and the fallback; EN and AR are drafts until the owner reviews them (D-09).
   Direction: Arabic is right-to-left, Turkish and English left-to-right (owner decision D-43, 2026-11-09); I18nProvider sets `dir` on <html>. */
export const LOCALES = ['tr', 'en', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'tr';
export const STORAGE_KEY = 'codr.lang'; // the same key as the landing page, so the choice follows the visitor into the app

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/* "a.b.c" paths of every string leaf of a nested JSON object. The TR file defines the key set, so t('typo.key') fails to compile. */
type Paths<T> = T extends string
  ? never
  : { [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}` }[keyof T & string];
export type MessageKey = Paths<typeof tr>;

export type MessageParams = Record<string, string | number>;

type Nested = { readonly [key: string]: string | boolean | Nested };

export function flatten(source: Nested, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!prefix && key.startsWith('_')) continue; // top-level flags such as _draft
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else if (typeof value === 'object') Object.assign(out, flatten(value, path));
  }
  return out;
}

export const MESSAGES: Record<Locale, Record<string, string>> = {
  tr: flatten(tr),
  en: flatten(en),
  ar: flatten(ar),
};

/** True while the file still carries "_draft": true (machine-drafted, unreviewed). */
export const IS_DRAFT: Record<Locale, boolean> = {
  tr: false,
  en: (en as { _draft?: boolean })._draft === true,
  ar: (ar as { _draft?: boolean })._draft === true,
};
