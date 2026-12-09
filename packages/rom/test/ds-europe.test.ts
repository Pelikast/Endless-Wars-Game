import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readRom, type RomInfo, type RomLanguage } from '../src/index.js';

// The European Dual Strike (AWRP): five languages in one cartridge. Only counts, characters and
// hashes are asserted here, never the game's text.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const EU = romPath('AdvanceWars3-EU.nds');
const US = romPath('AdvanceWars3.nds');
const LANGUAGES: RomLanguage[] = ['en', 'fr', 'de', 'es', 'it'];

const names = (info: RomInfo) => info.missions.map((m) => m.name);
const lines = (info: RomInfo) => info.missions.flatMap((m) => (m.map.dialogues ?? []).flatMap((d) => d.lines.map((l) => l.text)));
const powerTexts = (info: RomInfo) => (info.battle?.powers?.cos ?? []).flatMap((c) => (c ? [...c.names, ...c.quotes] : []));
const hash = (xs: string[]) => createHash('sha256').update(xs.join('\n')).digest('hex').slice(0, 16);
/** Characters of a text other than line and page breaks below U+0020, and the C1 controls. */
const CONTROL = /[\u0000-\u0009\u000b\u000d-\u001f\u007f-\u009f]/;

describe.skipIf(!existsSync(EU))('the European Dual Strike', () => {
  const read: Partial<Record<RomLanguage, RomInfo>> = {};
  const info = (language: RomLanguage) => read[language]!;
  beforeAll(() => {
    const bytes = new Uint8Array(readFileSync(EU));
    for (const language of LANGUAGES) read[language] = readRom(bytes, () => {}, { language });
  });

  it('holds five languages and reads each one asked for', () => {
    for (const language of LANGUAGES) {
      expect(info(language).code).toBe('AWRP');
      expect(info(language).languages).toEqual(LANGUAGES);
      expect(info(language).language).toBe(language);
    }
  });

  it('reads the same missions as the North American build, group by group', () => {
    const count = (i: RomInfo, group: string, hard: boolean) => i.missions.filter((m) => m.group === group && m.hard === hard).length;
    const en = info('en');
    expect(en.missions.length).toBe(253);
    expect([count(en, 'versus', false), count(en, 'warRoom', false), count(en, 'campaign', false), count(en, 'campaign', true)]).toEqual([138, 49, 33, 33]);
    expect(en.missions.filter((m) => m.playable).length).toBe(253);
    expect(en.missions.filter((m) => m.rank).length).toBe(100);
    // The dialogue scenes and lines are placed in every language as in English (the state tests too).
    for (const language of LANGUAGES) {
      expect(info(language).missions.flatMap((m) => m.map.dialogues ?? []).length, language).toBe(230);
      expect(lines(info(language)).length, language).toBe(2050);
    }
  });

  it('reads names and dialogue in each language, all different', () => {
    const hashes = LANGUAGES.map((l) => hash([...names(info(l)), ...lines(info(l)), ...powerTexts(info(l))]));
    expect(new Set(hashes).size).toBe(LANGUAGES.length);
    for (const language of LANGUAGES.slice(1)) {
      const en = names(info('en'));
      const differ = names(info(language)).filter((n, i) => n !== en[i]).length;
      expect(differ, language).toBeGreaterThan(100);
      expect(names(info(language)).every((n) => n.length > 0 && !/^Map \d+$/.test(n)), language).toBe(true);
    }
  });

  it('decodes the accented letters and signs of each language, and leaves no control character', () => {
    const text = (l: RomLanguage) => [...names(info(l)), ...lines(info(l)), ...powerTexts(info(l))].join('');
    expect(text('en')).toMatch(/^[ -~\n\f]*$/);
    // French é, è, à, ç and the Windows-1252 œ; German ä, ö, ü, ß and the low quote „; Spanish ñ, ¿, ¡; Italian à, è, ò, ù.
    for (const [language, letters] of [
      ['fr', 'éèàçœ'],
      ['de', 'äöüß„'],
      ['es', 'ñ¿¡áó'],
      ['it', 'àèòù'],
    ] as const) {
      for (const c of letters) expect(text(language).includes(c), `${language} ${c}`).toBe(true);
    }
    for (const language of LANGUAGES) {
      expect(names(info(language)).some((n) => CONTROL.test(n) || /[\n\f]/.test(n)), language).toBe(false);
      expect([...lines(info(language)), ...powerTexts(info(language))].some((t) => CONTROL.test(t)), language).toBe(false);
    }
  });

  it('reads the finished kits, and leaves out the ones that still need US addresses', () => {
    const en = info('en');
    expect(en.art?.walk).toBeTruthy();
    expect(Object.keys(en.sound?.themes ?? {}).length).toBe(27);
    const battle = en.battle!;
    expect(battle.textures.length).toBe(192);
    expect(battle.faces?.filter((f) => f).length).toBe(27);
    expect(battle.quotes?.lines.length).toBe(8);
    expect(battle.hud).toBeTruthy();
    expect(battle.powers?.cos.filter((c) => c).length).toBe(27);
    expect(battle.powers?.superLayers).toBeTruthy();
    expect(en.ui?.backdrop).toBeTruthy();
    // Unfinished for this build (docs/research/regions.md § 4.2): absent, never wrong.
    for (const kit of [battle.capture, battle.explosions, battle.shots, battle.weather, battle.day, battle.labels, battle.powers?.bolt]) expect(kit).toBeUndefined();
  });

  it('draws every power name in its language with the power font', () => {
    for (const language of LANGUAGES) {
      const powers = info(language).battle!.powers!;
      const missing = powers.cos.map((c) => (c ? c.names.join('') : '')).join('').split('').filter((ch) => ch !== ' ' && !powers.font.letters.includes(ch));
      expect(missing, language).toEqual([]);
    }
  });

  it('takes the battle quotes (pictures of words) from the language’s own file', () => {
    const quotes = LANGUAGES.map((l) => info(l).battle!.quotes!.lines.map((p) => createHash('sha256').update(p).digest('hex')).join());
    expect(new Set(quotes).size).toBe(LANGUAGES.length);
  });

  it.skipIf(!existsSync(US))('reads the same music, battle textures and power effects as the North American build', () => {
    const us = readRom(new Uint8Array(readFileSync(US)));
    const en = info('en');
    expect(en.sound?.themes).toEqual(us.sound?.themes);
    expect(en.battle?.textures).toEqual(us.battle?.textures);
    expect(en.battle?.powers?.effects).toEqual(us.battle?.powers?.effects);
    expect(en.battle?.hud).toEqual(us.battle?.hud);
  });
});
