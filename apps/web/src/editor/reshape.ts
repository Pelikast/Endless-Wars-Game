import { STRUCTURE_SIZE, type Facing, type MapDef, type MapEvent, type MapStructure, type Objective, type TerrainId } from '@awm/engine';
import { clampSize, remapProtected, removeStructure, structureAt } from './doc.js';
import { moveTarget } from './unit-ai.js';

/**
 * Whole-map changes of the editor: the size, flips and turns, and the symmetry copy. Every
 * coordinate on the map moves with its tiles (units, structures, objectives, events, dialogue).
 */

/** Changes the map size, keeping the top-left corner. What falls outside is dropped. */
export function resizeMap(m: MapDef, width: number, height: number): void {
  const w = clampSize(width);
  const h = clampSize(height);
  const tiles = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) tiles.push(x < m.width && y < m.height ? m.tiles[y * m.width + x]! : { terrain: 'plain' as TerrainId });
  }
  const fits = (x: number, y: number) => x < w && y < h;
  const oldUnits = m.units;
  m.tiles = tiles;
  m.width = w;
  m.height = h;
  m.units = oldUnits.filter((u) => fits(u.x, u.y));
  remapProtected(m, oldUnits);
  const stays = (x: number, y: number): [number, number] | null => (fits(x, y) ? [x, y] : null);
  // Structures that no longer fit leave their tiles behind as plains.
  for (const st of [...(m.structures ?? [])]) {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    if (!fits(st.x + sw - 1, st.y + sh - 1)) removeStructure(m, st);
  }
  for (const e of m.events ?? []) if (e.units) e.units = e.units.filter((u) => fits(u.x, u.y));
  for (const u of [...m.units, ...(m.events ?? []).flatMap((e) => e.units ?? [])]) moveTarget(u, stays);
  m.objectives = (m.objectives ?? []).flatMap((o): Objective[] => {
    if (o.type === 'reach') return fits(o.x, o.y) ? [o] : [];
    if (o.type === 'capture') {
      const tiles = o.tiles.filter((t) => fits(t.x, t.y));
      return tiles.length ? [{ ...o, tiles }] : [];
    }
    return [o];
  });
  moveDialogueTiles(m, stays);
  moveEventAndTargetTiles(m, stays);
}

/**
 * Moves (or drops, on null) the tiles of the events (those a held event waits for, a strike's, the
 * structure one needs) and the tiles a volcano hits, as the units: the map file refuses a whole list
 * with one tile off the map. An event whose held tiles all leave, or whose structure's tile leaves,
 * goes (without them it would run on its day, or every time); a strike off the map is dropped; a
 * volcano's day lists stay, even empty, so its cycle of days does not change.
 */
function moveEventAndTargetTiles(m: MapDef, at: (x: number, y: number) => [number, number] | null): void {
  if (m.events) {
    m.events = m.events.flatMap((e) => {
      const moved = moveEventTiles(e, at);
      return moved ? [moved] : [];
    });
    if (!m.events.length) delete m.events;
  }
  for (const st of m.structures ?? []) {
    if (!st.targets) continue;
    st.targets = st.targets.map((list) =>
      list.flatMap(([x, y]) => {
        const p = at(x, y);
        return p ? [p] : [];
      }),
    );
    if (st.targets.every((list) => !list.length)) delete st.targets;
  }
}

/** An event with its tiles moved, or null when it must go (see `moveEventAndTargetTiles`). */
function moveEventTiles(e: MapEvent, at: (x: number, y: number) => [number, number] | null): MapEvent | null {
  const out: MapEvent = { ...e };
  if (e.held) {
    const tiles = e.held.tiles.flatMap((t) => {
      const p = at(t.x, t.y);
      return p ? [{ x: p[0], y: p[1] }] : [];
    });
    if (!tiles.length) return null;
    out.held = { ...e.held, tiles };
  }
  if (e.whileStructure) {
    const p = at(e.whileStructure.x, e.whileStructure.y);
    if (!p) return null;
    out.whileStructure = { x: p[0], y: p[1] };
  }
  if (e.strike) {
    const p = at(e.strike.x, e.strike.y);
    if (p) out.strike = { ...e.strike, x: p[0], y: p[1] };
    else delete out.strike;
  }
  return out;
}

/** Moves (or drops, on null) the tiles mission dialogue points at. */
function moveDialogueTiles(m: MapDef, at: (x: number, y: number) => [number, number] | null): void {
  for (const d of m.dialogues ?? []) {
    for (const l of d.lines) {
      if (l.focus) {
        const p = at(l.focus.x, l.focus.y);
        if (p) l.focus = { x: p[0], y: p[1] };
        else delete l.focus;
      }
      if (l.marks) {
        const marks = l.marks.flatMap((t) => {
          const p = at(t.x, t.y);
          return p ? [{ x: p[0], y: p[1] }] : [];
        });
        if (marks.length) l.marks = marks;
        else delete l.marks;
      }
    }
  }
}

/** Whole-map transforms: flip left-right, flip top-bottom, half turn, quarter turn clockwise. */
export type MapTransform = 'flipH' | 'flipV' | 'rotate180' | 'rotateCW';

