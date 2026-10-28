import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, resolveRuleset, structureFireTiles, type MapDef, type TerrainId, type UnitTypeId } from '@awm/engine';
import { AI_LEVELS, nextAiAction, type AiLevel } from '../src/index.js';

const T: Record<string, TerrainId> = { '.': 'plain', F: 'wood', M: 'mountain', '=': 'road', '~': 'sea', C: 'city', b: 'base', H: 'hq', A: 'airport', P: 'port' };

/** Map from ASCII: one terrain letter per tile, followed by an owner digit or '-' for properties. */
function map(rows: string[], units: [UnitTypeId, number, number, number][], extra: Partial<MapDef> = {}): MapDef {
  const tiles = rows.flatMap((r) => r.split(' ').map((c) => ({ terrain: T[c[0]!]!, ...(c.length > 1 ? { owner: c[1] === '-' ? null : Number(c[1]) } : {}) })));
  return {
    formatVersion: 1,
    name: 'test',
    width: rows[0]!.split(' ').length,
    height: rows.length,
    tiles,
    units: units.map(([type, owner, x, y]) => ({ type, owner, x, y })),
    players: [{ army: 'orangeStar', ai: true }, { army: 'blueMoon', ai: true }],
    rules: { base: 'awds' },
    startingFunds: 5000,
    ...extra,
  };
}

const ISLAND = map(
  [
    '. . . F C- . . . . .',
    '. H0 b0 . = . M . C- .',
    '. C0 . . = . . F . .',
    'F . . M = = = = . F',
    '. . F . . . . = . .',
    '. . C- . F . . = C1 .',
    '. C- . . M . . b1 H1 .',
    '. . . . . C- . F . .',
  ],
  [
    // Far enough apart that whoever plays first does not win the tank duel.
    ['infantry', 0, 3, 2],
    ['tank', 0, 0, 2],
    ['infantry', 1, 6, 5],
    ['tank', 1, 9, 5],
  ],
);

function play(m: MapDef, seed: number, maxActions = 3000, levels: AiLevel[] = ['hard', 'hard']) {
  const rules = resolveRuleset(m.rules, GAME_RULES);
  const s = createGame(m, rules, seed);
  const kinds = new Map<string, number>();
  let n = 0;
  while (s.winnerTeam === null && s.day <= 40 && n++ < maxActions) {
    const a = nextAiAction(s, rules, levels[s.current]);
    const key = a.type === 'move' ? a.then.type : a.type;
    kinds.set(key, (kinds.get(key) ?? 0) + 1);
    applyAction(s, rules, a); // throws if the AI ever proposes an illegal action
  }
  return { s, kinds, n };
}

describe('AI', () => {
  it('plays legal actions only and captures, attacks and deploys', () => {
    const { s, kinds, n } = play(ISLAND, 1);
    expect(n).toBeLessThan(3000);
    expect(kinds.get('capture')).toBeGreaterThan(3);
    expect(kinds.get('attack')).toBeGreaterThan(3);
    expect(kinds.get('build')).toBeGreaterThan(3);
    expect(s.day > 5 || s.winnerTeam !== null).toBe(true);
  });

  it('finishes a game against itself', () => {
    const results = [1, 2, 3].map((seed) => play(ISLAND, seed).s);
    expect(results.some((s) => s.winnerTeam !== null)).toBe(true);
  });

  it('is deterministic', () => {
    const a = play(ISLAND, 7, 200).s;
    const b = play(ISLAND, 7, 200).s;
    expect(a).toEqual(b);
  });

  it('respects fog: it does not attack what it cannot see', () => {
    const fogged = map(['. . . . . . . . . .', '. . . . . . . . . .'], [
      ['artillery', 0, 0, 0],
      ['infantry', 1, 9, 1],
    ], { fog: true });
    const rules = resolveRuleset(fogged.rules, GAME_RULES);
    const s = createGame(fogged, rules, 1);
    const a = nextAiAction(s, rules);
    expect(a.type === 'move' && a.then.type).not.toBe('attack');
  });

  it('stops an enemy capturing its city before anything else', () => {
    const m = map(['. . . C0 .', '. . . . .'], [
      ['tank', 0, 0, 0],
      ['infantry', 1, 3, 0],
      ['tank', 1, 4, 1],
    ]);
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    s.units[1]!.capture = 1;
    s.tiles[3]!.capturePoints = 10;
    const a = nextAiAction(s, rules);
    expect(a).toMatchObject({ type: 'move', then: { type: 'attack', x: 3, y: 0 } });
  });
});

