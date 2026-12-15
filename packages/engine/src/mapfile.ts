import { GAMES, TERRAINS, UNIT_TYPES, WEATHERS, LANDSCAPES, type TerrainId, type UnitTypeId } from './ids.js';
import { AI_ORDER_COUNT, AI_PROFILE_SET_COUNT, aiOrderHasTarget, isProperty, tileAt, type MapDef, type MapUnitPlacement, type UnitAi } from './state.js';
import { FACINGS, STRUCTURE_SIZE, STRUCTURE_TYPES, type MapStructure, type StructureType } from './structures.js';
import { cleanGbaAiProfile, GBA_AI_MODE_COUNT, type GbaUnitAi } from './gbaai.js';
import { validateCustomRules } from './custom.js';
import { DIALOGUE_LIMITS, type DialogueLine, type DialogueOrderTest, type DialogueWhen, type MapDialogue } from './dialogue.js';
import { createGame } from './game.js';
import { readScriptedTurns } from './scripted.js';
import type { MapEvent, Objective } from './objectives.js';
import { cargoFits } from './units.js';
import type { Ruleset } from './rules.js';

/**
 * Map files (JSON `MapDef`, ".awm.json"): reading an untrusted file and the
 * checks a map must pass before it is played or published. Shared by the
 * editor and the server, which runs the same checks on every published map.
 */

export const MIN_SIZE = 5;
export const MAX_SIZE = 50;
export const MAX_PLAYERS = 4;
/** Largest transport capacity allowed by custom rules (`LIMITS.unit.capacity`). */
const MAX_CARGO = 4;
export const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'] as const;

export class MapFileError extends Error {}

/** Something to fix before the map can be played, or worth knowing. */
export interface MapIssue {
  code:
    | 'onePlayer'
    | 'oneTeam'
    | 'playerEmpty'
    | 'unitTerrain'
    | 'unitUnknown'
    | 'cargo'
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
    else if (!canStand(rules, u.type, tileAt(m, u.x, u.y).terrain)) out.push({ code: 'unitTerrain', blocking: false, x: u.x, y: u.y, unit: u.type });
  }
  for (const u of [...m.units, ...(m.events ?? []).flatMap((e) => e.units ?? [])])
    if (rules.units[u.type] && !cargoFits(rules, u.type, u.cargo)) out.push({ code: 'cargo', blocking: true, x: u.x, y: u.y, unit: u.type });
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

/**
 * A placed unit's computer-player settings (Dual Strike's and the GBA mode),
 * checked (null when one is malformed); the target is kept for orders 8-10
 * only, as Map_PlacePredeployedUnits does.
 */
function unitAi(u: UnitAi & GbaUnitAi, w: number, h: number): (UnitAi & GbaUnitAi) | null {
  const out: UnitAi & GbaUnitAi = {};
  if (u.aiOrder !== undefined) {
    if (!isInt(u.aiOrder, 0, AI_ORDER_COUNT - 1)) return null;
    out.aiOrder = u.aiOrder;
  }
  if (u.aiTarget !== undefined) {
    const target = tileOf(u.aiTarget, w, h);
    if (!target) return null;
    if (aiOrderHasTarget(u.aiOrder)) out.aiTarget = target;
  }
  if (u.aiRoamsFar !== undefined) {
    if (typeof u.aiRoamsFar !== 'boolean') return null;
    out.aiRoamsFar = u.aiRoamsFar;
  }
  if (u.aiMode !== undefined) {
    if (!isInt(u.aiMode, 0, GBA_AI_MODE_COUNT - 1)) return null;
    out.aiMode = u.aiMode;
  }
  return out;
}

/** Rejects the file with the reason the editor shows (`MapFileError.message`). */
function fail(why: string): never {
  throw new MapFileError(why);
}

/** The map's size and player count, which bound every position and owner read after them. */
interface Bounds {
  w: number;
  h: number;
  nPlayers: number;
}

/**
 * Reads a map file (JSON `MapDef`), keeping only known fields; throws MapFileError when it is not a
 * usable map. The checks run in a fixed order, so a file with several faults always gets the same reason.
 */
