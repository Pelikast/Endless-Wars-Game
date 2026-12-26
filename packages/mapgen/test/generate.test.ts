import { describe, expect, it } from 'vitest';
import { GAME_RULES, parseMapFile, type MapDef } from '@awm/engine';
import { checkPublish } from '@awm/online';
import { FAMILIES, generateChallenge, layoutProblems, MAX_HANDICAP, type Challenge } from '../src/index.js';
import { coPool } from '../src/cos.js';

const challenges: Challenge[] = Array.from({ length: 60 }, (_, i) => generateChallenge(1000 + i));
const count = (map: MapDef, terrain: string, owner: number) => map.tiles.filter((t) => t.terrain === terrain && t.owner === owner).length;

describe('generateChallenge', () => {
  it('gives the same map for the same seed, another one for another seed', () => {
    expect(generateChallenge(1003)).toEqual(challenges[3]);
    expect(challenges[4]!.map.tiles).not.toEqual(challenges[3]!.map.tiles);
  });

  it('passes the checks of a published map and reads back unchanged', () => {
    for (const { seed, map } of challenges) {
      expect(layoutProblems(map), `seed ${seed}`).toEqual([]);
      expect(checkPublish(map).ok, `seed ${seed}`).toBe(true);
      expect(parseMapFile(JSON.stringify(map)), `seed ${seed}`).toEqual(map);
    }
  });

  it('sets one person against one computer, each with its CO of the map game and its own colour', () => {
    for (const { seed, map } of challenges) {
      const [person, computer] = map.players;
      expect(map.players).toHaveLength(2);
      expect(person!.ai, `seed ${seed}`).toBeUndefined();
      expect(computer!.ai).toBe(true);
      expect(person!.army).not.toBe(computer!.army);
      expect(person!.co).not.toBe(computer!.co);
      for (const p of map.players) expect(coPool(map.rules.base)).toContain(p.co);
      expect([count(map, 'hq', 0), count(map, 'hq', 1)]).toEqual([1, 1]);
    }
  });

  it('only uses the units and terrains of its game', () => {
    for (const { seed, map } of challenges) {
      const rules = GAME_RULES[map.rules.base];
      for (const t of map.tiles) expect(rules.terrains[t.terrain], `seed ${seed} ${t.terrain}`).toBeDefined();
      for (const u of map.units) expect(rules.units[u.type], `seed ${seed} ${u.type}`).toBeDefined();
    }
  });

  it('stays small or medium', () => {
    for (const { map } of challenges) {
      expect(Math.max(map.width, map.height)).toBeLessThanOrEqual(17);
      expect(Math.min(map.width, map.height)).toBeGreaterThanOrEqual(7);
    }
  });

  it('draws every family, the three games and many CO pairs', () => {
    expect(new Set(challenges.map((c) => c.family))).toEqual(new Set(FAMILIES));
    expect(new Set(challenges.map((c) => c.features.base)).size).toBe(3);
    expect(new Set(challenges.map((c) => c.features.cos.join())).size).toBeGreaterThan(45);
  });

  it('forces a family, a game and a size', () => {
    for (const family of FAMILIES) {
      const c = generateChallenge(7, { family, base: 'aw1', size: 'medium' });
      expect([c.family, c.features.base]).toEqual([family, 'aw1']);
      expect(c.map.tiles.some((t) => t.terrain === 'silo' || t.terrain === 'comTower')).toBe(false);
    }
  });

  it('reinforces one army without touching the layout', () => {
    const plain = generateChallenge(1003);
    for (const [handicap, owner, more] of [[1, 0, 1], [-MAX_HANDICAP, 1, 2]] as const) {
      const leaning = generateChallenge(1003, { handicap });
      expect(leaning.map.tiles).toEqual(plain.map.tiles);
      const extra = leaning.map.units.filter((u) => u.owner === owner).length - plain.map.units.filter((u) => u.owner === owner).length;
      expect(extra).toBe(more);
      expect(layoutProblems(leaning.map)).toEqual([]);
    }
  });
});
