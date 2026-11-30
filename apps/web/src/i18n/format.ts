import type { Locale } from './messages';

/* Numbers are always written with Latin digits (0-9), also in Arabic: the landing page and every mixed AR string already do so,
   and a figure that flips between «40» and «٤٠» from one screen to the next would be a bug. Grouping and the percent sign follow the language. */
const TAGS: Record<Locale, string> = { tr: 'tr', en: 'en', ar: 'ar-u-nu-latn' };

export function formatNumber(locale: Locale, value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(TAGS[locale], options).format(value);
}

/** 0.4 → «%40» (tr), «40%» (en). */
export function formatPercent(locale: Locale, fraction: number): string {
  return formatNumber(locale, fraction, { style: 'percent', maximumFractionDigits: 0 });
}

/** «2027-03-15» (a calendar day, no time zone) → «15 Mart 2027» / «March 15, 2027». Read as UTC so the day never shifts. */
export function formatDate(locale: Locale, isoDate: string): string {
  const day = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return isoDate;
  return new Intl.DateTimeFormat(TAGS[locale], { dateStyle: 'long', timeZone: 'UTC' }).format(day);
}

/** An instant as a calendar day (no time) in the viewer's own time zone: «7 Kas 2026». */
export function formatDay(locale: Locale, isoInstant: string): string {
  const at = new Date(isoInstant);
  if (Number.isNaN(at.getTime())) return isoInstant;
  return new Intl.DateTimeFormat(TAGS[locale], { dateStyle: 'medium' }).format(at);
}

/** An instant as a clock time in the viewer's own time zone: «14:05». */
export function formatClock(locale: Locale, isoInstant: string): string {
  const at = new Date(isoInstant);
  if (Number.isNaN(at.getTime())) return isoInstant;
  return new Intl.DateTimeFormat(TAGS[locale], { timeStyle: 'short' }).format(at);
}

/** An instant (e.g. an audit entry) in the viewer's own time zone: «7 Kas 2026 14:05». */
export function formatDateTime(locale: Locale, isoInstant: string): string {
  const at = new Date(isoInstant);
  if (Number.isNaN(at.getTime())) return isoInstant;
  return new Intl.DateTimeFormat(TAGS[locale], { dateStyle: 'medium', timeStyle: 'short' }).format(at);
}

/** «2 gün», «4 sa», «şimdi»: how long ago an instant was, in one rounded unit (minutes, hours or days). */
export function formatAgo(locale: Locale, isoInstant: string, now: Date = new Date()): string {
  const then = new Date(isoInstant).getTime();
  if (Number.isNaN(then)) return isoInstant;
  const minutes = Math.max(0, Math.round((now.getTime() - then) / 60000));
  const rtf = new Intl.RelativeTimeFormat(TAGS[locale], { numeric: 'auto', style: 'short' });
  if (minutes < 1) return rtf.format(0, 'minute');
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 60 * 24) return rtf.format(-Math.round(minutes / 60), 'hour');
  return rtf.format(-Math.round(minutes / 1440), 'day');
}

/** «2 gün», «4 sa», «12 dk»: how long something has waited, in one rounded unit. */
export function formatWaiting(locale: Locale, isoInstant: string, now: Date = new Date()): string {
  const then = new Date(isoInstant).getTime();
  if (Number.isNaN(then)) return isoInstant;
  const minutes = Math.max(0, Math.round((now.getTime() - then) / 60000));
  const unit = (value: number, name: 'minute' | 'hour' | 'day') => formatNumber(locale, value, { style: 'unit', unit: name, unitDisplay: 'short' });
  if (minutes < 60) return unit(Math.max(1, minutes), 'minute');
  if (minutes < 60 * 24) return unit(Math.round(minutes / 60), 'hour');
  return unit(Math.round(minutes / 1440), 'day');
}