export function parseMapFile(text: string): MapDef {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new MapFileError('notJson');
  }
  const { r, b, players } = readHeader(raw);
  const tiles = readTiles(r.tiles, b);
  if (!Array.isArray(r.units)) return fail('units');
  const rules = readRules(r.rules);
  const map: MapDef = {
    formatVersion: 1,
    name: typeof r.name === 'string' ? r.name.slice(0, 60) : '',
    width: b.w,
    height: b.h,
    tiles,
    units: r.units.map((u) => readUnit(u, b)),
    players: players.map(readPlayer),
    rules,
  };
  if (Array.isArray(r.structures)) map.structures = r.structures.map((st) => readStructure(st, b));
  if (typeof r.fog === 'boolean') map.fog = r.fog;
  if (r.weather && WEATHERS.includes(r.weather)) map.weather = r.weather;
  if (r.landscape && r.landscape !== 'normal' && LANDSCAPES.includes(r.landscape)) map.landscape = r.landscape;
  for (const k of ['startingFunds', 'fundsPerProperty', 'dayLimit', 'captureLimit'] as const) {
    const v = r[k];
    if (isInt(v, 0, 999990)) map[k] = v;
  }
  if (Array.isArray(r.objectives)) map.objectives = r.objectives.map((o) => objectiveOf(o, b.nPlayers, b.w, b.h)).filter((o) => o !== null);
  if (Array.isArray(r.events)) map.events = r.events.filter((e) => e && isInt(e.day, 1, 999)).map((e) => readEvent(e, b));
  if (isInt(r.aiProfileSet, 0, AI_PROFILE_SET_COUNT - 1)) map.aiProfileSet = r.aiProfileSet;
  if (r.aiSparesSeams === true) map.aiSparesSeams = true;
  const scripted = readScriptedTurns(r.scriptedTurns, b.nPlayers, b.w, b.h);
  if (scripted) map.scriptedTurns = scripted;
  if (Array.isArray(r.dialogues)) {
    const scenes = r.dialogues.slice(0, DIALOGUE_LIMITS.scenes).map((d) => cleanDialogue(d, b.nPlayers, b.w, b.h)).filter((d): d is MapDialogue => d !== null);
    if (scenes.length) map.dialogues = scenes;
  }
  return map;
}

/** The format version, then the size, then the player count: everything after is checked against them. */
function readHeader(raw: unknown): { r: Partial<MapDef>; b: Bounds; players: MapDef['players'] } {
  const r = raw as Partial<MapDef> | null;
  if (!r || typeof r !== 'object' || r.formatVersion !== 1) return fail('version');
  const { width: w, height: h, players } = r;
  if (!isInt(w, MIN_SIZE, MAX_SIZE) || !isInt(h, MIN_SIZE, MAX_SIZE)) return fail('size');
  if (!Array.isArray(players) || players.length < 2 || players.length > MAX_PLAYERS) return fail('players');
  return { r, b: { w, h, nPlayers: players.length }, players };
}

/** A property's owner: absent or null is neutral, anything else must be one of the map's players. */
function readOwner(o: unknown, b: Bounds): number | null {
  return o === null || o === undefined ? null : isInt(o, 0, b.nPlayers - 1) ? o : fail('owner');
}

function readTiles(tiles: MapDef['tiles'] | undefined, b: Bounds): MapDef['tiles'] {
  if (!Array.isArray(tiles) || tiles.length !== b.w * b.h) return fail('tiles');
  return tiles.map((t) => {
    if (!t || !TERRAINS.includes(t.terrain)) return fail('tiles');
    return isProperty(t.terrain) ? { terrain: t.terrain, owner: readOwner(t.owner, b) } : { terrain: t.terrain };
  });
}

