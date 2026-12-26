import type { LuckLock, MapDef, MapDialogue } from '@awm/engine';
import { longestRun, lz77, lz77Size, matchesAt, u16, type GbaRom } from './bytes.js';
import { ARMIES, COS, DEFAULT_CO, decodeTiles, isUnitList, mapTileIds, readUnitLines, validArmies } from './gba.js';
import { addProfiles, findProfileTables, type ProfileTables } from './gbaai.js';
import { readAw1Guidance, type Aw1Guidance } from './aw1guide.js';
import { readAw1Dialogues } from './aw1scenes.js';
import { readAw1Goals } from './aw1goals.js';
import { readAw1CampaignCos } from './aw1co.js';
import { hardTest, type GbaScriptOpts } from './gbadialogue.js';
import { readAw1LuckLock } from './gbaluck.js';
import { setsRandomWeather } from './gbaweather.js';
import { ENGLISH_ONLY, findTextTable, gbaText, textAt, type GbaLanguage } from './gbatext.js';
import { literalAt } from './thumb.js';
import { RomError, scenesIssues, withRank, type MissionGroup, type MissionIssue, type RomLanguage, type RomMission } from './types.js';

/**
 * Advance Wars 1 map table (0x082873EC in the US ROM, 0x083041E0 in the European one, 0x3C bytes per
 * entry). Units are not in the entry: the setup script deploys them. Details in docs/research/README.md.
 */
const STRIDE = 0x3c;

/**
 * The entry's fields. The US build points at the map's name (+0x18); the European one holds a u16
 * text id there, so every later field sits 2 bytes earlier (docs/research/regions.md § 3.1).
 */
function fields(textIds: boolean) {
  const d = textIds ? 2 : 0;
  return {
    textIds,
    map: 0x04,
    setup: 0x08,
    /** Script run when the battle is over, won or lost (dialogue, story flags, rank). */
    end: 0x0c,
    name: 0x18,
    players: 0x1c - d,
    category: 0x1e - d,
    /** Speed par days (0x080248BC, the speed score). */
    par: 0x20 - d,
    /** AI profile (0x0806820C): base record (0xFF: none) and selector row, read for maps up to the code's last mission map. */
    aiBase: 0x22 - d,
    aiRow: 0x23 - d,
    cos: 0x30 - d,
    armies: 0x34 - d,
    teams: 0x38 - d,
  } as const;
}
type Fields = ReturnType<typeof fields>;
const LAYOUTS = [fields(false), fields(true)];

/** Script opcodes (16-byte commands: op, pointer, two arguments). */
const OP_DEPLOY = 0x0d;
const OP_BRANCH = 0x1e;
const OP_GOTO = 0x1d;
const OP_CALL = 0x00;
const OP_END = 0x04;
/** `a & 0xFF` = player (1-based), `a >> 16` = who plays it: 1 the player, 2 the computer. */
const OP_CONTROL = 0x1f;
/** Calls the function `ptr` with the argument `b`. */
const OP_CALL_ARG = 0x34;
/**
 * `push {lr}; lsls r0,#0x18; lsrs r0,#0x18; movs r1,#1; rsbs r1,r1,#0` then the meter setter (0x0801BF24):
 * player `b`'s CO Power Meter = -1, which never charges again (Enigma: Sturm's).
 */
const LOCK_METER_FUNC = [0x00, 0xb5, 0x00, 0x06, 0x00, 0x0e, 0x01, 0x21, 0x49, 0x42];
/**
 * `ldr r1,=settings; movs r0,#n; strb r0,[r1,#7]; bx lr`: CO powers on (1) or off (0). Settings+7 gates the
 * meter (0x0801BF3C) and the power menu (0x0802D98C); a mission starts with it on only in the War Room and
 * versus (0x08034C0A), so the campaign scripts turn it on and Field Training never does (Climate Status turns
 * it on for its demonstration, then off).
 */
const POWERS_FUNC = (on: boolean) => [0x01, 0x49, on ? 0x01 : 0x00, 0x20, 0xc8, 0x71, 0x70, 0x47];
/** `ldr r1,=settings; movs r0,#1; strb r0,[r1,#0xd]; bx lr`: the function that turns fog on. */
const FOG_FUNC = [0x01, 0x49, 0x01, 0x20, 0x48, 0x73, 0x70, 0x47];
/** `ldr r0,=settings; adds r0,#0x31; movs r1,#N; strb r1,[r0]; bx lr`: N properties win. */
const GOAL_FUNC = [null, 0x48, 0x31, 0x30, null, 0x21, 0x01, 0x70, 0x70, 0x47];

