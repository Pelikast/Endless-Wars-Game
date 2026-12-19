import { type MapDef, type TerrainId, type UnitTypeId } from '@awm/engine';

/** Small maps written as text for the AI tests. */

const T: Record<string, TerrainId> = { '.': 'plain', F: 'wood', M: 'mountain', r: 'river', '=': 'road', '~': 'sea', C: 'city', b: 'base', H: 'hq', A: 'airport', P: 'port', S: 'silo', s: 'shoal', Z: 'pipeSeam', X: 'structure' };

/** Map from ASCII: one terrain letter per tile, followed by an owner digit or '-' for properties. */
export function map(rows: string[], units: [UnitTypeId, number, number, number][], extra: Partial<MapDef> = {}): MapDef {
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
