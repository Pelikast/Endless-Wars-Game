import {
  createGame,
  createStructures,
  GAMES,
  isProperty,
  STRUCTURE_SIZE,
  STRUCTURE_TYPES,
  TERRAINS,
  UNIT_TYPES,
  validateCustomRules,
  WEATHERS,
  FACINGS,
  type Facing,
  type GameState,
  type MapDef,
  type MapStructure,
  type MapUnitPlacement,
  type Objective,
  type Ruleset,
  type StructureType,
  type TerrainId,
  type UnitTypeId,
} from '@awm/engine';

/**
 * Map editing without graphics: every change the editor makes to a `MapDef`,
 * the checks shown before testing or sharing a map, and reading a map file.
 * Functions change the map in place (the editor keeps snapshots for undo).
 */

export const MIN_SIZE = 5;
export const MAX_SIZE = 50;
export const MAX_PLAYERS = 4;
export const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'] as const;

export class MapFileError extends Error {}

const clampSize = (n: number) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(n) || MIN_SIZE));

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

const inside = (m: MapDef, x: number, y: number) => x >= 0 && y >= 0 && x < m.width && y < m.height;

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
  // Structures that no longer fit leave their tiles behind as plains.
  for (const st of [...(m.structures ?? [])]) {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    if (!fits(st.x + sw - 1, st.y + sh - 1)) removeStructure(m, st);
  }
  for (const e of m.events ?? []) if (e.units) e.units = e.units.filter((u) => fits(u.x, u.y));
  m.objectives = (m.objectives ?? []).flatMap((o): Objective[] => {
    if (o.type === 'reach') return fits(o.x, o.y) ? [o] : [];
    if (o.type === 'capture') {
      const tiles = o.tiles.filter((t) => fits(t.x, t.y));
      return tiles.length ? [{ ...o, tiles }] : [];
    }
    return [o];
  });
}

