import type { GbaRom } from './bytes.js';

/**
 * Reads the small Thumb functions AW2 mission triggers call to test their
 * objectives (sub_080457D0 and neighbours). Two shapes:
 *
 * - "no object of type N left": `movs r0,#N; bl count; ...; return !result`;
 * - "these tiles are owned by / this tile holds a unit of player N": loads of
 *   the map's row table (map + 0x417A + 2y), then of a byte of the terrain
 *   grid (map + 0x1432 + row + x, owner in the top 3 bits) or of the unit grid
 *   (map + 0x12 + row + x, unit slot: owner = slot >> 6), compared with
 *   constants. Every path to `return 1` is walked; each comparison on it is a
 *   condition.
 *
 * Anything else is not recognised (null), never guessed.
 */

/** File offset of the word the Thumb `ldr rd, [pc, #imm]` at `off` loads; null when the halfword there is not one. */
export function literalAt(rom: GbaRom, off: number): number | null {
  const op = rom.u16(off);
  return (op & 0xf800) === 0x4800 ? ((off + 4) & ~3) + (op & 0xff) * 4 : null;
}

/** File offset that the Thumb `bl` (two halfwords) at `off` calls, or null when there is none at `off`. */
function blTarget(rom: GbaRom, off: number): number | null {
  const hi = rom.u16(off);
  const lo = rom.u16(off + 2);
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  return off + 4 + ((((hi & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1));
}

/**
 * A Thumb function known by its first `bytes` (those of a build it was read in). A `bl` in them is
 * compared by where it leads, not by its offset, which changes whenever the code moves between
 * builds: its callee must match `calls[i]` (i = the byte offset of the `bl`), or anything without one.
 * The first four bytes hold no `bl` (they are searched for as they are).
 */
export interface ThumbSignature {
  bytes: readonly number[];
  calls?: Readonly<Record<number, ThumbSignature>>;
}

function matchesThumb(rom: GbaRom, off: number, sig: ThumbSignature): boolean {
  const b = sig.bytes;
  for (let i = 0; i + 1 < b.length; i += 2) {
    const want = b[i]! | (b[i + 1]! << 8);
    const isBl = (want & 0xf800) === 0xf000 && i + 3 < b.length && (b[i + 3]! & 0xf8) === 0xf8;
    if (!isBl) {
      if (rom.u16(off + i) !== want) return false;
      continue;
    }
    const callee = blTarget(rom, off + i);
    const expected = sig.calls?.[i];
    if (callee === null || (expected && !matchesThumb(rom, callee, expected))) return false;
    i += 2;
  }
  return true;
}

/** Address (Thumb bit set, as code and tables hold it) of the one function that matches `sig`; null when none or several do. */
export function findThumbFunction(rom: GbaRom, sig: ThumbSignature): number | null {
  let found: number | null = null;
  const head = sig.bytes.slice(0, 4);
  for (let at = rom.find(head); at !== -1; at = rom.find(head, at + 1)) {
    if (at % 2 || !matchesThumb(rom, at, sig)) continue;
    if (found !== null) return null;
    found = rom.base + at + 1;
  }
  return found;
}

export type TileCondition =
  | { type: 'owner'; x: number; y: number; slot: number }
  | { type: 'unit'; x: number; y: number; slot: number };

/** Map layout offsets (struct of gUnknown_08499590 in aw2bhr). */
const ROWS = 0x417a;
const TERRAIN = 0x1432;
const UNITS = 0x12;

type Val =
  | { k: 'num'; v: number }
  | { k: 'lin'; map: boolean; row: number | null; c: number }
  | { k: 'row'; y: number }
  | { k: 'byte'; grid: 'terrain' | 'unit'; x: number; y: number; f: 'raw' | 'owner' | 'mask' | 'slot' }
  | { k: '?' };

const UNKNOWN: Val = { k: '?' };

function add(a: Val, b: Val): Val {
  if (a.k === 'num' && b.k === 'num') return { k: 'num', v: (a.v + b.v) >>> 0 };
  const lin = (x: Val) =>
    x.k === 'lin' ? x : x.k === 'num' ? { k: 'lin' as const, map: false, row: null, c: x.v } : x.k === 'row' ? { k: 'lin' as const, map: false, row: x.y, c: 0 } : null;
  const la = lin(a);
  const lb = lin(b);
  if (!la || !lb || (la.map && lb.map) || (la.row !== null && lb.row !== null)) return UNKNOWN;
  return { k: 'lin', map: la.map || lb.map, row: la.row ?? lb.row, c: la.c + lb.c };
}

function load(rom: GbaRom, addr: Val, size: 1 | 2 | 4): Val {
  if (addr.k === 'num') {
    // A ROM word holding a RAM pointer: the map structure's pointer.
    if (size === 4 && rom.isPtr(addr.v)) {
      const v = rom.u32(rom.off(addr.v));
      return v >= 0x02000000 && v < 0x04000000 ? { k: 'lin', map: true, row: null, c: 0 } : { k: 'num', v };
    }
    return UNKNOWN;
  }
  if (addr.k !== 'lin' || !addr.map) return UNKNOWN;
  if (addr.row === null && size === 2 && addr.c >= ROWS && (addr.c - ROWS) % 2 === 0 && addr.c < ROWS + 128) {
    return { k: 'row', y: (addr.c - ROWS) / 2 };
  }
  if (addr.row !== null && size === 1) {
    if (addr.c >= TERRAIN && addr.c < TERRAIN + 64) return { k: 'byte', grid: 'terrain', x: addr.c - TERRAIN, y: addr.row, f: 'raw' };
    if (addr.c >= UNITS && addr.c < UNITS + 64) return { k: 'byte', grid: 'unit', x: addr.c - UNITS, y: addr.row, f: 'raw' };
  }
  return UNKNOWN;
}

interface Cmp {
  a: Val;
  b: Val;
}

type Constraint = { v: Val; eq: boolean; k: number };

const num = (v: number): Val => ({ k: 'num', v });

/** `lsls` (kind 0), `lsrs` (1) or `asrs` (2) by `imm`: an owner (terrain >> 5) or a unit slot (unit >> 6) when a grid byte is shifted so. */
function shift(v: Val, kind: number, imm: number): Val {
  if (v.k === 'num') return num(kind === 0 ? (v.v << imm) >>> 0 : kind === 1 ? v.v >>> imm : v.v >> imm);
  if (v.k === 'byte' && v.f === 'raw' && kind !== 0 && imm === 5 && v.grid === 'terrain') return { ...v, f: 'owner' };
  if (v.k === 'byte' && v.f === 'raw' && kind !== 0 && imm === 6 && v.grid === 'unit') return { ...v, f: 'slot' };
  // Byte narrowing (lsls #24 then lsrs/asrs #24) keeps a byte as it is.
  if (v.k === 'byte' && (imm === 24 || imm === 0)) return v;
  return UNKNOWN;
}

/** `ands`: a terrain byte masked with 0xE0 keeps its owner bits. */
function and(a: Val, b: Val): Val {
  const [byte, mask] = a.k === 'byte' ? [a, b] : [b, a];
  return byte.k === 'byte' && byte.f === 'raw' && byte.grid === 'terrain' && mask.k === 'num' && mask.v === 0xe0 ? { ...byte, f: 'mask' } : UNKNOWN;
}

/** The register numbers of a high-register `add` or `mov` (0x4400, 0x4600): destination and source. */
const hiRegs = (op: number): [number, number] => [(op & 7) | ((op >> 4) & 8), (op >> 3) & 15];

/**
 * Runs the data instruction at `pc` (loads, adds, moves, shifts, ands; a push or a pop without pc
 * changes nothing tracked) on `regs`; false for any other instruction.
 */
function execute(rom: GbaRom, pc: number, op: number, regs: Val[]): boolean {
  const reg = (i: number): Val => regs[i] ?? UNKNOWN;
  const rd = op & 7;
  const rn = (op >> 3) & 7;
  const rm = (op >> 6) & 7;
  const imm5 = (op >> 6) & 31;
  const literal = literalAt(rom, pc);
  if (literal !== null) regs[(op >> 8) & 7] = num(rom.u32(literal));
  else if ((op & 0xf800) === 0x6800) regs[rd] = load(rom, add(reg(rn), num(imm5 * 4)), 4);
  else if ((op & 0xf800) === 0x7800) regs[rd] = load(rom, add(reg(rn), num(imm5)), 1);
  else if ((op & 0xf800) === 0x8800) regs[rd] = load(rom, add(reg(rn), num(imm5 * 2)), 2);
  else if ((op & 0xfe00) === 0x5c00) regs[rd] = load(rom, add(reg(rn), reg(rm)), 1);
  else if ((op & 0xfe00) === 0x5a00) regs[rd] = load(rom, add(reg(rn), reg(rm)), 2);
  else if ((op & 0xfe00) === 0x5800) regs[rd] = load(rom, add(reg(rn), reg(rm)), 4);
  else if ((op & 0xfe00) === 0x1c00) regs[rd] = add(reg(rn), num(rm));
  else if ((op & 0xfe00) === 0x1800) regs[rd] = add(reg(rn), reg(rm));
  else if ((op & 0xf800) === 0x3000) regs[(op >> 8) & 7] = add(reg((op >> 8) & 7), num(op & 0xff));
  else if ((op & 0xf800) === 0x2000) regs[(op >> 8) & 7] = num(op & 0xff);
  else if ((op & 0xe000) === 0x0000 && (op & 0x1800) !== 0x1800) regs[rd] = shift(reg(rn), (op >> 11) & 3, imm5);
  else if ((op & 0xffc0) === 0x4000) regs[rd] = and(reg(rd), reg(rn));
  else if ((op & 0xff00) === 0x4400) {
    const [d, m] = hiRegs(op);
    if (d > 7 || m > 7) return false;
    regs[d] = add(reg(d), reg(m));
  } else if ((op & 0xff00) === 0x4600) {
    const [d, m] = hiRegs(op);
    regs[d] = m === 15 ? UNKNOWN : reg(m);
  } else if ((op & 0xfe00) === 0xb400 || ((op & 0xfe00) === 0xbc00 && !(op & 0x100))) {
    // push, or pop without pc: registers saved and restored, nothing to track.
  } else return false;
  return true;
}

/** `pop {..., pc}`, `bx` or `mov pc, rm`: the function returns. */
const isReturn = (op: number) => (op & 0xff00) === 0xbd00 || (op & 0xff87) === 0x4700 || ((op & 0xff00) === 0x4600 && hiRegs(op)[0] === 15);

/** Whether a conditional branch (`b<cond>`) on two known numbers is taken; undefined for a condition not handled. */
function taken(cond: number, a: number, b: number): boolean | undefined {
  return [a === b, a !== b, , , , , , , , , a >= b, a < b, a > b, a <= b][cond];
}

/** Every path of a function, each with the constraints of its comparisons, sharing one instruction budget. */
class PathWalker {
  /** The constraints of each path that returns 1. */
  readonly found: Constraint[][] = [];
  private budget = 600;

  constructor(private readonly rom: GbaRom) {}

  /** Follows the path from `start`: false when it leaves what is understood. */
  run(start: number, regs: Val[], constraints: Constraint[]): boolean {
    const rom = this.rom;
    let cons = constraints;
    let cmp: Cmp | null = null;
    for (let pc = start; ; ) {
      if (--this.budget < 0 || pc < 0 || pc >= rom.size - 2) return false;
      const op = rom.u16(pc);
      const next = pc + 2;
      if ((op & 0xf800) === 0x2800) cmp = { a: regs[(op >> 8) & 7] ?? UNKNOWN, b: num(op & 0xff) };
      else if ((op & 0xffc0) === 0x4280) cmp = { a: regs[op & 7] ?? UNKNOWN, b: regs[(op >> 3) & 7] ?? UNKNOWN };
      else if (isReturn(op)) return this.ret(regs, cons);
      else if ((op & 0xf000) === 0xd000 && (op & 0x0f00) < 0x0e00) {
        const cond = (op >> 8) & 15;
        const target = next + 2 + (((op & 0xff) << 24) >> 23);
        if (!cmp) return false;
        if (cmp.a.k === 'num' && cmp.b.k === 'num') {
          const t = taken(cond, cmp.a.v | 0, cmp.b.v | 0);
          if (t === undefined) return false;
          pc = t ? target : next;
          continue;
        }
        // A test of a tracked value: both ways are paths, each with its constraint.
        if ((cond !== 0 && cond !== 1) || cmp.b.k !== 'num') return false;
        const c = { v: cmp.a, k: cmp.b.v };
        if (!this.run(target, [...regs], [...cons, { ...c, eq: cond === 0 }])) return false;
        cons = [...cons, { ...c, eq: cond !== 0 }];
        cmp = null;
      } else if ((op & 0xf800) === 0xe000) {
        pc = next + 2 + (((op & 0x7ff) << 21) >> 20);
        continue;
      } else if (!execute(rom, pc, op, regs)) return false;
      pc = next;
    }
  }

  /** A return: the path counts when r0 is a known 1, and is understood when r0 is known. */
  private ret(regs: Val[], cons: Constraint[]): boolean {
    const r0 = regs[0] ?? UNKNOWN;
    if (r0.k !== 'num') return false;
    if (r0.v === 1) this.found.push(cons);
    return true;
  }
}

/** Walks every path of the function at `fn` (Thumb address); returns the constraints of each path returning 1. */
function walk(rom: GbaRom, fn: number): Constraint[][] | null {
  const walker = new PathWalker(rom);
  const regs: Val[] = Array.from({ length: 16 }, () => UNKNOWN);
  return walker.run(rom.off(fn & ~1), regs, []) ? walker.found : null;
}


/** Tile conditions that make the function at `fn` return 1, when it has one such path. */
export function tileConditions(rom: GbaRom, fn: number): TileCondition[] | null {
  if (!rom.isPtr(fn) || !(fn & 1)) return null;
  const paths = walk(rom, fn);
  if (!paths || paths.length !== 1) return null;
  const out: TileCondition[] = [];
  const present = new Set<string>();
  for (const c of paths[0]!) {
    const v = c.v;
    if (v.k !== 'byte') return null;
    if (v.grid === 'terrain' && c.eq && (v.f === 'owner' || (v.f === 'mask' && (c.k & 0x1f) === 0))) {
      out.push({ type: 'owner', x: v.x, y: v.y, slot: v.f === 'owner' ? c.k : c.k >> 5 });
    } else if (v.grid === 'unit' && v.f === 'raw' && !c.eq && c.k === 0) present.add(`${v.x},${v.y}`);
    else if (v.grid === 'unit' && v.f === 'slot' && c.eq) out.push({ type: 'unit', x: v.x, y: v.y, slot: c.k + 1 });
    else return null;
  }
  if (out.some((c) => c.type === 'unit' && !present.has(`${c.x},${c.y}`))) return null;
  return out.length ? out : null;
}

/**
 * `push {lr}; [movs r0,#N;] bl f; lsls r0,#24; cmp r0,#0; beq; movs r0,#0; b; movs r0,#1; pop; bx`:
 * returns `!f(N)`. Gives N (null without the `movs`) and f, or undefined for another shape.
 */
export function negatedCall(rom: GbaRom, fn: number): { arg: number | null; target: number } | undefined {
  if (!rom.isPtr(fn) || !(fn & 1)) return undefined;
  let o = rom.off(fn & ~1);
  if (rom.u16(o) !== 0xb500) return undefined;
  o += 2;
  let arg: number | null = null;
  if ((rom.u16(o) & 0xff00) === 0x2000) {
    arg = rom.u16(o) & 0xff;
    o += 2;
  }
  const callee = blTarget(rom, o);
  if (callee === null) return undefined;
  const target = rom.base + callee;
  const tail = [0x0600, 0x2800, -1, 0x2000, -1, 0x2001, 0xbc02, 0x4708];
  for (let i = 0; i < tail.length; i++) {
    const h = rom.u16(o + 4 + i * 2);
    if (tail[i] === -1 ? (h & 0xff00) !== (i === 2 ? 0xd000 : 0xe000) : h !== tail[i]) return undefined;
  }
  return { arg, target };
}
