import { isProperty, STRUCTURE_SIZE, type MapDef, type MapStructure, type MapTile, type MapUnitPlacement } from '@awm/engine';
import { inside, paintTile, remapProtected, removeStructure, structureAt, unitList, unitsOf } from './doc.js';
import { moveTarget } from './unit-ai.js';

/** The selection tool's areas: copy, clear and paste a rectangle of the map (or of an event's units). */

/** A rectangle of tiles, corners included (any order). */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What copy and cut keep: positions are relative to the area's top-left tile. */
export interface Clip {
  width: number;
  height: number;
  tiles: MapTile[];
  units: MapUnitPlacement[];
  structures: MapStructure[];
}

/** The area clamped to the map, with x0 <= x1 and y0 <= y1. */
export function normArea(m: MapDef, a: Area): Area {
  const c = (v: number, max: number) => Math.max(0, Math.min(max - 1, v));
  return {
    x0: c(Math.min(a.x0, a.x1), m.width),
    y0: c(Math.min(a.y0, a.y1), m.height),
    x1: c(Math.max(a.x0, a.x1), m.width),
    y1: c(Math.max(a.y0, a.y1), m.height),
  };
}

const inArea = (a: Area, x: number, y: number) => x >= a.x0 && y >= a.y0 && x <= a.x1 && y <= a.y1;

/**
 * Copies an area: tiles, structures lying wholly inside (the tiles of a structure
 * cut by the edge become plains), and the units of the map or of an event.
 */
export function copyArea(m: MapDef, area: Area, event: number | null = null): Clip {
  const a = normArea(m, area);
  const width = a.x1 - a.x0 + 1;
  const height = a.y1 - a.y0 + 1;
  const structures = (event === null ? (m.structures ?? []) : []).filter((st) => {
    const [w, h] = STRUCTURE_SIZE[st.type];
    return inArea(a, st.x, st.y) && inArea(a, st.x + w - 1, st.y + h - 1);
  });
  const tiles: MapTile[] = [];
  for (let y = a.y0; y <= a.y1; y++) {
    for (let x = a.x0; x <= a.x1; x++) {
      const t = m.tiles[y * m.width + x]!;
      const kept = t.terrain !== 'structure' || structures.includes(structureAt(m, x, y)!);
      tiles.push(kept ? structuredClone(t) : { terrain: 'plain' });
    }
  }
  return {
    width,
    height,
    tiles,
    units: unitsOf(m, event)
      .filter((u) => inArea(a, u.x, u.y))
      .map((u) => {
        const c = { ...structuredClone(u), x: u.x - a.x0, y: u.y - a.y0 };
        moveTarget(c, (tx, ty) => [tx - a.x0, ty - a.y0]);
        return c;
      }),
    structures: structures.map((st) => ({ ...st, x: st.x - a.x0, y: st.y - a.y0 })),
  };
}

/** Empties an area: units (of the map or the event); on the map layer also structures touching it and the terrain (plains). */
export function clearArea(m: MapDef, area: Area, event: number | null = null): boolean {
  const a = normArea(m, area);
  const list = unitsOf(m, event);
  const before = [...list];
  const kept = list.filter((u) => !inArea(a, u.x, u.y));
  let changed = kept.length !== list.length;
  list.splice(0, list.length, ...kept);
  if (event === null) {
    remapProtected(m, before);
    for (let y = a.y0; y <= a.y1; y++) for (let x = a.x0; x <= a.x1; x++) if (paintTile(m, x, y, 'plain')) changed = true;
  }
  return changed;
}

/**
 * Pastes a clip with its top-left tile at (x, y). What falls outside the map is
 * dropped; owners that are not players of this map become neutral (properties)
 * or are dropped (units). On an event layer only units are pasted.
 */
export function pasteArea(m: MapDef, clip: Clip, x: number, y: number, event: number | null = null): boolean {
  if (!inside(m, x, y)) return false;
  const area = normArea(m, { x0: x, y0: y, x1: x + clip.width - 1, y1: y + clip.height - 1 });
  const list = unitList(m, event);
  const before = [...list];
  list.splice(0, list.length, ...list.filter((u) => !inArea(area, u.x, u.y)));
  if (event === null) {
    for (let ty = area.y0; ty <= area.y1; ty++) {
      for (let tx = area.x0; tx <= area.x1; tx++) {
        const st = structureAt(m, tx, ty);
        if (st) removeStructure(m, st);
      }
    }
    for (let ty = area.y0; ty <= area.y1; ty++) {
      for (let tx = area.x0; tx <= area.x1; tx++) {
        const t = clip.tiles[(ty - y) * clip.width + (tx - x)]!;
        const owner = t.owner ?? null;
        m.tiles[ty * m.width + tx] = isProperty(t.terrain) ? { terrain: t.terrain, owner: owner !== null && m.players[owner] ? owner : null } : { terrain: t.terrain };
      }
    }
    for (const st of clip.structures) {
      const [w, h] = STRUCTURE_SIZE[st.type];
      const p = { ...st, x: st.x + x, y: st.y + y };
      if (st.owner !== undefined && !m.players[st.owner]) delete p.owner;
      if (inside(m, p.x + w - 1, p.y + h - 1)) (m.structures ??= []).push(p);
      else for (let ty = p.y; ty < p.y + h; ty++) for (let tx = p.x; tx < p.x + w; tx++) if (inside(m, tx, ty)) m.tiles[ty * m.width + tx] = { terrain: 'plain' };
    }
  }
  for (const u of clip.units) {
    const p = { ...structuredClone(u), x: u.x + x, y: u.y + y };
    moveTarget(p, (tx, ty) => (inside(m, tx + x, ty + y) ? [tx + x, ty + y] : null));
    if (inside(m, p.x, p.y) && m.players[p.owner] && !structureAt(m, p.x, p.y)) list.push(p);
  }
  if (event === null) remapProtected(m, before);
  return true;
}
