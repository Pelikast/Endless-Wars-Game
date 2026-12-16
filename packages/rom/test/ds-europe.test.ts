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
const sha = (b: Uint8Array | undefined) => (b ? createHash('sha256').update(b).digest('hex') : 'none');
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
      expect(info(language).missions.flatMap((m) => m.map.dialogues ?? []).length, language).toBe(264);
      expect(lines(info(language)).length, language).toBe(2145);
    }
  });

  it.skipIf(!existsSync(US))("reads the map scripts' events and objectives as the North American build (the Black Arc's strike, the Oozium, the time limits)", () => {
    const us = readRom(new Uint8Array(readFileSync(US)));
    const events = (i: RomInfo) => i.missions.map((m) => [m.id, m.map.events ?? [], m.map.objectives ?? []]);
    expect(events(info('en'))).toEqual(events(us));
    expect(info('en').missions.find((m) => m.id === 'awds:242')!.map.objectives).toContainEqual({ type: 'timeLimit', player: 3, timed: 0, seconds: 3000 });
    // The Black Onyx's set-up and scenes, relinked in the European build.
    const satellite = (i: RomInfo) => i.missions.map((m) => [m.id, m.map.satellite ?? null, (m.map.dialogues ?? []).filter((d) => d.when.type === 'satellite').map((d) => d.when)]);
    expect(satellite(info('en'))).toEqual(satellite(us));
    expect(info('en').missions.find((m) => m.id === 'awds:232')!.map.events?.[0]?.strike).toEqual({ x: 13, y: 5, damage: 100, spares: 'blackHole' });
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

  it('reads every kit in every language', () => {
    const en = info('en');
    expect(en.art?.walk).toBeTruthy();
    // The Grand Bolt's files and tables sit where the American build has them.
    expect(en.art?.grandBolt?.cells.length).toBe(19 * 12);
    expect(Object.keys(en.sound?.themes ?? {}).length).toBe(27);
    const battle = en.battle!;
    expect(battle.textures.length).toBe(192);
    expect(battle.faces?.filter((f) => f).length).toBe(27);
    expect(battle.quotes?.lines.length).toBe(8);
    expect(battle.hud).toBeTruthy();
    expect(battle.powers?.cos.filter((c) => c).length).toBe(27);
    expect(battle.powers?.superLayers).toBeTruthy();
    for (const language of LANGUAGES) {
      const { battle: b, ui } = info(language);
      for (const kit of [b?.capture, b?.explosions, b?.shots, b?.weather, b?.day, b?.labels, b?.powers?.bolt, ui?.backdrop]) expect(kit, language).toBeDefined();
    }
  });

  it('takes the pictures with words from the language’s own files', () => {
    const distinct = (pick: (i: RomInfo) => Uint8Array | undefined) => new Set(LANGUAGES.map((l) => sha(pick(info(l))))).size;
    expect(distinct((i) => i.battle?.labels?.tiles)).toBe(5);
    expect(distinct((i) => i.battle?.day?.sprites)).toBe(5);
    expect(distinct((i) => i.ui?.backdrop?.pixels)).toBe(5);
    // French and Spanish share their capture banner's file.
    expect(distinct((i) => i.battle?.capture?.text)).toBe(4);
    // The banner spells the day's word letter by letter on a line of its own, then the ten digits.
    for (const language of LANGUAGES) {
      const day = info(language).battle!.day!;
      expect(day.sprites.length, language).toBe((day.word! + 10) * 512);
    }
    expect(LANGUAGES.map((l) => info(l).battle!.day!.word)).toEqual([3, 4, 3, 3, 6]);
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

  it.skipIf(!existsSync(US))('reads the same music, battle textures, power effects and map effects as the North American build', () => {
    const us = readRom(new Uint8Array(readFileSync(US)));
    const en = info('en');
    expect(en.sound?.themes).toEqual(us.sound?.themes);
    expect(en.battle?.textures).toEqual(us.battle?.textures);
    expect(en.battle?.powers?.effects).toEqual(us.battle?.powers?.effects);
    expect(en.battle?.hud).toEqual(us.battle?.hud);
    const usBattle = us.battle!;
    for (const language of LANGUAGES) {
      const b = info(language).battle!;
      // No words in these: the same pictures, frames and tables in every language.
      expect(b.explosions, language).toEqual(usBattle.explosions);
      expect(b.shots, language).toEqual(usBattle.shots);
      expect(b.weather, language).toEqual(usBattle.weather);
      expect(b.powers?.bolt, language).toEqual(usBattle.powers?.bolt);
      // Words only in the capture card and banner, the labels' tiles and the day banner's sprites.
      expect({ ...b.capture, text: null }, language).toEqual({ ...usBattle.capture, text: null });
      expect({ ...b.labels, tiles: null }, language).toEqual({ ...usBattle.labels, tiles: null });
      expect({ ...b.day, sprites: null, word: null }, language).toEqual({ ...usBattle.day, sprites: null, word: null });
    }
    // English has the North American pictures; its banner puts the same "DAY" on a line of its own.
    expect(en.battle?.capture).toEqual(usBattle.capture);
    expect(en.battle?.labels).toEqual(usBattle.labels);
    expect(en.battle?.day).toEqual({ ...usBattle.day, word: 3 });
    expect(en.ui).toEqual(us.ui);
  });
});
