import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXTRACT_VERSION, type RomInfo, type RomLanguage } from '@awm/rom';
import { setLanguage } from '../src/i18n/index.js';
import { forgetRom, keepRom, listRoms, putRomRecord } from '../src/rom/files.js';
import { reextractStale, staleRoms } from '../src/rom/import.js';
import { isOtherLanguage, preferredLanguage, resolveRomLanguage, romLanguageChoices, wishChanged, type LanguageWish } from '../src/rom/language.js';
import { loadSettings } from '../src/settings.js';
import { OPTION_ROWS, optionLabel, optionLineHtml, optionRows, optionValue, stepOption, valueLabel } from '../src/ui/options-ui.js';

// No real ROM holds more than one language yet: the reader is replaced by one that reports a ROM
// with English and French, and records what it was asked for.
const asked: (RomLanguage | undefined)[] = [];
vi.mock('@awm/rom', async (original) => ({
  ...(await original<typeof import('@awm/rom')>()),
  readRom: (_bytes: Uint8Array, _onStep: unknown, options: { language?: RomLanguage } = {}): RomInfo => {
    asked.push(options.language);
    const languages: RomLanguage[] = ['en', 'fr'];
    const language = options.language && languages.includes(options.language) ? options.language : 'en';
    return { game: 'aw2', title: 'T', code: 'AW2E', languages, language, missions: [] };
  },
}));

const wish = (romLang: LanguageWish['romLang'], lang: LanguageWish['lang']): LanguageWish => ({ romLang, lang });
const record = (languages?: RomLanguage[], language?: RomLanguage, extracted = EXTRACT_VERSION) => ({
  game: 'aw2' as const,
  name: 'a.gba',
  size: 1,
  title: 'T',
  code: 'AW2E',
  addedAt: 0,
  where: 'idb' as const,
  extracted,
  ...(languages ? { languages } : {}),
  ...(language ? { language } : {}),
});

describe('language of the games\' texts', () => {
  it('wants the chosen language, or the interface\'s when the ROM has it, else English', () => {
    const held: RomLanguage[] = ['en', 'fr', 'de'];
    expect(resolveRomLanguage(wish('auto', 'fr'), held)).toBe('fr');
    expect(resolveRomLanguage(wish('auto', 'es'), held)).toBe('en');
    expect(resolveRomLanguage(wish('auto', 'en'), held)).toBe('en');
    // The games have no Portuguese: the interface stays Portuguese, the texts English.
    expect(preferredLanguage(wish('auto', 'pt'))).toBeUndefined();
    expect(resolveRomLanguage(wish('auto', 'pt'), held)).toBe('en');
    // A chosen language wins over the interface's; one the ROM lacks falls back like the reader does.
    expect(resolveRomLanguage(wish('de', 'fr'), held)).toBe('de');
    expect(resolveRomLanguage(wish('it', 'fr'), held)).toBe('en');
    expect(resolveRomLanguage(wish('it', 'fr'), ['de', 'fr'])).toBe('de');
    // North American ROMs hold English only, whatever is wanted.
    expect(resolveRomLanguage(wish('fr', 'fr'), ['en'])).toBe('en');
  });

  it('calls a ROM stale when what was extracted is not in the wanted language', () => {
    const rec = record(['en', 'fr'], 'en');
    expect(isOtherLanguage(rec, wish('auto', 'en'))).toBe(false);
    expect(isOtherLanguage(rec, wish('auto', 'fr'))).toBe(true);
    expect(isOtherLanguage(rec, wish('fr', 'en'))).toBe(true);
    expect(isOtherLanguage(rec, wish('de', 'en'))).toBe(false);
    expect(isOtherLanguage({ ...rec, language: 'fr' }, wish('auto', 'pt'))).toBe(true);
    // Records from before (no language kept) are English-only ROMs read in English: never stale for this.
    for (const w of [wish('auto', 'fr'), wish('de', 'de'), wish('auto', 'pt')]) expect(isOtherLanguage(record(), w)).toBe(false);
    // The same rule as an older reader: a stale ROM is listed whatever the cause.
    expect(staleRoms([rec], wish('auto', 'en'))).toEqual([]);
    expect(staleRoms([rec], wish('auto', 'fr'))).toEqual([rec]);
    expect(staleRoms([record(['en', 'fr'], 'en', 'old')], wish('auto', 'en')).length).toBe(1);
  });

  it('offers the languages of the imported ROMs only when one holds several', () => {
    expect(romLanguageChoices([])).toEqual([]);
    expect(romLanguageChoices([record(), record(['en'], 'en')])).toEqual([]);
    expect(romLanguageChoices([record(['en', 'fr'], 'en')])).toEqual(['en', 'fr']);
    expect(romLanguageChoices([record(['de', 'en', 'fr'], 'en'), record(['it', 'en'], 'en'), record()])).toEqual(['en', 'fr', 'de', 'it']);
  });

  it('notices when a settings change can change the language of the ROMs', () => {
    expect(wishChanged(wish('auto', 'en'), wish('auto', 'en'))).toBe(false);
    expect(wishChanged(wish('auto', 'en'), wish('fr', 'en'))).toBe(true);
    expect(wishChanged(wish('auto', 'en'), wish('auto', 'fr'))).toBe(true);
  });
});

