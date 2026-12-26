import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readRom, type RomInfo } from '../src/index.js';

// The CO each AW1 campaign mission starts with, read from the game's CO screen (aw1co.ts).
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

/** The campaign in map order (run indices 129-162): the CO the screen's cursor starts on, or the CO of the map's version. */
const COS = [
  // It's War! to Air Ace!
  'andy', 'andy', 'andy',
  // Max Strikes! (Andy's map), Max's Folly?, Olaf's Navy, Olaf's Sea Strike!
  'andy', 'max', 'andy', 'andy',
  // Max Strikes! (Max's map), Sniper!, Blizzard Battle!, History Lesson!
  'max', 'andy', 'andy', 'max',
  // Sami's Debut!, Kanbei Arrives!, Mighty Kanbei!, Kanbei's Error?
  'andy', 'andy', 'andy', 'andy',
  // Divide & Conquer!, Sami Marches On!, Sonja's Goal!
  'max', 'sami', 'andy',
  // Captain Drake!, Naval Clash!, Wings of Victory!, Battle Mystery!: Andy's, Max's and Sami's maps
  'andy', 'max', 'sami', 'andy', 'max', 'sami', 'andy', 'max', 'sami', 'andy', 'max', 'sami',
  // Andy Times Two!, Enigma, The Final Battle!, Rivals!
  'andy', 'andy', 'andy', 'andy',
];

for (const rom of ['AdvanceWars1.gba', 'AdvanceWars1-EU.gba']) {
  describe.skipIf(!existsSync(romPath(rom)))(`AW1 campaign COs (${rom})`, () => {
    let info: RomInfo;
    beforeAll(() => {
      info = readRom(new Uint8Array(readFileSync(romPath(rom))));
    });

    it('gives every campaign mission, in both difficulties, the CO the original starts it with', () => {
      const campaign = info.missions.filter((m) => m.group === 'campaign');
      expect(campaign.length).toBeGreaterThan(COS.length);
      for (const m of campaign) expect(m.startCos, `${m.id} ${m.name}`).toEqual([`aw1:${COS[m.index - 129]}`]);
    });

    it('says nothing of the other missions, and leaves the maps as the table has them', () => {
      expect(info.missions.filter((m) => m.group !== 'campaign' && m.startCos !== undefined)).toEqual([]);
      for (const m of info.missions.filter((x) => x.group === 'campaign')) {
        expect([m.map.players[0]?.co, m.coChoice], m.id).toEqual(['aw1:andy', [0]]);
      }
    });

    /** The faces heard in a mission's scenes of one moment by a player who plays `co`. */
    const heard = (index: number, moment: 'start' | 'end', co: string) => {
      const m = info.missions.find((x) => x.id === `aw1:${index}`)!;
      const scenes = (m.map.dialogues ?? []).filter((d) => d.when.type === moment);
      return scenes.flatMap((d) => d.lines).filter((l) => (l.if ?? []).every((c) => c.player === 0 && (c.cos[0] === `aw1:${co}`) !== !!c.not));
    };

    it('tells each CO the briefing the game has for them', () => {
      const faces = (index: number, co: string) => new Set(heard(index, 'start', co).map((l) => l.face));
      // Mighty Kanbei!: each briefing is addressed to its CO, who answers.
      for (const co of ['andy', 'max', 'sami']) {
        const said = faces(142, co);
        expect(['andy', 'max', 'sami'].filter((x) => said.has(`aw1:${x}`)), co).toEqual([co]);
      }
      // Kanbei Arrives!: three briefings, Max's alone with his face. The Final Battle!: Andy's is the one without the others.
      expect(new Set(['andy', 'max', 'sami'].map((co) => JSON.stringify(heard(141, 'start', co)))).size).toBe(3);
      expect(['andy', 'max', 'sami'].filter((co) => faces(141, co).has('aw1:max'))).toEqual(['max']);
      expect(['andy', 'max', 'sami'].filter((co) => faces(159, co).has('aw1:max'))).toEqual(['max']);
      expect(['andy', 'max', 'sami'].filter((co) => faces(159, co).has('aw1:sami'))).toEqual(['sami']);
    });
  });
}
