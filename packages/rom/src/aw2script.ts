import type { MapEvent, MapUnitPlacement, Objective, StructureType } from '@awm/engine';
import type { GbaRom } from './bytes.js';
import { UNITS } from './gba.js';
import { negatedCall, tileConditions } from './thumb.js';

/**
 * AW2 mission triggers (entry +0x04: six lists, sub_08074460 … sub_0807443C),
 * read with sub_08074484: 8-byte records `type, arg, u16 day, u32 ptr`.
 * Conditions come first and a type 7 record closes the group (run script
 * `ptr`, then set flag `arg` unless 0xFF); 8 ends the list. Conditions:
 * 0 = player `arg` (1-based, 0: any) and day (0: any), 1 = unit type,
 * 2/3 = flag set / clear, 4 = event code, 5/6 = function `ptr` returns 1 / 0.
 * List 0 runs at the start of each turn, list 3 after each action, list 5 at
 * the end of the game; the others are dialogue (unit used for the first time,
 * property captured...).
 *
 * Scripts are 16-byte commands `u32 op, u32 ptr, u32 a, u32 b` (handler table
 * 0x0848A244): 0x04 ends, 0x0D deploys a unit list, 0x40 a = player `a` wins,
 * 0x17/0x19/0x38/0x18 are dialogue.
 */

const REC = 8;
const LIST_TURN = 0;
const LIST_ACTION = 3;
const OP_END = 0x04;
const OP_DEPLOY = 0x0d;
const OP_WIN = 0x40;

/** Object types of AW2's map objects (sub_0803E3D8). */
const OBJECT_KIND: Record<number, StructureType> = { 1: 'laser', 2: 'volcano', 3: 'blackCannon', 4: 'minicannon', 5: 'deathray' };

export interface Aw2Script {
  objectives: Objective[];
  /** Win groups whose condition is not understood. */
  unread: number;
  /** A script deploys units (not reproduced: never seen in the campaign). */
  deploys: boolean;
}

/** The winner a script names (`0x40 n` before its end), or null. */
function winner(rom: GbaRom, script: number): { slot: number | null; deploys: boolean } {
  let slot: number | null = null;
  let deploys = false;
  for (let o = rom.off(script), i = 0; i < 64 && o + 16 <= rom.size; o += 16, i++) {
    const op = rom.u32(o);
    if (op === OP_END) break;
    if (op === OP_WIN) slot = rom.u32(o + 8);
    if (op === OP_DEPLOY) deploys = true;
    if (op > 0xff) break;
  }
  return { slot, deploys };
}

/**
 * The "any pipe seam left" check (sub_08045650) scans the seam HP grid that
 * the function just before it fills: 99 (`movs #0x63`) where the terrain is
 * a seam (`cmp #0x10`, sub_080455CC).
 */
function isSeamCheck(rom: GbaRom, fn: number): boolean {
  const end = rom.off(fn & ~1);
  let seam = false;
  let hp = false;
  for (let o = Math.max(0, end - 0x90); o < end; o += 2) {
    const h = rom.u16(o);
    if ((h & 0xf8ff) === 0x2810) seam = true;
    if ((h & 0xf8ff) === 0x2063) hp = true;
  }
  return seam && hp;
}

/**
 * "Player p has no unit of type t" (Sinking Feeling: no battleship left): `ldr r0, =first unit
 * slot per player; ldrh r0, [r0, #2p]`, then a loop over 50 unit slots (12-byte units) that
 * returns 0 at `cmp r1, #t` and 1 when the loop ends (`movs r0, #1; bx lr`).
 */
function noUnitOfType(rom: GbaRom, fn: number): { slot: number; type: number } | null {
  if (!rom.isPtr(fn) || !(fn & 1)) return null;
  const o = rom.off(fn & ~1);
  const first = rom.u16(o + 2);
  if ((rom.u16(o) & 0xff00) !== 0x4800 || (first & 0xf83f) !== 0x8800) return null;
  const slot = (first >> 6) & 0x1f;
  let type = 0;
  for (let i = 4; i < 0x40; i += 2) {
    const h = rom.u16(o + i);
    if ((h & 0xff00) === 0x2900 && (h & 0xff) && (rom.u16(o + i + 2) & 0xff00) === 0xd100 && rom.u16(o + i + 4) === 0x2000) type = h & 0xff;
    if (h === 0x2001 && rom.u16(o + i + 2) === 0x4770) return type && slot >= 1 && slot <= 4 ? { slot, type } : null;
  }
  return null;
}

