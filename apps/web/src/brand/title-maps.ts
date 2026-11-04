import type { MapDef } from '@awm/engine';
import type { RomMission } from '@awm/rom';

/**
 * A map behind the title and the menus: one of the missions of the ROMs on
 * this device, whichever game (the board draws every game's maps in the chosen
 * graphics), picked with `rand` so another one shows at each start. The hard
 * campaign repeats the normal one's maps and the player's own Design Room maps
 * are not the games' own: both are left out. Null without any mission.
 */
export function pickTitleMap(missions: readonly RomMission[], rand: () => number): MapDef | null {
  const pool = missions.filter((m) => !m.hard && m.group !== 'design');
  return pool[Math.floor(rand() * pool.length)]?.map ?? null;
}

/**
 * The map surrounded by copies of itself, 3 x 3, its units only in the middle
 * copy: drawn whole, the middle copy is exactly one period of the endless
 * mosaic of the map (each edge sees the opposite one as its neighbour, so the
 * terrain joins as the game would draw it, and the standing drawings of the
 * copy below reach into it), so copies of it laid side by side join without a
 * seam.
 */
export function mosaicMap(map: MapDef): MapDef {
  const { width: w, height: h } = map;
  const copies = [0, 1, 2].flatMap((cy) => [0, 1, 2].map((cx) => [cx * w, cy * h] as const));
  return {
    ...map,
    width: w * 3,
    height: h * 3,
    tiles: Array.from({ length: w * 3 * h * 3 }, (_, i) => map.tiles[(Math.floor(i / (w * 3)) % h) * w + ((i % (w * 3)) % w)]!),
    units: map.units.map((u) => ({ ...u, x: u.x + w, y: u.y + h })),
    structures: copies.flatMap(([dx, dy]) => (map.structures ?? []).map((s) => ({ ...s, x: s.x + dx, y: s.y + dy }))),
  };
}