/** A placed unit (on the map or in an event) and its cargo; any malformed field rejects the file. */
function readUnit(u: MapUnitPlacement, b: Bounds): MapUnitPlacement {
  const { w, h } = b;
  if (!u || !UNIT_TYPES.includes(u.type) || !isInt(u.x, 0, w - 1) || !isInt(u.y, 0, h - 1) || !isInt(u.owner, 0, b.nPlayers - 1)) fail('units');
  if (u.hp !== undefined && !isInt(u.hp, 1, 100)) fail('units');
  if (u.cargo !== undefined && (!Array.isArray(u.cargo) || u.cargo.length > MAX_CARGO)) fail('units');
  const ai = unitAi(u, w, h) ?? fail('units');
  const cargo = (u.cargo ?? []).map((c) => {
    if (!c || !UNIT_TYPES.includes(c.type) || (c.hp !== undefined && !isInt(c.hp, 1, 100))) fail('units');
    return { type: c.type, ...(c.hp !== undefined ? { hp: c.hp } : {}), ...(unitAi(c, w, h) ?? fail('units')) };
  });
  return { type: u.type, owner: u.owner, x: u.x, y: u.y, ...(u.hp !== undefined ? { hp: u.hp } : {}), ...ai, ...(cargo.length ? { cargo } : {}) };
}

/** The rules choice: a known base game and valid custom rules, else the file is rejected; unknown units are dropped. */
function readRules(rules: MapDef['rules'] | undefined): MapDef['rules'] {
  if (!rules || !GAMES.includes(rules.base)) return fail('rules');
  if (rules.custom && validateCustomRules(rules.custom).length) fail('rules');
  return {
    base: rules.base,
    ...(rules.units ? { units: Object.fromEntries(Object.entries(rules.units).filter(([k, g]) => UNIT_TYPES.includes(k as UnitTypeId) && GAMES.includes(g))) } : {}),
    ...(Array.isArray(rules.bannedUnits) ? { bannedUnits: rules.bannedUnits.filter((u) => UNIT_TYPES.includes(u)) } : {}),
    ...(rules.custom ? { custom: rules.custom } : {}),
  };
}

/** A player: an army name is required; an unknown army plays Orange Star and malformed optional fields are left out. */
function readPlayer(p: MapDef['players'][number]): MapDef['players'][number] {
  if (!p || typeof p.army !== 'string') fail('players');
  return {
    army: ARMIES.includes(p.army as (typeof ARMIES)[number]) ? p.army : ARMIES[0],
    ...(isInt(p.team, 0, 9) ? { team: p.team } : {}),
    ...(isInt(p.funds, 0, 999990) ? { funds: p.funds } : {}),
    ...(typeof p.co === 'string' ? { co: p.co } : {}),
    ...(typeof p.tagCo === 'string' ? { tagCo: p.tagCo } : {}),
    ...(typeof p.ai === 'boolean' ? { ai: p.ai } : {}),
    ...(p.powerLocked === true ? { powerLocked: true } : {}),
    ...gbaAiProfileOf(p.gbaAiProfile),
  };
}

/** A map object, which must lie wholly on the map. */
function readStructure(st: MapStructure, b: Bounds): MapStructure {
  const { w, h } = b;
  if (!st || !STRUCTURE_TYPES.includes(st.type) || !isInt(st.x, 0, w - 1) || !isInt(st.y, 0, h - 1)) fail('structures');
  const [sw, sh] = STRUCTURE_SIZE[st.type];
  if (st.x + sw > w || st.y + sh > h) fail('structures');
  const o = readOwner(st.owner, b);
  return {
    type: st.type,
    x: st.x,
    y: st.y,
    ...(st.facing && FACINGS.includes(st.facing) ? { facing: st.facing } : {}),
    ...(o !== null ? { owner: o } : {}),
    ...(isInt(st.countdown, 0, 99) ? { countdown: st.countdown } : {}),
    ...(isInt(st.interval, 1, 99) ? { interval: st.interval } : {}),
    ...targetsOf(st.targets, w, h),
  };
}

