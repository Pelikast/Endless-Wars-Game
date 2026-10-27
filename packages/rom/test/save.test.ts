import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset, type GameId } from '@awm/engine';
import { buildDesignRecord, buildSave, readRom, readSave, RomError, saveGame, type SaveKit } from '../src/index.js';

// Synthetic saves only (no real .sav in the repo). The kit maps tile id k to terrain byte k:
// low 5 bits terrain code, top 3 bits owner slot.
const kit = (game: GameId): SaveKit => ({ game, tiles: Uint8Array.from({ length: 0x400 }, (_, k) => k & 0xff) });
const PLAIN = 1;
const CITY = 6;
const HQ = 8;
const owned = (code: number, slot: number) => code | (slot << 5);

function sample(game: GameId) {
  // 4x3: HQ of slot 1 and slot 3 (slot 2 unused), a neutral city, a city of slot 3.
  const ids = [owned(HQ, 1), PLAIN, PLAIN, CITY, PLAIN, PLAIN, PLAIN, PLAIN, PLAIN, PLAIN, owned(CITY, 3), owned(HQ, 3)];
  return buildDesignRecord(game, {
    width: 4,
    height: 3,
    tileIds: ids,
    name: 'My Map',
    armies: [0, 2, 0, 5, 0],
    units: [
      { x: 1, y: 0, type: 1, slot: 1 },
      { x: 2, y: 2, type: 5, slot: 3 },
    ],
  });
}

describe('readSave', () => {
  for (const game of ['aw1', 'aw2', 'awds'] as GameId[]) {
    it(`reads ${game} design maps`, () => {
      const save = buildSave(game, [{ n: 1, data: sample(game) }]);
      expect(saveGame(save)).toBe(game);
      const { missions } = readSave(save, [kit(game)]);
      expect(missions).toHaveLength(1);
      const m = missions[0]!;
      expect(m.id).toBe(`${game}:design:1`);
      expect(m.group).toBe('design');
      expect(m.name).toBe('My Map');
      expect(m.playable).toBe(true);
      const map = m.map;
      expect([map.width, map.height]).toEqual([4, 3]);
      // Slots 1 and 3 become players 0 and 1, with the record's armies.
      expect(map.players.map((p) => p.army)).toEqual(['blueMoon', 'blackHole']);
      expect(map.tiles[0]).toEqual({ terrain: 'hq', owner: 0 });
      expect(map.tiles[3]).toEqual({ terrain: 'city', owner: null });
      expect(map.tiles[11]).toEqual({ terrain: 'hq', owner: 1 });
      expect(map.units).toEqual([
        { type: 'infantry', owner: 0, x: 1, y: 0 },
        { type: 'tank', owner: 1, x: 2, y: 2 },
      ]);
      const s = createGame(map, resolveRuleset(map.rules, GAME_RULES), 1);
      expect(s.players.length).toBe(2);
    });
  }

  it('follows the slot list of the newest record 0 and checks every slot', () => {
    const save = buildSave('aw2', [
      { n: 0, data: sample('aw2') },
      { n: 2, data: sample('aw2') },
    ]);
    // A slot with a broken checksum is skipped.
    save[2 * 0x1000 + 0x100]! ^= 1;
    expect(readSave(save, [kit('aw2')]).missions.map((m) => m.index)).toEqual([0]);
  });

  it('refuses other files and asks for the ROM first', () => {
    expect(() => readSave(new Uint8Array(0x10000), [])).toThrow(RomError);
    const save = buildSave('awds', [{ n: 0, data: sample('awds') }]);
    try {
      readSave(save, [kit('aw2')]);
      expect.unreachable();
    } catch (e) {
      expect((e as RomError).code).toBe('needRom');
    }
  });
});

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
describe('save kits from the ROMs', () => {
  for (const [file, game] of [
    ['AdvanceWars1.gba', 'aw1'],
    ['AdvanceWars2.gba', 'aw2'],
    ['AdvanceWars3.nds', 'awds'],
  ] as const) {
    it.skipIf(!existsSync(romPath(file)))(`${game}: the ROM gives the tile table`, () => {
      const info = readRom(new Uint8Array(readFileSync(romPath(file))));
      expect(info.kit?.game).toBe(game);
      const tiles = info.kit!.tiles;
      // Tile ids of an HQ for slots 1 and 2, as the game would save them.
      const hq = (slot: number) => tiles.findIndex((b) => b === owned(HQ, slot));
      const plain = tiles.findIndex((b) => b === PLAIN);
      expect(Math.min(hq(1), hq(2), plain)).toBeGreaterThanOrEqual(0);
      const data = buildDesignRecord(game, { width: 3, height: 1, tileIds: [hq(1), plain, hq(2)], name: 'Duel' });
      const m = readSave(buildSave(game, [{ n: 0, data }]), [info.kit!]).missions[0]!;
      expect(m.map.tiles.map((t) => t.terrain)).toEqual(['hq', 'plain', 'hq']);
      expect(m.map.players).toHaveLength(2);
    });
  }
});
