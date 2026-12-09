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

/** `ldr rd, [pc, #n]` (always, up): the function's literal pool starts at or after its target. */
const pcLiteral = (w: number, at: number): number | null => (((w & 0xffff0000) >>> 0) === 0xe59f0000 ? at + 8 + (w & 0xfff) : null);
/** `bl` (always): its offset changes when the code moves, its opcode does not. */
const isBl = (w: number) => w >>> 24 === 0xeb;

/**
 * A function's code fingerprint (an FNV-1a hash of its instruction words, up to its literal pool, with the
 * call offsets left out): the same in every build whose compiler emitted the same code, wherever
 * the function was linked. The European build relinks the scripts overlay (US overlay 1 at
 * 0x02350560 is EU overlay 6 at 0x0237A520) without changing its code.
 */
export function codeSignature(img: GbaRom, fn: number): number | null {
  if (!img.isPtr(fn) || fn & 3) return null;
  let end = fn + MAX;
  let hash = 0x811c9dc5;
  for (let at = fn; at < end && img.isPtr(at + 3); at += 4) {
    const w = img.u32(img.off(at));
    end = Math.min(end, pcLiteral(w, at) ?? end);
    hash = Math.imul(hash ^ (isBl(w) ? 0xeb000000 : w), 0x01000193) >>> 0;
  }
  return hash;
}

/** Index of the first `bx lr` (unconditional), the end of a simple function. */
const isBxLr = (w: number) => w === 0xe12fff1e;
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
    if (((x & 0x0f000000) >>> 0) === 0x0b000000 && (x >>> 28) === 0xe) {
      // bl: the call must follow `mov r0, #kind` and be followed by `cmp r0, #0`.
      const at = fn + i * 4;
      const to = (at + 8 + (((x & 0xffffff) << 8) >> 6)) >>> 0;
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
    if (w[i] === 0xe3500000 && cmpImm(w[i + 2]!) !== null && w[i + 3] === 0x03a00000) {
      return { player, type: cmpImm(w[i + 2]!)! };
    }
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
 * asr #5`), and the owner a `cmp #p`. Returns the tiles tested and the owner
 * each is compared with, in order, or null.
 */
export function tileOwnerChecks(img: GbaRom, fn: number): { x: number; y: number; owner: number }[] | null {
  const w = words(img, fn);
  const tiles: { x: number; y: number; owner: number }[] = [];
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
      tiles.push({ ...tile, owner: cmpImm(v)! });
      masked = false;
    } else if (isBxLr(v)) break;
    else if (writesRd(v)) rows.delete(rd);
  }
  return tiles.length ? tiles : null;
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
    if (((x & 0x0f000000) >>> 0) !== 0x0b000000 || x >>> 28 !== 0xe) continue;
    if (!w.slice(Math.max(0, i - 4), i).some((v) => cmpImm(v) === VOLCANO_KIND)) continue;
    const to = (fn + i * 4 + 8 + (((x & 0xffffff) << 8) >> 6)) >>> 0;
    const callee = at(to);
    if (callee && isClearVariant(words(callee, to, 0x14))) return true;
  }
  return false;
}
