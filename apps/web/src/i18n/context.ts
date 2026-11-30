import { createContext } from 'react';
import type { Locale, MessageKey, MessageParams } from './messages';

export interface I18nValue {
  /** Active language. */
  locale: Locale;
  /** Switches the language, remembers it (localStorage) and updates <html lang>; dir is "rtl" for Arabic and "ltr" otherwise. */
  setLocale: (locale: Locale) => void;
  /** Translates a typed key; falls back to TR, then to the key itself. */
  t: (key: MessageKey, params?: MessageParams) => string;
  /** True while the active language is still a machine draft. */
  isDraft: boolean;
}

export const I18nContext = createContext<I18nValue | null>(null);
