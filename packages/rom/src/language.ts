import { ROM_LANGUAGES, type RomLanguage } from './types.js';

/** Which language a ROM's texts are read in, decided in one place for the readers and the client. */

/** Whether a value is one of the languages a game's texts can be read in (stored data is untrusted). */
export const isRomLanguage = (v: unknown): v is RomLanguage => ROM_LANGUAGES.includes(v as RomLanguage);

/**
 * The language to read a ROM's texts in: the requested one when the ROM holds it, else English
 * (a ROM may lack it), else the ROM's first language. One place for the choice, so that the
 * readers and the client agree on what a record's `language` is.
 */
export function chooseLanguage(held: readonly RomLanguage[], requested?: RomLanguage): RomLanguage {
  if (requested && held.includes(requested)) return requested;
  return held.includes('en') ? 'en' : (held[0] ?? 'en');
}
