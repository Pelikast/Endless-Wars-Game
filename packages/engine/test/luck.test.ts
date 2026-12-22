import { describe, expect, it } from 'vitest';
import {
  applyAction,
  combatantFor,
  createGame,
  forecastDamage,
  GAME_RULES,
  hasLuckLock,
  parseMapFile,
  resolveBattle,
  resolveBattleWith,
  resolveRuleset,
  rollingLuck,
  seedRng,
  type Combatant,
  type GameId,
  type GameState,
  type LuckLock,
  type MapDef,
} from '../src/index.js';

// The luck lock of the original campaigns (luck.ts): AW1 attacker = HP-scaled base + 5 with no draw
// (0x0802329C), the mission script deciding when it engages. AW2 = the base alone, a rule kept only for
// games and maps from before 0.3.6 (the original's flag changes no unit battle).

const side = (over: Partial<Combatant> = {}): Combatant => ({
  hp: 100,
  chart: 55,
  firepowerBonus: 0,
  counterBonus: 0,
  defenseBonus: 0,
  terrainDefense10: 10,
  goodLuck: 10,
  badLuck: 0,
  ...over,
});

/** A 6-tile strip: two infantry facing each other at (1, 0) and (2, 0), a neutral city at (4, 0), a third infantry at (3, 0). */
function strip(base: GameId, luckLock?: LuckLock): { s: GameState; rules: ReturnType<typeof resolveRuleset> } {
  const map: MapDef = {
    formatVersion: 1,
    name: 'luck',
    width: 6,
    height: 1,
    tiles: [...Array.from({ length: 4 }, () => ({ terrain: 'plain' as const })), { terrain: 'city' as const }, { terrain: 'plain' as const }],
    units: [
      { type: 'infantry', owner: 0, x: 1, y: 0 },
      { type: 'infantry', owner: 1, x: 2, y: 0 },
      { type: 'infantry', owner: 0, x: 3, y: 0 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base },
    ...(luckLock ? { luckLock } : {}),
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 5), rules };
}

const endTurn = (s: GameState, rules: ReturnType<typeof resolveRuleset>) => applyAction(s, rules, { type: 'endTurn' });

describe('the lock in combat', () => {
  const locked = (c: Combatant = side()) => ({ ...c, luckLocked: true });

  it('AW1: the attacker deals its HP-scaled base + 5, with no draw', () => {
    // 55 + 5 = 60, 10 % stopped by the plain: 54 lost. The counter has no luck anyway (46 x 55 / 100 = 25, 10 % stopped: 22).
    const rng = seedRng(3);
    const before = [...rng];
    const r = resolveBattle('aw1', locked(), side(), true, rng);
    expect(r).toMatchObject({ defenderHp: 46, attackerHp: 78 });
    expect(rng).toEqual(before);
  });

  it('AW1: no +5 when the hit deals nothing, and the forecast is the same as without the lock', () => {
    expect(resolveBattle('aw1', locked(side({ chart: 0 })), side(), false, seedRng(1)).defenderHpLost).toBe(0);
    expect(forecastDamage('aw1', locked(), side())).toBe(forecastDamage('aw1', side(), side()));
  });

  it('AW1: Sonja’s bad luck and a luck bonus are gone too', () => {
    const sonja = locked(side({ hp: 10, goodLuck: 25, luckPenalty: 15 }));
    const rng = seedRng(7);
    const hits = new Set<number>();
    for (let i = 0; i < 100; i++) hits.add(resolveBattle('aw1', sonja, side(), false, rng).defenderHpLost);
    // 1 shown HP: 55 / 10 = 5, + 5 = 10, 10 % stopped: 9, every time.
    expect([...hits]).toEqual([9]);
  });

  it('AW2: the strike is the bare base, both ways, with no draw and no +5', () => {
    // 55 % of the chart against 110 defense (plain, 10 HP): 49. The counter: 51 HP left, 6 shown: 55 x 6 / 10 = 33, then 90 %: 29.
    const rng = seedRng(3);
    const before = [...rng];
    const r = resolveBattle('aw2', locked(), locked(), true, rng);
    expect(r).toMatchObject({ defenderHp: 51, attackerHp: 71 });
    expect(rng).toEqual(before);
    // A luck range of 25 changes nothing.
    expect(resolveBattle('aw2', locked(side({ goodLuck: 25, badLuck: 10 })), locked(), true, seedRng(9))).toEqual(r);
  });

  it('draws as ever without the lock', () => {
    const rng = seedRng(3);
    resolveBattle('aw1', side(), side(), true, rng);
    expect(rng).not.toEqual(seedRng(3));
  });

  it('AW2’s estimate for the computer still rolls the luck', () => {
    const draws: number[] = [];
    const luck = (range: number) => {
      draws.push(range);
      return 0;
    };
    resolveBattleWith('aw2', rollingLuck(locked()), rollingLuck(locked()), true, luck);
    expect(draws).toEqual([10, 10]);
    draws.length = 0;
    resolveBattleWith('aw1', locked(), side(), true, luck);
    expect(draws).toEqual([]);
  });
});

