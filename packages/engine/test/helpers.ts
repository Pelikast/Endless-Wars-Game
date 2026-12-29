import type { MapDef, TerrainId } from '../src/index.js';

/** A one-row map for two players, Dual Strike rules unless `extra` says otherwise; a pair gives a tile's owner. */
export function makeMap(row: (TerrainId | [TerrainId, number])[], extra: Partial<MapDef> = {}): MapDef {
  return {
    formatVersion: 1,
    name: 'test',
    width: row.length,
    height: 1,
    tiles: row.map((t) => (Array.isArray(t) ? { terrain: t[0], owner: t[1] } : { terrain: t })),
    units: [],
    players: [{ army: 'os' }, { army: 'bm' }],
    rules: { base: 'awds' },
    ...extra,
  };
}
