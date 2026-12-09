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

/** The function's instruction words: from `fn` up to its literal pool (the first word one of them loads). */
function code(img: GbaRom, fn: number): number[] {
  const out: number[] = [];
  if (!img.isPtr(fn) || fn & 3) return out;
  let end = fn + MAX_CODE;
  for (let at = fn; at < end && img.isPtr(at + 3); at += 4) {
    const w = img.u32(img.off(at));
    end = Math.min(end, pcLoad(w, at) ?? end);
    out.push(w);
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
  for (const w of words) hash = Math.imul(hash ^ (isBranch(w) ? (w & 0xff000000) >>> 0 : w), FNV_PRIME) >>> 0;
  return hash;
}
