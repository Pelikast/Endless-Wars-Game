import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, unitById, type GameState, type GbaAiMemo, type MapDef, type MapUnitPlacement, type Ruleset } from '../src/index.js';

/** AW1's unit slots (FindFreeUnitSlot 0x080240C0, JoinUnits 0x08026470) and the memory its computer keeps in them. */

const W = 8;

function game(units: MapUnitPlacement[], base: 'aw1' | 'aw2' = 'aw1'): { s: GameState; rules: Ruleset } {
  const tiles: MapDef['tiles'] = Array.from({ length: W * 3 }, () => ({ terrain: 'plain' }));
  tiles[W - 1] = { terrain: 'base', owner: 0 };
  const map: MapDef = {
    formatVersion: 1,
    name: 'slots',
    width: W,
    height: 3,
    tiles,
    units,
    players: [{ army: 'orangeStar', ai: true }, { army: 'blueMoon' }],
    rules: { base },
    startingFunds: 20000,
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 1), rules };
}

type Game = ReturnType<typeof game>;
const infantry = (owner: number, x: number, y: number): MapUnitPlacement => ({ type: 'infantry', owner, x, y });
const three = [infantry(0, 0, 0), infantry(1, 7, 2), infantry(0, 1, 0), infantry(0, 2, 0)];
const slotsOf = (g: Game, owner: number) => g.s.units.filter((u) => u.owner === owner).map((u) => [u.id, u.slot]);
const build = (g: Game) => applyAction(g.s, g.rules, { type: 'build', x: W - 1, y: 0, unitType: 'infantry' });
/** Unit `id` of the army to move dies under the other army's attack. */
function kill(g: Game, id: number): void {
  const u = unitById(g.s, id)!;
  applyAction(g.s, g.rules, { type: 'endTurn' });
  const enemy = unitById(g.s, 2)!;
  u.hp = 1;
  applyAction(g.s, g.rules, { type: 'move', unit: enemy.id, path: [], then: { type: 'attack', x: u.x, y: u.y } });
}

describe('AW1 unit slots', () => {
  it('gives each army its slots in placement order', () => {
    const g = game(three);
    expect(slotsOf(g, 0)).toEqual([[1, 1], [3, 2], [4, 3]]);
    expect(slotsOf(g, 1)).toEqual([[2, 1]]);
  });

  it('gives a new unit the first free slot, in slot order among its army', () => {
    const g = game(three);
    g.s.units = g.s.units.filter((u) => u.id !== 3);
    build(g);
    expect(slotsOf(g, 0)).toEqual([[1, 1], [5, 2], [4, 3]]);
  });

  it('numbers an army saved without slots by its present order', () => {
    const g = game(three);
    for (const u of g.s.units) delete u.slot;
    g.s.units = g.s.units.filter((u) => u.id !== 1);
    build(g);
    expect(slotsOf(g, 0)).toEqual([[3, 1], [4, 2], [5, 3]]);
  });

  it('keeps no slot and appends at the end on the other games', () => {
    const g = game(three, 'aw2');
    g.s.units = g.s.units.filter((u) => u.id !== 3);
    build(g);
    expect(slotsOf(g, 0)).toEqual([[1, undefined], [4, undefined], [5, undefined]]);
  });

  it('a join keeps the moving unit’s slot, request and service state, and frees the standing one’s', () => {
    const g = game([infantry(0, 0, 0), infantry(1, 7, 2), infantry(0, 1, 0), infantry(0, 2, 0)]);
    const [mover, standing] = [unitById(g.s, 1)!, unitById(g.s, 3)!];
    mover.hp = 40;
    standing.hp = 40;
    mover.aiRide = 2;
    standing.aiRide = 1;
    standing.aiService = 'repair';
    applyAction(g.s, g.rules, { type: 'move', unit: 1, path: [[1, 0]], then: { type: 'join' } });
    expect(slotsOf(g, 0)).toEqual([[3, 1], [4, 3]]);
    expect(unitById(g.s, 3)).toMatchObject({ aiRide: 2 });
    expect(unitById(g.s, 3)!.aiService).toBeUndefined();
    expect(g.s.players[0]!.gbaDeadRides).toEqual([{ id: 3, slot: 2, x: 1, y: 0, ride: 1 }]);
  });

  it('a destroyed unit’s request stays in its slot until a new unit takes it', () => {
    const g = game([infantry(0, 6, 1), infantry(1, 6, 2), infantry(0, 1, 0)]);
    unitById(g.s, 1)!.aiRide = 3;
    kill(g, 1);
    expect(g.s.players[0]!.gbaDeadRides).toEqual([{ id: 1, slot: 1, x: 6, y: 1, ride: 3 }]);
    applyAction(g.s, g.rules, { type: 'endTurn' });
    build(g);
    expect(g.s.players[0]!.gbaDeadRides).toEqual([]);
    expect(slotsOf(g, 0)[0]).toEqual([4, 1]);
  });
});