/** An event already known to have a valid day: its units are checked as the map's, its other fields kept when well formed. */
function readEvent(e: MapEvent, b: Bounds): MapEvent {
  const { w, h, nPlayers } = b;
  return {
    day: e.day,
    ...(isInt(e.player, 0, nPlayers - 1) ? { player: e.player } : {}),
    ...(isInt(e.every, 1, 99) ? { every: e.every } : {}),
    ...(Array.isArray(e.units) ? { units: e.units.map((u) => readUnit(u, b)) } : {}),
    ...(Array.isArray(e.funds) ? { funds: e.funds.filter((f) => isInt(f?.player, 0, nPlayers - 1) && isInt(f?.amount, 0, 999990)) } : {}),
    ...(e.kind === 'reinforcements' || e.kind === 'factory' ? { kind: e.kind } : {}),
    ...(e.weather && WEATHERS.includes(e.weather) ? { weather: e.weather } : {}),
    ...heldOf(e.held, nPlayers, w, h),
    ...(e.stopVolcanoes === true ? { stopVolcanoes: true } : {}),
  };
}

/** A player's GBA profile when it is well formed; a malformed one is left out (the computer then plays without it). */
function gbaAiProfileOf(v: unknown): Pick<MapDef['players'][number], 'gbaAiProfile'> {
  const profile = v === undefined ? null : cleanGbaAiProfile(v);
  return profile ? { gbaAiProfile: profile } : {};
}

const tileOf = (t: unknown, w: number, h: number) => {
  const o = t as { x?: unknown; y?: unknown } | null;
  return o && isInt(o.x, 0, w - 1) && isInt(o.y, 0, h - 1) ? { x: o.x, y: o.y } : null;
};

/** A `held` condition with a player of the map and tiles on it, all of them, else nothing. */
function heldOf(v: unknown, nPlayers: number, w: number, h: number): Pick<MapEvent, 'held'> {
  const r = v as { player?: unknown; tiles?: unknown } | null | undefined;
  if (!r || !isInt(r.player, 0, nPlayers - 1) || !Array.isArray(r.tiles) || !r.tiles.length) return {};
  const tiles = r.tiles.map((t) => tileOf(t, w, h)).filter((t) => t !== null);
  return tiles.length === r.tiles.length ? { held: { player: r.player, tiles } } : {};
}

/** Tile lists of a volcano's days the ROM readers give at most (`tileList` stops at 64 tiles; the games have 2 or 3 lists). */
const MAX_TARGET_LISTS = 16;
const MAX_TARGET_TILES = 64;

/** A volcano's tile lists when every list and every tile is on the map, else nothing (as `heldOf`: a malformed optional field is left out). */
function targetsOf(v: unknown, w: number, h: number): Pick<MapStructure, 'targets'> {
  if (!Array.isArray(v) || v.length > MAX_TARGET_LISTS) return {};
  const lists: [number, number][][] = [];
  for (const list of v) {
    if (!Array.isArray(list) || list.length > MAX_TARGET_TILES) return {};
    const tiles: [number, number][] = [];
    for (const t of list) {
      if (!Array.isArray(t) || t.length !== 2 || !isInt(t[0], 0, w - 1) || !isInt(t[1], 0, h - 1)) return {};
      tiles.push([t[0], t[1]]);
    }
    lists.push(tiles);
  }
  return { targets: lists };
}

/** Largest unit index a `protectUnit` objective may hold; whether that unit exists is `mapIssues`' "objective" issue. */
const MAX_UNIT_INDEX = MAX_SIZE * MAX_SIZE;

/**
 * An objective rebuilt with its type's fields only, or null when its type is unknown or one of its
 * fields is malformed (the objective is then left out, as before for a bad player). A `capture`
 * with no tile yet is kept: the editor saves it so, and `mapIssues` reports it as incomplete.
 */
