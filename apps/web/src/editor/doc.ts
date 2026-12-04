import {
  ARMIES,
  MAX_PLAYERS,
  MAX_SIZE,
  MIN_SIZE,
  cargoFits,
  DIALOGUE_LIMITS,
  createStructures,
  isProperty,
  STRUCTURE_SIZE,
  type Facing,
  type GameState,
  type MapDef,
  type MapDialogue,
  type MapStructure,
  type MapUnitPlacement,
  type Objective,
  type Ruleset,
  type StructureType,
  type TerrainId,
  type UnitTypeId,
} from '@awm/engine';
import { aiOf } from './unit-ai.js';

/**
 * Map editing without graphics: every change the editor makes to a `MapDef`,
 * the checks shown before testing or sharing a map, and reading a map file.
 * Functions change the map in place (the editor keeps snapshots for undo).
 */

// Reading map files and the checks before playing live in the engine (the server runs them too).
export { ARMIES, MAX_PLAYERS, MAX_SIZE, MIN_SIZE, MapFileError, mapIssues, parseMapFile, type MapIssue } from '@awm/engine';

export const clampSize = (n: number) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(n) || MIN_SIZE));

export function newMap(width: number, height: number, players = 2): MapDef {
  const w = clampSize(width);
  const h = clampSize(height);
  return {
    formatVersion: 1,
    name: '',
    width: w,
    height: h,
    tiles: Array.from({ length: w * h }, () => ({ terrain: 'plain' as TerrainId })),
    units: [],
    players: Array.from({ length: Math.max(2, Math.min(MAX_PLAYERS, players)) }, (_, i) => ({ army: ARMIES[i]!, team: i, ai: i > 0 })),
    rules: { base: 'awds' },
    startingFunds: 0,
    fundsPerProperty: 1000,
  };
}

export const inside = (m: MapDef, x: number, y: number) => x >= 0 && y >= 0 && x < m.width && y < m.height;

// ---- Mission dialogue ----

/** A new scene: the briefing, with one empty line. */
export function newScene(face: string): MapDialogue {
  return { when: { type: 'start' }, lines: [{ face, text: '' }] };
}

/** A line's text as the editor shows it: a new page of the box ("\f") is a blank line. */
export const lineToText = (text: string): string => text.replace(/\f/g, '\n\n');

/** What was typed, as a line's text: blank lines start a new page. */
export function textToLine(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .replace(/\n{2,}/g, '\f')
    .slice(0, DIALOGUE_LIMITS.text);
}

/** Moves a scene or a line up (-1) or down (+1) in its list. */
export function moveItem<T>(list: T[], i: number, by: -1 | 1): boolean {
  const j = i + by;
  const a = list[i];
  const b = list[j];
  if (!a || !b) return false;
  list[i] = b;
  list[j] = a;
  return true;
}

/** Keeps `protectUnit` objectives pointing at the same unit after `m.units` changed. */
export function remapProtected(m: MapDef, before: MapUnitPlacement[]): void {
  if (!m.objectives?.length) return;
  m.objectives = m.objectives.flatMap((o): Objective[] => {
    if (o.type !== 'protectUnit') return [o];
    const i = m.units.indexOf(before[o.unit]!);
    return i >= 0 ? [{ ...o, unit: i }] : [];
  });
}

export function structureAt(m: MapDef, x: number, y: number): MapStructure | undefined {
  return m.structures?.find((st) => {
    const [w, h] = STRUCTURE_SIZE[st.type];
    return x >= st.x && y >= st.y && x < st.x + w && y < st.y + h;
  });
}

export function removeStructure(m: MapDef, st: MapStructure): void {
  const [w, h] = STRUCTURE_SIZE[st.type];
  for (let y = st.y; y < st.y + h; y++) {
    for (let x = st.x; x < st.x + w; x++) if (inside(m, x, y)) m.tiles[y * m.width + x] = { terrain: 'plain' };
  }
  m.structures = m.structures!.filter((s) => s !== st);
  if (!m.structures.length) delete m.structures;
}

