import type { GbaRom } from './bytes.js';

/**
 * Recognisers for the small ARM test functions of Dual Strike's map scripts
 * (overlay 1, sturmds `src/game/ov001`). Each one matches the shape the
 * compiler gives a function and reads its constants, so the scripts are read
 * from the player's ROM and nothing about a map is written in this code.
 */

const MAX = 0x100;

function words(img: GbaRom, fn: number, max = MAX): number[] {
  const out: number[] = [];
  if (!img.isPtr(fn) || fn & 3) return out;
  for (let o = img.off(fn), i = 0; i < max / 4 && o + 4 <= img.size; i++, o += 4) out.push(img.u32(o));
  return out;
}

/** Index of the first `bx lr` (unconditional), the end of a simple function. */
const isBxLr = (w: number) => w === 0xe12fff1e;
/** An unconditional `bx` to any register: `bx lr`, or a tail call's `bx ip`. */
const isBx = (w: number) => ((w & 0xfffffff0) >>> 0) === 0xe12fff10;
const MOVEQ_1 = 0x03a00001;
const BXEQ_LR = 0x012fff1e;
/** `beq` (a branch taken on equal). */
const isBeq = (w: number) => w >>> 24 === 0x0a;

/**
 * The owners an owner test at word `i` (`cmp rX, #p`) accepts: `p`, and the alternatives the
 * compiler chains after it for "owner p or q", `moveq r0, #1; bxeq lr; cmp rX, #q` or
 * `beq <yes>; cmp rX, #q`. Returns them with the index of the last compare.
 */
function ownersAt(w: number[], i: number): { owners: number[]; end: number } {
  const owners = [cmpImm(w[i]!)!];
  for (;;) {
    if (w[i + 1] === MOVEQ_1 && w[i + 2] === BXEQ_LR && cmpImm(w[i + 3] ?? 0) !== null) i += 3;
    else if (isBeq(w[i + 1] ?? 0) && cmpImm(w[i + 2] ?? 0) !== null) i += 2;
    else return { owners, end: i };
    owners.push(cmpImm(w[i]!)!);
  }
}
/** ARM data-processing immediate (rotated 8-bit value). */
const imm = (w: number) => {
  const rot = ((w >>> 8) & 0xf) * 2;
  const v = w & 0xff;
  return rot ? ((v >>> rot) | (v << (32 - rot))) >>> 0 : v;
};
/** `mov rd, #imm` (always). */
const movImm = (w: number, rd: number) => isMovImm(w, rd) && imm(w);
const isMovImm = (w: number, rd: number) => ((w & 0xfffff000) >>> 0) === ((0xe3a00000 | (rd << 12)) >>> 0);
/** `cmp rn, #imm`, any register; returns the value or null. */
const cmpImm = (w: number): number | null => (((w & 0xfff0f000) >>> 0) === 0xe3500000 ? imm(w) : null);
/** The target of an unconditional `bl` at `at`, or null for another instruction. */
const blTarget = (w: number, at: number): number | null =>
  ((w & 0x0f000000) >>> 0) === 0x0b000000 && w >>> 28 === 0xe ? (at + 8 + (((w & 0xffffff) << 8) >> 6)) >>> 0 : null;

/**
 * `MapObjects_HasKind(k)` tests (Ov001_MapLacksObjectKind4, …Kinds11To13):
 * `mov r0, #k; bl HasKind; cmp r0, #0` for each kind, all to the same
 * function, ending with `moveq r0, #1`. Returns the kinds, or null.
 */