function objectiveOf(v: unknown, nPlayers: number, w: number, h: number): Objective | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || !isInt(o.player, 0, nPlayers - 1)) return null;
  const player = o.player;
  const opt = (k: string, ok: boolean) => o[k] === undefined || ok;
  switch (o.type) {
    case 'destroyStructures':
      if (!opt('kind', STRUCTURE_TYPES.includes(o.kind as StructureType)) || !opt('count', isInt(o.count, 1, 99))) return null;
      return { type: o.type, player, ...(o.kind !== undefined ? { kind: o.kind as StructureType } : {}), ...(o.count !== undefined ? { count: o.count as number } : {}) };
    case 'destroySeams':
      return { type: o.type, player };
    case 'capture': {
      if (!Array.isArray(o.tiles) || o.tiles.length > w * h) return null;
      const tiles = o.tiles.map((t) => tileOf(t, w, h)).filter((t) => t !== null);
      return tiles.length === o.tiles.length ? { type: o.type, player, tiles } : null;
    }
    case 'reach':
      return isInt(o.x, 0, w - 1) && isInt(o.y, 0, h - 1) ? { type: o.type, player, x: o.x, y: o.y } : null;
    case 'day':
      if (!isInt(o.day, 1, 999) || !opt('turn', isInt(o.turn, 0, nPlayers - 1))) return null;
      return { type: o.type, player, day: o.day, ...(o.turn !== undefined ? { turn: o.turn as number } : {}) };
    case 'protectUnit':
      return isInt(o.unit, 0, MAX_UNIT_INDEX - 1) ? { type: o.type, player, unit: o.unit } : null;
    case 'eliminateType':
      return isInt(o.target, 0, nPlayers - 1) && UNIT_TYPES.includes(o.unit as UnitTypeId) ? { type: o.type, player, target: o.target, unit: o.unit as UnitTypeId } : null;
    default:
      return null;
  }
}

/** An End scene's groups of order tests (`DialogueOrderTest`), or undefined when there are none worth keeping. */
function cleanOrderTests(v: unknown): DialogueOrderTest[][] | undefined {
  if (!Array.isArray(v)) return undefined;
  const groups = v.slice(0, DIALOGUE_LIMITS.marks).flatMap((g: unknown) => {
    if (!Array.isArray(g)) return [];
    const tests = g.slice(0, DIALOGUE_LIMITS.marks).flatMap((t: unknown) => {
      const o = t as Partial<DialogueOrderTest> | null;
      if (!o || !UNIT_TYPES.includes(o.unit as UnitTypeId)) return [];
      return [{ unit: o.unit as UnitTypeId, ...(isInt(o.count, 2, 99) ? { count: o.count } : {}), ...(o.fewer === true ? { fewer: true } : {}) }];
    });
    return tests.length ? [tests] : [];
  });
  return groups.length ? groups : undefined;
}

/** AW2's list 3 moments (a tile owned, two armies meeting, orders given) and a cannon firing; null when malformed. */
function cleanListWhen(wh: Record<string, unknown>, nPlayers: number, w: number, h: number): DialogueWhen | null {
  const at = { ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...(isInt(wh.player, 0, nPlayers - 1) ? { player: wh.player } : {}) };
  if (wh.type === 'cannon') return { type: 'cannon', ...at };
  if (wh.type === 'orders') {
    const orders = cleanOrderTests(wh.orders);
    return orders ? { type: 'orders', orders, ...at } : null;
  }
  if (wh.type === 'meet') {
    const [a, b] = Array.isArray(wh.armies) ? wh.armies : [];
    const army = (v: unknown): v is string => ARMIES.includes(v as (typeof ARMIES)[number]);
    return army(a) && army(b) ? { type: 'meet', armies: [a, b], ...at } : null;
  }
  if (wh.type !== 'owns' || !Array.isArray(wh.tiles) || !isInt(wh.of, 0, nPlayers - 1)) return null;
  // A tile off the map leaves the scene out: fewer tiles would be another test.
  const tiles = wh.tiles.slice(0, DIALOGUE_LIMITS.marks).map((t) => tileOf(t, w, h));
  return tiles.length && tiles.every((t) => t !== null) ? { type: 'owns', tiles, of: wh.of, ...at, ...(wh.onTurn === true ? { onTurn: true } : {}) } : null;
}

