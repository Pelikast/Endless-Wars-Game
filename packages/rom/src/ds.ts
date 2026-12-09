import { findTileLists, HANDLED_STRUCTURES, toMapStructures } from './structures.js';
import { AI_PROFILE_SET_COUNT, aiOrderHasTarget, LANDSCAPES, type MapCargo, type MapDef, type MapTile, type MapUnitPlacement, type TerrainId, type UnitAi, type Weather } from '@awm/engine';
import { longestRun, lz77, lz77Size, type GbaRom } from './bytes.js';
import { ARMIES, mapTileIds, UNITS, validArmies } from './gba.js';
import { readDsScript, type DsCode } from './dsscript.js';
import { readDsDialogues } from './dsdialogue.js';
import { lz77File, type NdsRom } from './nds.js';
import { RomError, withRank, type MissionGroup, type MissionIssue, type MissionStructure, type RomMission, type StructureKind } from './types.js';

/**
 * Dual Strike map header table (Ov000_gMapHeaders, ov000 0x022dbd28 in the US
 * ROM, 0xA0 bytes per entry, indexed by map id). Field names follow the
 * sturmds decompilation (include/game/map_header.h); details in
 * docs/research/README.md. Maps and unit lists are data of overlay 0, the
 * tile code -> terrain table is the file /bmap/003.
 */
const STRIDE = 0xa0;
const F = {
  script: 0x00,
  variants: 0x10,
  name: 0x14,
  tileset: 0x1a,
  weather: 0x1b,
  fog: 0x1c,
  players: 0x24,
  mapCase: 0x26,
  /** Speed par days, normal then hard (BattleScore_Speed). */
  par: 0x2c,
  dayLimit: 0x30,
  propertyGoal: 0x34,
  /** Countdown (state) and interval (startState) of the cannons (Map_DrawSpecialTerrain). */
  structureCountdown: 0x28,
  structureInterval: 0x2a,
  /** AI profile set (MapHeader.unk_41, AiProfile_BuildForPlayer). */
  aiProfileSet: 0x41,
  /** Bit 0: the computer leaves pipe seams alone (MapHeader.unk_42, func_0209dec0). */
  aiFlags: 0x42,
  maps: 0x44,
  units: 0x4c,
  cos: 0x54,
  armies: 0x88,
  teams: 0x8d,
} as const;
const CASE_NONE = 0xffff;
/** Largest unpacked map the game allocates for (MapDataBuffer). */
const MAX_MAP = 0xa14;

/** CO ids of Dual Strike (enum CoId), 1-based; 0x1C = the player picks; bit 7 = Black Hole clone. */
export const DS_COS = [
  null, 'nell', 'andy', 'max', 'olaf', 'sami', 'grit', 'kanbei', 'sonja', 'eagle', 'drake', 'vonBolt',
  'jugger', 'lash', 'koal', 'hawke', 'hachi', 'colin', 'jess', 'sensei', 'jake', 'rachel', 'sasha',
  'javier', 'grimm', 'kindle', 'flak', 'adder',
] as const;

export const DS_DEFAULT_CO: Record<string, string> = {
  orangeStar: 'andy',
  blueMoon: 'olaf',
  greenEarth: 'eagle',
  yellowComet: 'kanbei',
  blackHole: 'hawke',
};

const WEATHERS: Weather[] = ['clear', 'snow', 'rain', 'sandstorm'];

/** Terrain ids 0..22 (enum TerrainId); 9 is the body of a large object. */
const TERRAIN_CODES: (TerrainId | null)[] = [
  null, 'plain', 'river', 'mountain', 'wood', 'road', 'city', 'sea', 'hq', 'structure', 'airport',
  'port', 'bridge', 'shoal', 'base', 'pipe', 'pipeSeam', 'silo', 'siloUsed', 'reef', 'lab', null, 'comTower',
];
const PROPERTIES: ReadonlySet<TerrainId> = new Set(['city', 'base', 'airport', 'port', 'hq', 'lab', 'comTower']);

/** Terrain ids 21..31: the structure on its centre tile; the owner bits give the facing where there is one. */
const STRUCTURE_CODES: Record<number, [StructureKind | null, boolean?]> = {
  21: ['minicannon', true],
  23: ['blackCrystal'],
  24: ['grandBolt'],
  25: ['laser'],
  26: ['blackCannon', true],
  /** Body of the Grand Bolt (and a destroyed weak point). */
  27: [null],
  /** The owner bits pick its tile list (variant). */
  28: ['volcano', true],
  29: ['blackObelisk'],
  30: ['deathray'],
  /** Missile platform / fortress: scenery with no HP in the game too. */
  31: [null],
};
const GRAND_BOLT_WEAK_POINT = 24;

