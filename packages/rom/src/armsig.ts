import type { GbaRom } from './bytes.js';

/**
 * ARM functions of Dual Strike recognised by their code rather than their address: the European
 * build relinks the main module and the overlays (other addresses, the same instructions), so a
 * function is known by its code signature, whatever its address.
 */

/** The longest function body looked at. */
const MAX_CODE = 0x400;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** `ldr rd, [pc, #n]` (always, offset added): the address of the word it loads. */
const pcLoad = (w: number, at: number): number | null => (((w & 0xffff0000) >>> 0) === 0xe59f0000 ? at + 8 + (w & 0xfff) : null);
/** `b`/`bl` (any condition): an offset out of the function changes when the code moves, the opcode does not. */
const isBranch = (w: number) => ((w & 0x0e000000) >>> 0) === 0x0a000000;
/** `bl` (any condition but 0xF, which is `blx`): the address it calls. */
const callTarget = (w: number, at: number): number | null =>
  ((w & 0x0f000000) >>> 0) === 0x0b000000 && w >>> 28 !== 0xf ? at + 8 + (((w & 0xffffff) << 8) >> 6) : null;
/** `push {…, lr}` (`stmdb sp!` with lr): how a function that calls others begins. */
const isPush = (w: number) => ((w & 0xffff4000) >>> 0) === 0xe92d4000;

/** The function's instruction words, from `fn` up to its literal pool (the first word one of them loads), with their addresses. */
function code(img: GbaRom, fn: number): [number, number][] {
  const out: [number, number][] = [];
  if (!img.isPtr(fn) || fn & 3) return out;
  let end = fn + MAX_CODE;
  for (let at = fn; at < end && img.isPtr(at + 3); at += 4) {
    const w = img.u32(img.off(at));
    end = Math.min(end, pcLoad(w, at) ?? end);
    out.push([w, at]);
  }
  return out;
}

/**
 * A function's code fingerprint: an FNV-1a hash of its instruction words up to its literal pool,
 * with the branch offsets left out. The same in every build whose compiler emitted the same code,
 * wherever the function was linked (US overlay 1 at 0x02350560 is EU overlay 6 at 0x0237A520).
 */
export function codeSignature(img: GbaRom, fn: number): number | null {
  const words = code(img, fn);
  if (!words.length) return null;
  let hash = FNV_OFFSET;
  for (const [w] of words) hash = Math.imul(hash ^ (isBranch(w) ? (w & 0xff000000) >>> 0 : w), FNV_PRIME) >>> 0;
  return hash;
}

/** The words the function at `fn` loads with `ldr rd, [pc, #n]`, in the order of the loads (a word loaded twice is there twice). */
export function literalLoads(img: GbaRom, fn: number): number[] {
  return code(img, fn).flatMap(([w, at]) => {
    const p = pcLoad(w, at);
    return p === null ? [] : [img.u32(img.off(p))];
  });
}

/** The addresses the function at `fn` calls with `bl`, in the order of the calls. */
function calls(img: GbaRom, fn: number): number[] {
  return code(img, fn).flatMap(([w, at]) => {
    const t = callTarget(w, at);
    return t === null ? [] : [t];
  });
}

const heads = new WeakMap<GbaRom, Map<number, number[]>>();

/** Every function head of `img` (the targets of its `bl`s, and its `push {…, lr}`s) by code signature, rising, found once per image. */
function headsBySignature(img: GbaRom): Map<number, number[]> {
  let by = heads.get(img);
  if (by) return by;
  const starts = new Set<number>();
  for (let o = 0; o + 4 <= img.size; o += 4) {
    const w = img.u32(o);
    const at = img.base + o;
    const t = callTarget(w, at);
    if (t !== null && img.isPtr(t)) starts.add(t);
    if (isPush(w)) starts.add(at);
  }
  by = new Map();
  for (const fn of [...starts].sort((x, y) => x - y)) {
    const signature = codeSignature(img, fn);
    if (signature !== null) by.set(signature, [...(by.get(signature) ?? []), fn]);
  }
  heads.set(img, by);
  return by;
}

/** One step from an address of the code: its `call`-th `bl`'s target, its `literal`-th pc-relative load, or the `word` at that byte offset from it. */
export type CodeStep = { call: number } | { literal: number } | { word: number };

/**
 * Where a reader finds a word through the code rather than at an address: start at the one
 * function head whose `codeSignature` is `signature`, then take the `steps` (a loader's literal
 * pool, a function it calls, a task script's entry). A path keeps working when the build links
 * the code and data elsewhere, as long as the anchor's code is the same.
 */
export interface CodePath {
  signature: number;
  steps: readonly CodeStep[];
}

/** A `CodePath` from its anchor's signature and its steps. */
export const codePath = (signature: number, ...steps: CodeStep[]): CodePath => ({ signature, steps });

/**
 * The word the first of `paths` that leads anywhere ends on: its anchor is the only function
 * of `img` with that signature, and every step stays inside `img`. Null when none does. Several
 * paths name the same word in builds whose code differs (one anchor in each).
 */
export function followCode(img: GbaRom, ...paths: readonly CodePath[]): number | null {
  for (const { signature, steps } of paths) {
    const anchors = headsBySignature(img).get(signature);
    if (anchors?.length !== 1) continue;
    let at: number | null = anchors[0]!;
    for (const step of steps) {
      if (at === null || !img.isPtr(at)) at = null;
      else if ('call' in step) at = calls(img, at)[step.call] ?? null;
      else if ('literal' in step) at = literalLoads(img, at)[step.literal] ?? null;
      else at = img.isPtr(at + step.word + 3) ? img.u32(img.off(at + step.word)) : null;
    }
    if (at !== null) return at;
  }
  return null;
}