export function objectKindsCheck(img: GbaRom, fn: number): number[] | null {
  const w = words(img, fn, 0x80);
  const kinds: number[] = [];
  let target: number | null = null;
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!;
    const to = blTarget(x, fn + i * 4);
    if (to !== null) {
      // bl: the call must follow `mov r0, #kind` and be followed by `cmp r0, #0`.
      if (!isMovImm(w[i - 1] ?? 0, 0) || w[i + 1] !== 0xe3500000 || (target !== null && to !== target)) return null;
      target = to;
      kinds.push(imm(w[i - 1]!));
    }
    if (isBxLr(x)) {
      // The last test answers 1 when the kind is missing.
      return kinds.length && w.slice(0, i).includes(0x03a00001) ? kinds : null;
    }
  }
  return null;
}

/**
 * "Player p has no unit of type t" (Ov001_Player1HasNoInfantry,
 * …HasNoPlayer1Lander, …HasNoPlayer3Megatank): loads the player's first unit
 * slot (`ldrh r0, [r0, #2p]`), scans 50 slots (`add r3, r0, #0x33`), and
 * answers 0 on `cmp r0, #t`. Returns the 1-based player and the unit type.
 */
export function noUnitTypeCheck(img: GbaRom, fn: number): { player: number; type: number } | null {
  const w = words(img, fn, 0x80);
  if (w.length < 4) return null;
  if (((w[0]! & 0xffff0000) >>> 0) !== 0xe59f0000 || ((w[1]! & 0xfffff0f0) >>> 0) !== 0xe1d000b0 || w[3] !== 0xe2803033) return null;
  const player = (((w[1]! >> 4) & 0xf0) | (w[1]! & 0xf)) / 2;
  for (let i = 4; i + 2 < w.length; i++) {
    const type = w[i] === 0xe3500000 && w[i + 3] === 0x03a00000 ? cmpImm(w[i + 2]!) : null;
    if (type !== null) return { player, type };
    if (isBxLr(w[i]!)) break;
  }
  return null;
}

/**
 * Data processing other than the compares, or a load, always executed: the
 * instruction writes its rd (bits 12-15). The conditional ones are the early
 * `movne r0, #0; bxne lr` exits, which leave the registers alone on the way on.
 */
const writesRd = (v: number) => {
  if (v >>> 28 !== 0xe) return false;
  const cls = (v >>> 26) & 3;
  if (cls === 1) return ((v >>> 20) & 1) === 1;
  if (cls !== 0) return false;
  const halfword = ((v >>> 25) & 1) === 0 && (v & 0x90) === 0x90;
  if (halfword) return ((v >>> 20) & 1) === 1;
  const op = (v >>> 21) & 0xf;
  return op < 8 || op > 11;
};

/**
 * Tile owner tests (`TILE_OWNER(x, y)` of the map state): the row start is a
 * halfword load from the row table (`add rA, rB, #0x4100; ldrh rC, [rA, #o]`,
 * row y at 0x4168 + 2y), the column an `add rD, rC, #x` from a register that
 * holds a row (right after its load, or later when the compiler reuses the row
 * for another column: Ring of Fire), before the terrain byte (`and #0xe0;
 * asr #5`), and the owner a `cmp #p`, maybe chained with others ("owner 1 or
 * 2": Frozen Fortress, Muck Amok!). Returns the tiles tested and the owners
 * each is compared with, in order, or null. The walk stops at the function's
 * end, a tail call's `bx ip` included.
 */