/** Paints one tile; `owner` only sticks on properties. Painting over a structure removes it. */
export function paintTile(m: MapDef, x: number, y: number, terrain: TerrainId, owner: number | null = null): boolean {
  if (!inside(m, x, y) || terrain === 'structure') return false;
  const st = structureAt(m, x, y);
  if (st) removeStructure(m, st);
  const tile = isProperty(terrain) ? { terrain, owner } : { terrain };
  const i = y * m.width + x;
  const old = m.tiles[i]!;
  if (old.terrain === tile.terrain && (old.owner ?? null) === (tile.owner ?? null) && !st) return false;
  m.tiles[i] = tile;
  return true;
}

/** Paints the connected area of the same terrain and owner as (x, y). */
export function fillArea(m: MapDef, x: number, y: number, terrain: TerrainId, owner: number | null = null): number {
  if (!inside(m, x, y) || terrain === 'structure') return 0;
  const start = m.tiles[y * m.width + x]!;
  if (start.terrain === 'structure') return paintTile(m, x, y, terrain, owner) ? 1 : 0;
  const same = (i: number) => m.tiles[i]!.terrain === start.terrain && (m.tiles[i]!.owner ?? null) === (start.owner ?? null);
  const seen = new Set<number>([y * m.width + x]);
  const todo = [y * m.width + x];
  let n = 0;
  for (let i = todo.pop(); i !== undefined; i = todo.pop()) {
    const tx = i % m.width;
    const ty = Math.floor(i / m.width);
    if (paintTile(m, tx, ty, terrain, owner)) n++;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = tx + dx;
      const ny = ty + dy;
      const j = ny * m.width + nx;
      if (inside(m, nx, ny) && !seen.has(j) && same(j)) {
        seen.add(j);
        todo.push(j);
      }
    }
  }
  return n;
}

/**
 * Units of the map itself, or of a scripted event (reinforcements). An event
 * without units gives a fresh empty array: reading or removing never adds a list to it.
 */
export function unitsOf(m: MapDef, event: number | null): MapUnitPlacement[] {
  return event === null ? m.units : (m.events?.[event]?.units ?? []);
}

/** Like `unitsOf`, for adding units: an event without units gets an empty list. */
export function unitList(m: MapDef, event: number | null): MapUnitPlacement[] {
  if (event === null) return m.units;
  const e = m.events?.[event];
  if (!e) return [];
  return (e.units ??= []);
}

export function unitAt(m: MapDef, x: number, y: number, event: number | null = null): MapUnitPlacement | undefined {
  return unitsOf(m, event).find((u) => u.x === x && u.y === y);
}

/** Puts a unit on a tile (replacing the one there). Not on structures. */
export function placeUnit(m: MapDef, x: number, y: number, type: UnitTypeId, owner: number, hp = 100, event: number | null = null): boolean {
  if (!inside(m, x, y) || structureAt(m, x, y) || !m.players[owner]) return false;
  const list = unitList(m, event);
  const old = list.findIndex((u) => u.x === x && u.y === y);
  const unit: MapUnitPlacement = { type, owner, x, y, ...(hp !== 100 ? { hp } : {}) };
  if (old >= 0) {
    const o = list[old]!;
    if (o.type === type && o.owner === owner && (o.hp ?? 100) === hp) return false;
    // Same transport with another owner or HP keeps its cargo, the same type its computer-player settings.
    if (o.type === type && o.cargo) unit.cargo = o.cargo;
    if (o.type === type) Object.assign(unit, aiOf(o));
    list[old] = unit;
    if (event === null) for (const ob of m.objectives ?? []) if (ob.type === 'protectUnit' && ob.unit === old && ob.player !== owner) ob.player = owner;
  } else {
    list.push(unit);
  }
  return true;
}

/** Loads a unit into the transport of the same owner on this tile, when the rules let it board and there is room. */
export function boardUnit(m: MapDef, rules: Ruleset, x: number, y: number, type: UnitTypeId, owner: number, hp = 100, event: number | null = null): boolean {
  const tr = unitAt(m, x, y, event);
  if (!tr || tr.owner !== owner) return false;
  const cargo = [...(tr.cargo ?? []), { type, ...(hp !== 100 ? { hp } : {}) }];
  if (!cargoFits(rules, tr.type, cargo)) return false;
  tr.cargo = cargo;
  return true;
}

