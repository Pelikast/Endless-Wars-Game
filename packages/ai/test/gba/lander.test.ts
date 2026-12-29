import { describe, expect, it } from 'vitest';
import type { MapCargo, UnitTypeId } from '@awm/engine';
import { STAY } from '../../src/ds/context.js';
import { landerStep } from '../../src/gba/lander.js';
import { soldierStep } from '../../src/gba/foot.js';
import { runMode } from '../../src/gba/modes.js';
import { waitAt } from '../../src/gba/move.js';
import { loadedTransport } from '../../src/gba/transport.js';
import { sideSuits } from '../../src/gba/zones.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { board, idx } from './setup.js';

const place = (type: UnitTypeId, owner: number, x: number, y: number, aiMode?: number, cargo?: MapCargo[]) => ({
  type, owner, x, y, ...(aiMode !== undefined ? { aiMode } : {}), ...(cargo ? { cargo } : {}),
});

/** Two islands with a sea between; the left one is the army's (HQ), the port in the middle makes it a map with a port. */
const islands = ['H0 . . . s ~ ~ ~ s . H1', '. . . . s ~ P0 ~ s . .'];

describe('GBA AI fallback: waiting for a Lander (sub_0805F4F8, modes.md § 6)', () => {
  it('a unit with no goal on a map with a port asks for a Lander and waits beside the shore one reaches soonest (sub_0805A744, sub_0805A854)', () => {
    const b = board(islands, [], { units: [place('tank', 0, 1, 1, 3), place('lander', 0, 6, 0, 0)] });
    // Shoals (4,0) and (4,1) both cost walk + Lander steps 6: the first in row-major order; the tank waits on its land side.
    expect(runMode(b.actor(1, 99))).toEqual({ dest: idx(b, 3, 0), then: { type: 'wait' } });
    expect(b.t.requests.get(1)).toBe(3);
  });

  it('on a map without a port it only takes the end step', () => {
    const b = board(['H0 . . . s ~ ~ ~ s . H1', '. . . . s ~ ~ ~ s . .'], [], { units: [place('tank', 0, 1, 1, 3), place('lander', 0, 6, 0, 0)] });
    expect(runMode(b.actor(1, 99))).toBe(STAY);
    expect(b.t.requests.has(1)).toBe(false);
  });

  it('boards a Lander with a free slot it reaches this turn (sub_0805FB70, request 3)', () => {
    const b = board(islands, [], { units: [place('tank', 0, 1, 1, 3), place('lander', 0, 4, 0, 0)] });
    expect(runMode(b.actor(1, 99))).toEqual({ dest: idx(b, 4, 0), then: { type: 'load' } });
  });

  it('a loaded APC with no property left on a port-only map waits for a Lander too (sub_080598BC)', () => {
    const b = board(islands, [], { units: [place('apc', 0, 1, 1, 0, [{ type: 'infantry' }]), place('lander', 0, 6, 0, 0)] });
    expect(loadedTransport(b.actor(1, 99))).toEqual({ dest: idx(b, 3, 0), then: { type: 'wait' } });
    expect(b.t.requests.get(1)).toBe(3);
  });
});