describe('AI levels', () => {
  it('every level plays legal actions only', () => {
    for (const level of AI_LEVELS) {
      const { s } = play(ISLAND, 3, level === 'extreme' || level === 'impossible' ? 25 : 3000, [level, level]);
      expect(s.day).toBeGreaterThan(1);
    }
  });

  it('the searching levels stay deterministic', () => {
    const a = play(ISLAND, 5, 15, ['impossible', 'extreme']).s;
    const b = play(ISLAND, 5, 15, ['impossible', 'extreme']).s;
    expect(a).toEqual(b);
  });

  it('makes exactly the same decisions as before (ranked games are verified move by move)', () => {
    // The server replays ranked games and requires each computer move to be exactly
    // nextAiAction's (packages/online/src/validate.ts). A change here means games played
    // with older clients no longer verify: update the hashes only for a deliberate AI change.
    const hashes: Record<string, string> = {};
    for (const level of AI_LEVELS) {
      const rules = resolveRuleset(ISLAND.rules, GAME_RULES);
      const s = createGame(ISLAND, rules, 9);
      const h = createHash('sha256');
      const n = level === 'extreme' || level === 'impossible' ? 30 : 80;
      for (let i = 0; i < n && s.winnerTeam === null; i++) {
        const a = nextAiAction(s, rules, level);
        h.update(JSON.stringify(a));
        applyAction(s, rules, a);
      }
      hashes[level] = h.digest('hex').slice(0, 16);
    }
    expect(hashes).toMatchInlineSnapshot(`
      {
        "easy": "2b9aac80b3548ecc",
        "extreme": "54a61acdca2c9aa8",
        "hard": "89bb1fea4e85d210",
        "impossible": "37cc0bfea5a0038d",
        "normal": "39a50749046ad918",
      }
    `);
  });

  it('easy loses to hard', () => {
    let hardWins = 0;
    for (const seed of [1, 2, 3]) {
      if (play(ISLAND, seed, 3000, ['easy', 'hard']).s.winnerTeam === 1) hardWins++;
      if (play(ISLAND, seed, 3000, ['hard', 'easy']).s.winnerTeam === 0) hardWins++;
    }
    expect(hardWins).toBeGreaterThanOrEqual(5);
  });
});

describe('structures', () => {
  const S = 'structure' as TerrainId;
  it('attacks the structures an army without units or HQ fights through', () => {
    const rows = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => 'plain' as TerrainId));
    for (let y = 0; y < 3; y++) for (let x = 3; x < 6; x++) rows[y]![x] = S;
    rows[8]![8] = S;
    rows[0]![0] = 'hq';
    const m: MapDef = {
      formatVersion: 1,
      name: 'cannon',
      width: 9,
      height: 9,
      tiles: rows.flat().map((terrain, i) => (i === 0 ? { terrain, owner: 0 } : { terrain })),
      units: [{ type: 'bomber', owner: 0, x: 4, y: 7 }],
      structures: [
        { type: 'blackCannon', x: 3, y: 0, facing: 'down', owner: 1 },
        { type: 'minicannon', x: 8, y: 8, facing: 'left', owner: 1 },
      ],
      players: [{ army: 'orangeStar', ai: true }, { army: 'blackHole', ai: true }],
      rules: { base: 'aw2' },
    };
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 3);
    const a = nextAiAction(s, rules, 'hard');
    expect(a).toMatchObject({ type: 'move', then: { type: 'attack' } });
    applyAction(s, rules, a);
    expect(s.structures.some((st) => st.hp < 99)).toBe(true);
  });

  it('keeps out of a cannon cone when waiting', () => {
    const rows = Array.from({ length: 7 }, () => Array.from({ length: 7 }, () => 'plain' as TerrainId));
    rows[0]![3] = 'structure' as TerrainId;
    rows[6]![0] = 'hq';
    rows[6]![6] = 'hq';
    const m: MapDef = {
      formatVersion: 1,
      name: 'cone',
      width: 7,
      height: 7,
      tiles: rows.flat().map((terrain, i) => (i === 42 ? { terrain, owner: 0 } : i === 48 ? { terrain, owner: 1 } : { terrain })),
      // An APC has nothing to do but move: it should not end in the cone.
      units: [{ type: 'apc', owner: 0, x: 3, y: 4 }, { type: 'infantry', owner: 1, x: 6, y: 0 }],
      structures: [{ type: 'minicannon', x: 3, y: 0, facing: 'down', owner: 1 }],
      players: [{ army: 'orangeStar', ai: true }, { army: 'blackHole', ai: true }],
      rules: { base: 'aw2' },
    };
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 3);
    const a = nextAiAction(s, rules, 'hard');
    applyAction(s, rules, a);
    const apc = s.units.find((u) => u.type === 'apc')!;
    const cone = structureFireTiles(s, rules, s.structures[0]!);
    expect(cone.some(([x, y]) => x === apc.x && y === apc.y)).toBe(false);
  });
});