export function tileOwnerTests(img: GbaRom, fn: number): { x: number; y: number; owners: number[] }[] | null {
  const w = words(img, fn);
  const tiles: { x: number; y: number; owners: number[] }[] = [];
  let rowBase: number | null = null;
  /** Registers holding a row start: register -> y. */
  const rows = new Map<number, number>();
  let tile: { x: number; y: number } | null = null;
  let masked = false;
  for (let i = 0; i < w.length; i++) {
    const v = w[i]!;
    const rd = (v >> 12) & 0xf;
    const rn = (v >> 16) & 0xf;
    // add rA, rB, #0x4100
    if (((v & 0xfff00fff) >>> 0) === 0xe2800c41) {
      rowBase = rd;
      rows.delete(rd);
    }
    // ldrh rC, [rA, #o]
    else if (((v & 0xfff000f0) >>> 0) === 0xe1d000b0 && rowBase !== null && rn === rowBase) {
      const o = 0x4100 + (((v >> 4) & 0xf0) | (v & 0xf));
      if (o < 0x4168 || (o - 0x4168) % 2) return null;
      rows.set(rd, (o - 0x4168) / 2);
      if (rd === rowBase) rowBase = null;
      tile = { x: 0, y: (o - 0x4168) / 2 };
    }
    // add rD, rC, #x (small immediate) from a row register
    else if (((v & 0xfff00f00) >>> 0) === 0xe2800000 && rows.has(rn)) {
      tile = { x: imm(v), y: rows.get(rn)! };
      rows.delete(rd);
    } else if (((v & 0xfff00fff) >>> 0) === 0xe20000e0) masked = true;
    else if (masked && tile !== null && cmpImm(v) !== null) {
      const { owners, end } = ownersAt(w, i);
      tiles.push({ ...tile, owners });
      masked = false;
      i = end;
    } else if (isBx(v)) break;
    else if (writesRd(v)) rows.delete(rd);
  }
  return tiles.length ? tiles : null;
}

/** `tileOwnerTests` with the first owner each tile is compared with (the objectives and held events). */
export function tileOwnerChecks(img: GbaRom, fn: number): { x: number; y: number; owner: number }[] | null {
  return tileOwnerTests(img, fn)?.map(({ x, y, owners }) => ({ x, y, owner: owners[0]! })) ?? null;
}

/** `ldrsh rd, [rn, #o]` (any registers): the offset, or null. */
const ldrshOffset = (w: number): number | null => (((w & 0xfff000f0) >>> 0) === 0xe1d000f0 ? ((w >> 4) & 0xf0) | (w & 0xf) : null);

/**
 * Tests of the acting unit's move destination (Ov001_IsMoveDestPlayer1Airport,
 * …ComTowerOfPlayer1Or2): the map state's `actingUnitDestX` / `Y` (`ldrsh` of
 * +0x42 and +0x44), the tile's terrain code (`and #0x1f; cmp #t`, a mismatch
 * answers 0), then its owner (`and #0xe0; asr #5; cmp #p`, maybe "p or q").
 * Returns the terrain code and the owners, or null.
 */
export function moveDestCheck(img: GbaRom, fn: number): { terrain: number; owners: number[] } | null {
  const w = words(img, fn, 0xa0);
  const end = w.findIndex(isBx);
  const body = end < 0 ? w : w.slice(0, end + 1);
  const offsets = new Set(body.map(ldrshOffset));
  if (!offsets.has(0x42) || !offsets.has(0x44)) return null;
  let terrain: number | null = null;
  for (let i = 0; i + 1 < body.length; i++) {
    const v = body[i]!;
    if (((v & 0xfff00fff) >>> 0) === 0xe200001f && terrain === null) terrain = cmpImm(body[i + 1]!);
    else if (((v & 0xfff00fff) >>> 0) === 0xe20000e0 && terrain !== null && cmpImm(body[i + 2] ?? 0) !== null) return { terrain, owners: ownersAt(body, i + 2).owners };
  }
  return null;
}

/**
 * Counts of map objects (Ov001_IsKind4ObjectCountNot4, …FullHpKind4…, the
 * black crystals of Means to an End): a walk over the objects that takes each
 * one's kind (`lsl #22; lsrs #28` of its halfword at +2), counts kind `k`
 * (`cmp #k`), with `full` only at 99 HP (`cmp #0x63`), and answers 1 when the
 * count is not `n` (`cmp #n; movne r0, #1; moveq r0, #0`). Returns them, or null.
 */
