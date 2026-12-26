import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  GAME_RULES,
  mapIssues,
  parseMapFile,
  resolveRuleset,
  unitAt,
  type GameState,
  type MapDef,
  type MapUnitPlacement,
  type Ruleset,
} from '../src/index.js';

/** AW1's mission end conditions: guarded units (essential ones and groups), and maps without rout. */

const W = 9;
const H = 9;

function mapOf(units: MapUnitPlacement[], extra: Partial<MapDef> = {}, base: 'aw1' | 'aw2' = 'aw1'): MapDef {
  const tiles: MapDef['tiles'] = Array.from({ length: W * H }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[W * H - 1] = { terrain: 'hq', owner: 1 };
  return {
    formatVersion: 1,
    name: 'guards',
    width: W,
    height: H,
    tiles,
    units,
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base },
    ...extra,
  };
}

function game(map: MapDef): { s: GameState; rules: Ruleset } {
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 3), rules };
}

type Game = ReturnType<typeof game>;

/** The unit on (x, y) of player 0 attacks (tx, ty), whose unit is left on 1 HP first: it dies. */
function kill(g: Game, x: number, y: number, tx: number, ty: number) {
  const a = unitAt(g.s, x, y)!;
  unitAt(g.s, tx, ty)!.hp = 1;
  a.done = false;
  return applyAction(g.s, g.rules, { type: 'move', unit: a.id, path: [], then: { type: 'attack', x: tx, y: ty } });
}

/** The unit on (x, y) steps onto (tx, ty) and joins the unit there. */
function join(g: Game, x: number, y: number, tx: number, ty: number) {
  const a = unitAt(g.s, x, y)!;
  return applyAction(g.s, g.rules, { type: 'move', unit: a.id, path: [[tx, ty]], then: { type: 'join' } });
}

const tank = (owner: number, x: number, y: number): MapUnitPlacement => ({ type: 'mdTank', owner, x, y });
const soldier = (owner: number, x: number, y: number, hp?: number): MapUnitPlacement => ({ type: 'infantry', owner, x, y, ...(hp ? { hp } : {}) });

/** Player 0's tanks against three soldiers of player 1; the first two are its group. */
const grouped = (extra: Partial<MapDef> = {}) =>
  mapOf([tank(0, 2, 2), tank(0, 4, 2), tank(0, 6, 2), soldier(1, 2, 3), soldier(1, 4, 3), soldier(1, 6, 3)], {
    objectives: [{ type: 'protectGroup', player: 1, units: [3, 4] }],
    ...extra,
  });