describe('GBA AI Landers (sub_0805E160, transport.md § 2)', () => {
  it('an empty Lander meets a unit waiting for it: it waits on the shore beside the unit (sub_0805A514, sub_0805ACA8)', () => {
    const b = board(islands, [], { units: [place('tank', 0, 3, 0, 3), place('lander', 0, 7, 0, 0)] });
    b.t.requests.set(1, 3);
    expect(landerStep(b.actor(2, 99))).toEqual({ dest: idx(b, 4, 0), then: { type: 'wait' } });
    expect(b.t.claims.escort.get(1)).toBe(1);
  });

  it('with no one to meet it heads for the army\'s free port its flood reaches soonest (sub_0805E2AC)', () => {
    const b = board(islands, [], { units: [place('lander', 0, 7, 0, 0)] });
    expect(landerStep(b.actor(1, 99))).toEqual({ dest: idx(b, 6, 1), then: { type: 'wait' } });
  });

  it('AW1 ships cannot hold their own port (table 0x083B7BC0 gives it 1, a Lander is 6): the Lander on it moves off, AW2 keeps it (0x0806049C, 0x08059674)', () => {
    // The Lander stands on the army's only port, so it is its own free port with distance 0; the scan finds no tile that
    // ends closer and may be held, so the end step runs: in AW1 it leaves for the best tile (a shoal, 20 − cost), in AW2 it stays.
    const row = ['H0 . . . s ~ ~ ~ s . H1', '. . . . s ~ P0 ~ s . .'];
    const aw1 = board(row, [], { rules: { base: 'aw1' }, units: [place('lander', 0, 6, 1, 0)] });
    const out = landerStep(aw1.actor(1, 99));
    expect(out).toMatchObject({ then: { type: 'wait' } });
    expect(out !== null && out !== STAY && out.dest).not.toBe(idx(aw1, 6, 1));
    const aw2 = board(row, [], { units: [place('lander', 0, 6, 1, 0)] });
    expect(landerStep(aw2.actor(1, 99))).toBe(STAY);
  });

  const twoIslands = ['H0 . s ~ s C- s ~ ~ ~ ~ ~ ~ s H1', '~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~'];

  it('a Lander with Infantry (mode 0: the capture routine, 8) lands it beside the nearest property it may take (sub_0805B1CC, sub_0805B814)', () => {
    const b = board(twoIslands, [], { units: [place('lander', 0, 3, 0, 0, [{ type: 'infantry' }])] });
    // The first zone shoal of this turn's reach, (4,0); the Infantry lands on its only open side, the city.
    expect(landerStep(b.actor(1, 99))).toEqual({ dest: idx(b, 4, 0), then: { type: 'unload', drops: [{ unit: 2, x: 5, y: 0 }] } });
  });

  it('a cargo in mode 1 is landed beside the enemy HQ\'s land: the Lander sails there (sub_0805AD90, sub_0805B778)', () => {
    const b = board(twoIslands, [], { units: [place('lander', 0, 3, 0, 0, [{ type: 'tank', aiMode: 1 }])] });
    const o = landerStep(b.actor(1, 99));
    expect(o).toMatchObject({ then: { type: 'wait' } });
    expect(o !== null && o !== STAY && o.dest % b.s.width).toBeGreaterThan(3);
  });

  it('a second cargo lands on another side when its own routine accepts that land (sub_0805BC7C, sub_0805BF3C)', () => {
    const b = board(['H0 . . s ~ ~ ~ ~ s . C- .', '. . . s ~ ~ ~ ~ s . . .', '. . . s ~ ~ ~ ~ s . . H1'], [], {
      units: [place('lander', 0, 4, 1, 0, [{ type: 'infantry' }, { type: 'infantry' }])],
    });
    // The first zone tile of the reach is (8,0): the first Infantry takes the last open side (down, the shoal), the second the other one.
    expect(landerStep(b.actor(1, 99))).toEqual({
      dest: idx(b, 8, 0),
      then: { type: 'unload', drops: [{ unit: 2, x: 8, y: 1 }, { unit: 3, x: 9, y: 0 }] },
    });
  });

  it('the turn plays the Landers itself: a unit that waited for one this turn is met (the replay finds its request again)', () => {
    const b = board(islands, [], { units: [place('tank', 0, 3, 0, 3), place('lander', 0, 7, 0, 0)] });
    b.s.units[0]!.done = true;
    const a = gbaNextAction(b.s, b.rules, 'aw2');
    expect(a).toMatchObject({ type: 'move', unit: 2, then: { type: 'wait' } });
    expect(a.type === 'move' && a.path[a.path.length - 1]).toEqual([4, 0]);
  });
});

describe('GBA AI Lander zones: the armed-unit counters (sub_08058318; AW1 0x0805F2E0, 0x0805F21C)', () => {
  const shores = ['H0 . s ~ s C- . . . . . . .', '~ ~ ~ ~ s . . . . . . . .'];
  /** A Lander carrying a Tank of the mode, six own units of the type and `others` on the far island. */
  const lands = (game: 'aw1' | 'aw2', mode: number, type: UnitTypeId, others: ReturnType<typeof place>[] = [], fixBugs = false) => {
    const own = Array.from({ length: 6 }, (_, i) => place(type, 0, 7 + i, 1));
    const b = board(shores, [], { rules: { base: game }, units: [place('lander', 0, 3, 0, 0, [{ type: 'tank', aiMode: mode }]), ...own, ...others] });
    if (fixBugs) b.s.fixBugs = true;
    // A Lander whose cargo boarded in play, so that its places are counted (TryBoardReachableTransport 0x08066564).
    delete b.s.units[0]!.aiReserved;
    const out = landerStep(b.actor(1, 99));
    return out !== null && out !== STAY && out.then.type === 'unload';
  };

  it('toward properties (mode 3: fewer armed units than their value + 5), AW1 counts Mechs, AW2 does not', () => {
    expect(lands('aw1', 3, 'mech')).toBe(false);
    expect(lands('aw2', 3, 'mech')).toBe(true);
    expect(lands('aw1', 3, 'tank')).toBe(false);
    expect(lands('aw2', 3, 'tank')).toBe(false);
  });

  it('toward enemies (mode 4: fewer armed units than enemies + 5), AW1 counts Mechs only, AW2 all but soldiers', () => {
    const enemy = [place('infantry', 1, 12, 0)];
    expect(lands('aw1', 4, 'tank', enemy)).toBe(true);
    expect(lands('aw2', 4, 'tank', enemy)).toBe(false);
    expect(lands('aw1', 4, 'mech', enemy)).toBe(false);
    expect(lands('aw2', 4, 'mech', enemy)).toBe(true);
  });

  it('toward enemies with the bugs fixed, AW1 counts as AW2 (0x0805F21C keeps types up to 2, the inverse of its twin)', () => {
    const enemy = [place('infantry', 1, 12, 0)];
    expect(lands('aw1', 4, 'tank', enemy, true)).toBe(false);
    expect(lands('aw1', 4, 'mech', enemy, true)).toBe(true);
    expect(lands('aw1', 3, 'mech', [], true)).toBe(false);
  });
});