export function objectCountCheck(img: GbaRom, fn: number): { kind: number; count: number; full: boolean } | null {
  const w = words(img, fn, 0xa0);
  const isKindBits = (v: number) => ((v & 0xffff0ff0) >>> 0) === 0xe1a00b00;
  const isKindShift = (v: number) => ((v & 0xffff0ff0) >>> 0) === 0xe1b00e20;
  let kind: number | null = null;
  let full = false;
  for (let i = 0; i < w.length; i++) {
    const v = w[i]!;
    if (isBx(v)) return null;
    const c = cmpImm(v);
    if (c === null) continue;
    if (w[i + 1] === 0x13a00001 && w[i + 2] === 0x03a00000 && isBxLr(w[i + 3] ?? 0)) {
      const walks = w.slice(0, i).some((x, k) => isKindBits(x) && isKindShift(w[k + 1] ?? 0));
      return walks && kind !== null ? { kind, count: c, full } : null;
    }
    if (c === 0x63) full = true;
    else kind ??= c;
  }
  return null;
}

/**
 * A tail call with a constant first argument: `ldr ip, [pc, #n]; mov r0, #a;
 * bx ip`, as the map scripts' wrappers of Weather_Change(weather) are.
 * Returns the argument and the function called.
 */
export function constantTailCall(img: GbaRom, fn: number): { arg: number; target: number } | null {
  const w = words(img, fn, 0x10);
  if (w.length < 3 || ((w[0]! & 0xfffff000) >>> 0) !== 0xe59fc000 || w[2] !== 0xe12fff1c || !isMovImm(w[1]!, 0)) return null;
  const lit = img.off(fn) + 8 + (w[0]! & 0xfff);
  return lit + 4 <= img.size ? { arg: movImm(w[1]!, 0) as number, target: img.u32(lit) } : null;
}

/**
 * Weather_Change (main ARM9): stores its argument (`and r1, r0, #0xff`) as
 * the weather of the map settings, at +0x3D, +0x3A and +0x3C.
 */
export function isWeatherChange(img: GbaRom, fn: number): boolean {
  const w = words(img, fn, 0x60);
  const stores = new Set(w.filter((v) => ((v & 0xfff0f000) >>> 0) === 0xe5c01000).map((v) => v & 0xfff));
  return w.includes(0xe20010ff) && [0x3d, 0x3a, 0x3c].every((o) => stores.has(o));
}

/**
 * A tail call with two constant arguments (`ldr ip, [pc, #n]; mov r0, #a;
 * mov r1, #b; bx ip`): Muck Amok! defeats a player this way
 * (LinkPlayerDefeatTask_Create(player, …)) instead of with a script command.
 */
export function twoArgTailCall(img: GbaRom, fn: number): { a: number; b: number } | null {
  const w = words(img, fn, 0x10);
  if (w.length < 4 || ((w[0]! & 0xfffff000) >>> 0) !== 0xe59fc000 || w[3] !== 0xe12fff1c) return null;
  if (!isMovImm(w[1]!, 0) || !isMovImm(w[2]!, 1)) return null;
  return { a: movImm(w[1]!, 0) as number, b: movImm(w[2]!, 1) as number };
}

/**
 * MapObject_ClearVariant (main ARM9) clears the variant bits of the object's halfword at +2
 * (`bic rX, rY, #0xc000` between a halfword load and store) and returns: US `ldrh r1, [r0, #2];
 * bic; strh; bx lr`, EU `add r1, r0, #2; ldrh r0, [r1]; bic; strh; bx lr`.
 */
function isClearVariant(body: number[]): boolean {
  const end = body.findIndex(isBxLr);
  const code = body.slice(0, Math.max(end, 0));
  const isLdrh = (w: number) => ((w & 0x0e1000f0) >>> 0) === 0x001000b0;
  const isStrh = (w: number) => ((w & 0x0e1000f0) >>> 0) === 0x000000b0;
  return end > 0 && end <= 4 && code.some(isLdrh) && code.some(isStrh) && code.some((w) => ((w & 0xfff00fff) >>> 0) === 0xe3c00903);
}
/** MapObjectKind of the volcano (sturmds map_object.h). */
const VOLCANO_KIND = 2;

