/**
 * Little-endian reader over a memory image: a GBA cartridge (addresses start
 * at 0x08000000) or, with another base, a Nintendo DS module loaded at its RAM address.
 */
export class GbaRom {
  static readonly BASE = 0x08000000;
  readonly bytes: Uint8Array;
  readonly base: number;
  private readonly view: DataView;

  constructor(bytes: Uint8Array, base = GbaRom.BASE) {
    this.bytes = bytes;
    this.base = base;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get size(): number {
    return this.bytes.length;
  }

  /** Unsigned reads at a file offset; 0 when any byte lies outside the image (negative offsets too). */
  u8(off: number): number {
    return this.bytes[off] ?? 0;
  }

  u16(off: number): number {
    return off >= 0 && off + 2 <= this.size ? this.view.getUint16(off, true) : 0;
  }

  u32(off: number): number {
    return off >= 0 && off + 4 <= this.size ? this.view.getUint32(off, true) : 0;
  }

  /** Signed 16-bit read at a file offset; 0 outside the image. */
  s16(off: number): number {
    return (this.u16(off) << 16) >> 16;
  }

  /** True when `addr` is an address inside this image. */
  isPtr(addr: number): boolean {
    return addr >= this.base && addr < this.base + this.size;
  }

  /** File offset of an address (no check). */
  off(addr: number): number {
    return addr - this.base;
  }

  /** Reads the pointer stored at `off`, as a file offset; null if it is not a ROM pointer. */
  ptrAt(off: number): number | null {
    const p = this.u32(off);
    return this.isPtr(p) ? this.off(p) : null;
  }

  /** Zero-terminated Latin-1 string at a file offset (at most `max` bytes). */
  cString(off: number, max = 64): string {
    let s = '';
    for (let i = off; i < off + max && i < this.size; i++) {
      const c = this.bytes[i]!;
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  /** First file offset of `pattern` at or after `from`, or -1. */
  find(pattern: ArrayLike<number>, from = 0): number {
    const b = this.bytes;
    const first = pattern[0]!;
    outer: for (let i = b.indexOf(first, from); i !== -1 && i + pattern.length <= b.length; i = b.indexOf(first, i + 1)) {
      for (let j = 1; j < pattern.length; j++) if (b[i + j] !== pattern[j]) continue outer;
      return i;
    }
    return -1;
  }

  /** Every offset where `pattern` starts, in order (overlapping matches included). */
  *findAll(pattern: ArrayLike<number>): Generator<number> {
    for (let at = this.find(pattern); at !== -1; at = this.find(pattern, at + 1)) yield at;
  }
}

/** True when the bytes at `at` match `pattern`, where null matches any byte. */
export function matchesAt(rom: GbaRom, at: number, pattern: readonly (number | null)[]): boolean {
  return pattern.every((b, i) => b === null || rom.u8(at + i) === b);
}

/** Size announced by a GBA BIOS LZ77 header (type 0x10), or 0 if `off` holds none. */
export function lz77Size(rom: GbaRom, off: number): number {
  return rom.u8(off) === 0x10 ? rom.u32(off) >>> 8 : 0;
}

/** GBA BIOS LZ77 (type 0x10) decompression. Returns null on malformed data. */
export function lz77(rom: GbaRom, off: number, maxSize = 0x10000): Uint8Array | null {
  const size = lz77Size(rom, off);
  if (size === 0 || size > maxSize) return null;
  return lz77Stream(rom.bytes, off + 4, size)?.data ?? null;
}

/**
 * Decodes `size` bytes of an LZ77 (type 0x10) stream whose flag bytes start at `p` (just after
 * the 4-byte header). Returns the data and the offset just past the stream, or null when the
 * stream runs past the end of `src` or refers back before its first byte.
 */
export function lz77Stream(src: Uint8Array, p: number, size: number): { data: Uint8Array; end: number } | null {
  const out = new Uint8Array(size);
  let o = 0;
  while (o < size) {
    if (p >= src.length) return null;
    let flags = src[p++]!;
    for (let i = 0; i < 8 && o < size; i++, flags <<= 1) {
      if (flags & 0x80) {
        if (p + 1 >= src.length) return null;
        const b1 = src[p++]!;
        const b2 = src[p++]!;
        const n = (b1 >> 4) + 3;
        const disp = (((b1 & 15) << 8) | b2) + 1;
        if (disp > o) return null;
        for (let k = 0; k < n && o < size; k++, o++) out[o] = out[o - disp]!;
      } else {
        if (p >= src.length) return null;
        out[o++] = src[p++]!;
      }
    }
  }
  return { data: out, end: p };
}

/** Size the LZ77 header (type 0x10) at `at` of a file announces, or 0 when `at` holds none. */
export const lz77HeaderSize = (data: Uint8Array, at: number): number => (data[at] === 0x10 ? u32(data, at) >>> 8 : 0);

/** The LZ77 stream (`lz77Stream`) whose header is at `at` of a file, or null when `at` holds none or the stream is broken. */
export function lz77StreamAt(data: Uint8Array, at: number): { data: Uint8Array; end: number } | null {
  return data[at] === 0x10 ? lz77Stream(data, at + 4, lz77HeaderSize(data, at)) : null;
}

/** The two bytes of a little-endian u16 (to build search patterns). */
export const u16le = (v: number): [number, number] => [v & 0xff, v >> 8];

/** The four bytes of a little-endian u32 (to search for a pointer). */
export const u32le = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24];

/** `count` little-endian u16 values from `off`; values past the end of `bytes` read as 0. */
export function u16s(bytes: Uint8Array, off: number, count: number): Uint16Array {
  const out = new Uint16Array(count);
  for (let i = 0; i < count && off + i * 2 + 1 < bytes.length; i++) out[i] = bytes[off + i * 2]! | (bytes[off + i * 2 + 1]! << 8);
  return out;
}

/**
 * The longest run of consecutive table entries (`stride` bytes apart, 4-aligned starts) that
 * `isEntry` accepts: how the map tables are found by content. Null when there is none.
 */
export function longestRun(rom: GbaRom, stride: number, isEntry: (off: number) => boolean): { start: number; count: number } | null {
  let best: { start: number; count: number } | null = null;
  for (let off = 0; off + stride <= rom.size; off += 4) {
    if (!isEntry(off) || (off >= stride && isEntry(off - stride))) continue;
    let n = 1;
    while (isEntry(off + n * stride)) n++;
    if (!best || n > best.count) best = { start: off, count: n };
  }
  return best;
}

/**
 * Little-endian reads straight on a byte array, for formats read without a `GbaRom` (the sound
 * archives, the m4a driver): a byte past the end reads as 0, so a cut file decodes as zeros.
 */
export const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
export const u32 = (b: Uint8Array, o: number): number => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
export const s16 = (b: Uint8Array, o: number): number => (u16(b, o) << 16) >> 16;