/** Keeps `protectUnit` objectives pointing at the same unit after `m.units` changed. */
function remapProtected(m: MapDef, before: MapUnitPlacement[]): void {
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

function removeStructure(m: MapDef, st: MapStructure): void {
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
  while (todo.length) {
    const i = todo.pop()!;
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

/** Units of the map itself, or of a scripted event (reinforcements). */
function unitList(m: MapDef, event: number | null): MapUnitPlacement[] {
  if (event === null) return m.units;
  const e = m.events?.[event];
  if (!e) return [];
  return (e.units ??= []);
}

export function unitAt(m: MapDef, x: number, y: number, event: number | null = null): MapUnitPlacement | undefined {
  return unitList(m, event).find((u) => u.x === x && u.y === y);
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
    list[old] = unit;
    if (event === null) for (const ob of m.objectives ?? []) if (ob.type === 'protectUnit' && ob.unit === old && ob.player !== owner) ob.player = owner;
  } else {
    list.push(unit);
  }
  return true;
}

export function removeUnit(m: MapDef, x: number, y: number, event: number | null = null): boolean {
  const list = unitList(m, event);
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
  m.players.splice(index, 1);
  return true;
}

/**
 * Engine-like state used only to draw the map in the editor (it has none of a
 * game's checks, so a map being built always draws).
 */
export function previewState(m: MapDef, rules: Ruleset): GameState {
  let id = 1;
  const units = m.units.map((u) => ({
    id: id++,
    type: u.type,
    owner: u.owner,
    x: u.x,
    y: u.y,
    hp: u.hp ?? 100,
    fuel: 0,
    ammo: 0,
    done: false,
    dived: false,
    capture: 0,
    cargo: [],
    carriedBy: null,
    paralysed: false,
  }));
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

/** Something to fix before the map can be played, or worth knowing. */
export interface MapIssue {
  code:
    | 'onePlayer'
    | 'oneTeam'
    | 'playerEmpty'
    | 'unitTerrain'
    | 'unitUnknown'
    | 'objective'
    | 'customRules'
    | 'engine'
    | 'noName';
  /** Blocking issues stop the map from being tested. */
  blocking: boolean;
  player?: number;
  x?: number;
  y?: number;
  unit?: UnitTypeId;
  detail?: string;
}

/** Can a unit of this type stand on this terrain (clear weather)? */
function canStand(rules: Ruleset, type: UnitTypeId, terrain: TerrainId): boolean {
  const u = rules.units[type];
  if (!u) return false;
  const cost = rules.moveCharts.default?.[u.moveType]?.[terrain];
  return cost !== undefined && cost >= 0;
}

export function mapIssues(m: MapDef, rules: Ruleset): MapIssue[] {
  const out: MapIssue[] = [];
  if (!m.name.trim()) out.push({ code: 'noName', blocking: false });
  if (m.players.length < 2) out.push({ code: 'onePlayer', blocking: true });
  const teams = new Set(m.players.map((p, i) => p.team ?? i));
  if (m.players.length >= 2 && teams.size < 2) out.push({ code: 'oneTeam', blocking: true });
  m.players.forEach((_, i) => {
    const hasUnit = m.units.some((u) => u.owner === i) || (m.events ?? []).some((e) => e.units?.some((u) => u.owner === i));
    const hasProperty = m.tiles.some((t) => t.owner === i && (t.terrain === 'hq' || t.terrain === 'base' || t.terrain === 'airport' || t.terrain === 'port'));
    if (!hasUnit && !hasProperty) out.push({ code: 'playerEmpty', blocking: true, player: i });
  });
  for (const u of m.units) {
    if (!rules.units[u.type]) out.push({ code: 'unitUnknown', blocking: true, x: u.x, y: u.y, unit: u.type });
    else if (!canStand(rules, u.type, m.tiles[u.y * m.width + u.x]!.terrain)) out.push({ code: 'unitTerrain', blocking: false, x: u.x, y: u.y, unit: u.type });
  }
  for (const o of m.objectives ?? []) {
    if (!m.players[o.player] || (o.type === 'capture' && !o.tiles.length) || (o.type === 'protectUnit' && !m.units[o.unit]))
      out.push({ code: 'objective', blocking: true, player: o.player });
  }
  if (m.rules.custom) {
    const errors = validateCustomRules(m.rules.custom, rules.cos);
    if (errors.length) out.push({ code: 'customRules', blocking: true, detail: errors.join('; ') });
  }
  if (!out.some((i) => i.blocking)) {
    try {
      createGame(m, rules, 1);
    } catch (e) {
      out.push({ code: 'engine', blocking: true, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Reads a map file (JSON `MapDef`), keeping only known fields; throws MapFileError when it is not a usable map. */
export function parseMapFile(text: string): MapDef {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new MapFileError('notJson');
  }
  const r = raw as Partial<MapDef>;
  const bad = (why: string): never => {
    throw new MapFileError(why);
  };
  if (!r || typeof r !== 'object' || r.formatVersion !== 1) bad('version');
  if (!isInt(r.width, MIN_SIZE, MAX_SIZE) || !isInt(r.height, MIN_SIZE, MAX_SIZE)) bad('size');
  const w = r.width!;
  const h = r.height!;
  if (!Array.isArray(r.players) || r.players.length < 2 || r.players.length > MAX_PLAYERS) bad('players');
  const nPlayers = r.players!.length;
  const owner = (o: unknown) => (o === null || o === undefined ? null : isInt(o, 0, nPlayers - 1) ? o : bad('owner'));
  if (!Array.isArray(r.tiles) || r.tiles.length !== w * h) bad('tiles');
  const tiles = r.tiles!.map((t) => {
    if (!t || !TERRAINS.includes(t.terrain)) bad('tiles');
    return isProperty(t.terrain) ? { terrain: t.terrain, owner: owner(t.owner) } : { terrain: t.terrain };
  });
  const unit = (u: MapUnitPlacement): MapUnitPlacement => {
    if (!u || !UNIT_TYPES.includes(u.type) || !isInt(u.x, 0, w - 1) || !isInt(u.y, 0, h - 1) || !isInt(u.owner, 0, nPlayers - 1)) bad('units');
    if (u.hp !== undefined && !isInt(u.hp, 1, 100)) bad('units');
    return { type: u.type, owner: u.owner, x: u.x, y: u.y, ...(u.hp !== undefined ? { hp: u.hp } : {}) };
  };
  if (!Array.isArray(r.units)) bad('units');
  const rules = r.rules;
  if (!rules || !GAMES.includes(rules.base)) bad('rules');
  if (rules!.custom && validateCustomRules(rules!.custom).length) bad('rules');
  const map: MapDef = {
    formatVersion: 1,
    name: typeof r.name === 'string' ? r.name.slice(0, 60) : '',
    width: w,
    height: h,
    tiles,
    units: r.units!.map(unit),
    players: r.players!.map((p) => {
      if (!p || typeof p.army !== 'string') bad('players');
      return {
        army: ARMIES.includes(p.army as (typeof ARMIES)[number]) ? p.army : ARMIES[0],
        ...(isInt(p.team, 0, 9) ? { team: p.team } : {}),
        ...(isInt(p.funds, 0, 999990) ? { funds: p.funds } : {}),
        ...(typeof p.co === 'string' ? { co: p.co } : {}),
        ...(typeof p.tagCo === 'string' ? { tagCo: p.tagCo } : {}),
        ...(typeof p.ai === 'boolean' ? { ai: p.ai } : {}),
      };
    }),
    rules: {
      base: rules!.base,
      ...(rules!.units ? { units: Object.fromEntries(Object.entries(rules!.units).filter(([k, g]) => UNIT_TYPES.includes(k as UnitTypeId) && GAMES.includes(g))) } : {}),
      ...(Array.isArray(rules!.bannedUnits) ? { bannedUnits: rules!.bannedUnits.filter((u) => UNIT_TYPES.includes(u)) } : {}),
      ...(rules!.custom ? { custom: rules!.custom } : {}),
    },
  };
  if (Array.isArray(r.structures)) {
    map.structures = r.structures.map((st) => {
      if (!st || !STRUCTURE_TYPES.includes(st.type) || !isInt(st.x, 0, w - 1) || !isInt(st.y, 0, h - 1)) bad('structures');
      const [sw, sh] = STRUCTURE_SIZE[st.type];
      if (st.x + sw > w || st.y + sh > h) bad('structures');
      const o = owner(st.owner);
      return {
        type: st.type,
        x: st.x,
        y: st.y,
        ...(st.facing && FACINGS.includes(st.facing) ? { facing: st.facing } : {}),
        ...(o !== null ? { owner: o } : {}),
        ...(isInt(st.countdown, 0, 99) ? { countdown: st.countdown } : {}),
        ...(isInt(st.interval, 1, 99) ? { interval: st.interval } : {}),
        ...(Array.isArray(st.targets) ? { targets: st.targets } : {}),
      };
    });
  }
  if (typeof r.fog === 'boolean') map.fog = r.fog;
  if (r.weather && WEATHERS.includes(r.weather)) map.weather = r.weather;
  for (const k of ['startingFunds', 'fundsPerProperty', 'dayLimit', 'captureLimit'] as const) {
    const v = r[k];
    if (isInt(v, 0, 999990)) map[k] = v;
  }
  if (Array.isArray(r.objectives)) map.objectives = r.objectives.filter((o) => o && typeof o.type === 'string' && isInt(o.player, 0, nPlayers - 1));
  if (Array.isArray(r.events)) {
    map.events = r.events
      .filter((e) => e && isInt(e.day, 1, 999))
      .map((e) => ({
        day: e.day,
        ...(isInt(e.player, 0, nPlayers - 1) ? { player: e.player } : {}),
        ...(isInt(e.every, 1, 99) ? { every: e.every } : {}),
        ...(Array.isArray(e.units) ? { units: e.units.map(unit) } : {}),
        ...(Array.isArray(e.funds) ? { funds: e.funds.filter((f) => isInt(f?.player, 0, nPlayers - 1) && isInt(f?.amount, 0, 999990)) } : {}),
        ...(e.kind === 'reinforcements' || e.kind === 'factory' ? { kind: e.kind } : {}),
        ...(e.weather && WEATHERS.includes(e.weather) ? { weather: e.weather } : {}),
      }));
  }
  return map;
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