/** The second map of a battle on two maps: case 1 in the campaign, 8 in the War Room. */
const isSecondFront = (c: number) => c === 1 || c === 8;

function mapCaseGroup(c: number): MissionGroup | null {
  if (c === 0 || c === 1) return 'campaign';
  if (c >= 2 && c <= 6) return 'versus';
  if (c === 7 || c === 8) return 'warRoom';
  return null; // 9 Survival, 10 Design Room, 0xFFFF map 0
}

function isEntry(ov: GbaRom, e: number): boolean {
  const map = ov.ptrAt(e + F.maps);
  if (map === null) return false;
  const size = lz77Size(ov, map);
  if (size < 6 || size > MAX_MAP || size % 2 !== 0) return false;
  const players = ov.u8(e + F.players);
  // Army bytes are indexed by map slot (1-based): slot 0's byte is unused.
  return players >= 2 && players <= 4 && ov.u16(e + F.mapCase) <= 9 && validArmies(ov, e + F.armies + 1, players);
}

/** Longest run of map headers in ov000; returns the offset of map id 0. */
export function findTable(ov: GbaRom): { start: number; count: number } | null {
  const best = longestRun(ov, STRIDE, (off) => isEntry(ov, off));
  if (!best || best.count < 50) return null;
  // Map 0 has no map data (case 0xFFFF): the run starts at map 1.
  if (best.start >= STRIDE && ov.u16(best.start - STRIDE + F.mapCase) === CASE_NONE) {
    return { start: best.start - STRIDE, count: best.count + 1 };
  }
  return best;
}

/**
 * Text banks (gTextBanks): `{u32 firstId, strings*}` sorted by first id going
 * down; Text_Get takes the first bank at or below an id and indexes its
 * strings with the low 24 bits.
 */
export function findTextBanks(ov: GbaRom): [number, number][] {
  let best: [number, number][] = [];
  for (let off = 0; off + 16 <= ov.size; off += 4) {
    const banks: [number, number][] = [];
    let prev = Infinity;
    for (let k = 0; ; k++) {
      const id = ov.u32(off + k * 8);
      const strings = ov.ptrAt(off + k * 8 + 4);
      if (strings === null || id >= prev || id & 0xffffff) break;
      banks.push([id, strings]);
      prev = id;
    }
    if (banks.length > best.length) best = banks;
    if (banks.length > 1) off += banks.length * 8 - 4;
  }
  return best.length >= 8 ? best : [];
}

/** File offset of text `id` (Text_Get), or null. */
function textAt(ov: GbaRom, banks: [number, number][], id: number): number | null {
  const bank = banks.find(([first]) => first <= id);
  return bank ? ov.ptrAt(bank[1] + (id & 0xffffff) * 4) : null;
}

function text(ov: GbaRom, banks: [number, number][], id: number): string {
  const at = textAt(ov, banks, id);
  return at === null ? '' : ov.cString(at).trim();
}

/** A dialogue text: its line breaks (0x0D) as "\n", page breaks (0x0F) as "\f". */
export function dialogueText(ov: GbaRom, banks: [number, number][], id: number): string | null {
  const at = textAt(ov, banks, id);
  if (at === null) return null;
  let s = '';
  for (let i = at; i < at + 4096 && i < ov.size; i++) {
    const c = ov.u8(i);
    if (c === 0) break;
    if (c === 0x0d) s += '\n';
    else if (c === 0x0f) s += '\f';
    else if (c >= 0x20) s += String.fromCharCode(c);
  }
  return s.replace(/ +(?=[\n\f])/g, '').replace(/[\f\n\s]+$/, '') || null;
}

/**
 * `tileTable` is the unpacked `/bmap/003` (tile code -> terrain byte); `onMap` sees each map's
 * tile codes (to learn how the game draws them).
 */
