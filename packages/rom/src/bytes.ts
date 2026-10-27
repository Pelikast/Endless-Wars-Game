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

  u8(off: number): number {
    return this.bytes[off] ?? 0;
  }

  u16(off: number): number {
    return off + 2 <= this.size ? this.view.getUint16(off, true) : 0;
  }

  u32(off: number): number {
    return off + 4 <= this.size ? this.view.getUint32(off, true) : 0;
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
}

/** Size announced by a GBA BIOS LZ77 header (type 0x10), or 0 if `off` holds none. */
export function lz77Size(rom: GbaRom, off: number): number {
  return rom.u8(off) === 0x10 ? rom.u32(off) >>> 8 : 0;
}

/** GBA BIOS LZ77 (type 0x10) decompression. Returns null on malformed data. */
export function lz77(rom: GbaRom, off: number, maxSize = 0x10000): Uint8Array | null {
  const size = lz77Size(rom, off);
  if (size === 0 || size > maxSize) return null;
  const out = new Uint8Array(size);
  const src = rom.bytes;
  let o = 0;
  let p = off + 4;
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
  return out;
}