/**
 * In the speed score (0x080248BC), the Advance Campaign's par: `ldr r1,=table; adds r0,r3,#0;
 * subs r0,#first; adds r0,r0,r1; ldrb r4,[r0]`, one byte per map from map `first` (It's War!).
 */
const ADVANCE_PAR_TAIL = [0x40, 0x18, 0x04, 0x78];
const ADVANCE_PAR = [null, 0x49, 0x18, 0x1c, null, 0x38, ...ADVANCE_PAR_TAIL];
/** In the power score that follows (0x08024944): `ldrb r1,[r0,#2]; cmp r1,#map; beq`, the map whose power is 100. */
const FULL_POWER = [0x81, 0x78, null, 0x29, null, 0xd0];

/** The score's map-dependent parts: the Advance Campaign's par per map index, the map whose power is 100. */
interface ScoreCode {
  advancePar: (map: number) => number;
  fullPowerMap: number | null;
}

function findScoreCode(rom: GbaRom): ScoreCode {
  const none: ScoreCode = { advancePar: () => 0, fullPowerMap: null };
  const lead = ADVANCE_PAR.length - ADVANCE_PAR_TAIL.length;
  for (const i of rom.findAll(ADVANCE_PAR_TAIL)) {
    const at = i - lead;
    if (at < 0 || !matchesAt(rom, at, ADVANCE_PAR)) continue;
    const literal = literalAt(rom, at);
    const table = literal === null ? null : rom.ptrAt(literal);
    if (table === null) return none;
    const first = rom.u8(at + 4);
    let power = -1;
    for (let p = at; p < at + 0x80 && power === -1; p += 2) if (matchesAt(rom, p, FULL_POWER)) power = p;
    return {
      advancePar: (map) => (map >= first && map < first + 0x40 ? rom.u8(table + map - first) : 0),
      fullPowerMap: power === -1 ? null : rom.u8(power + 2),
    };
  }
  return none;
}

function isEntry(rom: GbaRom, off: number, F: Fields): boolean {
  const map = rom.ptrAt(off + F.map);
  if (map === null || (!F.textIds && rom.ptrAt(off + F.name) === null)) return false;
  const size = lz77Size(rom, map);
  if (size < 8 || size > 0x4000) return false;
  const players = rom.u16(off + F.players);
  return players >= 2 && players <= 4 && validArmies(rom, off + F.armies, players);
}

/** The map table: the longest run of entries in either layout (`fields`), and that layout. */
export function findTable(rom: GbaRom): { start: number; count: number; fields: Fields } | null {
  let best: { start: number; count: number; fields: Fields } | null = null;
  for (const F of LAYOUTS) {
    const run = longestRun(rom, STRIDE, (off) => isEntry(rom, off, F));
    if (run && run.count >= 20 && run.count > (best?.count ?? 0)) best = { ...run, fields: F };
  }
  return best;
}

function group(category: number): MissionGroup | null {
  if (category === 0) return 'training';
  if (category === 1) return 'campaign';
  if (category === 7) return 'warRoom';
  if (category >= 2 && category <= 6) return 'versus';
  return null;
}

interface SetupScript {
  units: number | null;
  /** Unit list of the Advance Campaign branch. */
  hardUnits: number | null;
  fog: boolean;
  /** Fog turned on in the Advance Campaign branch only (Wings of Victory!, Enigma, Rivals!...). */
  hardFog: boolean;
  /** Properties a team must hold to win (0: none). */
  propertyGoal: number;
  /** Players (1-based) the script gives to the player. */
  humans: number[];
  /** Tables of unit lists indexed by CO (The Final Battle!: each ally's army depends on its CO). */
  coLists: number[][];
  /** Players (1-based) whose CO Power Meter the script locks. */
  lockedMeters: number[];
  /** CO powers as the script last set them; null: the mode's default. */
  powers: boolean | null;
  /** The script puts the weather on random (gbaweather.ts), in either path. */
  randomWeather: boolean;
}

const matches = (rom: GbaRom, fn: number, pattern: (number | null)[]) => matchesAt(rom, rom.off(fn & ~1), pattern);

/** Unit lists of a table of pointers to unit lists (empty when `off` is not one). */
function listTable(rom: GbaRom, off: number): number[] {
  const lists: number[] = [];
  for (let i = 0; i < 32; i++) {
    const p = rom.u32(off + i * 4);
    if (!rom.isPtr(p) || !isUnitList(rom, rom.off(p))) break;
    lists.push(rom.off(p));
  }
  return lists.length >= 10 ? lists : [];
}

