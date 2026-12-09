import { GbaRom, u16, u32 } from './bytes.js';
import { renderM4a } from './m4arender.js';

/**
 * The music driver of the GBA games (AW1, AW2): Nintendo's MusicPlayer2000 ("m4a", "Sappy"), found
 * in the ROM by its code, its song table and settings, and the bytes a set of songs reads, kept so
 * they render without the ROM (`m4asequencer.ts` runs the songs, `m4arender.ts` mixes them).
 * Formats and behaviour: sturmds `docs/m4a.md` (CC0) and pret's decompilation of the driver.
 * Runs on the player's ROM, on their device.
 */

/** First 30 bytes of `m4aSongNumStart`; the word 40 bytes after holds `gSongTable`. */
const SELECT_SONG = [0x00, 0xb5, 0x00, 0x04, 0x07, 0x4a, 0x08, 0x49, 0x40, 0x0b, 0x40, 0x18, 0x83, 0x88, 0x59, 0x00, 0xc9, 0x18, 0x89, 0x00, 0x89, 0x18, 0x0a, 0x68, 0x01, 0x68, 0x10, 0x1c, 0x00, 0xf0];
/** DirectSound mixing rates (Hz) by `m4aSoundMode`'s rate field (bits 16-19). */
const MIX_RATES = [0, 5734, 7884, 10512, 13379, 15768, 18157, 21024, 26758, 31536, 36314, 40137, 42048];

/** Bytes of the ROM the driver reads, by GBA bus address (a whole ROM, or the parts a song uses). */
export interface M4aMemory {
  valid(addr: number): boolean;
  /** A byte, or 0xb1 (FINE) outside the known bytes. */
  byte(addr: number): number;
  u32(addr: number): number;
  /** `n` bytes from addr as signed samples, or null. */
  s8(addr: number, n: number): Int8Array | null;
}

/** The driver's settings, from `m4aSoundMode`'s argument. */
export interface M4aDriver {
  mixRate: number;
  channels: number;
  masterVolume: number;
  reverb: number;
}

export interface M4aSong {
  index: number;
  /** Address of each track's commands (GBA bus addresses). */
  tracks: number[];
  voicegroup: number;
  priority: number;
  /** Reverb the song sets (0-127), or null to keep the driver's. */
  reverb: number | null;
}

/** The driver's song table and settings in a whole ROM, found by its code. */
export class M4a implements M4aMemory, M4aDriver {
  readonly table: number;
  readonly count: number;
  /** DirectSound mixing rate (Hz), channels, master volume (1-15) and reverb. */
  readonly mixRate: number;
  readonly channels: number;
  readonly masterVolume: number;
  readonly reverb: number;

  constructor(readonly rom: Uint8Array) {
    const at = findSelectSong(rom);
    if (at < 0) throw new Error('No MusicPlayer2000 driver');
    this.table = u32(rom, at + 40);
    let n = 0;
    while (this.valid(this.table + 8 * n + 8) && this.valid(u32(rom, this.off(this.table + 8 * n)))) n++;
    this.count = n;
    // m4aSoundInit's m4aSoundMode argument, a constant just before the function.
    let mode = 0;
    for (let o = at - 4; o > Math.max(0, at - 0x100); o -= 4) {
      const w = u32(rom, o);
      if (isSoundMode(w)) {
        mode = w;
        break;
      }
    }
    this.mixRate = mode ? MIX_RATES[mode >> 16 & 15]! : 13379;
    this.channels = mode ? mode >> 8 & 15 : 8;
    this.masterVolume = mode ? mode >> 12 & 15 : 15;
    this.reverb = mode & 0x80 ? mode & 0x7f : 0;
  }

  valid(addr: number): boolean {
    return addr >= GbaRom.BASE && addr < GbaRom.BASE + this.rom.length;
  }

  off(addr: number): number {
    return addr - GbaRom.BASE;
  }

  byte(addr: number): number {
    return this.rom[addr - GbaRom.BASE] ?? 0xb1;
  }

  u32(addr: number): number {
    return this.valid(addr + 3) ? u32(this.rom, addr - GbaRom.BASE) : 0;
  }

  s8(addr: number, n: number): Int8Array | null {
    const o = addr - GbaRom.BASE;
    return o >= 0 && o + n <= this.rom.length ? new Int8Array(this.rom.buffer, this.rom.byteOffset + o, n) : null;
  }

  /** The music player song `index` plays on (`gSongTable`'s `ms`): AW1 and AW2 play every tune on one, effects on others. */
  player(index: number): number {
    return u16(this.rom, this.off(this.table + 8 * index + 4));
  }