describe('GBA AI Lander zones: a unit on board in the counters (AW1 0x0805F21C-0x0805F6D4, AW2 0x08058254-0x08058732)', () => {
  const straits = ['H0 . . ~ ~ ~ ~ . . .'];
  /**
   * Whether a second cargo of the mode may land on the left island, a Lander at sea carrying a soldier of `owner`
   * that boarded at column `boarded` (sideSuits floods from (0,0): the island is columns 0 to 2).
   */
  const suits = (game: 'aw1' | 'aw2', mode: number, owner: number, boarded: number, fixBugs: boolean) => {
    const b = board(straits, [], { rules: { base: game }, units: [place('lander', owner, 4, 0, 0, [{ type: 'infantry' }])] });
    const soldier = b.s.units[1];
    soldier!.x = boarded;
    if (fixBugs) b.s.fixBugs = ['phantomCargo'];
    return sideSuits(b.t, { ...soldier!, aiMode: mode }, idx(b, 0, 0));
  };

  // Mode 2: fewer armed units than soldiers. Mode 4: enemies on that land.
  it.each([
    ['own soldier', 2, 0],
    ['enemy', 4, 1],
  ] as const)('counts a carried %s where it boarded in both games, and where it rides with the bugs fixed', (_, mode, owner) => {
    for (const game of ['aw1', 'aw2'] as const) {
      expect([suits(game, mode, owner, 1, false), suits(game, mode, owner, 8, false)]).toEqual([true, false]);
      expect(suits(game, mode, owner, 1, true)).toBe(false);
    }
  });
});

describe('GBA AI soldier with no goal (sub_0805DFF4 step 6, sub_0805C0AC)', () => {
  it('on a map with an airport asks for a T-Copter and walks to the last empty one while a property is left across the sea', () => {
    const b = board(['A0 . . . . . . ~ ~ C-'], [], { units: [place('infantry', 0, 1, 0, 0), place('tCopter', 0, 6, 0, 0)] });
    expect(soldierStep(b.actor(1, 99))).toEqual({ dest: idx(b, 4, 0), then: { type: 'wait' } });
    expect(b.t.requests.get(1)).toBe(2);
  });
});

describe('GBA AI ships and the Sub (sub_0805A008, sub_0805D648)', () => {
  const sea = ['H0 . s ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ H1'];

  it('a ship in mode 2 escorts the army\'s nearest Lander, not a soldier (sub_0805A008)', () => {
    const b = board(['H0 . s ~ ~ ~ ~ ~ ~ ~ ~ ~ H1', '. . s ~ ~ ~ ~ ~ ~ ~ ~ ~ .'], [], {
      units: [place('cruiser', 0, 9, 0, 2), place('lander', 0, 4, 1, 0), place('infantry', 0, 1, 0, 0)],
    });
    expect(runMode(b.actor(1, 99))).toEqual({ dest: idx(b, 5, 1), then: { type: 'wait' } });
    expect(b.t.claims.escort.get(2)).toBe(1);
  });

  it('a Sub\'s wait becomes a dive with an enemy within 9 tiles; Cruisers do not count in clear weather (AW2)', () => {
    const b = board(sea, [], { units: [place('sub', 0, 4, 0, 0), place('tank', 1, 1, 0, 0), place('cruiser', 1, 12, 0, 0)] });
    expect(waitAt(b.actor(1), idx(b, 4, 0))).toEqual({ dest: idx(b, 4, 0), then: { type: 'dive' } });
    // At (13,0) only the Cruiser is near: a plain wait.
    expect(waitAt(b.actor(1), idx(b, 13, 0))).toEqual({ dest: idx(b, 13, 0), then: { type: 'wait' } });
  });

  it('AW1 counts every enemy within 6 tiles (0x08064488); a dived Sub that waits comes up', () => {
    const b = board(sea, [], { rules: { base: 'aw1' }, units: [place('sub', 0, 8, 0, 0), place('tank', 1, 1, 0, 0)] });
    expect(waitAt(b.actor(1), idx(b, 8, 0))).toBe(STAY);
    expect(waitAt(b.actor(1), idx(b, 7, 0))).toEqual({ dest: idx(b, 7, 0), then: { type: 'dive' } });
    b.s.units[0]!.dived = true;
    expect(waitAt(b.actor(1), idx(b, 8, 0))).toEqual({ dest: idx(b, 8, 0), then: { type: 'surface' } });
  });
});
