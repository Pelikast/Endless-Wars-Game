import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readRom, type RomInfo } from '../src/index.js';

// The COs Dual Strike's CO screen preselects where the player picks (ds.ts, startCos).
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

for (const rom of ['AdvanceWars3.nds', 'AdvanceWars3-EU.nds']) {
  describe.skipIf(!existsSync(romPath(rom)))(`Dual Strike starting COs (${rom})`, () => {
    let info: RomInfo;
    beforeAll(() => {
      info = readRom(new Uint8Array(readFileSync(romPath(rom))));
    });
    const startCos = (id: number) => info.missions.find((m) => m.id === `awds:${id}`)?.startCos;

    it("starts each army the player picks for with a new save's CO of its slot", () => {
      // Neverending War, Tag Battle: Jake alone (the tag partner is left to the player).
      expect(startCos(228)).toEqual(['awds:jake', null]);
      expect(startCos(231)).toEqual(['awds:jake', null]);
      // Frozen Fortress, Crystal Calamity: the allies too. Muck Amok!: theirs are the map's own.
      expect(startCos(235)).toEqual(['awds:jake', 'awds:sasha', null]);
      expect(startCos(242)).toEqual(['awds:jake', 'awds:sasha', 'awds:javier', null]);
      expect(startCos(240)).toEqual(['awds:jake', null, null]);
    });

    it('covers every army to pick a CO for in the campaign and the War Room, and no other map', () => {
      for (const m of info.missions) {
        const picked = m.map.players.map((_, s) => m.group !== 'versus' && m.coChoice.includes(s));
        expect((m.startCos ?? m.map.players.map(() => null)).map(Boolean), m.id).toEqual(picked);
        if (m.group === 'warRoom' && m.coChoice.length) expect(m.startCos?.[0], m.id).toBe('awds:jake');
      }
    });

    it('leaves the maps, whose COs the leaderboards are of, as they were', () => {
      expect(info.missions.find((m) => m.id === 'awds:231')?.map.players[0]?.co).toBe('awds:andy');
    });
  });
}
