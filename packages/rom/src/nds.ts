import { GbaRom, lz77 } from './bytes.js';

/**
 * Minimal Nintendo DS cartridge reader: files by path (FNT/FAT) and ARM9
 * overlays. Everything is found through the header, so a hack that moves or
 * resizes files and overlays still reads. Same logic as tools/extract/nds.py.
 */
export class NdsRom {
  readonly rom: GbaRom;
  private readonly files = new Map<string, number>();
  /** The unpacked ARM9 module, read once (every reader looks things up in it). */
  private arm9Image: GbaRom | null = null;

  constructor(bytes: Uint8Array) {
    this.rom = new GbaRom(bytes, 0);
    this.walk(0xf000, '');
  }

  /** Header title (12 bytes) and game code. */
  get title(): string {
    return this.rom.cString(0, 12);
  }

  get code(): string {
    return this.rom.cString(0x0c, 4);
  }

  private fat(id: number): Uint8Array | null {
    const r = this.rom;
    const fatOff = r.u32(0x48);
    if (id * 8 >= r.u32(0x4c)) return null;
    const start = r.u32(fatOff + id * 8);
    const end = r.u32(fatOff + id * 8 + 4);
    return end >= start && end <= r.size ? r.bytes.subarray(start, end) : null;
  }

  /** Walks the file name table from directory `dir` (0xF000 = root). */
  private walk(dir: number, path: string, depth = 0): void {
    const r = this.rom;
    const fnt = r.u32(0x40);
    const entry = fnt + (dir & 0xfff) * 8;
    if (depth > 16 || entry + 8 > r.size) return;
    let p = fnt + r.u32(entry);
    let id = r.u16(entry + 4);
    for (let guard = 0; guard < 0x10000 && p < r.size; guard++) {
      const b = r.u8(p++);
      if (b === 0) break;
      const name = r.cString(p, b & 0x7f).slice(0, b & 0x7f);
      p += b & 0x7f;
      if (b & 0x80) {
        this.walk(r.u16(p), `${path}${name}/`, depth + 1);
        p += 2;
      } else this.files.set(path + name, id++);
    }
  }

  /** Raw bytes of a file of the cartridge's file system, e.g. "bmap/003". */
  file(path: string): Uint8Array | null {
    const id = this.files.get(path);
    return id === undefined ? null : this.fat(id);
  }

  /** Every file path of the file system, in name table order (`scripts/rom-probe.ts` lists them to compare builds). */
  paths(): string[] {
    return [...this.files.keys()];
  }

  /**
   * The static ARM9 module at its RAM address (header +0x20 offset, +0x28 RAM address, +0x2C
   * size). Its compressed part (BLZ, ended at the address the module params give at +0x14, the
   * params being 0x1C bytes before the 0x2106C0DE DEC00621 magic) is unpacked; the rest is kept
   * as is. Read once; callers must not write to it.
   */
  arm9(): GbaRom {
    this.arm9Image ??= this.readArm9();
    return this.arm9Image;
  }

  private readArm9(): GbaRom {
    const r = this.rom;
    const off = r.u32(0x20);
    const ram = r.u32(0x28);
    const data = r.bytes.subarray(off, off + r.u32(0x2c));
    const m = new GbaRom(data, 0);
    for (let i = 0x1c; i + 8 <= data.length; i += 4) {
      if (m.u32(i) !== 0x2106c0de || m.u32(i + 4) !== 0xdec00621) continue;
      const end = m.u32(i - 0x1c + 0x14);
      // No compressed part, or an end outside the module (a damaged header): keep it as is.
      if (end <= ram || end - ram > data.length) break;
      const cut = end - ram;
      const head = blz(data.subarray(0, cut));
      const out = new Uint8Array(head.length + data.length - cut);
      out.set(head);
      out.set(data.subarray(cut), head.length);
      return new GbaRom(out, ram);
    }
    return new GbaRom(data.slice(), ram);
  }

  /** ARM9 overlay `id`, decompressed, as an image at its RAM address. */
  overlay(id: number): GbaRom | null {
    const r = this.rom;
    const table = r.u32(0x50);
    const count = r.u32(0x54) / 32;
    for (let i = 0; i < count; i++) {
      const e = table + i * 32;
      if (r.u32(e) !== id) continue;
      const raw = this.fat(r.u32(e + 0x18));
      if (!raw) return null;
      const data = r.u32(e + 0x1c) & 0x01000000 ? blz(raw) : raw.slice();
      return new GbaRom(data, r.u32(e + 4));
    }
    return null;
  }
}

/** Decompresses an LZ77 (type 0x10) file of the file system; null when it is missing (`file` gave null) or broken. */
export function lz77File(data: Uint8Array | null, maxSize = 0x100000): Uint8Array | null {
  return data && lz77(new GbaRom(data, 0), 0, maxSize);
}

/** Backward LZ ("BLZ"), the compression of ARM9 modules and overlays (footer at the end). */
function blz(data: Uint8Array): Uint8Array {
  if (data.length < 8) return data.slice();
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const endInfo = v.getUint32(data.length - 8, true);
  const extra = v.getUint32(data.length - 4, true);
  const headerLen = endInfo >>> 24;
  const compLen = endInfo & 0xffffff;
  // Each flag byte and its 8 pairs (17 bytes) give at most 8 * 18 bytes: a footer announcing more
  // than 9 times the compressed part is damaged, and would make a module of gigabytes.
  if (headerLen < 8 || compLen > data.length || extra > compLen * 9) return data.slice();
  const out = new Uint8Array(data.length + extra);
  out.set(data);
  let src = data.length - headerLen;
  let dst = out.length;
  const limit = data.length - compLen;
  while (src > limit) {
    let flags = data[--src]!;
    for (let k = 0; k < 8 && src > limit; k++, flags <<= 1) {
      if (flags & 0x80) {
        src -= 2;
        const pair = data[src]! | (data[src + 1]! << 8);
        const len = (pair >> 12) + 3;
        const disp = (pair & 0xfff) + 3;
        for (let n = 0; n < len && dst > 0; n++) {
          dst--;
          out[dst] = out[dst + disp]!;
        }
      } else out[--dst] = data[--src]!;
    }
  }
  return out;
}