/** Takes the i-th loaded unit out of the transport on this tile. */
export function unloadCargo(m: MapDef, x: number, y: number, i: number, event: number | null = null): boolean {
  const tr = unitAt(m, x, y, event);
  if (!tr?.cargo?.[i]) return false;
  tr.cargo.splice(i, 1);
  if (!tr.cargo.length) delete tr.cargo;
  return true;
}

export function removeUnit(m: MapDef, x: number, y: number, event: number | null = null): boolean {
  const list = unitsOf(m, event);
  const i = list.findIndex((u) => u.x === x && u.y === y);
  if (i < 0) return false;
  const before = [...list];
  list.splice(i, 1);
  if (event === null) remapProtected(m, before);
  return true;
}

/** Places a Black Hole structure with its top-left tile at (x, y); its tiles become `structure`. */
export function placeStructure(m: MapDef, type: StructureType, x: number, y: number, owner: number | null, facing: Facing = 'down'): boolean {
  const [w, h] = STRUCTURE_SIZE[type];
  if (!inside(m, x, y) || !inside(m, x + w - 1, y + h - 1)) return false;
  for (let ty = y; ty < y + h; ty++) {
    for (let tx = x; tx < x + w; tx++) {
      const other = structureAt(m, tx, ty);
      if (other) removeStructure(m, other);
      removeUnit(m, tx, ty);
    }
  }
  for (let ty = y; ty < y + h; ty++) for (let tx = x; tx < x + w; tx++) m.tiles[ty * m.width + tx] = { terrain: 'structure' };
  const st: MapStructure = { type, x, y };
  if (type === 'minicannon' || type === 'blackCannon') st.facing = facing;
  if (owner !== null && m.players[owner]) st.owner = owner;
  (m.structures ??= []).push(st);
  return true;
}

/** Eraser: the unit on the tile, else the structure, else the terrain back to plain. */
export function eraseAt(m: MapDef, x: number, y: number, event: number | null = null): boolean {
  if (removeUnit(m, x, y, event)) return true;
  if (event !== null) return false;
  const st = structureAt(m, x, y);
  if (st) {
    removeStructure(m, st);
    return true;
  }
  return paintTile(m, x, y, 'plain');
}

export function addPlayer(m: MapDef): boolean {
  if (m.players.length >= MAX_PLAYERS) return false;
  const used = new Set(m.players.map((p) => p.army));
  const army = ARMIES.find((a) => !used.has(a)) ?? ARMIES[0];
  m.players.push({ army, team: Math.max(...m.players.map((p, i) => p.team ?? i)) + 1, ai: true });
  return true;
}