describe('the AW1 computer’s memory (Action.memo)', () => {
  const memo = { at: 3, queue: [3, 4], foot: [5], escort: [3], rides: [[1, 2]] as [number, number][], turnStart: { front: [7], enemyHoldings: 2 } };

  it('adds each decision to the turn’s memory and writes the requests on the units', () => {
    const g = game(three);
    applyAction(g.s, g.rules, { type: 'move', unit: 1, path: [], then: { type: 'wait' }, memo });
    expect(g.s.players[0]!.gbaAiMemory).toEqual({ at: 3, queue: [3, 4], foot: [5], escort: [3], turnStart: { front: [7], enemyHoldings: 2 } });
    expect(unitById(g.s, 1)!.aiRide).toBe(2);
    applyAction(g.s, g.rules, { type: 'move', unit: 3, path: [], then: { type: 'wait' }, memo: { at: 8, foot: [5], clearEscorts: true, escort: [4], rides: [[1, 0]] } });
    expect(g.s.players[0]!.gbaAiMemory).toEqual({ at: 8, foot: [5, 5], escort: [4], turnStart: { front: [7], enemyHoldings: 2 } });
    expect(unitById(g.s, 1)!.aiRide).toBeUndefined();
  });

  it('drops the turn’s memory at the end of the turn, keeping the units’ requests', () => {
    const g = game(three);
    applyAction(g.s, g.rules, { type: 'endTurn', memo });
    expect(g.s.players[0]!.gbaAiMemory).toBeUndefined();
    expect(unitById(g.s, 1)!.aiRide).toBe(2);
  });

  it('ignores it for a person’s army and on the other games', () => {
    for (const g of [game(three), game(three, 'aw2')]) {
      if (g.rules.base === 'aw1') g.s.players[0]!.ai = false;
      applyAction(g.s, g.rules, { type: 'move', unit: 1, path: [], then: { type: 'wait' }, memo });
      expect(g.s.players[0]!.gbaAiMemory).toBeUndefined();
      expect(unitById(g.s, 1)!.aiRide).toBeUndefined();
    }
  });
});

describe('the AW1 computer’s places on transports, service states and purchase attempts', () => {
  /** An APC the map loaded with a soldier, and another soldier to board a second one. */
  const loaded = (base: 'aw1' | 'aw2' = 'aw1') => game([{ type: 'apc', owner: 0, x: 0, y: 0, cargo: [{ type: 'infantry' }] }, infantry(1, 7, 2), { type: 'apc', owner: 0, x: 3, y: 0 }, infantry(0, 4, 0)], base);
  const wait = (g: Game, unit: number, memo: GbaAiMemo) => applyAction(g.s, g.rules, { type: 'move', unit, path: [], then: { type: 'wait' }, memo });

  it('marks what an AW1 map loads: the cargo’s flag byte and no place on the transport', () => {
    const g = loaded();
    expect(unitById(g.s, 1)!.aiReserved).toBe(0);
    expect(unitById(g.s, 2)).toMatchObject({ carriedBy: 1, mapCargo: true });
    const other = loaded('aw2');
    expect(unitById(other.s, 1)!.aiReserved).toBeUndefined();
    expect(unitById(other.s, 2)!.mapCargo).toBeUndefined();
  });

  it('a unit that steps off loses the map’s mark', () => {
    const g = loaded();
    applyAction(g.s, g.rules, { type: 'move', unit: 1, path: [], then: { type: 'unload', drops: [{ unit: 2, x: 0, y: 1 }] } });
    expect(unitById(g.s, 2)!.mapCargo).toBeUndefined();
  });

  it('writes a count of places, and drops it once the order leaves it equal to the cargo', () => {
    const g = loaded();
    wait(g, 4, { at: 1, reserved: [[1, 1], [4, 1]] });
    expect(unitById(g.s, 1)!.aiReserved).toBeUndefined();
    expect(unitById(g.s, 4)!.aiReserved).toBe(1);
    const boarding = game([infantry(0, 1, 0), infantry(1, 7, 2), { type: 'apc', owner: 0, x: 2, y: 0 }]);
    applyAction(boarding.s, boarding.rules, { type: 'move', unit: 1, path: [[2, 0]], then: { type: 'load' }, memo: { at: 1, reserved: [[3, 1]] } });
    expect(unitById(boarding.s, 3)!.aiReserved).toBeUndefined();
  });

  it('clears the service states served, and keeps the purchase attempts left', () => {
    const g = game(three);
    unitById(g.s, 3)!.aiService = 'supply';
    wait(g, 1, { at: 1, served: [3], buysLeft: 2 });
    expect(unitById(g.s, 3)!.aiService).toBeUndefined();
    expect(g.s.players[0]!.gbaAiMemory!.buysLeft).toBe(2);
    wait(g, 3, { at: 2 });
    expect(g.s.players[0]!.gbaAiMemory!.buysLeft).toBe(2);
    wait(g, 4, { at: 3, buysLeft: 0 });
    expect(g.s.players[0]!.gbaAiMemory!.buysLeft).toBe(0);
  });
});