/** Tables of unit lists in the literal pool of a short function (the per-CO deployment). */
function coListTables(rom: GbaRom, fn: number): number[][] {
  const at = rom.off(fn & ~1);
  const res: number[][] = [];
  for (let off = (at + 3) & ~3; off < at + 0x40; off += 4) {
    const p = rom.u32(off);
    const lists = rom.isPtr(p) ? listTable(rom, rom.off(p)) : [];
    if (lists.length) res.push(lists);
  }
  return res;
}

/**
 * Walks the setup script along the normal path (gotos followed): first deployment,
 * the Advance Campaign branch's deployment and fog, fog, property goal, who plays each army, CO powers, locked meters.
 */
function readSetup(rom: GbaRom, start: number | null): SetupScript {
  const res: SetupScript = { units: null, hardUnits: null, fog: false, hardFog: false, propertyGoal: 0, humans: [], coLists: [], lockedMeters: [], powers: null, randomWeather: false };
  if (start === null) return res;
  let branch: number | null = null;
  for (let off = start, i = 0; i < 256; off += 16, i++) {
    const op = rom.u32(off);
    const ptr = rom.u32(off + 4);
    const a = rom.u32(off + 8);
    if (op === OP_END) break;
    if (op === OP_CALL && rom.isPtr(ptr)) {
      if (matches(rom, ptr, FOG_FUNC)) res.fog = true;
      else if (matches(rom, ptr, POWERS_FUNC(true))) res.powers = true;
      else if (matches(rom, ptr, POWERS_FUNC(false))) res.powers = false;
      else if (matches(rom, ptr, GOAL_FUNC)) res.propertyGoal = rom.u8(rom.off(ptr & ~1) + 4);
      else if (setsRandomWeather(rom, ptr)) res.randomWeather = true;
      else res.coLists.push(...coListTables(rom, ptr));
    } else if (op === OP_BRANCH && rom.isPtr(ptr) && branch === null) branch = rom.off(ptr);
    else if (op === OP_DEPLOY && rom.isPtr(ptr) && res.units === null) res.units = rom.off(ptr);
    else if (op === OP_CONTROL && a >>> 16 === 1) res.humans.push(a & 0xff);
    else if (op === OP_CALL_ARG && rom.isPtr(ptr) && matches(rom, ptr, LOCK_METER_FUNC)) res.lockedMeters.push(rom.u32(off + 12));
    else if (op === OP_GOTO && rom.isPtr(ptr)) off = rom.off(ptr) - 16;
  }
  for (let off = branch ?? 0, i = 0; branch !== null && i < 64; off += 16, i++) {
    const op = rom.u32(off);
    const ptr = rom.u32(off + 4);
    if (op === OP_CALL && rom.isPtr(ptr) && matches(rom, ptr, FOG_FUNC)) res.hardFog = true;
    else if (op === OP_DEPLOY && rom.isPtr(ptr) && res.hardUnits === null) res.hardUnits = rom.off(ptr);
    else if (op === OP_GOTO || op === OP_END) break;
  }
  return res;
}

/**
 * The rank rule of map `map` (the game's index: the table's empty entry 0 is not in the run).
 * The Advance Campaign (0x0201226C+0x21) takes its par from its own table and gives 100 to
 * power and technique; one training map gives 100 to power (no enemy builds anything there).
 */
function rankOf(rom: GbaRom, e: number, g: MissionGroup, map: number, hard: boolean, ctx: Ctx): Pick<RomMission, 'rank'> {
  const advance = hard && g === 'campaign' ? ctx.score.advancePar(map) : 0;
  if (advance) return withRank(g, advance, { fullPower: true, fullTechnique: true });
  return withRank(g, rom.u16(e + ctx.F.par), map === ctx.score.fullPowerMap ? { fullPower: true } : {});
}

/** What reading each entry needs from the whole ROM. */
interface Ctx {
  F: Fields;
  tileTable: Uint8Array;
  onMap: ((ids: Uint16Array, w: number, h: number) => void) | undefined;
  score: ScoreCode;
  profiles: ProfileTables | null;
  /** The hard campaign's test in the scripts (op 0x1e). */
  hardTest: number | null;
  /** A text id's string (European build); undefined where the entries and scripts point at their strings (US). */
  textOf: ((id: number, max?: number) => string | null) | undefined;
  /** The language the texts are read in. */
  language: RomLanguage;
  /** The CO each campaign map starts with, by the game's map index (aw1co.ts). */
  campaignCos: ReadonlyMap<number, string>;
}

/**
 * `tileTable` is the ROM's tile id -> terrain table (`findTileTable`); `onMap` sees each map's raw
 * tile ids (the graphics reader learns the autotiling from them); `language` says which of the
 * ROM's languages the names and dialogue are read in.
 */