  song(index: number): M4aSong | null {
    if (index < 0 || index >= this.count) return null;
    const h = this.off(u32(this.rom, this.off(this.table + 8 * index)));
    const r = this.rom;
    const count = r[h]!;
    const tracks: number[] = [];
    for (let i = 0; i < count; i++) tracks.push(u32(r, h + 8 + 4 * i));
    if (!tracks.length || !tracks.every((t) => this.valid(t))) return null;
    const reverb = r[h + 3]!;
    return { index, tracks, voicegroup: u32(r, h + 4), priority: r[h + 2]!, reverb: reverb & 0x80 ? reverb & 0x7f : null };
  }
}

/** The first halfword-aligned copy of `m4aSongNumStart` (Thumb code), or -1. */
function findSelectSong(rom: Uint8Array): number {
  const image = new GbaRom(rom);
  let at = image.find(SELECT_SONG);
  while (at !== -1 && at % 2) at = image.find(SELECT_SONG, at + 1);
  return at;
}

/**
 * An `m4aSoundMode` argument as AW1 and AW2 pass it: top byte and reverb byte 0, 8-11 DAC bits
 * (bits 20-23), a mixing rate index (16-19) and a channel count (8-11) of 1-12, a master volume (12-15).
 */
function isSoundMode(w: number): boolean {
  const field = (shift: number) => (w >> shift) & 15;
  return w >>> 24 === 0 && (w & 0xff) === 0 && field(20) >= 8 && field(20) <= 11 && field(16) >= 1 && field(16) <= 12 && field(12) !== 0 && field(8) >= 1 && field(8) <= 12;
}

/** A run of ROM bytes kept for the music, at its bus address. */
export interface M4aSegment {
  addr: number;
  data: Uint8Array;
}

/** The parts of a ROM some songs read (`extractM4a`), as memory for `renderM4a`. */
export class SparseMemory implements M4aMemory {
  private readonly segments: M4aSegment[];
  private readonly starts: number[];

  /** `segments` (a kit's, kept on the device) are left as they are: a sorted copy is searched. */
  constructor(segments: M4aSegment[]) {
    this.segments = [...segments].sort((a, b) => a.addr - b.addr);
    this.starts = this.segments.map((s) => s.addr);
  }

  private at(addr: number, n = 1): { s: M4aSegment; o: number } | null {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.starts[mid]! <= addr) lo = mid + 1;
      else hi = mid - 1;
    }
    const s = this.segments[hi];
    if (!s || addr + n > s.addr + s.data.length) return null;
    return { s, o: addr - s.addr };
  }

  valid(addr: number): boolean {
    return addr >= GbaRom.BASE && addr < 0x0a000000;
  }

  byte(addr: number): number {
    const p = this.at(addr);
    return p ? p.s.data[p.o]! : 0xb1;
  }

  u32(addr: number): number {
    const p = this.at(addr, 4);
    return p ? u32(p.s.data, p.o) : 0;
  }

  s8(addr: number, n: number): Int8Array | null {
    const p = this.at(addr, n);
    return p ? new Int8Array(p.s.data.buffer, p.s.data.byteOffset + p.o, n) : null;
  }
}

/**
 * The bytes songs `ids` read (tracks, voices, key maps, samples), found by
 * playing each song once: enough to render them later without the ROM.
 */
export function extractM4a(m4a: M4a, ids: number[]): { songs: Record<number, M4aSong>; segments: M4aSegment[] } {
  const used = new Uint8Array(m4a.rom.length);
  const mark = (addr: number, n: number) => {
    const o = addr - GbaRom.BASE;
    if (o >= 0) used.fill(1, o, Math.min(used.length, o + n));
  };
  const tracking: M4aMemory = {
    valid: (a) => m4a.valid(a),
    byte: (a) => (mark(a, 1), m4a.byte(a)),
    u32: (a) => (mark(a, 4), m4a.u32(a)),
    s8: (a, n) => (mark(a, n), m4a.s8(a, n)),
  };
  const songs: Record<number, M4aSong> = {};
  for (const id of ids) {
    const song = m4a.song(id);
    if (!song) continue;
    songs[id] = song;
    renderM4a(tracking, m4a, song, 600, 2000);
  }
  // Runs of used bytes, joined across short gaps.
  const segments: M4aSegment[] = [];
  for (let o = 0; o < used.length; o++) {
    if (!used[o]) continue;
    let end = o;
    for (let k = o; k < used.length && k - end <= 64; k++) if (used[k]) end = k;
    segments.push({ addr: GbaRom.BASE + o, data: m4a.rom.slice(o, end + 1) });
    o = end;
  }
  return { songs, segments };
}
