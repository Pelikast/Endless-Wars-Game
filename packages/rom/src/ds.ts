import { findTileLists, HANDLED_STRUCTURES, toMapStructures } from './structures.js';
import { AI_PROFILE_SET_COUNT, aiOrderHasTarget, LANDSCAPES, type MapCargo, type MapDef, type MapDialogue, type MapTile, type MapUnitPlacement, type TerrainId, type UnitAi, type Weather } from '@awm/engine';
import { lz77, type GbaRom } from './bytes.js';
import { F, isEntry, MAX_MAP, STRIDE } from './dsheader.js';
import { isGrandBoltMap } from './dsgrandbolt.js';
import { ARMIES, readSizedMap, UNITS } from './gba.js';
import { readDsScript, type DsCode, type DsScript } from './dsscript.js';
import { readDsDialogues } from './dsdialogue.js';
import { readDsSatellite } from './dssatellite.js';
import { satelliteSetup } from './arm.js';
import { lz77File, type NdsRom } from './nds.js';
import { dsModules, dsTexts } from './dsmodules.js';
import { RomError, scenesIssues, withRank, type MissionGroup, type MissionIssue, type MissionStructure, type RomMission, type StructureKind } from './types.js';

/**
 * Dual Strike's missions, one per entry of the map header table (`dsheader.ts`): the map decoded
 * through the game's tile code table, the armies and their COs, the units with their AI orders,
 * the special structures, the script's win conditions (`dsscript.ts`) and the dialogue.
 */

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

/** The front COs a new save's CO screen starts on for slots 1-4 (`gCoPicksDefault`, ARM9 0x02167d24 in the US ROM). */
const NEW_SAVE_PICKS = ['jake', 'sasha', 'javier', 'grimm'];

const WEATHERS: Weather[] = ['clear', 'snow', 'rain', 'sandstorm'];

