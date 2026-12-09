import { GBA_AI_ARMY_FIELDS, GBA_AI_MODES, type GbaAiArmyField, type GbaAiProfile, type GbaAiTypeRow, type MapDef, type MapTile, type UnitTypeId } from '@awm/engine';
import { matchesAt, type GbaRom } from './bytes.js';
import { COS, UNITS } from './gba.js';
import { literalAt } from './thumb.js';

/**
 * The computer player's profile of each army of an AW1 / AW2 map
 * (docs/research/gba-ai/build.md § 1-2): the 0x130-byte record the game loads
 * for the army's CO each turn, picked through a selector table (one row of
 * records per mission or facility mix, one column per CO). The tables are
 * found through the code that reads them, so a romhack that moves them still
 * works; a ROM where they are not found gives maps without profiles.
 */

const RECORD_SIZE = 0x130;
/** The header and the unused row of type 0 (an AW1 base record gives them); the rows of unit types 1-24 follow, 12 bytes each. */
const HEADER_BYTES = 0x10;
const ROW_SIZE = 12;
const ROWS = 24;
/** Halfwords searched after the selection code for its literal loads and the facility-mix branch. */
const SCAN = 0x60;

interface GameCode {
  /**
   * The test that starts the mission path of the profile load (`field`: the map entry's field it
   * reads, the immediate of its first instruction), then the opcode byte of its branch.
   */
  test: (field: number) => number[];
  /** The field's offset in the US entry layout. */
  field: number;
  branch: number;
  /** COs per selector row. */
  cos: number;
}

const GAME_CODE: Record<'aw1' | 'aw2', GameCode> = {
  // sub_08061788: `adds r3,#0x27; ldrb r0,[r3]; cmp r0,#0; beq`, the map entry's mission number.
  aw2: { test: (field) => [field, 0x33, 0x18, 0x78, 0x00, 0x28], field: 0x27, branch: 0xd0, cos: 19 },
  // 0x0806820C: `adds r1,#0x22; ldrb r0,[r1]; cmp r0,#0xff; bne`, the map entry's base record (European
  // build: `adds r1,#0x20`, its entry fields sit 2 bytes earlier).
  aw1: { test: (field) => [field, 0x31, 0x08, 0x78, 0xff, 0x28], field: 0x22, branch: 0xd1, cos: 12 },
};

/** AW1, before its signature: `ldrb r0,[r3,#2]; cmp r0,#last; bhi`, maps past `last` take the facility-mix row. */
const AW1_LAST_MISSION = [0x98, 0x78, null, 0x28, null, 0xd8];
/** `cmp r0,#3; bhi`: facility mixes 0-3 read the mix row table loaded next, others take row 4 (never met: see `facilityMix`). */
const MIX_TEST = [0x03, 0x28, null, 0xd8];

export interface ProfileTables {
  game: 'aw1' | 'aw2';
  /** File offsets of the records and of the selector (rows of `cos` record numbers). */
  records: number;
  selector: number;
  /** File offset of the selector row of each facility mix 0-3. */
  mixRows: number;
  /** AW1: the last map index whose entry picks its row; null for AW2, where a mission number of 0 does not. */
  lastMissionMap: number | null;
}

/** `adds rd, rn, rm` with rd = rn = r1: the register added (the table base of the selection), else null. */
const addedToR1 = (op: number) => ((op & 0xfe3f) === 0x1809 ? (op >> 6) & 7 : null);

/**
 * Follows the selection code after the signature: the literal loaded into the register added
 * just before `ldrb r2,[r1]` is the selector, the one added just before the copy's `bl` the
 * records; then the facility-mix branch loads the mix row table.
 */
function readSelection(rom: GbaRom, from: number): Omit<ProfileTables, 'game' | 'lastMissionMap'> | null {
  const regs: (number | null)[] = Array(8).fill(null);
  let selector: number | null = null;
  for (let at = from; at < from + SCAN; at += 2) {
    const op = rom.u16(at);
    const literal = literalAt(rom, at);
    if (literal !== null) regs[(op >> 8) & 7] = rom.u32(literal);
    const added = addedToR1(rom.u16(at - 2));
    if (op === 0x780a && added !== null && selector === null) selector = regs[added] ?? null;
    else if ((op & 0xf800) === 0xf000 && added !== null && selector !== null) {
      const records = regs[added] ?? null;
      for (let m = at; m < at + SCAN; m += 2) {
        if (!matchesAt(rom, m, MIX_TEST)) continue;
        const mix = literalAt(rom, m + 4);
        const mixRows = mix === null ? null : rom.ptrAt(mix);
        if (mixRows === null || records === null || !rom.isPtr(records) || !rom.isPtr(selector)) return null;
        return { records: rom.off(records), selector: rom.off(selector), mixRows };
      }
      return null;
    }
  }
  return null;
}