const FACING_AFTER: Record<MapTransform, Record<Facing, Facing>> = {
  flipH: { down: 'down', up: 'up', left: 'right', right: 'left' },
  flipV: { down: 'up', up: 'down', left: 'left', right: 'right' },
  rotate180: { down: 'up', up: 'down', left: 'right', right: 'left' },
  rotateCW: { down: 'left', up: 'right', left: 'up', right: 'down' },
};

function pointMap(op: MapTransform, w: number, h: number): (x: number, y: number) => [number, number] {
  switch (op) {
    case 'flipH':
      return (x, y) => [w - 1 - x, y];
    case 'flipV':
      return (x, y) => [x, h - 1 - y];
    case 'rotate180':
      return (x, y) => [w - 1 - x, h - 1 - y];
    case 'rotateCW':
      return (x, y) => [h - 1 - y, x];
  }
}

/**
 * Moves everything on the map (tiles, units, reinforcements, structures,
 * objective tiles). A quarter turn swaps width and height and drops the
 * structures that are not square (their tiles become plains).
 */
export function transformMap(m: MapDef, op: MapTransform): void {
  const w = m.width;
  const h = m.height;
  const at = pointMap(op, w, h);
  const nw = op === 'rotateCW' ? h : w;
  const nh = op === 'rotateCW' ? w : h;
  for (const st of [...(m.structures ?? [])]) {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    if (op === 'rotateCW' && sw !== sh) removeStructure(m, st);
  }
  const tiles: MapDef['tiles'] = new Array(nw * nh);
  m.tiles.forEach((t, i) => {
    const [x, y] = at(i % w, Math.floor(i / w));
    tiles[y * nw + x] = t;
  });
  m.tiles = tiles;
  const move = <T extends { x: number; y: number }>(p: T): T => {
    const [x, y] = at(p.x, p.y);
    return { ...p, x, y };
  };
  m.units = m.units.map(move);
  for (const e of m.events ?? []) if (e.units) e.units = e.units.map(move);
  for (const u of [...m.units, ...(m.events ?? []).flatMap((e) => e.units ?? [])]) moveTarget(u, at);
  for (const st of m.structures ?? []) {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    const [ax, ay] = at(st.x, st.y);
    const [bx, by] = at(st.x + sw - 1, st.y + sh - 1);
    st.x = Math.min(ax, bx);
    st.y = Math.min(ay, by);
    if (st.facing) st.facing = FACING_AFTER[op][st.facing];
  }
  m.objectives = m.objectives?.map((o): Objective => {
    if (o.type === 'reach') return move(o);
    if (o.type === 'capture') return { ...o, tiles: o.tiles.map(move) };
    return o;
  });
  moveDialogueTiles(m, at);
  moveEventAndTargetTiles(m, at);
  m.width = nw;
  m.height = nh;
}

/** Which mirror a symmetry uses: left half onto the right, top onto the bottom, or a half turn. */
export type Symmetry = 'h' | 'v' | 'point';

/**
 * Copies one half of the map onto the other, mirrored, for fair maps: the
 * left (or top, or first) half stays, the other half becomes its mirror
 * image with armies 1 and 2 (and 3 and 4) swapped. Structures that cross the
 * middle are removed; objectives and reinforcements are left as they are.
 */
export function mirrorMap(m: MapDef, sym: Symmetry): void {
  const op: MapTransform = sym === 'h' ? 'flipH' : sym === 'v' ? 'flipV' : 'rotate180';
  const at = pointMap(op, m.width, m.height);
  const w = m.width;
  const kept = (x: number, y: number) => {
    const [mx, my] = at(x, y);
    return y * w + x <= my * w + mx;
  };
  const swap = (o: number) => (o ^ 1) < m.players.length ? o ^ 1 : o;
  const copy = JSON.parse(JSON.stringify(m)) as MapDef;
  transformMap(copy, op);
  const fromCopy = (x: number, y: number) => !kept(x, y);
  const inHalf = (st: MapStructure, keep: boolean) => {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    for (let y = st.y; y < st.y + sh; y++) for (let x = st.x; x < st.x + sw; x++) if (kept(x, y) !== keep) return false;
    return true;
  };
  m.tiles = m.tiles.map((t, i) => {
    const x = i % w;
    const y = Math.floor(i / w);
    if (!fromCopy(x, y)) return t;
    const c = copy.tiles[i]!;
    return c.owner === undefined || c.owner === null ? c : { ...c, owner: swap(c.owner) };
  });
  const before = m.units;
  m.units = [
    ...m.units.filter((u) => kept(u.x, u.y)),
    ...copy.units.filter((u) => fromCopy(u.x, u.y)).map((u) => ({ ...u, owner: swap(u.owner) })),
  ];
  remapProtected(m, before);
  const structures = [
    ...(m.structures ?? []).filter((st) => inHalf(st, true)),
    ...(copy.structures ?? [])
      .filter((st) => inHalf(st, false))
      .map((st) => (st.owner === undefined ? st : { ...st, owner: swap(st.owner) })),
  ];
  if (structures.length) m.structures = structures;
  else delete m.structures;
  // Structure tiles left without their structure become plains.
  m.tiles.forEach((t, i) => {
    if (t.terrain === 'structure' && !structureAt(m, i % w, Math.floor(i / w))) m.tiles[i] = { terrain: 'plain' };
  });
}
