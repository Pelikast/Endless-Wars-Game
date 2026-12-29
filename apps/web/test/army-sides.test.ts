import { describe, expect, it } from 'vitest';
import type { MapDef, MapTile, MapUnitPlacement } from '@awm/engine';
import { armySides, looksRight } from '../src/render/army-sides.js';

const WIDTH = 10;
const HEIGHT = 6;

const unit = (owner: number, x: number, y = 0): MapUnitPlacement => ({ type: 'infantry', owner, x, y });

/** A field of plains with the given units, properties (owner, x, y) and armies (their teams). */
function field({ units = [], owned = [], teams = [undefined, undefined], events }: { units?: MapUnitPlacement[]; owned?: [number, number, number][]; teams?: (number | undefined)[]; events?: MapDef['events'] }): MapDef {
  const tiles: MapTile[] = Array.from({ length: WIDTH * HEIGHT }, () => ({ terrain: 'plain' }));
  for (const [owner, x, y] of owned) tiles[y * WIDTH + x] = { terrain: 'city', owner };
  return {
    formatVersion: 1,
    name: '',
    width: WIDTH,
    height: HEIGHT,
    tiles,
    units,
    players: teams.map((team) => ({ army: 'orangeStar', ...(team === undefined ? {} : { team }) })),
    rules: { base: 'aw1' },
    ...(events ? { events } : {}),
  };
}

describe('the side each army looks to on the map', () => {
  it('looks towards the enemy, the usual way round', () => {
    expect(armySides(field({ units: [unit(0, 1), unit(1, 8)] }))).toEqual([true, false]);
  });

  it('turns round when the first army starts on the right', () => {
    expect(armySides(field({ units: [unit(0, 8), unit(1, 1)] }))).toEqual([false, true]);
  });

  it('keeps the games\' slot rule for armies one above the other', () => {
    expect(armySides(field({ units: [unit(0, 4, 0), unit(1, 4, 5)] }))).toEqual([true, false]);
    // Less than a tile apart on the average, the other way round.
    expect(armySides(field({ units: [unit(0, 4), unit(0, 5, 1), unit(1, 4, 5)] }))).toEqual([true, false]);
  });

  it('places an army by its units alone, or by its properties alone', () => {
    expect(armySides(field({ units: [unit(0, 8)], owned: [[1, 1, 0]] }))).toEqual([false, true]);
    expect(armySides(field({ owned: [[0, 8, 0], [1, 1, 0]] }))).toEqual([false, true]);
  });

  it('counts units and properties together', () => {
    expect(armySides(field({ units: [unit(0, 3), unit(1, 5)], owned: [[0, 9, 1], [1, 0, 1]] }))).toEqual([false, true]);
  });

  it('places an army that only arrives by events where they bring it', () => {
    const events = [{ day: 2, units: [unit(1, 1)] }];
    expect(armySides(field({ units: [unit(0, 8)], events }))).toEqual([false, true]);
  });

  it('does not count allies as enemies', () => {
    // Armies 0 and 2 on the right against 1 and 3 on the left; counted as enemies, the allies would turn them.
    const units = [unit(0, 6), unit(1, 1), unit(2, 9), unit(3, 3)];
    expect(armySides(field({ units, teams: [0, 1, 0, 1] }))).toEqual([false, true, false, true]);
  });

  it('keeps the slot rule without an enemy to look at', () => {
    expect(armySides(field({ units: [unit(0, 8)] }))).toEqual([true, false]);
    expect(armySides(field({ units: [unit(0, 8), unit(1, 1)], teams: [0, 0] }))).toEqual([true, false]);
  });

  it('gives a player the map does not have the slot rule', () => {
    expect([looksRight([false], 0), looksRight([], 2), looksRight([], 3)]).toEqual([false, true, false]);
  });
});
