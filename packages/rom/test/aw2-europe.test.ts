import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { identifyRom, readRom, ROM_LANGUAGES, type RomInfo, type RomMission } from '../src/index.js';

// The European Advance Wars 2 (AW2P), read in each of its five languages, against the North American
// one. Like the other ROM tests: skipped without the files, and no text of the game is written here.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const EU = romPath('AdvanceWars2-EU.gba');
const US = romPath('AdvanceWars2.gba');

const euBytes = existsSync(EU) ? new Uint8Array(readFileSync(EU)) : null;
const read = (language?: (typeof ROM_LANGUAGES)[number]): RomInfo => readRom(euBytes!, () => {}, language ? { language } : {});
const byLanguage = euBytes ? new Map(ROM_LANGUAGES.map((l) => [l, read(l)])) : new Map<string, RomInfo>();
const lines = (info: RomInfo) => info.missions.flatMap((m) => (m.map.dialogues ?? []).flatMap((d) => d.lines.map((l) => l.text)));
/** A mission without its texts (names, dialogue lines): what must not depend on the language or the region. */
const withoutTexts = (m: RomMission) => JSON.stringify(m, (k, v) => (k === 'name' || k === 'text' ? undefined : v));

describe.skipIf(!euBytes)('Advance Wars 2, European ROM', () => {
  it('is read, in English unless another of its five languages is asked for', () => {
    expect(identifyRom(euBytes!)).toMatchObject({ game: 'aw2', code: 'AW2P', supported: true });
    const plain = read();
    expect(plain.languages).toEqual(['en', 'fr', 'de', 'es', 'it']);
    expect(plain.language).toBe('en');
    for (const [l, info] of byLanguage) expect(info.language).toBe(l);
    expect(plain.missions.map((m) => m.name)).toEqual(byLanguage.get('en')!.missions.map((m) => m.name));
  });

  it('has every mission in every language, the same game whatever the language', () => {
    for (const info of byLanguage.values()) {
      const count = (g: string, hard = false) => info.missions.filter((m) => m.group === g && m.hard === hard).length;
      expect([info.missions.length, count('versus'), count('warRoom'), count('campaign'), count('campaign', true)]).toEqual([205, 107, 30, 34, 34]);
      expect(info.missions.every((m) => m.playable)).toBe(true);
      expect(info.missions.filter((m) => m.rank).length).toBe(98);
      expect(info.missions.reduce((n, m) => n + (m.map.dialogues?.length ?? 0), 0)).toBe(374);
      expect(lines(info).length).toBe(2319);
      expect(info.missions.map(withoutTexts)).toEqual(byLanguage.get('en')!.missions.map(withoutTexts));
    }
  });

  it('reads names and dialogue in the language asked for, with its accents and no control code left', () => {
    const texts = [...byLanguage.values()].map((info) => ({ names: info.missions.map((m) => m.name), lines: lines(info) }));
    for (let a = 0; a < texts.length; a++) {
      for (let b = a + 1; b < texts.length; b++) {
        const differ = <T>(x: T[], y: T[]) => x.filter((v, i) => v !== y[i]).length;
        expect(differ(texts[a]!.names, texts[b]!.names), `${a} ${b}`).toBeGreaterThan(150);
        expect(differ(texts[a]!.lines, texts[b]!.lines), `${a} ${b}`).toBeGreaterThan(2000);
      }
    }
    const all = (l: (typeof ROM_LANGUAGES)[number]) => [...texts[ROM_LANGUAGES.indexOf(l)]!.names, ...texts[ROM_LANGUAGES.indexOf(l)]!.lines].join('\n');
    expect(all('en')).not.toMatch(/[^\x20-\x7e\n\f]/);
    for (const c of ['é', 'è', 'à', 'ç', 'œ', '«']) expect(all('fr')).toContain(c);
    for (const c of ['ä', 'ö', 'ü', 'ß', 'Ä']) expect(all('de')).toContain(c);
    for (const c of ['ñ', '¿', '¡', 'á', 'í', 'ó']) expect(all('es')).toContain(c);
    for (const c of ['è', 'ì', 'ò', 'ù', 'È']) expect(all('it')).toContain(c);
    for (const { names, lines: ls } of texts) {
      expect(names.every((n) => n && !/[\x00-\x1f\x7f-\x9f]/.test(n) && n === n.trim())).toBe(true);
      expect(ls.every((t) => t && !/[\x00-\x09\x0b\x0d-\x1f\x7f-\x9f]/.test(t))).toBe(true);
    }
  });

  it('carries every kit, the art and the CO themes as in the North American ROM', () => {
    const eu = byLanguage.get('fr')!;
    expect(eu.kit?.tiles.length).toBe(512);
    expect(Object.keys(eu.art?.portraits ?? {}).length).toBe(24);
    expect(eu.art?.meteor).toBeTruthy();
    expect(eu.sound?.game === 'aw2' && Object.keys(eu.sound.themes).length).toBe(19);
    expect(eu.ui).toBeTruthy();
    if (!existsSync(US)) return;
    const us = readRom(new Uint8Array(readFileSync(US)));
    expect(eu.art).toEqual(us.art);
    expect(eu.kit).toEqual(us.kit);
    expect(eu.sound?.themes).toEqual(us.sound?.themes);
    expect(eu.sound?.songs).toEqual(us.sound?.songs);
    // The same maps, units, rules, scenes and moments as the North American game; only the texts differ.
    expect(eu.missions.map(withoutTexts)).toEqual(us.missions.map(withoutTexts));
  });
});