/**
 * Finds the profile tables of a GBA game through its profile load (AW2 sub_08061788, AW1 0x0806820C),
 * which reads the map entry's `field` (the reader's entry layout; the US one by default).
 */
export function findProfileTables(rom: GbaRom, game: 'aw1' | 'aw2', field = GAME_CODE[game].field): ProfileTables | null {
  const { branch } = GAME_CODE[game];
  const test = GAME_CODE[game].test(field);
  for (let at = rom.find(test); at !== -1; at = rom.find(test, at + 1)) {
    if (at % 2 || rom.u8(at + test.length + 1) !== branch) continue;
    const tables = readSelection(rom, at + test.length + 2);
    if (!tables) continue;
    if (game === 'aw2') return { game, ...tables, lastMissionMap: null };
    for (let b = at - 2; b >= at - 0x20; b -= 2) if (matchesAt(rom, b, AW1_LAST_MISSION)) return { game, ...tables, lastMissionMap: rom.u8(b + 2) };
  }
  return null;
}

/**
 * What a map entry says about its profiles: the selector row and AW1's base record, or null when
 * the facility mix picks the row (AW2: mission number 0; AW1: a map past the last mission map).
 */
type ProfileChoice = { row: number; base: number | null } | null;

/**
 * The facility mix (AW2 sub_08061F34, AW1 0x08068948): bit 0 when the map has an airport, bit 1
 * a port, whoever owns it. AW1's class table also gives bit 2 to terrain code 18, which no AW1
 * map uses, so the mix stays within 0-3.
 */
const facilityMix = (tiles: readonly MapTile[]) => (tiles.some((t) => t.terrain === 'airport') ? 1 : 0) | (tiles.some((t) => t.terrain === 'port') ? 2 : 0);

function decode(byte: (i: number) => number): Omit<GbaAiProfile, 'record' | 'baseRecord' | 'co'> {
  const army = Object.fromEntries(Object.entries(GBA_AI_ARMY_FIELDS).map(([f, at]) => [f, byte(at)])) as Record<GbaAiArmyField, number>;
  const rows: Partial<Record<UnitTypeId, GbaAiTypeRow>> = {};
  for (let t = 1; t <= ROWS; t++) {
    const type = UNITS[t];
    if (!type) continue;
    const r = HEADER_BYTES + (t - 1) * ROW_SIZE;
    rows[type] = {
      risk: byte(r),
      careful: byte(r + 1),
      fuel: byte(r + 2),
      repairHp: byte(r + 3),
      modes: Array.from({ length: GBA_AI_MODES }, (_, i) => byte(r + 4 + i)),
      buyWeight: byte(r + 11),
    };
  }
  return { ...army, rows };
}

/**
 * Sets each army's `gbaAiProfile`: the record the game selects for the army's CO on this map
 * (the default CO when the player picks one). AW1's base record keeps its army bytes and adds
 * its rows to the CO record's, byte by byte (0x08068350).
 */
export function addProfiles(rom: GbaRom, tables: ProfileTables, choice: ProfileChoice, map: Pick<MapDef, 'tiles' | 'players'>): void {
  const { cos } = GAME_CODE[tables.game];
  const row = choice?.row ?? rom.u8(tables.mixRows + facilityMix(map.tiles));
  const recordAt = (n: number) => (tables.records + (n + 1) * RECORD_SIZE <= rom.size ? tables.records + n * RECORD_SIZE : null);
  const base = choice?.base ?? null;
  const baseAt = base === null ? null : recordAt(base);
  if (base !== null && baseAt === null) return;
  for (const p of map.players) {
    const co = p.co ?? '';
    const coId = COS.indexOf(co.slice(co.indexOf(':') + 1) as (typeof COS)[number]);
    const record = rom.u8(tables.selector + row * cos + coId);
    const at = coId >= 0 && coId < cos ? recordAt(record) : null;
    if (at === null) continue;
    const byte =
      baseAt === null ? (i: number) => rom.u8(at + i) : (i: number) => (i < HEADER_BYTES ? rom.u8(baseAt + i) : (rom.u8(baseAt + i) + rom.u8(at + i)) & 0xff);
    p.gbaAiProfile = { ...decode(byte), record, ...(base !== null ? { baseRecord: base } : {}), co };
  }
}
