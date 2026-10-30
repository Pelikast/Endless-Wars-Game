import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  GAME_RULES,
  reachableTiles,
  resolveRuleset,
  STRUCTURE_SIZE,
  structureAt,
  structureFireTiles,
  tileIndex,
  type GameId,
  type GameState,
  type MapDef,
  type MapStructure,
  type MapUnitPlacement,
} from '../src/index.js';

function setup(game: GameId, structures: MapStructure[], units: MapUnitPlacement[], opts: { w?: number; h?: number; hq?: boolean } = {}) {
  const w = opts.w ?? 9;
  const h = opts.h ?? 9;
  const tiles: MapDef['tiles'] = Array.from({ length: w * h }, () => ({ terrain: 'plain' }));
  for (const st of structures) {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    for (let y = st.y; y < st.y + sh; y++) for (let x = st.x; x < st.x + sw; x++) tiles[y * w + x] = { terrain: 'structure' };
  }
  if (opts.hq) tiles[w * h - 1] = { terrain: 'hq', owner: 1 };
  tiles[0] = { terrain: 'hq', owner: 0 };
  const map: MapDef = {
    formatVersion: 1,
    name: 'test',
    width: w,
    height: h,
    tiles,
    units,
    structures,
    players: [{ army: 'orangeStar' }, { army: 'blackHole' }],
    rules: { base: game },
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 7), rules };
}

const hpOf = (s: GameState, x: number, y: number) => s.units.find((u) => u.x === x && u.y === y)!.hp;

describe('structures: numbers from the ROMs', () => {
  it('has the extracted HP, damage and ranges', () => {
    const ds = GAME_RULES.awds.structures!;
    expect(ds.minicannon).toMatchObject({ hp: 99, damage: 30, range: 4 });
    expect(ds.blackCannon).toMatchObject({ hp: 99, damage: 50, range: 10 });
    expect(ds.blackCrystal).toMatchObject({ heal: 2, healRange: 2 });
    expect(ds.blackObelisk).toMatchObject({ heal: 2, healRange: 4 });
    const aw2 = GAME_RULES.aw2.structures!;
    expect(aw2.laser).toMatchObject({ hp: 99, damage: 50, chart: 'mdTank' });
    expect(aw2.deathray).toMatchObject({ hp: 99, damage: 80 });
    expect(aw2.volcano).toMatchObject({ hp: 0, damage: 50 });
    // AW1 has no structures: an AW1-based map uses AW2's.
    expect(resolveRuleset({ base: 'aw1' }, GAME_RULES).structures.laser?.damage).toBe(50);
  });
});