/** The objective a list 3 condition function stands for, when it is one we know. */
function objectiveFor(rom: GbaRom, fn: number, player: number): Objective | null {
  const none = noUnitOfType(rom, fn);
  if (none) {
    const unit = UNITS[none.type];
    return unit ? { type: 'eliminateType', player, target: none.slot - 1, unit } : null;
  }
  const call = negatedCall(rom, fn);
  if (call) {
    if (call.arg === null) return isSeamCheck(rom, call.target) ? { type: 'destroySeams', player } : null;
    const kind = OBJECT_KIND[call.arg];
    return kind ? { type: 'destroyStructures', player, kind } : null;
  }
  const tiles = tileConditions(rom, fn);
  if (!tiles) return null;
  if (tiles.some((t) => t.slot - 1 !== player)) return null;
  const owned = tiles.filter((t) => t.type === 'owner');
  const units = tiles.filter((t) => t.type === 'unit');
  if (owned.length && !units.length) return { type: 'capture', player, tiles: owned.map(({ x, y }) => ({ x, y })) };
  if (units.length === 1 && !owned.length) return { type: 'reach', player, x: units[0]!.x, y: units[0]!.y };
  return null;
}

export function readAw2Script(rom: GbaRom, events: number | null): Aw2Script {
  const res: Aw2Script = { objectives: [], unread: 0, deploys: false };
  if (events === null) return res;
  for (const list of [LIST_TURN, 1, 2, LIST_ACTION, 4, 5]) {
    let o = rom.ptrAt(events + list * 4);
    let conds: { type: number; arg: number; day: number; ptr: number }[] = [];
    for (let i = 0; o !== null && i < 256 && o + REC <= rom.size; i++, o += REC) {
      const type = rom.u8(o);
      if (type === 8) break;
      const rec = { type, arg: rom.u8(o + 1), day: rom.u16(o + 2), ptr: rom.u32(o + 4) };
      if (type !== 7) {
        conds.push(rec);
        continue;
      }
      const group = conds;
      conds = [];
      if (!rom.isPtr(rec.ptr)) continue;
      const w = winner(rom, rec.ptr);
      res.deploys ||= w.deploys;
      if (w.slot === null) continue;
      const player = w.slot - 1;
      const plain = group.filter((c) => c.type !== 0 || c.arg || c.day);
      let obj: Objective | null = null;
      if (list === LIST_TURN && plain.length === 1 && plain[0]!.type === 0 && plain[0]!.day) {
        const c = plain[0]!;
        obj = { type: 'day', player, day: c.day, ...(c.arg && c.arg - 1 !== player ? { turn: c.arg - 1 } : {}) };
      } else if (list === LIST_ACTION && plain.length === 1 && plain[0]!.type === 5) {
        obj = objectiveFor(rom, plain[0]!.ptr, player);
      }
      if (obj && player >= 0) res.objectives.push(obj);
      else res.unread++;
    }
  }
  return res;
}

/**
 * AW2 factory production (sub_080607E8, at the start of each Black Hole turn,
 * from sub_08061868): the three tiles below the factory each get the unit
 * type `table[(day & 31) * 3 + column]` (1-based, 0: none) when free. The
 * per-mission table is in the AI's mission records (0x08615194, 0x30 bytes,
 * `+0x00` map index, `+0x24` normal / `+0x28` hard).
 */
export function findFactoryRecords(rom: GbaRom, first: number, count: number): number | null {
  for (let at = rom.find([first & 0xff]); at !== -1; at = rom.find([first & 0xff], at + 1)) {
    if (at % 4 !== 0 || at + count * 0x30 > rom.size) continue;
    let ok = true;
    for (let i = 0; i < count && ok; i++) {
      const r = at + i * 0x30;
      ok = rom.u8(r) === ((first + i) & 0xff) && [0x24, 0x28].every((f) => rom.u32(r + f) === 0 || rom.isPtr(rom.u32(r + f)));
    }
    if (ok) return at;
  }
  return null;
}

export function factoryEvents(
  rom: GbaRom,
  table: number,
  factory: { x: number; y: number },
  owner: number,
  w: number,
  h: number,
): MapEvent[] {
  const events: MapEvent[] = [];
  for (let d = 0; d < 32; d++) {
    const units: MapUnitPlacement[] = [];
    for (let col = 0; col < 3; col++) {
      const type = UNITS[rom.u8(table + d * 3 + col)];
      const x = factory.x + col;
      const y = factory.y + 4;
      if (type && x < w && y < h) units.push({ type, owner, x, y });
    }
    if (units.length) events.push({ day: d === 0 ? 32 : d, player: owner, every: 32, kind: 'factory', units });
  }
  return events;
}
