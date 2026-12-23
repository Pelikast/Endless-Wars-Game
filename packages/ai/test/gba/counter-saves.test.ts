import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GbaAiProfile, MapDef, UnitTypeId } from '@awm/engine';
import { GbaRom } from '../../../rom/src/bytes.js';
import { addProfiles, findProfileTables } from '../../../rom/src/gbaai.js';
import { readRom } from '../../../rom/src/index.js';
import { counterPurchase } from '../../src/gba/build-counter.js';
import { gbaPurchase } from '../../src/gba/build.js';
import { newTurn } from '../../src/gba/context.js';
import { freeFactories } from '../../src/gba/factory.js';
import { board } from './setup.js';

/**
 * Lot E5: the researcher's two AW1 savestates (`AW1_Max_strikes-10_Lands-End_counter-build.sgm` and
 * `-09_test-map_counter-build.sgm`), where the computer's purchase depends on which unit the player
 * attacked first. The cause is the threat table of the counter purchase (AW1 0x080696DC, docs/research/gba-ai/build.md
 * § 2.2): it is 16-bit and signed, so hurting one of the computer's own units moves a sum across the
 * wrap and flips an enemy type from "positive threat, buy a counter" to "none, buy by composition".
 * The unit tables below are the emulator's at the first call of 0x08067188 (docs/research/emulator.md § 5b);
 * only types and HP matter to the purchase, so the units stand on a plain grid.
 */
const ROM = fileURLToPath(new URL('../../../../roms/AdvanceWars1.gba', import.meta.url));

/** `[slot, type, HP]` in the game's slot order. */
type Roster = [number, UnitTypeId, number][];
/** HP by slot that differ from the scene's no-attack table; 0 = the unit is gone. */
type Hp = Record<number, number>;

interface Scene {
  player: Roster;
  ai: Roster;
  funds: number;
}

const LANDS_END: Scene = {
  funds: 18000,
  player: [[1, 'infantry', 100], [2, 'apc', 14], [3, 'infantry', 100], [4, 'infantry', 78], [5, 'infantry', 18], [6, 'infantry', 100], [7, 'tank', 88], [8, 'tank', 98], [9, 'infantry', 100], [10, 'infantry', 80], [11, 'infantry', 37], [12, 'mdTank', 91], [13, 'recon', 100], [14, 'infantry', 100], [15, 'mech', 100]],
  ai: [[1, 'infantry', 100], [2, 'infantry', 100], [3, 'infantry', 100], [4, 'infantry', 100], [5, 'infantry', 100], [6, 'tCopter', 63], [7, 'apc', 100], [8, 'bCopter', 28], [9, 'mdTank', 4], [10, 'tank', 32], [13, 'artillery', 100], [14, 'artillery', 100], [15, 'bomber', 100]],
};

/** Third state, "two Artilleries in a row": the computer's CO Power is off and the player is Andy. */
const TWO_ARTILLERIES: Scene = {
  funds: 18000,
  player: [[3, 'infantry', 100], [4, 'recon', 100], [5, 'recon', 100], [6, 'apc', 33], [7, 'recon', 100], [8, 'apc', 31], [9, 'infantry', 100], [10, 'antiAir', 100], [11, 'infantry', 100], [12, 'infantry', 100]],
  ai: [[1, 'infantry', 100], [2, 'infantry', 100], [3, 'infantry', 100], [4, 'infantry', 100], [5, 'infantry', 100], [6, 'tCopter', 100], [7, 'apc', 100], [8, 'bCopter', 100], [9, 'mdTank', 100], [10, 'tank', 100], [11, 'antiAir', 100], [12, 'rockets', 100]],
};

const TEST_MAP: Scene = {
  funds: 19000,
  player: [[1, 'infantry', 9], [2, 'tCopter', 100], [3, 'infantry', 100], [4, 'bCopter', 100], [5, 'infantry', 100], [6, 'bCopter', 100], [7, 'infantry', 100], [8, 'bCopter', 100], [9, 'infantry', 100], [10, 'mdTank', 100]],
  ai: [[1, 'mdTank', 100], [2, 'infantry', 100], [3, 'infantry', 100], [4, 'infantry', 100], [5, 'infantry', 100], [6, 'apc', 100], [7, 'recon', 100], [8, 'tank', 100], [9, 'infantry', 100], [10, 'artillery', 100], [11, 'antiAir', 100], [12, 'missiles', 100], [13, 'rockets', 100]],
};

/** A plain 16 × 9 map: the computer's bases (and two airports) on the last row, the player's units on the first rows, the computer's below. */
const grid = (airports: boolean) => [
  ...Array.from({ length: 8 }, () => Array.from({ length: 16 }, () => '.').join(' ')),
  ['H0', ...Array.from({ length: 8 }, () => '.'), ...Array.from({ length: 5 }, () => 'b1'), ...(airports ? ['A1', 'A1'] : ['.', '.'])].join(' '),
];