describe('protectGroup', () => {
  it('loses only when its last unit is destroyed, whatever other units are left', () => {
    const g = game(grouped());
    kill(g, 2, 2, 2, 3);
    expect(g.s.winnerTeam).toBeNull();
    const events = kill(g, 4, 2, 4, 3);
    expect(events).toContainEqual({ type: 'objective', index: 0, player: 1, met: false });
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
    expect(g.s.players[1]!.defeated).toBe(true);
  });

  it('never counts a unit that is not of the group', () => {
    const g = game(grouped());
    kill(g, 6, 2, 6, 3);
    kill(g, 2, 2, 2, 3);
    expect(g.s.winnerTeam).toBeNull();
  });

  it('sees a unit lost to fuel as its turn starts', () => {
    const map = mapOf([soldier(0, 1, 1), { type: 'tCopter', owner: 1, x: 5, y: 5 }, soldier(1, 7, 7)], { objectives: [{ type: 'protectGroup', player: 1, units: [1] }] });
    const g = game(map);
    g.s.units[1]!.fuel = 1;
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.winnerTeam).toBeNull();
    applyAction(g.s, g.rules, { type: 'endTurn' });
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });

  it('sees a unit lost to a counter-attack at once', () => {
    const g = game(mapOf([soldier(0, 2, 2), tank(1, 2, 3), soldier(1, 7, 7), soldier(0, 1, 1)], { objectives: [{ type: 'protectGroup', player: 0, units: [0] }] }));
    g.s.units[0]!.hp = 1;
    applyAction(g.s, g.rules, { type: 'move', unit: g.s.units[0]!.id, path: [], then: { type: 'attack', x: 2, y: 3 } });
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });

  it('counts a guarded unit sunk with its transport', () => {
    const tiles = mapOf([]).tiles;
    for (let x = 0; x < W; x++) tiles[4 * W + x] = { terrain: 'sea' };
    for (const type of ['protectGroup', 'protectUnit'] as const) {
      const g = game(
        mapOf([{ type: 'battleship', owner: 0, x: 0, y: 4 }, { type: 'lander', owner: 1, x: 3, y: 4, cargo: [{ type: 'infantry' }] }, soldier(1, 7, 7)], {
          tiles,
          objectives: [type === 'protectGroup' ? { type, player: 1, units: [1] } : { type, player: 1, unit: 1 }],
        }),
      );
      // The objective names the map's transports: the cargo is its own unit, sunk with it.
      const cargo = g.s.units.find((u) => u.carriedBy !== null)!;
      if (type === 'protectGroup') g.s.objectiveGroups = [[cargo.id]];
      else g.s.objectiveUnits = [cargo.id];
      kill(g, 0, 4, 3, 4);
      expect(g.s.winnerTeam, type).toBe(g.s.players[0]!.team);
    }
  });

  it('leaves a map without a group as it was', () => {
    expect(game(mapOf([soldier(0, 1, 1), soldier(1, 7, 7)])).s).not.toHaveProperty('objectiveGroups');
  });
});

describe('noRout', () => {
  const duel = (extra: Partial<MapDef>) => game(mapOf([tank(0, 2, 2), soldier(1, 2, 3)], extra));

  it('lets neither side lose by having no unit left', () => {
    const g = duel({ noRout: true });
    kill(g, 2, 2, 2, 3);
    expect(g.s.winnerTeam).toBeNull();
    const other = game(mapOf([soldier(0, 2, 2), tank(1, 2, 3)], { noRout: true }));
    other.s.units[0]!.hp = 1;
    applyAction(other.s, other.rules, { type: 'move', unit: other.s.units[0]!.id, path: [], then: { type: 'attack', x: 2, y: 3 } });
    expect(other.s.units).toHaveLength(1);
    expect(other.s.winnerTeam).toBeNull();
  });

  it('is the only difference from a map with rout', () => {
    const g = duel({});
    expect(g.s).not.toHaveProperty('noRout');
    kill(g, 2, 2, 2, 3);
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });
});

/** Two damaged soldiers of player 0 side by side (2,2) and (3,2), a third one apart (3,4), an enemy tank. */
const pair = (objectives: MapDef['objectives'], base: 'aw1' | 'aw2' = 'aw1') =>
  game(mapOf([soldier(0, 2, 2, 50), soldier(0, 3, 2, 40), soldier(0, 3, 4), tank(1, 3, 3)], { objectives }, base));

const guardOne = (unit: number): MapDef['objectives'] => [{ type: 'protectUnit', player: 0, unit }];
const guardGroup = (units: number[]): MapDef['objectives'] => [{ type: 'protectGroup', player: 0, units }];

/** The enemy tank destroys the unit on (x, y). */
function enemyKills(g: Game, x: number, y: number) {
  applyAction(g.s, g.rules, { type: 'endTurn' });
  const t = g.s.units.find((u) => u.owner === 1)!;
  unitAt(g.s, x, y)!.hp = 1;
  applyAction(g.s, g.rules, { type: 'move', unit: t.id, path: [], then: { type: 'attack', x, y } });
}

