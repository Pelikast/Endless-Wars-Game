import type { MapDef } from '@awm/engine';
import { facesRight } from './heading.js';

/**
 * Which side each army's units look to on the map (true: right), by player: towards their
 * opponents. The games go by player slot instead (`facesRight`: AW1 `DrawUnitTiles` in
 * src/map/map_draw.c of the decompilation flips players 1 and 3, AW2 `sub_0802B91C`, DS
 * `Map3d_DrawUnit`), so an army starting on the right in the first slot turns its back on the
 * enemy: a deliberate departure, asked for by the owner (29/12/2026). Read from the starting
 * map, so that units never turn round during a game as things move. The slot rule stays where
 * the map does not tell (no place for one side, or armies one above the other).
 */
export function armySides(map: MapDef): boolean[] {
  const places = map.players.map((_, p) => placeOf(map, p));
  const team = (p: number) => map.players[p]?.team ?? p;
  return places.map((own, p) => {
    const enemies = mean(places.filter((place, q): place is number => place !== null && team(q) !== team(p)));
    if (own === null || enemies === null || Math.abs(enemies - own) < 1) return facesRight(p);
    return enemies > own;
  });
}

/** The side of `player` among `sides` (`armySides`), the games' one for a player the map does not have. */
export function looksRight(sides: readonly boolean[], player: number): boolean {
  return sides[player] ?? facesRight(player);
}

/** The mean column of what `player` starts with, else of the units its events bring; null with neither. */
function placeOf(map: MapDef, player: number): number | null {
  const columns = map.units.filter((u) => u.owner === player).map((u) => u.x);
  map.tiles.forEach((t, i) => {
    if (t.owner === player) columns.push(i % map.width);
  });
  if (columns.length) return mean(columns);
  const brought = (map.events ?? []).flatMap((e) => e.units ?? []);
  return mean(brought.filter((u) => u.owner === player).map((u) => u.x));
}

function mean(values: readonly number[]): number | null {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}