/** The computer's purchase on a scene with the given HP changes: the type bought, and what the counter step alone says. */
function buy(scene: Scene, airports: boolean, profile: GbaAiProfile, change: { player?: Hp; ai?: Hp; co: [string, string]; power: boolean }): { bought: UnitTypeId | undefined; counter: UnitTypeId | null } {
  const place = (roster: Roster, owner: number, y: number, hp: Hp = {}): [UnitTypeId, number, number, number][] =>
    roster.filter(([slot]) => hp[slot] !== 0).map(([, type], i) => [type, owner, i % 16, y + Math.floor(i / 16)]);
  const alive = (roster: Roster, hp: Hp = {}) => roster.filter(([slot]) => hp[slot] !== 0).map(([slot, , own]) => hp[slot] ?? own);
  const units = [...place(scene.player, 0, 0, change.player), ...place(scene.ai, 1, 3, change.ai)];
  const hps = [...alive(scene.player, change.player), ...alive(scene.ai, change.ai)];
  const b = board(grid(airports), units, {
    rules: { base: 'aw1' },
    players: [{ army: 'orangeStar', co: `aw1:${change.co[0]}` }, { army: 'blueMoon', co: `aw1:${change.co[1]}`, ai: true, gbaAiProfile: profile }],
  });
  b.s.units.forEach((u, i) => (u.hp = hps[i]!));
  const ai = b.s.players[1]!;
  ai.funds = scene.funds;
  // Land's End: the computer's CO Power is already on when it buys (army record +0x1E = 1 in the state).
  if (change.power) ai.powerState = 'power';
  b.s.current = 1;
  const t = newTurn(b.s, b.rules, 'aw1');
  const counter = counterPurchase({ t, funds: scene.funds, own: b.s.units.filter((u) => u.owner === 1), factories: freeFactories(t) });
  const action = gbaPurchase(t);
  return { bought: action?.type === 'build' ? action.unitType : undefined, counter };
}

describe.skipIf(!existsSync(ROM))('AW1 counter purchase on the researcher savestates (lot E5, 0x08067188)', () => {
  // Read in hooks: the body of a skipped describe still runs, and must not open the missing ROM.
  let bytes: Uint8Array<ArrayBuffer>;
  beforeAll(() => {
    bytes = new Uint8Array(readFileSync(ROM));
  });

  describe("Land's End (Olaf, CO Power on, 18000 funds, the mission's profile)", () => {
    let profile: GbaAiProfile;
    beforeAll(() => {
      profile = readRom(bytes).missions.find((m) => m.id === 'aw1:100')!.map.players[1]!.gbaAiProfile!;
    });
    const run = (change: { player?: Hp; ai?: Hp }) => buy(LANDS_END, true, profile, { ...change, co: ['kanbei', 'olaf'], power: true });

    it('buys an Anti-Air against Infantry when nothing was attacked', () => {
      expect(run({})).toEqual({ bought: 'antiAir', counter: 'antiAir' });
    });

    it('attacking the Artillery (100 → 22 HP) leaves no positive threat: the composition buys Rockets', () => {
      expect(run({ player: { 5: 38, 11: 14 }, ai: { 8: 29, 13: 22 } })).toEqual({ bought: 'rockets', counter: null });
    });

    it('attacking the Infantry (100 → 23 HP) still buys the Anti-Air', () => {
      expect(run({ player: { 4: 80, 5: 38, 11: 20 }, ai: { 5: 23, 10: 31 } })).toEqual({ bought: 'antiAir', counter: 'antiAir' });
    });

    // build.md § 2.2: each Artillery bought shifts the 16-bit sums, and a smaller purse skips candidates instead of giving up.
    it('buys two Artilleries in a row, the second by the counter step because it is poorer, then nothing', () => {
      const run = (funds: number, bought: number) => {
        const extra: Roster = Array.from({ length: bought }, (_, i) => [13 + i, 'artillery', 100]);
        return buy({ ...TWO_ARTILLERIES, funds, ai: [...TWO_ARTILLERIES.ai, ...extra] }, true, profile, { co: ['andy', 'olaf'], power: false });
      };
      expect(run(18000, 0)).toEqual({ bought: 'artillery', counter: null });
      expect(run(12000, 1)).toEqual({ bought: 'artillery', counter: 'artillery' });
      expect(run(6000, 2).bought).toBeUndefined();
    });
  });

  describe('the test map (Andy against Andy, no airport or port: the versus profile of facility mix 0)', () => {
    // addProfiles picks the record by the map's facility mix and each army's CO, as the original does for a map past the missions.
    const map: Pick<MapDef, 'tiles' | 'players'> = {
      tiles: [{ terrain: 'plain' }],
      players: [{ army: 'orangeStar', co: 'aw1:andy' }, { army: 'blueMoon', co: 'aw1:andy' }],
    };
    let profile: GbaAiProfile;
    beforeAll(() => {
      const rom = new GbaRom(bytes);
      addProfiles(rom, findProfileTables(rom, 'aw1')!, null, map);
      profile = map.players[1]!.gbaAiProfile!;
    });
    const run = (change: { player?: Hp; ai?: Hp }) => buy(TEST_MAP, false, profile, { ...change, co: ['andy', 'andy'], power: false });

    it('buys an Anti-Air when nothing was attacked', () => {
      expect(run({})).toEqual({ bought: 'antiAir', counter: 'antiAir' });
    });

    it('attacking the Artillery (100 → 4 HP): Rockets', () => {
      expect(run({ player: { 1: 14 }, ai: { 10: 4 } })).toEqual({ bought: 'rockets', counter: null });
    });

    it('attacking the Anti-Air without destroying it (100 → 2 HP): Rockets', () => {
      expect(run({ player: { 1: 8 }, ai: { 11: 2 } })).toEqual({ bought: 'rockets', counter: null });
    });

    it('destroying the Anti-Air: the composition replaces it by another one', () => {
      expect(run({ player: { 10: 41 }, ai: { 8: 70, 11: 0 } })).toEqual({ bought: 'antiAir', counter: null });
    });
  });
});