/**
 * A walk over a map's objects that clears the variant of each volcano
 * (`cmp r0, #2` then `bl MapObject_ClearVariant`): variant 0 has no tile list,
 * so the volcano hits nothing any more (Ring of Fire). `at` finds the image of
 * the function called, which lives in the main ARM9.
 */
export function clearsVolcanoes(img: GbaRom, fn: number, at: (addr: number) => GbaRom | null): boolean {
  const w = words(img, fn);
  for (let i = 1; i < w.length; i++) {
    const x = w[i]!;
    if (isBxLr(x)) break;
    const to = blTarget(x, fn + i * 4);
    if (to === null || !w.slice(Math.max(0, i - 4), i).some((v) => cmpImm(v) === VOLCANO_KIND)) continue;
    const callee = at(to);
    if (callee && isClearVariant(words(callee, to, 0x14))) return true;
  }
  return false;
}

/** `ldr ip, [pc, #n]` (the literal a tail call jumps to) and `bx ip`. */
const isLdrIp = (w: number) => ((w & 0xfffff000) >>> 0) === 0xe59fc000;
const BX_IP = 0xe12fff1c;

/**
 * A tail call with three constant arguments and a null fourth (`ldr ip, [pc, #n]; mov r0, #x;
 * mov r1, #y; mov r2, #d; mov r3, #0; bx ip`): Victory or Death!'s Black Arc starts the blast
 * task so (`func_ov001_02350d44`: `func_020eee1c(13, 5, 100, NULL)`, no parent task). Returns the
 * tile, the damage and the function called.
 */
export function tileBlastCall(img: GbaRom, fn: number): { x: number; y: number; damage: number; target: number } | null {
  const w = words(img, fn, 0x18);
  if (w.length < 6 || !isLdrIp(w[0]!) || w[4] !== 0xe3a03000 || w[5] !== BX_IP) return null;
  if (!isMovImm(w[1]!, 0) || !isMovImm(w[2]!, 1) || !isMovImm(w[3]!, 2)) return null;
  const lit = img.off(fn) + 8 + (w[0]! & 0xfff);
  if (lit + 4 > img.size) return null;
  return { x: imm(w[1]!), y: imm(w[2]!), damage: imm(w[3]!), target: img.u32(lit) };
}

/**
 * The blast task's starter (`func_020eee1c`, main ARM9): stores the tile at +0x2C and +0x30, the
 * damage at +0x4A (`strh`) and a constant effect at +0x54 (`mov r1, #e; str r1, [r0, #0x54]`), which
 * `TileEffectTask_StartMissileFall` hands to `SiloMissile_Explode`: bit 0 spares Black Hole's units.
 * Returns the effect, or null for another function.
 */
export function blastTaskEffect(img: GbaRom, fn: number): number | null {
  const w = words(img, fn, 0x50);
  const end = w.findIndex(isBxLr);
  const body = w.slice(0, Math.max(end, 0));
  const stores = (op: number, offset: number) => body.some((v) => ((v & 0xffff0fff) >>> 0) === ((op | offset) >>> 0));
  const STR_R0 = 0xe5800000;
  if (!stores(STR_R0, 0x2c) || !stores(STR_R0, 0x30) || !body.some((v) => ((v & 0xffff0fff) >>> 0) === 0xe1c004ba)) return null;
  const k = body.findIndex((v) => ((v & 0xffff0fff) >>> 0) === ((STR_R0 | 0x54) >>> 0));
  if (k < 1) return null;
  const rd = (body[k]! >>> 12) & 0xf;
  const e = movImm(body[k - 1]!, rd);
  return e === false ? null : e;
}