describe("AW1's join", () => {
  for (const [what, guard] of [
    ['an essential unit', guardOne],
    ['a group', (unit: number) => guardGroup([unit])],
  ] as const) {
    it(`passes the mover's guard to the unit that stays (${what})`, () => {
      const g = pair(guard(0));
      join(g, 2, 2, 3, 2);
      expect(g.s.winnerTeam).toBeNull();
      enemyKills(g, 3, 2);
      expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
    });

    it(`drops the guard of the standing unit alone, without a defeat (${what})`, () => {
      const g = pair(guard(1));
      join(g, 2, 2, 3, 2);
      enemyKills(g, 3, 2);
      expect(g.s.winnerTeam).toBeNull();
    });

    it(`drops it still with every other fix on, and keeps it with the join's alone (${what})`, () => {
      for (const [fixBugs, kept] of [
        [['soldierFire', 'scoreWrap', 'phantomCargo', 'landerCount', 'neutralCap'], false],
        [['joinGuard'], true],
      ] as const) {
        const g = pair(guard(1));
        g.s.fixBugs = fixBugs;
        join(g, 2, 2, 3, 2);
        enemyKills(g, 3, 2);
        expect(g.s.winnerTeam !== null).toBe(kept);
      }
    });

    it(`keeps the standing unit's guard with the bugs fixed (${what})`, () => {
      const g = pair(guard(1));
      g.s.fixBugs = true;
      join(g, 2, 2, 3, 2);
      expect(g.s.winnerTeam).toBeNull();
      enemyKills(g, 3, 2);
      expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
    });
  }

  it('leaves a group with no defeat when the join drops its last living member', () => {
    const g = pair(guardGroup([1, 2]));
    enemyKills(g, 3, 4);
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.winnerTeam).toBeNull();
    join(g, 2, 2, 3, 2);
    expect(g.s.winnerTeam).toBeNull();
  });

  it('keeps the other members of a group', () => {
    const g = pair(guardGroup([1, 2]));
    join(g, 2, 2, 3, 2);
    enemyKills(g, 3, 4);
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });

  it('counts a guarded mover as lost on the other rules, as before', () => {
    const g = pair(guardOne(0), 'aw2');
    join(g, 2, 2, 3, 2);
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });
});

describe('old states and map files', () => {
  it('plays a stored state without the new fields', () => {
    const g = game(mapOf([tank(0, 2, 2), soldier(1, 2, 3), soldier(0, 1, 1)], { objectives: guardOne(2) }));
    const s = JSON.parse(JSON.stringify(g.s)) as GameState;
    expect(s).not.toHaveProperty('objectiveGroups');
    kill({ s, rules: g.rules }, 2, 2, 2, 3);
    expect(s.winnerTeam).toBe(s.players[0]!.team);
  });

  it('keeps the group and noRout through a clone and a map file', () => {
    const map = grouped({ noRout: true });
    const read = parseMapFile(JSON.stringify(map));
    expect(read.objectives).toEqual(map.objectives);
    expect(read.noRout).toBe(true);
    const g = game(read);
    const s = structuredClone(g.s);
    expect(s.noRout).toBe(true);
    expect(s.objectiveGroups).toEqual(g.s.objectiveGroups);
    expect(s.objectiveGroups![0]).toHaveLength(2);
  });

  it('refuses a malformed group or noRout', () => {
    const read = (extra: Record<string, unknown>) => parseMapFile(JSON.stringify({ ...grouped(), ...extra }));
    for (const units of [undefined, 3, [], [3, 3], [3, -1], [3, 1.5], [3, '4'], [3, 2500], Array.from({ length: 2501 }, (_, i) => i)])
      expect(read({ objectives: [{ type: 'protectGroup', player: 1, units }] }).objectives, JSON.stringify(units)?.slice(0, 40)).toEqual([]);
    for (const noRout of [false, 1, 'true']) expect(read({ noRout })).not.toHaveProperty('noRout');
  });

  it('reports a group that names a unit the map lacks', () => {
    const rules = resolveRuleset({ base: 'aw1' }, GAME_RULES);
    expect(mapIssues(grouped(), rules)).toEqual([]);
    const bad = grouped({ objectives: [{ type: 'protectGroup', player: 1, units: [3, 40] }] });
    expect(mapIssues(bad, rules).map((i) => i.code)).toEqual(['objective']);
  });
});