export function readDs(nds: NdsRom, tileTable: Uint8Array | null, onMap?: (ids: Uint16Array, w: number, h: number) => void): RomMission[] {
  const ov = nds.overlay(0);
  const table = ov && findTable(ov);
  if (!ov || !table || !tileTable) throw new RomError('tablesNotFound', 'Dual Strike map table not found');
  // The Grand Bolt map has its own table: it turns many sea and river codes into the Bolt.
  const boltCodes = nds.file('bmap/002');
  const boltTable = (boltCodes && lz77File(boltCodes)) ?? tileTable;
  const banks = findTextBanks(ov);
  const textOf = (id: number) => dialogueText(ov, banks, id);
  // The volcano's tile lists by variant (data_02167e98 in the main ARM9; variant 0 hits nothing).
  const arm9 = nds.arm9();
  const volcano = findTileLists(arm9, 3, true);
  // Map scripts live in overlay 1 and call functions there and in the main ARM9.
  const ov1 = nds.overlay(1);
  const code: DsCode = { at: (a) => (ov1?.isPtr(a) ? ov1 : arm9.isPtr(a) ? arm9 : ov.isPtr(a) ? ov : null) };

  const missions: RomMission[] = [];
  for (let id = 0; id < table.count; id++) {
    const e = table.start + id * STRIDE;
    const mapCase = ov.u16(e + F.mapCase);
    const g = mapCaseGroup(mapCase);
    if (!g || !isEntry(ov, e)) continue;
    const name = text(ov, banks, ov.u32(e + F.name)) || `Map ${id}`;
    // Battles on two maps: the second map's header says case 1 (campaign) or 8 (War Room: Jelly Island DS...).
    const second = ov.u16(e + F.variants);
    const twoFronts =
      isSecondFront(mapCase) ||
      ((mapCase === 0 || mapCase === 7) && second > 0 && second < table.count && isSecondFront(ov.u16(table.start + second * STRIDE + F.mapCase)));
    for (const hard of g === 'campaign' ? [false, true] : [false]) {
      if (hard && ov.u32(e + F.maps + 4) === 0 && ov.u32(e + F.units + 4) === 0) continue;
      const m = readEntry(ov, e, { id, group: g, name, hard, tileTable, boltTable, volcano, code, second: isSecondFront(mapCase), onMap, textOf });
      if (!m) continue;
      if (twoFronts) m.issues.push({ type: 'twoFronts', second: mapCase === 1 });
      missions.push(m);
    }
  }
  return missions;
}

interface EntryInfo {
  id: number;
  group: MissionGroup;
  name: string;
  hard: boolean;
  tileTable: Uint8Array;
  boltTable: Uint8Array;
  volcano: [number, number][][] | null;
  code: DsCode;
  /** Second map of a two-front battle (its script groups are the "second map" ones). */
  second: boolean;
  /** A dialogue text by id. */
  textOf: (id: number) => string | null;
  /** Gets each map's tile codes (to learn how the game draws them). */
  onMap?: (ids: Uint16Array, w: number, h: number) => void;
}

export function decodeDsTiles(ids: Uint16Array, w: number, table: Uint8Array, players: number) {
  const tiles: MapTile[] = [];
  const structures: MissionStructure[] = [];
  for (let i = 0; i < ids.length; i++) {
    const byte = table[ids[i]! & 0x3ff] ?? 0;
    const code = byte & 0x1f;
    const slot = byte >> 5;
    const special = STRUCTURE_CODES[code];
    if (special) {
      const [kind, facing] = special;
      if (kind) structures.push({ kind, x: i % w, y: Math.floor(i / w), ...(facing ? { dir: slot } : {}) });
      tiles.push({ terrain: 'structure' });
      continue;
    }
    const terrain = TERRAIN_CODES[code] ?? 'plain';
    if (PROPERTIES.has(terrain)) tiles.push({ terrain, owner: slot >= 1 && slot <= players ? slot - 1 : null });
    else tiles.push({ terrain });
  }
  return { tiles, structures };
}

/** Orders 0-10 fit the 4-bit MapUnit.aiOrder; a romhack's larger byte is left out. */
const AI_ORDERS = 11;

/**
 * A row's computer-player settings as Map_PlacePredeployedUnits sets them:
 * aiOrder, the target tile for orders 8-10 only (others get none), and
 * `unk_0c_4 = row.unk_0a` (searches far). Every row of the US ROM has
 * unk_0a = 1.
 */
function rowAi(ov: GbaRom, off: number, w: number, h: number): UnitAi {
  const order = ov.u8(off + 9);
  if (order >= AI_ORDERS) return {};
  const x = ov.u8(off + 11);
  const y = ov.u8(off + 12);
  const target = aiOrderHasTarget(order) && x < w && y < h ? { aiTarget: { x, y } } : {};
  return { aiOrder: order, ...target, aiRoamsFar: ov.u8(off + 10) !== 0 };
}