/**
 * "The day is a multiple of n" (`func_ov001_02351cc8`, Means to an End's Oozium): day 0 answers 0
 * (`cmp r0, #0; moveq r0, #0`), then `mov r1, #n; bl HwMod32; cmp r0, #0; moveq r0, #1; movne r0, #0`.
 * Returns n.
 */
export function dayMultipleCheck(img: GbaRom, fn: number): number | null {
  const w = words(img, fn, 0x60);
  for (let i = 1; i + 4 < w.length; i++) {
    if (isBxLr(w[i]!)) break;
    const n = movImm(w[i]!, 1);
    if (n === false || blTarget(w[i + 1]!, fn + (i + 1) * 4) === null) continue;
    const ok = w[i + 2] === 0xe3500000 && w[i + 3] === MOVEQ_1 && w[i + 4] === 0x13a00000;
    return ok && n > 1 && w.slice(0, i).includes(0x03a00000) ? n : null;
  }
  return null;
}

/**
 * `Ov001_CanSpawnOozium…`: `mov r0, #x; mov r1, #y; mov r2, #kind; bl Map_FindObjectOfKindCovering;
 * cmp r0, #0` first, then the unit on the spawn tile must not be the current player's (its slot
 * `and #0xc0` compared with the player's unit base). Returns the tile the object must cover and its kind.
 */
export function objectCoveringCheck(img: GbaRom, fn: number): { x: number; y: number; kind: number } | null {
  const w = words(img, fn, 0xb0);
  const i = w.findIndex((v, k) => k >= 3 && blTarget(v, fn + k * 4) !== null);
  if (i < 3 || w[i + 1] !== 0xe3500000 || !isMovImm(w[i - 3]!, 0) || !isMovImm(w[i - 2]!, 1) || !isMovImm(w[i - 1]!, 2)) return null;
  const end = w.findIndex((v) => isBxLr(v));
  if (!w.slice(i, end < 0 ? w.length : end).some((v) => ((v & 0xfff00fff) >>> 0) === 0xe20000c0)) return null;
  return { x: imm(w[i - 3]!), y: imm(w[i - 2]!), kind: imm(w[i - 1]!) };
}

/**
 * `Ov001_SpawnOozium…`: the same three constants passed twice, to `UnitShowTask_CreateAtTile` and
 * then to `Unit_Spawn` (`mov r0, #x; mov r1, #y; mov r2, #type; bl`, twice). Returns the tile and the unit type.
 */
export function unitSpawnCall(img: GbaRom, fn: number): { x: number; y: number; type: number } | null {
  const w = words(img, fn, 0x40);
  const calls = w.flatMap((v, k) => (k >= 3 && blTarget(v, fn + k * 4) !== null ? [k] : []));
  const args = calls.map((k) => (isMovImm(w[k - 3]!, 0) && isMovImm(w[k - 2]!, 1) && isMovImm(w[k - 1]!, 2) ? w.slice(k - 3, k).join() : null));
  const [first, second] = calls;
  if (calls.length !== 2 || first === undefined || second === undefined || args[0] === null || args[0] !== args[1]) return null;
  return { x: imm(w[second - 3]!), y: imm(w[second - 2]!), type: imm(w[second - 1]!) };
}

/**
 * `Ov001_StartUnitTaskAt…`: takes the unit on a tile (`ldrb rX, [rY, #0x508]`, the map's unit
 * slots), returns when the slot is empty, and hands the unit to one function (`func_020edb84`, the
 * destroy task a battle also starts) before returning.
 */
export function unitAtTileCall(img: GbaRom, fn: number): boolean {
  const w = words(img, fn, 0x80);
  const end = w.findIndex(isBxLr);
  if (end < 0) return false;
  const body = w.slice(0, end);
  const calls = body.filter((v, k) => blTarget(v, fn + k * 4) !== null);
  return calls.length === 1 && body.some((v) => ((v & 0xfff00fff) >>> 0) === 0xe5d00508) && body.includes(BXEQ_LR);
}