describe('objectives', () => {
  it('heads for the tile it must reach, and takes it when it can', () => {
    const m = map(['. . . . . . . . . .', '. . . . . . . . . .'], [
      ['infantry', 0, 0, 0],
      ['infantry', 1, 9, 1],
    ], { objectives: [{ type: 'reach', player: 0, x: 2, y: 0 }] });
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    applyAction(s, rules, nextAiAction(s, rules));
    expect(s.winnerTeam).toBe(s.players[0]!.team);
  });

  it('breaks the pipe seam when that is the objective', () => {
    const m = map(['. . . . . . . . . .', '. . . . . . . . . .'], [
      ['mdTank', 0, 3, 0],
      ['infantry', 1, 9, 1],
    ], { objectives: [{ type: 'destroySeams', player: 0 }] });
    m.tiles[4] = { terrain: 'pipeSeam' };
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    const a = nextAiAction(s, rules);
    expect(a).toMatchObject({ type: 'move', then: { type: 'attack', x: 4, y: 0 } });
  });
});

describe('joins and transports', () => {
  it('merges two badly hurt units', () => {
    const m = map(['. . . . . . . . . .', '. . . . . . . . . .'], [
      ['tank', 0, 0, 0],
      ['tank', 0, 1, 0],
      ['infantry', 1, 9, 1],
    ]);
    m.units[0]!.hp = 30;
    m.units[1]!.hp = 40;
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    for (let n = 0; n < 5 && s.current === 0; n++) applyAction(s, rules, nextAiAction(s, rules));
    expect(s.units.filter((u) => u.owner === 0 && u.type === 'tank').map((u) => u.hp)).toEqual([70]);
  });

  it('ferries infantry across the sea to capture', () => {
    const m = map(['. . ~ ~ ~ ~ . C-', 'H0 . ~ ~ ~ ~ . .', '. . ~ ~ ~ ~ . H1'], [
      ['infantry', 0, 1, 0],
      ['tCopter', 0, 0, 2],
      ['infantry', 1, 7, 2],
    ]);
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    const kinds = new Set<string>();
    for (let n = 0; n < 60 && s.day <= 4 && s.winnerTeam === null; n++) {
      const a = nextAiAction(s, rules, s.current === 0 ? 'hard' : 'easy');
      if (s.current === 0 && a.type === 'move') kinds.add(a.then.type);
      if (s.current === 1) applyAction(s, rules, { type: 'endTurn' });
      else applyAction(s, rules, a);
    }
    expect(kinds.has('load')).toBe(true);
    expect(kinds.has('unload')).toBe(true);
    expect(s.units.some((u) => u.owner === 0 && u.type === 'infantry' && u.carriedBy === null && u.x >= 6)).toBe(true);
  });
});

describe('Dual Strike tag pairs and Oozium', () => {
  it('fires the tag power, then hands over to the partner before ending the turn', () => {
    const m = map(['. . . . . . . . . . . . . . . .'], [['tank', 0, 0, 0], ['tank', 1, 15, 0]], {
      players: [{ army: 'orangeStar', co: 'awds:andy', tagCo: 'awds:eagle', ai: true }, { army: 'blueMoon', ai: true }],
    });
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    s.players[0]!.charge = 300;
    s.players[0]!.tag!.charge = 450;
    expect(nextAiAction(s, rules, 'normal')).toEqual({ type: 'tagPower' });
    applyAction(s, rules, { type: 'tagPower' });
    const seen: string[] = [];
    for (let i = 0; i < 20 && s.current === 0; i++) {
      const a = nextAiAction(s, rules, 'normal');
      seen.push(a.type);
      applyAction(s, rules, a);
    }
    expect(seen).toContain('swap');
    expect(seen.indexOf('swap')).toBeLessThan(seen.indexOf('endTurn'));
  });

  it('engulfs an adjacent enemy with an Oozium', () => {
    const m = map(['. . . .'], [['oozium', 0, 0, 0], ['mdTank', 1, 1, 0]]);
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 1);
    const a = nextAiAction(s, rules, 'hard');
    expect(a.type === 'move' && a.then.type).toBe('engulf');
  });
});