/** Removes a player with everything it owns; later players move up one slot. */
export function removePlayer(m: MapDef, index: number): boolean {
  if (m.players.length <= 2 || !m.players[index]) return false;
  const shift = (p: number) => (p > index ? p - 1 : p);
  const before = m.units;
  m.units = m.units.filter((u) => u.owner !== index).map((u) => ({ ...u, owner: shift(u.owner) }));
  // protectUnit indexes: map old index -> new index by position.
  const kept = before.map((u, i) => (u.owner !== index ? i : -1)).filter((i) => i >= 0);
  m.tiles = m.tiles.map((t) => (t.owner === undefined || t.owner === null ? t : { ...t, owner: t.owner === index ? null : shift(t.owner) }));
  for (const st of m.structures ?? []) {
    if (st.owner === index) delete st.owner;
    else if (st.owner !== undefined) st.owner = shift(st.owner);
  }
  m.objectives = (m.objectives ?? []).flatMap((o): Objective[] => {
    if (o.player === index || (o.type === 'eliminateType' && o.target === index)) return [];
    const n = { ...o, player: shift(o.player) } as Objective;
    if (n.type === 'eliminateType') n.target = shift(n.target);
    if (n.type === 'day' && n.turn !== undefined) n.turn = n.turn === index ? undefined : shift(n.turn);
    if (n.type === 'protectUnit') {
      const k = kept.indexOf(n.unit);
      if (k < 0) return [];
      n.unit = k;
    }
    return [n];
  });
  m.events = (m.events ?? []).flatMap((e) => {
    if ((e.player ?? 0) === index) return [];
    return [
      {
        ...e,
        ...(e.player !== undefined ? { player: shift(e.player) } : {}),
        ...(e.units ? { units: e.units.filter((u) => u.owner !== index).map((u) => ({ ...u, owner: shift(u.owner) })) } : {}),
        ...(e.funds ? { funds: e.funds.filter((f) => f.player !== index).map((f) => ({ ...f, player: shift(f.player) })) } : {}),
      },
    ];
  });
  m.dialogues = (m.dialogues ?? []).flatMap((d): MapDialogue[] => {
    const w = { ...d.when };
    if (w.type !== 'start' && w.type !== 'end') {
      if (w.player === index) return [];
      if (w.player !== undefined) w.player = shift(w.player);
      // Meter and power scenes may watch another player's CO.
      if (w.type === 'meter' || w.type === 'power') {
        if (w.of === index) return [];
        if (w.of !== undefined) w.of = shift(w.of);
      }
    } else if (w.type === 'end' && w.winner !== undefined) {
      if (w.winner === index) return [];
      w.winner = shift(w.winner);
    }
    const lines = d.lines.flatMap((l) => {
      if (!l.if) return [l];
      if (l.if.some((c) => c.player === index)) return [];
      return [{ ...l, if: l.if.map((c) => (c.player !== undefined ? { ...c, player: shift(c.player) } : c)) }];
    });
    return lines.length ? [{ ...d, when: w, lines }] : [];
  });
  if (!m.dialogues.length) delete m.dialogues;
  m.players.splice(index, 1);
  return true;
}

/**
 * Engine-like state used only to draw the map in the editor (it has none of a
 * game's checks, so a map being built always draws).
 */
export function previewState(m: MapDef, rules: Ruleset): GameState {
  let id = 1;
  const units: GameState['units'] = [];
  const add = (u: { type: UnitTypeId; hp?: number }, owner: number, x: number, y: number, carriedBy: number | null) => {
    const unit: GameState['units'][number] = {
      id: id++,
      type: u.type,
      owner,
      x,
      y,
      hp: u.hp ?? 100,
      fuel: 0,
      ammo: 0,
      done: false,
      dived: false,
      capture: 0,
      cargo: [],
      carriedBy,
      paralysed: false,
    };
    units.push(unit);
    return unit;
  };
  for (const u of m.units) {
    const tr = add(u, u.owner, u.x, u.y, null);
    for (const c of u.cargo ?? []) tr.cargo.push(add(c, u.owner, u.x, u.y, tr.id).id);
  }
  return {
    width: m.width,
    height: m.height,
    tiles: m.tiles.map((t) => ({ terrain: t.terrain, owner: t.owner ?? null, capturePoints: 20, hp: 0 })),
    units,
    nextUnitId: id,
    structures: createStructures(m.structures, rules),
    players: m.players.map((p, i) => ({
      index: i,
      army: p.army,
      team: p.team ?? i,
      funds: 0,
      co: null,
      charge: 0,
      powerState: 'none',
      powerUses: 0,
      powerFirepower: 0,
      powerDefense: 0,
      ai: false,
      defeated: false,
      tag: null,
      tagHalf: null,
    })),
    current: 0,
    day: 1,
    weather: m.weather ?? 'clear',
    weatherDaysLeft: 0,
    defaultWeather: m.weather ?? 'clear',
    fog: false,
    rng: [1, 2, 3, 4],
    fundsPerProperty: m.fundsPerProperty ?? 1000,
    dayLimit: null,
    captureLimit: null,
    winnerTeam: null,
    objectives: [],
    events: [],
    objectiveUnits: [],
    stats: { unitsLost: [], unitsBuilt: [], damageDealt: [] },
  };
}

/** A map file to download: indented JSON. */
export function mapFileText(m: MapDef): string {
  return JSON.stringify(m, null, 1);
}

/** File name for an exported map ("My map" -> "my-map.awm.json"). */
export function mapFileName(m: MapDef): string {
  const slug = m.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'map'}.awm.json`;
}