/**
 * Pre-deployed units, 13-byte rows (PredeployedUnit): `FE slot` starts an
 * army, `FF` ends the list; otherwise x, y, type, flags, HP, ammo, fuel,
 * cargo[2], AI order, unk_0a, AI target x, y.
 * Carried units (flag 0x08) sit on their transport's tile and are loaded in it.
 * Returns the units and how many carried units found no transport.
 */
function readUnits(ov: GbaRom, off: number, players: number, w: number, h: number) {
  const units: MapUnitPlacement[] = [];
  const aboard: { owner: number; x: number; y: number; cargo: MapCargo }[] = [];
  let slot = 0;
  for (let i = 0; i < 600 && off + 13 <= ov.size; i++, off += 13) {
    const x = ov.u8(off);
    if (x === 0xff) break;
    if (x === 0xfe) {
      slot = ov.u8(off + 1);
      continue;
    }
    const y = ov.u8(off + 1);
    const type = UNITS[ov.u8(off + 2)];
    const hp = ov.u8(off + 4);
    if (!type || slot < 1 || slot > players || x >= w || y >= h) continue;
    const cargo: MapCargo = { type, ...(hp > 0 && hp < 100 ? { hp } : {}), ...rowAi(ov, off, w, h) };
    // MAP_UNIT_CARRIED: inside the transport on the same tile.
    if (ov.u8(off + 3) & 0x08) aboard.push({ owner: slot - 1, x, y, cargo });
    else units.push({ owner: slot - 1, x, y, ...cargo });
  }
  let carried = 0;
  for (const c of aboard) {
    const tr = units.find((t) => t.x === c.x && t.y === c.y && t.owner === c.owner);
    if (!tr) carried++;
    else (tr.cargo ??= []).push(c.cargo);
  }
  return { units, carried };
}