describe('structures: firing', () => {
  it('a minicannon hits the most valuable visible enemy in its cone on its owner turn, never destroying it', () => {
    const { s, rules } = setup('awds', [{ type: 'minicannon', x: 4, y: 0, facing: 'down', owner: 1 }], [
      { type: 'infantry', owner: 0, x: 4, y: 3 },
      { type: 'tank', owner: 0, x: 5, y: 4, hp: 20 },
      { type: 'tank', owner: 0, x: 8, y: 4 }, // outside the cone
      { type: 'infantry', owner: 1, x: 4, y: 2 },
    ]);
    const cone = structureFireTiles(s, rules, s.structures[0]!).map(([x, y]) => `${x},${y}`);
    expect(cone).toContain('4,1');
    expect(cone).toContain('1,4');
    expect(cone).not.toContain('8,4');
    expect(cone.length).toBe(1 + 3 + 5 + 7);
    const ev = applyAction(s, rules, { type: 'endTurn' });
    expect(ev.find((e) => e.type === 'structureFired')).toBeTruthy();
    // Tank 20 HP x 70 = 1400 beats Infantry 100 x 10 = 1000; 30 damage leaves it at 1.
    expect(hpOf(s, 5, 4)).toBe(1);
    expect(hpOf(s, 4, 3)).toBe(100);
    expect(hpOf(s, 8, 4)).toBe(100);
    expect(hpOf(s, 4, 2)).toBe(100);
  });

  it('counts down on its owner turns before firing', () => {
    const { s, rules } = setup('aw2', [{ type: 'laser', x: 4, y: 4, owner: 1, countdown: 2, interval: 2 }], [
      { type: 'tank', owner: 0, x: 4, y: 0 },
      { type: 'tank', owner: 0, x: 0, y: 4 },
      { type: 'infantry', owner: 1, x: 8, y: 4 },
      { type: 'tank', owner: 0, x: 1, y: 1 },
    ]);
    applyAction(s, rules, { type: 'endTurn' }); // BH day 1: 2 -> 1
    expect(hpOf(s, 4, 0)).toBe(100);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' }); // BH day 2: fires on its row and column, own units too
    expect(hpOf(s, 4, 0)).toBe(50);
    expect(hpOf(s, 0, 4)).toBe(50);
    expect(hpOf(s, 8, 4)).toBe(50);
    expect(hpOf(s, 1, 1)).toBe(100);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' }); // reloads: 2 -> 1
    expect(hpOf(s, 4, 0)).toBe(50);
  });

  it('a Black Cannon fires a 10-line cone from its muzzle', () => {
    const { s, rules } = setup('aw2', [{ type: 'blackCannon', x: 3, y: 5, facing: 'up', owner: 1 }], [{ type: 'mdTank', owner: 0, x: 0, y: 0 }], {
      w: 9,
      h: 12,
    });
    const tiles = structureFireTiles(s, rules, s.structures[0]!);
    expect(tiles).toContainEqual([4, 4]);
    expect(tiles).toContainEqual([0, 0]);
    applyAction(s, rules, { type: 'endTurn' });
    expect(hpOf(s, 0, 0)).toBe(50);
  });

  it('the Deathray hits the columns below it and spares its own side', () => {
    const { s, rules } = setup('aw2', [{ type: 'deathray', x: 3, y: 0, owner: 1 }], [
      { type: 'tank', owner: 0, x: 4, y: 8 },
      { type: 'tank', owner: 1, x: 5, y: 3 },
      { type: 'tank', owner: 0, x: 6, y: 3 },
    ]);
    // The ROM's map loader gives it a countdown of 7 owner turns.
    expect(s.structures[0]!.countdown).toBe(7);
    for (let i = 0; i < 5 * 2 + 1; i++) applyAction(s, rules, { type: 'endTurn' });
    expect(hpOf(s, 4, 8)).toBe(100);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(hpOf(s, 4, 8)).toBe(20);
    expect(hpOf(s, 5, 3)).toBe(100);
    expect(hpOf(s, 6, 3)).toBe(100);
  });

  it('the volcano runs on the first player turns and hits its tiles of the day', () => {
    const { s, rules } = setup('aw2', [{ type: 'volcano', x: 2, y: 2, countdown: 2, interval: 1, targets: [[[0, 7]], [[7, 7]]] }], [
      { type: 'tank', owner: 0, x: 0, y: 7 },
      { type: 'tank', owner: 1, x: 7, y: 7 },
    ]);
    // Day 1 (player 0): 2 -> 1. Day 2: fires on the day-2 list (even day: first list).
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    expect(hpOf(s, 0, 7)).toBe(50);
    expect(hpOf(s, 7, 7)).toBe(100);
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' }); // day 3: odd list
    expect(hpOf(s, 7, 7)).toBe(50);
    // The volcano cannot be attacked.
    expect(s.structures[0]!.maxHp).toBe(0);
  });

  it('a Black Crystal heals its owner units around it by 2 HP and resupplies them', () => {
    const { s, rules } = setup('awds', [{ type: 'blackCrystal', x: 4, y: 4, owner: 1 }], [
      { type: 'tank', owner: 1, x: 4, y: 6, hp: 35 },
      { type: 'tank', owner: 1, x: 4, y: 7, hp: 35 },
      { type: 'tank', owner: 0, x: 3, y: 4, hp: 35 },
    ]);
    s.units.find((u) => u.x === 4 && u.y === 6)!.ammo = 0;
    applyAction(s, rules, { type: 'endTurn' });
    expect(hpOf(s, 4, 6)).toBe(60);
    expect(s.units.find((u) => u.x === 4 && u.y === 6)!.ammo).toBe(9);
    expect(hpOf(s, 4, 7)).toBe(35);
    expect(hpOf(s, 3, 4)).toBe(35);
  });
});