/**
 * "The time limit has run out" (`func_ov001_02350900`, `func_ov001_023516c8`): `add r0, sp, #0;
 * bl TimeLimit_GetRemaining; cmp r0, #0` (no limit: false), then `ldr r0, [sp]; cmp r0, #0; moveq r0, #1;
 * movne r0, #0`: true when the frames left are 0.
 */
export function timeUpCheck(img: GbaRom, fn: number): boolean {
  const w = words(img, fn, 0x40);
  const i = w.indexOf(0xe28d0000);
  if (i < 0 || blTarget(w[i + 1] ?? 0, fn + (i + 1) * 4) === null || w[i + 2] !== 0xe3500000) return false;
  const j = w.indexOf(0xe59d0000, i);
  return j > 0 && w[j + 1] === 0xe3500000 && w[j + 2] === MOVEQ_1 && w[j + 3] === 0x13a00000;
}

/**
 * The Black Onyx's scene changes (`func_020f2134`, `func_020f216c`…, main ARM9): `SceneMode_Request(7)`
 * then `EffectScene_SetMode(m)` (`mov r0, #7; bl; mov r0, #m; bl`). Returns `m`: 3 the laser fires, 2 it
 * stops to charge (4 a missile hits it, 5 it falls). Null for another function.
 */
export function satelliteSceneCall(img: GbaRom, fn: number): number | null {
  const w = words(img, fn, 0x20);
  const i = w.findIndex((v) => isMovImm(v, 0) && imm(v) === SCENE_MODE_SATELLITE);
  if (i < 0 || blTarget(w[i + 1] ?? 0, fn + (i + 1) * 4) === null || !isMovImm(w[i + 2] ?? 0, 0)) return null;
  return blTarget(w[i + 3] ?? 0, fn + (i + 3) * 4) === null ? null : imm(w[i + 2]!);
}
const SCENE_MODE_SATELLITE = 7;

/** `str rd, [rn, #offset]` (word, positive immediate offset), any registers. */
const isStrAt = (w: number, offset: number) => ((w & 0xfff00fff) >>> 0) === (0xe5800000 | offset) >>> 0;
/** `ldr rd, [pc, #n]`: the literal's offset in `img`, or null. */
const pcLiteral = (img: GbaRom, w: number, at: number, rd: number): number | null =>
  ((w & 0xfffff000) >>> 0) === (0xe59f0000 | (rd << 12)) >>> 0 ? img.off(at) + 8 + (w & 0xfff) : null;

/**
 * The Black Onyx's set-up (`func_020f3604(hp, frames)`, main ARM9): its HP at +0x14 (and the maximum),
 * the laser's full charge at +0x38, the charge +0x3C at 0, called from `func_020f368c` for scene kind 2
 * as `ldr r1, =frames; mov r0, #hp; bl` (either order). Scans the image for that call; returns the HP and
 * the frames, or null.
 */
export function satelliteSetup(img: GbaRom): { hp: number; frames: number } | null {
  const isSetup = (fn: number) => {
    const body = words(img, fn, 0x58);
    const end = body.findIndex(isBxLr);
    const own = end < 0 ? body : body.slice(0, end);
    return [0x14, 0x38, 0x3c].every((o) => own.some((v) => isStrAt(v, o)));
  };
  for (let o = 8; o + 4 <= img.size; o += 4) {
    const at = img.base + o;
    const target = blTarget(img.u32(o), at);
    if (target === null || !img.isPtr(target)) continue;
    const [a, b] = [img.u32(o - 8), img.u32(o - 4)];
    const hp = isMovImm(b, 0) ? imm(b) : isMovImm(a, 0) ? imm(a) : null;
    const lit = pcLiteral(img, a, at - 8, 1) ?? pcLiteral(img, b, at - 4, 1);
    if (hp === null || !hp || lit === null || lit + 4 > img.size || !isSetup(target)) continue;
    return { hp, frames: img.u32(lit) };
  }
  return null;
}