describe('when the lock engages', () => {
  it('from the first turn: at once', () => {
    const { s } = strip('aw1', { day: 1, player: 0 });
    expect(s.luckLocked).toBe(true);
  });

  it('from day 2 player 1: not before, and for the whole turn after', () => {
    const { s, rules } = strip('aw1', { day: 2, player: 0 });
    expect(s.luckLocked).toBeUndefined();
    expect(combatantFor(s, rules, s.units[0]!, 55, 'infantry').luckLocked).toBeUndefined();
    endTurn(s, rules);
    expect(s.day).toBe(1);
    expect(s.luckLocked).toBeUndefined();
    endTurn(s, rules);
    expect(s.day).toBe(2);
    expect(s.luckLocked).toBe(true);
    expect(combatantFor(s, rules, s.units[0]!, 55, 'infantry').luckLocked).toBe(true);
  });

  it('from the second player’s turn of a day', () => {
    const { s, rules } = strip('aw2', { day: 1, player: 1 });
    expect(s.luckLocked).toBeUndefined();
    endTurn(s, rules);
    expect(s.luckLocked).toBe(true);
  });

  it('when a unit starts capturing the tile, and not on another', () => {
    const { s, rules } = strip('aw1', { capture: [4, 0] });
    const inf = s.units[2]!;
    applyAction(s, rules, { type: 'move', unit: inf.id, path: [[4, 0]], then: { type: 'capture' } });
    expect(s.luckLocked).toBe(true);
    const other = strip('aw1', { capture: [5, 0] });
    applyAction(other.s, other.rules, { type: 'move', unit: other.s.units[2]!.id, path: [[4, 0]], then: { type: 'capture' } });
    expect(other.s.luckLocked).toBeUndefined();
  });

  it('never in Dual Strike', () => {
    const { s } = strip('awds', { day: 1, player: 0 });
    expect(s.luckLocked).toBeUndefined();
  });

  it('is the mission’s rule in the fixed-bugs variant too', () => {
    const { s, rules } = strip('aw1', { day: 1, player: 0 });
    s.fixBugs = true;
    expect(combatantFor(s, rules, s.units[0]!, 55, 'infantry').luckLocked).toBe(true);
  });

  it('is switched off by its own option, even set after the first turn started', () => {
    const { s, rules } = strip('aw1', { day: 1, player: 0 });
    expect(s.luckLocked).toBe(true);
    s.luckLockOff = true;
    expect(combatantFor(s, rules, s.units[0]!, 55, 'infantry').luckLocked).toBeUndefined();
  });

  it('is offered to switch off only for a map with a lock, under rules that obey it', () => {
    const luckLock: LuckLock = { day: 2, player: 0 };
    expect(hasLuckLock({ luckLock }, 'aw1')).toBe(true);
    expect(hasLuckLock({ luckLock }, 'aw2')).toBe(true);
    expect(hasLuckLock({ luckLock }, 'awds')).toBe(false);
    expect(hasLuckLock({}, 'aw1')).toBe(false);
  });
});

describe('in a game', () => {
  const attackFrom = (s: GameState, rules: ReturnType<typeof resolveRuleset>) =>
    applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [], then: { type: 'attack', x: 2, y: 0 } });

  it('a locked AW1 attack leaves the generator alone and hits for the base + 5', () => {
    const { s, rules } = strip('aw1', { day: 1, player: 0 });
    const before = [...s.rng];
    attackFrom(s, rules);
    expect(s.rng).toEqual(before);
    expect(s.units.find((u) => u.owner === 1)!.hp).toBe(46);
  });

  it('with the bugs fixed, a locked attack still draws nothing', () => {
    const { s, rules } = strip('aw1', { day: 1, player: 0 });
    s.fixBugs = true;
    const before = [...s.rng];
    attackFrom(s, rules);
    expect(s.rng).toEqual(before);
    expect(s.units.find((u) => u.owner === 1)!.hp).toBe(46);
  });

  it('with the lock switched off, the attack draws', () => {
    const { s, rules } = strip('aw1', { day: 1, player: 0 });
    s.luckLockOff = true;
    const before = [...s.rng];
    attackFrom(s, rules);
    expect(s.rng).not.toEqual(before);
  });

  it('a state without the field plays as before: the attack draws', () => {
    const { s, rules } = strip('aw1');
    const before = [...s.rng];
    attackFrom(s, rules);
    expect(s.rng).not.toEqual(before);
  });

  it('a locked AW2 attack hits for the base', () => {
    const { s, rules } = strip('aw2', { day: 1, player: 0 });
    attackFrom(s, rules);
    expect(s.units.find((u) => u.owner === 1)!.hp).toBe(51);
  });
});

describe('map file', () => {
  const file = (luckLock: unknown) =>
    JSON.stringify({
      formatVersion: 1,
      name: 't',
      width: 8,
      height: 8,
      tiles: Array.from({ length: 64 }, (_, i) => ({ terrain: i === 0 || i === 63 ? 'hq' : 'plain', ...(i === 0 ? { owner: 0 } : i === 63 ? { owner: 1 } : {}) })),
      units: [],
      players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
      rules: { base: 'aw1' },
      luckLock,
    });

  it('keeps a well-formed rule field by field and drops a bad one', () => {
    expect(parseMapFile(file({ day: 2, player: 1, junk: 1 })).luckLock).toEqual({ day: 2, player: 1 });
    expect(parseMapFile(file({ capture: [3, 4] })).luckLock).toEqual({ capture: [3, 4] });
    for (const bad of [{ day: 0, player: 0 }, { day: 1, player: 2 }, { capture: [8, 0] }, { capture: [1] }, 'x', null]) {
      expect(parseMapFile(file(bad)).luckLock).toBeUndefined();
    }
  });
});