export function readAw1(
  rom: GbaRom,
  tileTable: Uint8Array | null,
  onMap?: (ids: Uint16Array, w: number, h: number) => void,
  language: GbaLanguage = ENGLISH_ONLY,
): RomMission[] {
  const table = findTable(rom);
  if (!table || !tileTable) throw new RomError('tablesNotFound', 'AW1 map table not found');
  const F = table.fields;
  const entries = [...Array(table.count).keys()].map((i) => table.start + i * STRIDE);
  // The European build names its maps and prints its scripts' lines by text id, from one table of four
  // languages (Text_Get 0x08004C5C); without that table its names fall back to "Map n", with no dialogue.
  const texts = F.textIds ? findTextTable(rom, language.count) : null;
  const ctx: Ctx = {
    F,
    tileTable,
    onMap,
    score: findScoreCode(rom),
    profiles: findProfileTables(rom, 'aw1', F.aiBase),
    hardTest: hardTest(rom, entries.filter((e) => group(rom.u16(e + F.category)) === 'campaign').map((e) => rom.u32(e + F.setup))),
    textOf: texts ? (id, max = 2000) => textAt(rom, texts, id, language.index, max) : undefined,
    language: language.code,
    // The game's maps start at 1: the table's empty entry 0 is not in the run.
    campaignCos: readAw1CampaignCos(rom, (map) => table.start + (map - 1) * STRIDE),
  };
  return entries.flatMap((e, i) => readEntry(rom, e, i, ctx));
}

/** The map's name: the string the US entry points at, or the European entry's text id in the language read. */
function nameOf(rom: GbaRom, e: number, i: number, ctx: Ctx): string {
  const at = e + ctx.F.name;
  const ptr = rom.ptrAt(at);
  const name = ctx.F.textIds ? gbaText(ctx.textOf?.(rom.u16(at), 64) ?? '') : ptr === null ? '' : rom.cString(ptr);
  return name.trim() || `Map ${i}`;
}

/** The armies of entry `e`, their COs (0: picked by the player, `coChoice`) and whose CO Power Meter is locked. */
function readPlayers(rom: GbaRom, e: number, F: Fields, playerCount: number, locked: (s: number) => boolean) {
  const coChoice: number[] = [];
  const players: MapDef['players'] = [];
  const coIds: number[] = [];
  for (let s = 0; s < playerCount; s++) {
    const army = ARMIES[rom.u8(e + F.armies + s)] ?? 'orangeStar';
    // 0 is "picked by the player" (AW1 has no Nell in its missions).
    const coId = rom.u8(e + F.cos + s);
    coIds.push(coId);
    const co = coId > 0 ? COS[coId] : undefined;
    if (!co) coChoice.push(s);
    const powerLocked = locked(s);
    players.push({ army, team: rom.u8(e + F.teams + s) || s + 1, co: `aw1:${co ?? DEFAULT_CO[army]}`, ...(powerLocked ? { powerLocked } : {}) });
  }
  return { players, coChoice, coIds };
}

/**
 * The scripts' story parts of entry `e` (dialogue and guidance: kept on the device only, never
 * published) and the luck lock its setup script sets (a rule of the mission, published with it). Field
 * Training's setup script is the tutorial: its guidance and its scripted turns.
 */
function storyOf(rom: GbaRom, e: number, g: MissionGroup, ctx: Ctx, opts: GbaScriptOpts): { dialogues: MapDialogue[]; guidance: Aw1Guidance | null; unplaced: number; luckLock: LuckLock | undefined } {
  const script = (f: number) => (rom.isPtr(rom.u32(e + f)) ? rom.u32(e + f) : null);
  const setup = script(ctx.F.setup);
  const guidance = g === 'training' && setup !== null ? readAw1Guidance(rom, setup, opts, opts.map) : null;
  const talk = g === 'campaign' || g === 'training' ? readAw1Dialogues(rom, guidance ? null : setup, script(ctx.F.end), opts) : null;
  const luckLock = g === 'campaign' || g === 'training' ? readAw1LuckLock(rom, setup, opts, opts.map.players.length) ?? guidance?.luckLock : undefined;
  return { dialogues: talk?.dialogues ?? [], guidance, unplaced: (guidance?.unplaced ?? 0) + (talk?.unplaced ?? 0), luckLock };
}

/** The player's side beyond the map: the CO the campaign starts them with, the other armies its script gives them. */
function playerOf(setup: SetupScript, playerCo: string | undefined, playerCount: number): Pick<RomMission, 'startCos' | 'humans'> {
  const humans = setup.humans.filter((p) => p > 1 && p <= playerCount).map((p) => p - 1);
  return { ...(playerCo ? { startCos: [playerCo] } : {}), ...(humans.length ? { humans } : {}) };
}

