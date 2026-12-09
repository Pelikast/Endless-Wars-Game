import type { MapDef } from '@awm/engine';
import { longestRun, lz77, lz77Size, matchesAt, type GbaRom } from './bytes.js';
import { ARMIES, COS, DEFAULT_CO, decodeTiles, isUnitList, mapTileIds, readUnits, validArmies } from './gba.js';
import { addProfiles, findProfileTables } from './gbaai.js';
import { hardTest, readAw1Dialogues } from './gbadialogue.js';
import { literalAt } from './thumb.js';
import { RomError, withRank, type MissionGroup, type MissionIssue, type RomMission } from './types.js';

/**
 * Advance Wars 1 map table (0x082873EC in the US ROM, 0x3C bytes per entry).
 * Units are not in the entry: the setup script deploys them. Details in
 * docs/research/README.md.
 */
const STRIDE = 0x3c;
const F = {
  map: 0x04,
  setup: 0x08,
  /** Script run after a victory (dialogue, story flags, rank). */
  end: 0x0c,
  name: 0x18,
  players: 0x1c,
  category: 0x1e,
  /** Speed par days (0x080248BC, the speed score). */
  par: 0x20,
  /** AI profile (0x0806820C): base record (0xFF: none) and selector row, read for maps up to the code's last mission map. */
  aiBase: 0x22,
  aiRow: 0x23,
  cos: 0x30,
  armies: 0x34,
  teams: 0x38,
} as const;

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
  for (let i = rom.find(ADVANCE_PAR_TAIL); i !== -1; i = rom.find(ADVANCE_PAR_TAIL, i + 1)) {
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

function isEntry(rom: GbaRom, off: number): boolean {
  const name = rom.ptrAt(off + F.name);
  const map = rom.ptrAt(off + F.map);
  if (name === null || map === null) return false;
  const size = lz77Size(rom, map);
  if (size < 8 || size > 0x4000) return false;
  const players = rom.u16(off + F.players);
  return players >= 2 && players <= 4 && validArmies(rom, off + F.armies, players);
}

export function findTable(rom: GbaRom): { start: number; count: number } | null {
  const best = longestRun(rom, STRIDE, (off) => isEntry(rom, off));
  return best && best.count >= 20 ? best : null;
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
  const res: SetupScript = { units: null, hardUnits: null, fog: false, hardFog: false, propertyGoal: 0, humans: [], coLists: [], lockedMeters: [], powers: null };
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
function rankOf(rom: GbaRom, e: number, g: MissionGroup, map: number, hard: boolean, score: ScoreCode): Pick<RomMission, 'rank'> {
  const advance = hard && g === 'campaign' ? score.advancePar(map) : 0;
  if (advance) return withRank(g, advance, { fullPower: true, fullTechnique: true });
  return withRank(g, rom.u16(e + F.par), map === score.fullPowerMap ? { fullPower: true } : {});
}

/**
 * `tileTable` is the ROM's tile id -> terrain table (`findTileTable`); `onMap` sees each map's raw
 * tile ids (the graphics reader learns the autotiling from them).
 */
export function readAw1(rom: GbaRom, tileTable: Uint8Array | null, onMap?: (ids: Uint16Array, w: number, h: number) => void): RomMission[] {
  const table = findTable(rom);
  if (!table || !tileTable) throw new RomError('tablesNotFound', 'AW1 map table not found');
  const missions: RomMission[] = [];
  const entries = [...Array(table.count).keys()].map((i) => table.start + i * STRIDE);
  const score = findScoreCode(rom);
  const profiles = findProfileTables(rom, 'aw1');
  const hardFn = hardTest(rom, entries.filter((e) => group(rom.u16(e + F.category)) === 'campaign').map((e) => rom.u32(e + F.setup)));
  for (let i = 0; i < table.count; i++) {
    const e = table.start + i * STRIDE;
    const g = group(rom.u16(e + F.category));
    if (!g) continue;
    const name = rom.cString(rom.ptrAt(e + F.name)!).trim() || `Map ${i}`;
    const setup = readSetup(rom, rom.ptrAt(e + F.setup));
    const raw = lz77(rom, rom.ptrAt(e + F.map)!);
    if (!raw || raw.length < 4) continue;
    const w = raw[0]! | (raw[1]! << 8);
    const h = raw[2]! | (raw[3]! << 8);
    if (w === 0 || h === 0 || w > 64 || h > 64 || raw.length < 4 + w * h * 2) continue;
    const ids = mapTileIds(raw, 4, w * h);
    onMap?.(ids, w, h);

    const playerCount = rom.u16(e + F.players);
    // Field Training and the campaign start with CO powers off (0x08034C0A): only the script turns them on.
    const powersOn = setup.powers ?? !(g === 'training' || g === 'campaign');
    const { tiles, structures } = decodeTiles(ids, w, tileTable, playerCount);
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
      const powerLocked = !powersOn || setup.lockedMeters.includes(s + 1);
      players.push({ army, team: rom.u8(e + F.teams + s) || s + 1, co: `aw1:${co ?? DEFAULT_CO[army]}`, ...(powerLocked ? { powerLocked } : {}) });
    }
    // The AI indexes the table from its empty entry 0: this is its map i + 1.
    if (profiles) {
      const base = rom.u8(e + F.aiBase);
      const own = profiles.lastMissionMap !== null && i + 1 <= profiles.lastMissionMap;
      addProfiles(rom, profiles, own ? { row: rom.u8(e + F.aiRow), base: base === 0xff ? null : base } : null, { tiles, players });
    }
    // Lists deployed by CO: the player's CO picks the entry, whose `FE slot` header names that player
    // (the other entries fall back on the main list).
    const coUnits = setup.coLists.flatMap((lists) =>
      coIds.flatMap((co, s) => {
        const list = lists[co];
        return co > 0 && list !== undefined && list !== lists[0] && rom.u8(list + 1) === s + 1 ? [list] : [];
      }),
    );
    const humans = setup.humans.filter((p) => p > 1 && p <= playerCount).map((p) => p - 1);

    const variants: [boolean, number | null][] = [[false, setup.units]];
    if (setup.hardUnits !== null && setup.hardUnits !== setup.units) variants.push([true, setup.hardUnits]);
    for (const [hard, list] of variants) {
      const issues: MissionIssue[] = [];
      if (structures.length) issues.push({ type: 'structures', kinds: [...new Set(structures.map((s) => s.kind))] });
      const script = (f: number) => (rom.isPtr(rom.u32(e + f)) ? rom.u32(e + f) : null);
      // Dialogue: kept on the device only (`rom`), never published.
      const talk = g === 'campaign' || g === 'training' ? readAw1Dialogues(rom, script(F.setup), script(F.end), { game: 'aw1', map: { width: w, height: h, players }, hard, hardTest: hardFn }) : null;
      const units = [list, ...coUnits].flatMap((l) => (l !== null && isUnitList(rom, l) ? readUnits(rom, 'aw1', l, playerCount, w, h) : []));
      missions.push({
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
          units,
          players,
          rules: { base: 'aw1' },
          fog: setup.fog || (hard && setup.hardFog),
          // The game's property goal: the first team holding that many properties wins.
          ...(setup.propertyGoal ? { captureLimit: setup.propertyGoal } : {}),
          ...(talk?.dialogues.length ? { dialogues: talk.dialogues } : {}),
        },
        coChoice,
        ...(humans.length ? { humans } : {}),
        structures,
        issues,
        playable: true,
        ...rankOf(rom, e, g, i + 1, hard, score),
      });
    }
  }
  return missions;
}