describe('structures: attacked and destroyed', () => {
  it('units attack a structure with its chart column; a destroyed minicannon leaves plain ground', () => {
    const { s, rules } = setup(
      'awds',
      [{ type: 'minicannon', x: 4, y: 4, facing: 'up', owner: 1 }],
      [
        { type: 'mdTank', owner: 0, x: 4, y: 6 },
        { type: 'infantry', owner: 1, x: 8, y: 8 },
      ],
      { hq: true },
    );
    const tank = s.units[0]!;
    applyAction(s, rules, { type: 'move', unit: tank.id, path: [[4, 5]], then: { type: 'attack', x: 4, y: 4 } });
    const st = s.structures[0]!;
    expect(st.hp).toBeLessThan(99);
    expect(st.hp).toBeGreaterThan(30);
    expect(tank.hp).toBe(100); // no counterattack
    expect(tank.ammo).toBe(GAME_RULES.awds.units.mdTank!.ammo - 1);
    st.hp = 5;
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'endTurn' });
    applyAction(s, rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 4, y: 4 } });
    expect(st.destroyed).toBe(true);
    expect(s.tiles[tileIndex(s, 4, 4)]!.terrain).toBe('plain');
    expect(reachableTiles(s, rules, tank).has(tileIndex(s, 4, 4))).toBe(true);
    expect(s.winnerTeam).toBeNull(); // the owner still has a unit and an HQ
  });

  it('an army that has not had a unit yet is not routed when its structure falls (AW2 sub_080271CC)', () => {
    const { s, rules } = setup('aw2', [{ type: 'blackCannon', x: 3, y: 0, facing: 'down', owner: 1 }], [
      { type: 'bomber', owner: 0, x: 4, y: 6 },
    ]);
    const st = s.structures[0]!;
    // Target tile: bottom centre (4, 2).
    expect(structureAt(s, 3, 2)).toBeUndefined();
    expect(structureAt(s, 4, 2)).toBe(st);
    st.hp = 10;
    applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [[4, 5], [4, 4], [4, 3]], then: { type: 'attack', x: 4, y: 2 } });
    expect(st.destroyed).toBe(true);
    // Large structures stay as wreckage.
    expect(s.tiles[tileIndex(s, 4, 1)]!.terrain).toBe('structure');
    // The mission's objective (Andy's Time: destroy the Black Cannon) ends such a battle, not a rout.
    expect(s.players[1]!.defeated).toBe(false);
    expect(s.winnerTeam).toBeNull();
  });

  it('structures do not keep an army in: its last unit gone, it is routed (DS Player_HasUnitsLeft, AW2 sub_080271CC)', () => {
    const { s, rules } = setup('aw2', [{ type: 'blackCannon', x: 0, y: 6, facing: 'up', owner: 1 }], [
      { type: 'mdTank', owner: 0, x: 4, y: 4 },
      { type: 'infantry', owner: 1, x: 4, y: 3, hp: 10 },
    ]);
    applyAction(s, rules, { type: 'move', unit: s.units[0]!.id, path: [], then: { type: 'attack', x: 4, y: 3 } });
    expect(s.structures[0]!.destroyed).toBe(false);
    expect(s.players[1]!.defeated).toBe(true);
    expect(s.winnerTeam).toBe(0);
  });

  it('replays the same way', () => {
    const run = () => {
      const { s, rules } = setup('awds', [{ type: 'minicannon', x: 4, y: 4, facing: 'up', owner: 1 }], [
        { type: 'mdTank', owner: 0, x: 4, y: 6 },
        { type: 'tank', owner: 0, x: 3, y: 2 },
      ]);
      applyAction(s, rules, { type: 'move', unit: 1, path: [[4, 5]], then: { type: 'attack', x: 4, y: 4 } });
      applyAction(s, rules, { type: 'endTurn' });
      applyAction(s, rules, { type: 'endTurn' });
      return JSON.stringify(s);
    };
    expect(run()).toBe(run());
  });
});