function readEntry(ov: GbaRom, e: number, info: EntryInfo): RomMission | null {
  const { id, group: g, name, hard } = info;
  const issues: MissionIssue[] = [];
  const mapOff = (hard ? ov.ptrAt(e + F.maps + 4) : null) ?? ov.ptrAt(e + F.maps)!;
  const raw = lz77(ov, mapOff, MAX_MAP);
  if (!raw) return null;
  const w = raw[0]!;
  const h = raw[1]!;
  if (w === 0 || h === 0 || raw.length < 2 + w * h * 2) return null;
  const ids = mapTileIds(raw, 2, w * h);

  info.onMap?.(ids, w, h);
  const playerCount = ov.u8(e + F.players);
  let decoded = decodeDsTiles(ids, w, info.tileTable, playerCount);
  // The game picks /bmap/002 by map id (Means to an End); find that map by its weak points
  // (a single such code also stands for river or sea on a few other maps).
  if (ids.filter((c) => ((info.boltTable[c & 0x3ff] ?? 0) & 0x1f) === GRAND_BOLT_WEAK_POINT).length >= 2) {
    decoded = decodeDsTiles(ids, w, info.boltTable, playerCount);
  }
  const { tiles, structures } = decoded;

  const unitsOff = (hard ? ov.ptrAt(e + F.units + 4) : null) ?? ov.ptrAt(e + F.units);
  const { units, carried } = unitsOff !== null ? readUnits(ov, unitsOff, playerCount, w, h) : { units: [], carried: 0 };
  if (carried) issues.push({ type: 'cargo', count: carried });

  const coChoice: number[] = [];
  const tagCos: (string | null)[] = [];
  const players: MapDef['players'] = [];
  for (let s = 0; s < playerCount; s++) {
    const army = ARMIES[ov.u8(e + F.armies + s + 1)] ?? 'orangeStar';
    const front = DS_COS[ov.u8(e + F.cos + (s + 1) * 2) & 0x7f];
    const tag = DS_COS[ov.u8(e + F.cos + (s + 1) * 2 + 1) & 0x7f];
    if (!front) coChoice.push(s);
    tagCos.push(tag ? `awds:${tag}` : null);
    players.push({
      army,
      team: ov.u8(e + F.teams + s + 1) || s + 1,
      co: `awds:${front ?? DS_DEFAULT_CO[army]}`,
      ...(tag ? { tagCo: `awds:${tag}` } : {}),
    });
  }

  const placed = toMapStructures(structures, players, {
    countdown: ov.u16(e + F.structureCountdown),
    interval: ov.u16(e + F.structureInterval),
    volcano: (v) => (info.volcano && v !== undefined && info.volcano[v]?.length ? [info.volcano[v]!] : null),
  });
  const left = [...new Set(structures.map((s) => s.kind))].filter(
    (k) => !HANDLED_STRUCTURES.has(k) || (k === 'volcano' && !placed.some((p) => p.targets)),
  );
  if (left.length) issues.push({ type: 'structures', kinds: left });
  const dayLimit = ov.u16(e + F.dayLimit + (hard ? 2 : 0));
  const propertyGoal = ov.u16(e + F.propertyGoal + (hard ? 2 : 0));
  const scriptAt = ov.u32(e + F.script);
  const scriptOpts = { second: info.second, hard, players };
  const script = g === 'campaign' && scriptAt ? readDsScript(info.code, scriptAt, scriptOpts) : null;
  const talk = scriptAt && info.code.at(scriptAt) ? readDsDialogues(info.code, scriptAt, scriptOpts, { width: w, height: h, players }, info.textOf) : null;
  // A CO the player picks: the first one the dialogue has lines for (the game offers those).
  for (const slot of coChoice) {
    const co = talk?.dialogues.flatMap((d) => d.lines.flatMap((l) => l.if ?? [])).find((c) => c.player === slot && c.cos.length === 1 && !c.tag && !c.not)?.cos[0];
    if (co) players[slot]!.co = co;
  }
  if (script?.unread) issues.push({ type: 'objectiveUnread', count: script.unread });
  if (script?.timeLimit) issues.push({ type: 'timeLimit', minutes: script.timeLimit });
  if (script?.effects) issues.push({ type: 'scriptEffects' });
  // The day counter means what the script does on that day; without a script for it, say so.
  if (g === 'campaign' && dayLimit && !script?.objectives.some((o) => o.type === 'day' && o.day === dayLimit)) {
    issues.push({ type: 'dayLimit', days: dayLimit });
  }

  const map: MapDef = {
    formatVersion: 1,
    name,
    width: w,
    height: h,
    tiles,
    units,
    ...(placed.length ? { structures: placed } : {}),
    players,
    rules: { base: 'awds' },
    fog: ov.u8(e + F.fog) !== 0,
    ...(ov.u8(e + F.weather) ? { weather: WEATHERS[ov.u8(e + F.weather)] ?? 'clear' } : {}),
    ...((ov.u8(e + F.tileset) & 0x7f) > 0 && LANDSCAPES[ov.u8(e + F.tileset) & 0x7f] ? { landscape: LANDSCAPES[ov.u8(e + F.tileset) & 0x7f] } : {}),
    ...(g !== 'campaign' && dayLimit ? { dayLimit } : {}),
    // The game's property goal: the first team holding that many properties wins.
    ...(propertyGoal ? { captureLimit: propertyGoal } : {}),
    ...(script?.objectives.length ? { objectives: script.objectives } : {}),
    ...(script?.events.length ? { events: script.events } : {}),
    ...(talk?.dialogues.length ? { dialogues: talk.dialogues } : {}),
    ...(ov.u8(e + F.aiProfileSet) < AI_PROFILE_SET_COUNT ? { aiProfileSet: ov.u8(e + F.aiProfileSet) } : {}),
    ...(ov.u8(e + F.aiFlags) & 1 ? { aiSparesSeams: true } : {}),
  };
  // SetupMapRules: in the campaign the computer plays only the map's last slot; the player commands
  // every other army, the allies too (no campaign script hands one to the computer).
  const humans = g === 'campaign' ? players.map((_, s) => s).filter((s) => s > 0 && s < playerCount - 1) : [];
  return {
    id: `awds:${id}${hard ? ':hard' : ''}`,
    game: 'awds',
    group: g,
    index: id,
    name,
    hard,
    map,
    coChoice,
    ...(humans.length ? { humans } : {}),
    ...(tagCos.some(Boolean) ? { tagCos } : {}),
    structures,
    issues,
    playable: true,
    // The game ranks a two-front battle once, on its main map: the second map has no rank of its own.
    ...(info.second ? {} : withRank(g, ov.u16(e + F.par + (hard ? 2 : 0)))),
  };
}
