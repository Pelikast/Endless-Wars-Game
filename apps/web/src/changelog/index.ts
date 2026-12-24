/**
 * The changelog, one source for the Credits (bundled) and for `changelog.json` (written by the
 * build beside `sw.js`, which a page still running older code reads): no DOM, vite.config.ts imports it.
 */
import type { Lang } from '../i18n/index.js';
import { DATES } from './dates.js';
import { de } from './de.js';
import { en } from './en.js';
import { es } from './es.js';
import { fr } from './fr.js';
import { it } from './it.js';
import { pt } from './pt.js';
import type { Notes, Version } from './types.js';

export const NOTES: Record<Lang, Notes> = { en, fr, de, es, it, pt };

/** The content of `changelog.json`; `read.ts` reads it back. */
export function changelogFile() {
  const versions = Object.keys(DATES) as Version[];
  return {
    releases: versions.map((version) => ({
      version,
      date: DATES[version],
      notes: Object.fromEntries(Object.entries(NOTES).map(([lang, notes]) => [lang, [...notes[version]]])),
    })),
  };
}