/** Terrain ids 0..22 (enum TerrainId); 9 is the body of a large object. */
export const TERRAIN_CODES: (TerrainId | null)[] = [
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

/** The second map of a battle on two maps: case 1 in the campaign, 8 in the War Room. */
const isSecondFront = (c: number) => c === 1 || c === 8;

function mapCaseGroup(c: number): MissionGroup | null {
  if (c === 0 || c === 1) return 'campaign';
  if (c >= 2 && c <= 6) return 'versus';
  if (c === 7 || c === 8) return 'warRoom';
  return null; // 9 Survival, 10 Design Room, 0xFFFF map 0
}

/**
 * `tileTable` is the unpacked `/bmap/003` (tile code -> terrain byte); `onMap` sees each map's
 * tile codes (to learn how the game draws them); `lane` is the language's index in the game's
 * texts (0 = English in both builds).
 */
export function readDs(nds: NdsRom, tileTable: Uint8Array | null, onMap?: (ids: Uint16Array, w: number, h: number) => void, lane = 0): RomMission[] {
  const modules = dsModules(nds);
  if (!modules || !tileTable) throw new RomError('tablesNotFound', 'Dual Strike map table not found');
  // The Grand Bolt map has its own table: it turns many sea and river codes into the Bolt.
  const boltTable = lz77File(nds.file('bmap/002')) ?? tileTable;
  const texts = dsTexts(nds, lane);
  const textOf = (id: number) => texts.dialogue(id);
  // The volcano's tile lists by variant (data_02167e98 in the main ARM9; variant 0 hits nothing).
  const arm9 = nds.arm9();
  const volcano = findTileLists(arm9, 3, true);
  // Map scripts live in their own overlay and call functions there and in the main ARM9.
  const { data: ov, table, scripts } = modules;
  const code: DsCode = { at: (a) => (scripts?.isPtr(a) ? scripts : arm9.isPtr(a) ? arm9 : ov.isPtr(a) ? ov : null) };
  let setup: { read: ReturnType<typeof satelliteSetup> } | undefined;
  const satelliteSetupOnce = () => (setup ??= { read: satelliteSetup(arm9) }).read;

  const missions: RomMission[] = [];
  for (let id = 0; id < table.count; id++) {
    const e = table.start + id * STRIDE;
    const mapCase = ov.u16(e + F.mapCase);
    const g = mapCaseGroup(mapCase);
    if (!g || !isEntry(ov, e)) continue;
    const name = texts.name(ov.u32(e + F.name)) || `Map ${id}`;
    // Battles on two maps: the second map's header says case 1 (campaign) or 8 (War Room: Jelly Island DS...).
    const second = ov.u16(e + F.variants);
    const twoFronts =
      isSecondFront(mapCase) ||
      ((mapCase === 0 || mapCase === 7) && second > 0 && second < table.count && isSecondFront(ov.u16(table.start + second * STRIDE + F.mapCase)));
    for (const hard of g === 'campaign' ? [false, true] : [false]) {
      if (hard && ov.u32(e + F.maps + 4) === 0 && ov.u32(e + F.units + 4) === 0) continue;
      const m = readEntry(ov, e, { id, group: g, name, hard, tileTable, boltTable, volcano, code, second: isSecondFront(mapCase), onMap, textOf, satelliteSetup: satelliteSetupOnce });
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
  /** The battle satellite's HP and charge, read from the main ARM9 once (`satelliteSetup`). */
  satelliteSetup: () => { hp: number; frames: number } | null;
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

/** The map's terrain. The game picks /bmap/002 by map id (Means to an End: `isGrandBoltMap`). */
function readTerrain(ids: Uint16Array, w: number, playerCount: number, info: EntryInfo) {
  return decodeDsTiles(ids, w, isGrandBoltMap(ids, info.boltTable) ? info.boltTable : info.tileTable, playerCount);
}

/** The armies of entry `e` (header slots 1-4), their COs and tag partners; `coChoice` lists the players whose CO the player picks. */
function readPlayers(ov: GbaRom, e: number, playerCount: number) {
  const coChoice: number[] = [];
  const tagCos: (string | null)[] = [];
  const players: MapDef['players'] = [];
  for (let s = 0; s < playerCount; s++) {
    const army = ARMIES[ov.u8(e + F.armies + s + 1)] ?? 'orangeStar';
    const front = DS_COS[ov.u8(e + F.cos + (s + 1) * 2) & 0x7f];
    const tag = DS_COS[ov.u8(e + F.cos + (s + 1) * 2 + 1) & 0x7f];
    if (!front) coChoice.push(s);
    tagCos.push(tag ? `awds:${tag}` : null);
    players.push({ army, team: ov.u8(e + F.teams + s + 1) || s + 1, co: `awds:${front ?? DS_DEFAULT_CO[army]}`, ...(tag ? { tagCo: `awds:${tag}` } : {}) });
  }
  return { players, coChoice, tagCos };
}

/** A CO the player picks: the first one the dialogue has lines for (the game offers those). */
function pickDialogueCos(players: MapDef['players'], coChoice: number[], dialogues: MapDialogue[]): void {
  const conditions = dialogues.flatMap((d) => d.lines.flatMap((l) => l.if ?? []));
  for (const slot of coChoice) {
    const co = conditions.find((c) => c.player === slot && c.cos.length === 1 && !c.tag && !c.not)?.cos[0];
    const player = players[slot];
    if (co && player) player.co = co;
  }
}

/** The COs the CO screen offers on the map of entry `e`: its header list, or every CO without one. */
function offeredCos(ov: GbaRom, e: number, code: DsCode): string[] {
  const list = ov.u32(e + F.coList);
  const image = code.at(list);
  const ids: number[] = [];
  for (let i = 0; image && i < DS_COS.length; i++) {
    const id = image.u8(image.off(list) + i) & 0x7f;
    if (!id) break;
    ids.push(id);
  }
  const offered = ids.length ? ids.map((id) => DS_COS[id]) : DS_COS;
  return offered.flatMap((co) => (co ? [`awds:${co}`] : []));
}

/**
 * The CO the original's screen starts on for each army of `picked`, in slot order (Map_SetupPlayerCos,
 * PickFreeCo): the new save's pick of the slot when the map offers it and no army the player commands has
 * it, else the first such CO offered. The original then remembers the last CO played in the slot, which a
 * mission alone cannot tell; a tag partner is left to the player.
 */
function startCos(players: MapDef['players'], picked: number[], commanded: number[], offered: string[]): (string | null)[] {
  const taken = new Set(commanded.filter((s) => !picked.includes(s)).map((s) => players[s]?.co));
  return players.map((_, s) => {
    if (!picked.includes(s)) return null;
    const free = offered.filter((co) => !taken.has(co));
    const own = `awds:${NEW_SAVE_PICKS[s]}`;
    const co = free.includes(own) ? own : (free[0] ?? null);
    if (co) taken.add(co);
    return co;
  });
}

/** What of the campaign script the engine cannot play. The day counter means what the script does on that day; without a script for it, say so. */
function scriptIssues(script: DsScript | null, campaign: boolean, dayLimit: number): MissionIssue[] {
  const issues: MissionIssue[] = [];
  if (script?.unread) issues.push({ type: 'objectiveUnread', count: script.unread });
  if (script?.timeLimit) issues.push({ type: 'timeLimit', minutes: script.timeLimit });
  if (script?.effects) issues.push({ type: 'scriptEffects' });
  if (campaign && dayLimit && !script?.objectives.some((o) => o.type === 'day' && o.day === dayLimit)) issues.push({ type: 'dayLimit', days: dayLimit });
  return issues;
}

/** The header's weather and landscape (DS map header +0x1A), as optional map fields. */
function mapLook(ov: GbaRom, e: number): Pick<MapDef, 'weather' | 'landscape'> {
  const weather = ov.u8(e + F.weather);
  const landscape = LANDSCAPES[ov.u8(e + F.tileset) & 0x7f];
  return {
    ...(weather ? { weather: WEATHERS[weather] ?? 'clear' } : {}),
    ...((ov.u8(e + F.tileset) & 0x7f) > 0 && landscape ? { landscape } : {}),
  };
}

/** The header's computer settings: its AI profile set, and whether it spares the pipe seams. */
function mapAi(ov: GbaRom, e: number): Pick<MapDef, 'aiProfileSet' | 'aiSparesSeams'> {
  const profileSet = ov.u8(e + F.aiProfileSet);
  return {
    ...(profileSet < AI_PROFILE_SET_COUNT ? { aiProfileSet: profileSet } : {}),
    ...(ov.u8(e + F.aiFlags) & 1 ? { aiSparesSeams: true } : {}),
  };
}

/** The mission of entry `e` in one difficulty, or null when its map does not read. */
function readEntry(ov: GbaRom, e: number, info: EntryInfo): RomMission | null {
  const { id, group: g, name, hard } = info;
  const mapOff = (hard ? ov.ptrAt(e + F.maps + 4) : null) ?? ov.ptrAt(e + F.maps);
  const grid = readSizedMap(mapOff === null ? null : lz77(ov, mapOff, MAX_MAP));
  if (!grid) return null;
  const { w, h, ids } = grid;
  info.onMap?.(ids, w, h);
  const playerCount = ov.u8(e + F.players);
  const { tiles, structures } = readTerrain(ids, w, playerCount, info);
  const issues: MissionIssue[] = [];
  const unitsOff = (hard ? ov.ptrAt(e + F.units + 4) : null) ?? ov.ptrAt(e + F.units);
  const { units, carried } = unitsOff !== null ? readUnits(ov, unitsOff, playerCount, w, h) : { units: [], carried: 0 };
  if (carried) issues.push({ type: 'cargo', count: carried });
  const { players, coChoice, tagCos } = readPlayers(ov, e, playerCount);
  const placed = toMapStructures(structures, players, {
    countdown: ov.u16(e + F.structureCountdown),
    interval: ov.u16(e + F.structureInterval),
    volcano: (v) => {
      const list = v === undefined ? undefined : info.volcano?.[v];
      return list?.length ? [list] : null;
    },
  });
  const left = [...new Set(structures.map((s) => s.kind))].filter((k) => !HANDLED_STRUCTURES.has(k) || (k === 'volcano' && !placed.some((p) => p.targets)));
  if (left.length) issues.push({ type: 'structures', kinds: left });
  const campaign = g === 'campaign';
  const dayLimit = ov.u16(e + F.dayLimit + (hard ? 2 : 0));
  const propertyGoal = ov.u16(e + F.propertyGoal + (hard ? 2 : 0));
  const scriptAt = ov.u32(e + F.script);
  const scriptOpts = { second: info.second, hard, players };
  const sat = campaign && scriptAt && info.code.at(scriptAt) ? readDsSatellite(info.code, scriptAt, scriptOpts, info.satelliteSetup) : null;
  const script = campaign && scriptAt ? readDsScript(info.code, scriptAt, scriptOpts, sat?.seizes) : null;
  const talk = scriptAt && info.code.at(scriptAt) ? readDsDialogues(info.code, scriptAt, scriptOpts, { width: w, height: h, players }, info.textOf, sat?.momentOf) : null;
  pickDialogueCos(players, coChoice, talk?.dialogues ?? []);
  issues.push(...scriptIssues(script, campaign, dayLimit), ...scenesIssues(talk?.unplaced ?? 0));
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
    ...mapLook(ov, e),
    ...(!campaign && dayLimit ? { dayLimit } : {}),
    // The game's property goal: the first team holding that many properties wins.
    ...(propertyGoal ? { captureLimit: propertyGoal } : {}),
    ...(script?.objectives.length ? { objectives: script.objectives } : {}),
    ...(script?.events.length ? { events: script.events } : {}),
    ...(talk?.dialogues.length ? { dialogues: talk.dialogues } : {}),
    ...(sat ? { satellite: sat.satellite } : {}),
    ...mapAi(ov, e),
  };
  // SetupMapRules: in the campaign the computer plays only the map's last slot; the player commands
  // every other army, the allies too (no campaign script hands one to the computer).
  const humans = campaign ? players.map((_, s) => s).filter((s) => s > 0 && s < playerCount - 1) : [];
  // Versus maps have no CO of their own: the armies' defaults are what the original's Versus starts on.
  const picked = g === 'versus' ? [] : coChoice.filter((s) => s === 0 || humans.includes(s));
  return {
    id: `awds:${id}${hard ? ':hard' : ''}`,
    game: 'awds',
    group: g,
    index: id,
    name,
    hard,
    map,
    coChoice,
    ...(picked.length ? { startCos: startCos(players, picked, [0, ...humans], offeredCos(ov, e, info.code)) } : {}),
    ...(humans.length ? { humans } : {}),
    ...(tagCos.some(Boolean) ? { tagCos } : {}),
    structures,
    issues,
    playable: true,
    // The game ranks a two-front battle once, on its main map: the second map has no rank of its own.
    ...(info.second ? {} : withRank(g, ov.u16(e + F.par + (hard ? 2 : 0)))),
  };
}
