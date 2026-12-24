/** How releases are shown, in the Credits and in the window over the main menu (pure; all of it escaped). */
import type { Release } from '../changelog/read.js';
import { esc } from './dom.js';

/** The date as the player's language writes it (UTC: the day must not move with the time zone). */
export function releaseDate(date: string, lang: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? '' : day.toLocaleDateString(lang, { timeZone: 'UTC' });
}

export function releaseHtml(release: Release, lang: string): string {
  const head = [release.version, releaseDate(release.date, lang)].filter(Boolean).join(' · ');
  return `<p class="ew-pname">${esc(head)}</p><ul class="ew-plist ew-changes">${release.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
}
