import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { identifyRom, readRom, type RomInfo, type RomLanguage, type RomMission } from '../src/index.js';

// The European Advance Wars (AWRP), read in each of its four languages, against the North American one.
// Like the other ROM tests: skipped without the files, and no text of the game is written here.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const EU = romPath('AdvanceWars1-EU.gba');
const US = romPath('AdvanceWars1.gba');
const LANGUAGES = ['en', 'fr', 'de', 'es'] as const;

/** Every line of the dialogue scenes and of Field Training's guidance (aw1guide.ts). */
const lines = (info: RomInfo) =>
  info.missions.flatMap((m) => [
    ...(m.map.dialogues ?? []).flatMap((d) => d.lines.map((l) => l.text)),
    ...(m.map.guide?.nodes ?? []).flatMap((n) => (n.type === 'say' ? n.lines.map((l) => l.text) : [])),
  ]);
/** A mission without its texts (names, dialogue lines): what must not depend on the language or the region. */
const withoutTexts = (m: RomMission) => JSON.stringify(m, (k, v) => (k === 'name' || k === 'text' ? undefined : v));

describe.skipIf(!existsSync(EU))('Advance Wars, European ROM', () => {
  let eu: Uint8Array;
  const byLanguage = new Map<RomLanguage, RomInfo>();
  beforeAll(() => {
    eu = new Uint8Array(readFileSync(EU));
    for (const language of LANGUAGES) byLanguage.set(language, readRom(eu, () => {}, { language }));
  }, 120_000);
  const read = (language: RomLanguage) => byLanguage.get(language)!;

  it('is read, in English unless another of its four languages is asked for (it has no Italian)', () => {
    expect(identifyRom(eu)).toMatchObject({ game: 'aw1', code: 'AWRP', supported: true });
    const plain = readRom(eu);
    expect(plain.languages).toEqual(LANGUAGES);
    expect(plain.language).toBe('en');
    expect(readRom(eu, () => {}, { language: 'it' }).language).toBe('en');
    for (const l of LANGUAGES) expect(read(l).language).toBe(l);
    expect(plain.missions.map((m) => m.name)).toEqual(read('en').missions.map((m) => m.name));
  });

  it('has every mission in every language, the same game whatever the language', () => {
    for (const info of byLanguage.values()) {
      const count = (g: string, hard = false) => info.missions.filter((m) => m.group === g && m.hard === hard).length;
      expect([info.missions.length, count('versus'), count('warRoom'), count('training'), count('campaign'), count('campaign', true)]).toEqual([197, 95, 20, 14, 34, 34]);
      expect(info.missions.every((m) => m.playable)).toBe(true);
      expect(info.missions.filter((m) => m.rank).length).toBe(102);
      expect(info.missions.filter((m) => m.map.players.some((p) => p.gbaAiProfile)).length).toBe(197);
      // Field Training's start scenes are its guidance now (14 fewer scenes); the campaign scenes after a turn
      // wait (op 0x35) are their own turn scenes; every end script gives a victory scene and a defeat scene.
      // The lines include those said to one CO only (the branches on the player's CO).
      expect(info.missions.reduce((n, m) => n + (m.map.dialogues?.length ?? 0), 0)).toBe(294);
      expect(info.missions.filter((m) => m.map.guide).length).toBe(14);
      expect(lines(info).length).toBe(1671);
      expect(info.missions.map(withoutTexts)).toEqual(read('en').missions.map(withoutTexts));
    }
  });

  it('reads names and dialogue in the language asked for, with its accents and no control code left', () => {
    const texts = LANGUAGES.map((l) => ({ names: read(l).missions.map((m) => m.name), lines: lines(read(l)) }));
    for (let a = 0; a < texts.length; a++) {
      for (let b = a + 1; b < texts.length; b++) {
        const differ = <T>(x: T[], y: T[]) => x.filter((v, i) => v !== y[i]).length;
        expect(differ(texts[a]!.names, texts[b]!.names), `${a} ${b}`).toBeGreaterThan(100);
        expect(differ(texts[a]!.lines, texts[b]!.lines), `${a} ${b}`).toBeGreaterThan(600);
      }
    }
    const all = (l: RomLanguage) => {
      const t = texts[LANGUAGES.indexOf(l as (typeof LANGUAGES)[number])]!;
      return [...t.names, ...t.lines].join('\n');
    };
    // AW1's European font is Latin-1 in every language: no Windows-1252 letter (0x80-0x9F) occurs.
    expect(all('en')).not.toMatch(/[^\x20-\x7e\n\f]/);
    for (const c of ['é', 'è', 'à', 'ç', 'ê', 'û']) expect(all('fr')).toContain(c);
    for (const c of ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ü']) expect(all('de')).toContain(c);
    for (const c of ['ñ', '¿', '¡', 'á', 'í', 'ó', 'ú']) expect(all('es')).toContain(c);
    for (const { names, lines: ls } of texts) {
      expect(names.every((n) => n && !/[\x00-\x1f\x7f-\x9f]/.test(n) && n === n.trim())).toBe(true);
      expect(ls.every((t) => t && !/[\x00-\x09\x0b\x0d-\x1f\x7f-\x9f]/.test(t))).toBe(true);
    }
  });

  it('carries every kit, the CO themes and the portraits as in the North American ROM', () => {
    const fr = read('fr');
    expect(fr.kit?.tiles.length).toBe(512);
    expect(Object.keys(fr.art?.portraits ?? {}).length).toBe(11);
    expect(fr.art?.meteor).toBeTruthy();
    expect(fr.sound?.game === 'aw1' && Object.keys(fr.sound.themes).length).toBe(12);
    expect(fr.ui).toBeTruthy();
    if (!existsSync(US)) return;
    const us = readRom(new Uint8Array(readFileSync(US)));
    expect(fr.kit).toEqual(us.kit);
    expect(fr.art?.portraits).toEqual(us.art?.portraits);
    expect(fr.art?.bgTiles).toEqual(us.art?.bgTiles);
    expect(fr.art?.units).toEqual(us.art?.units);
    expect(fr.sound?.themes).toEqual(us.sound?.themes);
    expect(fr.sound?.songs).toEqual(us.sound?.songs);
    // The same maps, units, rules, scenes and moments as the North American game, but one versus map:
    // run index 53 (28 × 30, not ranked) has 36 other terrain tiles in the European build. And the
    // victory scene of entry 159 (both difficulties): one line in North America, eight in Europe.
    const differ = fr.missions.filter((m, i) => withoutTexts(m) !== withoutTexts(us.missions[i]!));
    expect(differ.map((m) => m.id)).toEqual(['aw1:53', 'aw1:158', 'aw1:158:hard']);
    const [m, u] = [differ[0]!, us.missions.find((x) => x.id === 'aw1:53')!];
    expect([m.group, !!m.rank]).toEqual(['versus', false]);
    expect(m.map.tiles.filter((t, i) => JSON.stringify(t) !== JSON.stringify(u.map.tiles[i])).length).toBe(36);
    expect(withoutTexts({ ...m, map: { ...m.map, tiles: u.map.tiles } })).toEqual(withoutTexts(u));
  }, 60_000);
});
