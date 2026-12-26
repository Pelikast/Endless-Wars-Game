/** How a challenge's day and the wait for the next one are written (pure). */
import type { Lang } from '../../i18n/index.js';

/** The locale whose usual short date a language reads: English follows the device's own region. */
function dateLocale(lang: Lang, deviceLangs: readonly string[]): string {
  if (lang !== 'en') return lang;
  const own = deviceLangs.find((l) => /^en-[a-z]{2}$/i.test(l));
  return own ?? 'en-GB';
}

/**
 * A day 'YYYY-MM-DD' in the language's short form, two digits each. Formatted in UTC, as it was
 * read, so the day never moves with the device's time zone.
 */
export function formatDay(day: string, lang: Lang, deviceLangs: readonly string[] = []): string {
  const format = new Intl.DateTimeFormat(dateLocale(lang, deviceLangs), { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' });
  return format.format(new Date(`${day}T00:00:00Z`));
}

/** Whole hours and minutes from `now` to `then`, the started minute counted. */
export function timeLeft(now: Date, then: Date): { h: number; m: number } {
  const minutes = Math.max(0, Math.ceil((then.getTime() - now.getTime()) / 60_000));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}