function cleanDialogue(d: unknown, nPlayers: number, w: number, h: number): MapDialogue | null {
  const r = d as Partial<MapDialogue> | null;
  const wh = r?.when as Record<string, unknown> | undefined;
  if (!r || !wh || !Array.isArray(r.lines)) return null;
  const pl = (v: unknown) => (isInt(v, 0, nPlayers - 1) ? { player: v } : {});
  let when: DialogueWhen;
  if (wh.type === 'start') when = { type: 'start' };
  else if (wh.type === 'turn') when = { type: 'turn', ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  else if (wh.type === 'select' && UNIT_TYPES.includes(wh.unit as UnitTypeId)) when = { type: 'select', unit: wh.unit as UnitTypeId, ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  else if (wh.type === 'build') {
    const unit = UNIT_TYPES.includes(wh.unit as UnitTypeId) ? { unit: wh.unit as UnitTypeId } : {};
    when = { type: 'build', ...unit, ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  } else if (wh.type === 'capture') when = { type: wh.type, ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  else if (wh.type === 'endTurn') {
    const orders = cleanOrderTests(wh.orders);
    when = { type: 'endTurn', ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player), ...(orders ? { orders } : {}) };
  }
  else if (wh.type === 'meter' || wh.type === 'power' || wh.type === 'fuel' || wh.type === 'hurt') {
    const at = { ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player), ...(wh.onTurn === true ? { onTurn: true } : {}) };
    const of = isInt(wh.of, 0, nPlayers - 1) ? { of: wh.of } : {};
    if (wh.type === 'meter') when = { type: 'meter', ...(typeof wh.full === 'boolean' ? { full: wh.full } : {}), ...of, ...at };
    else if (wh.type === 'power') when = { type: 'power', ...of, ...at };
    else if (wh.type === 'hurt') when = { type: 'hurt', ...(UNIT_TYPES.includes(wh.unit as UnitTypeId) ? { unit: wh.unit as UnitTypeId } : {}), ...at };
    else when = { type: 'fuel', ...(UNIT_TYPES.includes(wh.unit as UnitTypeId) ? { unit: wh.unit as UnitTypeId } : {}), ...(wh.half === true ? { half: true } : {}), ...at };
  }
  else if (wh.type === 'end') when = { type: 'end', ...(isInt(wh.winner, 0, nPlayers - 1) ? { winner: wh.winner } : {}) };
  else {
    const read = cleanListWhen(wh, nPlayers, w, h);
    if (!read) return null;
    when = read;
  }
  const lines: DialogueLine[] = [];
  for (const l of r.lines.slice(0, DIALOGUE_LIMITS.lines)) {
    if (!l || typeof l.face !== 'string' || typeof l.text !== 'string') continue;
    const focus = l.focus && tileOf(l.focus, w, h);
    const marks = Array.isArray(l.marks) ? l.marks.slice(0, DIALOGUE_LIMITS.marks).map((t) => tileOf(t, w, h)).filter((t) => t !== null) : [];
    const conds = Array.isArray(l.if)
      ? l.if
          .filter((c) => c && Array.isArray(c.cos) && c.cos.length >= 1 && c.cos.length <= 2 && c.cos.every((k) => typeof k === 'string'))
          .map((c) => ({ ...pl(c.player), cos: c.cos.map((k) => k.slice(0, 40)), ...(c.tag === true ? { tag: true } : {}), ...(c.not === true ? { not: true } : {}) }))
      : [];
    lines.push({
      face: l.face.slice(0, 40),
      ...(isInt(l.mood, 0, 4) && l.mood ? { mood: l.mood } : {}),
      ...(l.right === true ? { right: true } : {}),
      text: l.text.slice(0, DIALOGUE_LIMITS.text),
      ...(focus ? { focus } : {}),
      ...(marks.length ? { marks } : {}),
      ...(isInt(l.song, 0, 9999) ? { song: l.song } : {}),
      ...(isInt(l.song, 0, 9999) && (l.songOf === 'aw1' || l.songOf === 'aw2') ? { songOf: l.songOf } : {}),
      ...(conds.length ? { if: conds } : {}),
    });
  }
  if (!lines.length) return null;
  return { when, lines, ...(r.repeat === true ? { repeat: true } : {}), ...(r.rom === true ? { rom: true } : {}) };
}
