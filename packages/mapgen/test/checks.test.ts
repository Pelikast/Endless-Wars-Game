import { describe, expect, it } from 'vitest';
import type { MapDef, TerrainId } from '@awm/engine';
import { layoutProblems } from '../src/index.js';

const T: Record<string, TerrainId> = { '.': 'plain', F: 'wood', M: 'mountain', r: 'river', B: 'bridge', '~': 'sea', s: 'shoal', C: 'city', b: 'base', H: 'hq', P: 'port', A: 'airport' };

/** A map from rows of letters; a property's letter may be followed by its owner. */
function map(rows: string[], units: MapDef['units'] = []): MapDef {
  const tiles = rows.flatMap((row) =>
    row.split(' ').map((c) => {
      const terrain = T[c[0]!]!;
      return 'CbHPA'.includes(c[0]!) ? { terrain, owner: c.length > 1 ? Number(c[1]) : null } : { terrain };
    }),
  );
  return { formatVersion: 1, name: 'test', width: rows[0]!.split(' ').length, height: rows.length, tiles, units, players: [{ army: 'orangeStar' }, { army: 'blueMoon', ai: true }], rules: { base: 'aw2' } };
}

const OPEN = [
  'H0 . . . . . . C',
  '. b0 . . . . . .',
  '. . . C . . . .',
  '. . . . C . . .',
  '. . . . . . b1 .',
  'C . . . . . . H1',
];
const rows = (change: Record<number, string>): string[] => OPEN.map((row, i) => change[i] ?? row);

describe('layoutProblems', () => {
  it('finds nothing wrong with an open map', () => expect(layoutProblems(map(OPEN))).toEqual([]));

  it('wants one headquarters each', () => expect(layoutProblems(map(rows({ 5: 'C . . . . . . .' })))).toEqual(['hq']));

  it('wants the armies to meet on land', () => {
    expect(layoutProblems(map(rows({ 2: 'M M M M M M M M', 3: 'M M M M M M M M' })))).toContain('reach.hq');
  });

  it('refuses a single bridge between the headquarters, unless both armies can fly', () => {
    const river = { 3: 'r r r r B r r r', 2: '. . . . . . . .' };
    expect(layoutProblems(map(rows(river)))).toContain('choke');
    expect(layoutProblems(map(rows({ ...river, 0: 'H0 A0 . . . . . C', 5: 'C . . . . . A1 H1' })))).not.toContain('choke');
  });

  it('sees a one-tile sea, a bridge to nowhere, a block of river and a beach away from the sea', () => {
    expect(layoutProblems(map(rows({ 2: '. . ~ C . . . .' })))).toContain('water.thin');
    expect(layoutProblems(map(rows({ 2: '. . . C . . B .' })))).toContain('bridge');
    expect(layoutProblems(map(rows({ 2: '. . r r . . . .', 3: '. . r r . . . .' })))).toContain('river.block');
    expect(layoutProblems(map(rows({ 2: '. . s C . . . .' })))).toContain('shoal');
  });

  it('wants ports on a shared sea', () => expect(layoutProblems(map(rows({ 2: '. . P C . . . .' })))).toContain('port.sea'));

  it('wants buildings in reach and units where they can stand', () => {
    expect(layoutProblems(map(rows({ 0: 'H0 . . . . . ~ C', 1: '. b0 . . . . . ~' })))).toContain('reach.property');
    expect(layoutProblems(map(OPEN, [{ type: 'tank', owner: 0, x: 0, y: 5 }, { type: 'tank', owner: 1, x: 0, y: 5 }]))).toContain('units');
  });
});