describe('the Options row', () => {
  const rows = (records: ReturnType<typeof record>[]) => optionRows('main', romLanguageChoices(records)).map((r) => r.key);

  it('is hidden with single-language ROMs and in the game sheet, shown with a multi-language ROM', () => {
    expect(rows([])).not.toContain('romLang');
    expect(rows([record(), record(['en'], 'en')])).not.toContain('romLang');
    expect(optionRows('main').map((r) => r.key)).not.toContain('romLang');
    expect(rows([record(['en', 'fr'], 'en')])).toEqual(['music', 'sfx', 'lang', 'romLang', 'aiSpeed', 'battle', 'capture', 'dialogue']);
    expect(optionRows('advanced', ['en', 'fr']).map((r) => r.key)).not.toContain('romLang');
  });

  it('offers Automatic and the ROMs\' languages, each named in its own language', () => {
    const row = optionRows('main', romLanguageChoices([record(['en', 'fr', 'de'], 'en')])).find((r) => r.key === 'romLang')!;
    expect(row.values).toEqual(['auto', 'en', 'fr', 'de']);
    expect(row.values.map((v) => valueLabel(row, v))).toEqual(['Automatic', 'English', 'Français', 'Deutsch']);
    setLanguage('fr');
    try {
      expect(valueLabel(row, 'auto')).toBe('Automatique');
      expect(valueLabel(row, 'de')).toBe('Deutsch');
      expect(optionLabel(row)).toBe('Textes du jeu');
    } finally {
      setLanguage('en');
    }
    const html = optionLineHtml({ ...loadSettings(), romLang: 'fr' }, row, () => '');
    expect(html).toContain('Game texts');
    expect(html).toContain('Français');
  });

  it('walks Automatic and the languages, and reads a language no ROM has any more as Automatic', () => {
    const row = optionRows('main', ['en', 'fr']).find((r) => r.key === 'romLang')!;
    let s = loadSettings();
    expect(optionValue(s, row)).toBe('auto');
    s = stepOption(s, row, 1);
    expect(s.romLang).toBe('en');
    s = stepOption(stepOption(s, row, 1), row, 1);
    expect(s.romLang).toBe('auto');
    expect(stepOption(s, row, -1).romLang).toBe('fr');
    expect(optionValue({ ...s, romLang: 'de' }, row)).toBe('auto');
    // The complete table keeps every language, for the tests of every row.
    expect(OPTION_ROWS.find((r) => r.key === 'romLang')?.values).toEqual(['auto', 'en', 'fr', 'de', 'es', 'it']);
  });
});

describe('reading a ROM again when the wanted language changes', () => {
  beforeEach(async () => {
    asked.length = 0;
    await forgetRom('aw2');
    await keepRom({ game: 'aw2', name: 'a.gba', size: 1, title: 'T', code: 'AW2E' }, new Uint8Array([1]));
    await putRomRecord({ ...(await listRoms())[0]!, extracted: EXTRACT_VERSION, languages: ['en', 'fr'], language: 'en' });
  });

  it('leaves a ROM alone while its language is the wanted one', async () => {
    expect(await reextractStale(wish('auto', 'en'))).toEqual({ updated: [], missing: [] });
    expect(await reextractStale(wish('auto', 'pt'))).toEqual({ updated: [], missing: [] });
    expect(asked).toEqual([]);
  });

  it('reads it again in the new language, once, and keeps what the reader says', async () => {
    const seen: string[] = [];
    expect(await reextractStale(wish('auto', 'fr'), (g) => seen.push(g))).toEqual({ updated: ['aw2'], missing: [] });
    expect(seen).toContain('aw2');
    expect(asked).toEqual(['fr']);
    expect(await listRoms()).toMatchObject([{ extracted: EXTRACT_VERSION, languages: ['en', 'fr'], language: 'fr' }]);
    // Nothing more to do for the same wish; back to English (here the interface goes Portuguese) reads it once more.
    expect(await reextractStale(wish('auto', 'fr'))).toEqual({ updated: [], missing: [] });
    expect(await reextractStale(wish('auto', 'pt'))).toEqual({ updated: ['aw2'], missing: [] });
    expect(asked).toEqual(['fr', undefined]);
    expect((await listRoms())[0]!.language).toBe('en');
    // A chosen language ignores the interface's.
    expect(await reextractStale(wish('fr', 'de'))).toEqual({ updated: ['aw2'], missing: [] });
    expect(asked).toEqual(['fr', undefined, 'fr']);
  });
});
