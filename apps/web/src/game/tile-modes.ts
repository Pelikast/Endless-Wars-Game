import { structureCovers, structureFireTiles, structureHealTiles, tileIndex, type GameState, type Ruleset } from '@awm/engine';
import { buildOptions, visibleUnitAt, type View } from '@awm/ai';
import type { Mode } from './modes.js';
import { fireRange } from './unit-range.js';

/**
 * What a tap on a tile without a unit opens (a structure's fire and heal zones, a factory's build
 * menu) and what a held press on a unit shows (its fire range).
 */

/** The fire range of the unit `view` sees on (x, y) (`fireRange`); null when none stands there or it cannot fire. */
export function rangeMode(s: GameState, rules: Ruleset, view: View, x: number, y: number): Mode | null {
  const u = visibleUnitAt(s, view, x, y);
  const fire = u && fireRange(s, rules, u, view);
  return u && fire ? { kind: 'range', unit: u.id, fire } : null;
}

/** The zones of the standing structure that covers (x, y); null when none does. */
export function structureMode(s: GameState, rules: Ruleset, x: number, y: number): Mode | null {
  const st = s.structures.find((o) => !o.destroyed && structureCovers(o, x, y));
  if (!st) return null;
  const indices = (tiles: [number, number][]) => new Set(tiles.map(([tx, ty]) => tileIndex(s, tx, ty)));
  return { kind: 'structure', id: st.id, fire: indices(structureFireTiles(s, rules, st)), heal: indices(structureHealTiles(s, rules, st)) };
}

/** The build menu of the current player's factory at (x, y); null when nothing can be built there. */
export function buildMode(s: GameState, rules: Ruleset, x: number, y: number): Mode | null {
  const build = buildOptions(s, rules, x, y);
  if (!build) return null;
  return { kind: 'menu', menu: { kind: 'build', at: [x, y], index: 0, items: build.map((b) => ({ id: b.type, enabled: b.affordable, cost: b.cost })) } };
}