/** The missions of entry `e` (run index `i`): its map, and the Advance Campaign's when that deploys other units. */
function readEntry(rom: GbaRom, e: number, i: number, ctx: Ctx): RomMission[] {
  const { F } = ctx;
  const g = group(rom.u16(e + F.category));
  if (!g) return [];
  const name = nameOf(rom, e, i, ctx);
  const setup = readSetup(rom, rom.ptrAt(e + F.setup));
  const map = rom.ptrAt(e + F.map);
  const raw = map === null ? null : lz77(rom, map);
  if (!raw || raw.length < 4) return [];
  const w = u16(raw, 0);
  const h = u16(raw, 2);
  if (w === 0 || h === 0 || w > 64 || h > 64 || raw.length < 4 + w * h * 2) return [];
  const ids = mapTileIds(raw, 4, w * h);
  ctx.onMap?.(ids, w, h);

  const playerCount = rom.u16(e + F.players);
  // Field Training and the campaign start with CO powers off (0x08034C0A): only the script turns them on.
  const powersOn = setup.powers ?? !(g === 'training' || g === 'campaign');
  const { tiles, structures } = decodeTiles(ids, w, ctx.tileTable, playerCount);
  const { players, coChoice, coIds } = readPlayers(rom, e, F, playerCount, (s) => !powersOn || setup.lockedMeters.includes(s + 1));
  // The AI indexes the table from its empty entry 0: this is its map i + 1.
  if (ctx.profiles) {
    const base = rom.u8(e + F.aiBase);
    const own = ctx.profiles.lastMissionMap !== null && i + 1 <= ctx.profiles.lastMissionMap;
    addProfiles(rom, ctx.profiles, own ? { row: rom.u8(e + F.aiRow), base: base === 0xff ? null : base } : null, { tiles, players });
  }
  // Lists deployed by CO: the player's CO picks the entry, whose `FE slot` header names that player
  // (the other entries fall back on the main list).
  const coUnits = setup.coLists.flatMap((lists) =>
    coIds.flatMap((co, s) => {
      const list = lists[co];
      return co > 0 && list !== undefined && list !== lists[0] && rom.u8(list + 1) === s + 1 ? [list] : [];
    }),
  );
  const player = playerOf(setup, ctx.campaignCos.get(i + 1), playerCount);

  const variants: [boolean, number | null][] = [[false, setup.units]];
  if (setup.hardUnits !== null && setup.hardUnits !== setup.units) variants.push([true, setup.hardUnits]);
  return variants.map(([hard, list]): RomMission => {
    const issues: MissionIssue[] = [];
    if (structures.length) issues.push({ type: 'structures', kinds: [...new Set(structures.map((s) => s.kind))] });
    const opts = { game: 'aw1', map: { width: w, height: h, players }, hard, hardTest: ctx.hardTest, textOf: ctx.textOf, language: ctx.language } as const;
    const { dialogues, guidance, unplaced, luckLock } = storyOf(rom, e, g, ctx, opts);
    issues.push(...scenesIssues(unplaced));
    const lines = [list, ...coUnits].flatMap((l) => (l !== null && isUnitList(rom, l) ? readUnitLines(rom, 'aw1', l, playerCount, w, h) : []));
    return {
      id: `aw1:${i}${hard ? ':hard' : ''}`,
      game: 'aw1',
      group: g,
      index: i,
      name,
      hard,
      map: {
        formatVersion: 1,
        name,
        width: w,
        height: h,
        tiles,
        units: lines.map((l) => l.unit),
        players,
        rules: { base: 'aw1' },
        fog: setup.fog || (hard && setup.hardFog),
        // The game's property goal: the first team holding that many properties wins.
        ...(setup.propertyGoal ? { captureLimit: setup.propertyGoal } : {}),
        ...(setup.randomWeather ? { randomWeather: true } : {}),
        ...readAw1Goals(rom, rom.u32(e + F.setup), opts, lines, playerCount),
        ...(dialogues.length ? { dialogues } : {}),
        ...(guidance?.scriptedTurns.length ? { scriptedTurns: guidance.scriptedTurns } : {}),
        ...(luckLock ? { luckLock } : {}),
        ...(guidance ? { guide: guidance.guide } : {}),
      },
      coChoice,
      ...player,
      structures,
      issues,
      playable: true,
      ...rankOf(rom, e, g, i + 1, hard, ctx),
    };
  });
}
