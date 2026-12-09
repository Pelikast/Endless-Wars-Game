/**
 * The language of the games' texts (mission names, dialogues) read from the player's ROMs: which one
 * the player wants, which one a ROM is read in, and whether what is kept is in another one.
 * Pure: the setting, the interface language and what the ROMs hold decide.
 */
import { chooseLanguage, isRomLanguage, ROM_LANGUAGES, type RomLanguage } from '@awm/rom';
import type { Lang } from '../i18n/index.js';

/** The "language of the game's texts" setting: the interface's when the ROM has it (`auto`), or one language. */
export const ROM_LANGUAGE_SETTINGS = ['auto', ...ROM_LANGUAGES] as const;
export type RomLanguageSetting = (typeof ROM_LANGUAGE_SETTINGS)[number];

/** What decides the language a ROM is read in; `Settings` has both fields. */
export interface LanguageWish {
  romLang: RomLanguageSetting;
  /** The interface language. */
  lang: Lang;
}

/** What the ROM records keep about languages (both absent on records from before: English only). */
export interface LanguageRecord {
  /** Languages the ROM holds. */
  languages?: RomLanguage[];
  /** The one its kits were extracted in. */
  language?: RomLanguage;
}

/** The language asked of the reader: the chosen one, or the interface's when a game has it (Portuguese: none). */
export function preferredLanguage(wish: LanguageWish): RomLanguage | undefined {
  if (wish.romLang !== 'auto') return wish.romLang;
  return isRomLanguage(wish.lang) ? wish.lang : undefined;
}

/** The language to read a ROM that holds `held` in: the wanted one when it has it, else English, else its first. */
export const resolveRomLanguage = (wish: LanguageWish, held: readonly RomLanguage[]): RomLanguage => chooseLanguage(held, preferredLanguage(wish));

/** Records from before the languages were kept are North American ROMs, extracted in English. */
const heldBy = (rec: LanguageRecord): readonly RomLanguage[] => rec.languages ?? ['en'];

/** Whether what was extracted from a ROM is in another language than the one wanted now. */
export const isOtherLanguage = (rec: LanguageRecord, wish: LanguageWish): boolean => (rec.language ?? 'en') !== resolveRomLanguage(wish, heldBy(rec));

/**
 * The languages offered in Options: those of the imported ROMs, in the order of `ROM_LANGUAGES`;
 * none when no ROM holds more than one (the row is hidden: there is nothing to choose).
 */
export function romLanguageChoices(records: readonly LanguageRecord[]): RomLanguage[] {
  if (!records.some((r) => heldBy(r).length > 1)) return [];
  return ROM_LANGUAGES.filter((l) => records.some((r) => heldBy(r).includes(l)));
}

/** Whether a settings change can change the language a ROM is read in (so that kept ROMs are checked again). */
export const wishChanged = (before: LanguageWish, after: LanguageWish): boolean => before.romLang !== after.romLang || before.lang !== after.lang;
