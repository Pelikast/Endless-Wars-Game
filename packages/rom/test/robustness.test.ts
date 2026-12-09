import { describe, expect, it } from 'vitest';
import { GbaRom, lz77HeaderSize, lz77StreamAt } from '../src/bytes.js';
import { lz77File } from '../src/nds.js';
import { SparseMemory } from '../src/m4a.js';
import { NdsRom } from '../src/nds.js';
import { Sdat } from '../src/sound.js';
import { renderSequence } from '../src/sseq.js';
import { tileConditions } from '../src/thumb.js';
import { resParts } from '../src/ui.js';

// Hand-made inputs (no ROM needed): damaged or unusual data must not hang, throw or be misread.

const le32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24];
const le16 = (v: number) => [v & 0xff, v >> 8];

describe('GbaRom', () => {
  it('reads 0 outside the image, negative offsets included', () => {
    const rom = new GbaRom(new Uint8Array([1, 2, 3, 4]));
    expect(rom.u16(-1)).toBe(0);
    expect(rom.u32(-2)).toBe(0);
    expect(rom.u32(1)).toBe(0);
    expect(rom.u32(0)).toBe(0x04030201);
  });

  it('finds every match in order, overlapping ones included', () => {
    const rom = new GbaRom(new Uint8Array([7, 7, 7, 1, 7, 7]));
    expect([...rom.findAll([7, 7])]).toEqual([0, 1, 4]);
    expect([...rom.findAll([9])]).toEqual([]);
  });
});

describe('LZ77 headers', () => {
  const stream = [0x10, 3, 0, 0, 0x00, 1, 2, 3];
  it('reads a stream only where a type 0x10 header starts', () => {
    const file = new Uint8Array([0, 0, ...stream]);
    expect(lz77HeaderSize(file, 2)).toBe(3);
    expect(lz77HeaderSize(file, 0)).toBe(0);
    expect(lz77StreamAt(file, 0)).toBeNull();
    expect(lz77StreamAt(file, 2)).toEqual({ data: new Uint8Array([1, 2, 3]), end: file.length });
  });
  it('gives null for a missing file', () => {
    expect(lz77File(null)).toBeNull();
    expect([...(lz77File(new Uint8Array(stream)) ?? [])]).toEqual([1, 2, 3]);
  });
});

describe('resParts', () => {
  it('rejects a truncated LZ77 stream instead of padding it with zeros', () => {
    // 8 literal bytes announced, 3 present.
    expect(resParts(new Uint8Array([0x10, 8, 0, 0, 0x00, 1, 2, 3]))).toBeNull();
    // The same stream complete: one part, then the (empty) raw tail.
    const parts = resParts(new Uint8Array([0x10, 8, 0, 0, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0]));
    expect(parts?.map((p) => [...p])).toEqual([[1, 2, 3, 4, 5, 6, 7, 8], []]);
  });
});

describe('NdsRom.arm9', () => {
  /** A cartridge with only an ARM9 module: 0x40 bytes at 0x200, loaded at 0x02000000. */
  const cartridge = (end: number) => {
    const b = new Uint8Array(0x240);
    b.set(le32(0x200), 0x20);
    b.set(le32(0x02000000), 0x28);
    b.set(le32(0x40), 0x2c);
    // Module params 0x1C bytes before the magic; +0x14: end of the compressed part.
    b.set(le32(end), 0x200 + 0x04 + 0x14);
    b.set([0xde, 0xc0, 0x06, 0x21, 0x21, 0x06, 0xc0, 0xde], 0x200 + 0x20);
    return new NdsRom(b);
  };

  it('keeps the module as is when the compressed end lies outside it', () => {
    for (const end of [0x01000000, 0x02000000 + 0x41]) {
      const arm9 = cartridge(end).arm9();
      expect(arm9.size).toBe(0x40);
      expect(arm9.base).toBe(0x02000000);
    }
  });

  it('keeps the module as is when its BLZ footer announces more than the compressed part can give', () => {
    const nds = cartridge(0x02000000 + 0x40);
    const b = nds.rom.bytes;
    // Footer of the whole module: an 8-byte header, 0x10 compressed bytes, 64 MiB more once unpacked.
    b.set(le32((8 << 24) | 0x10), 0x200 + 0x38);
    b.set(le32(64 << 20), 0x200 + 0x3c);
    expect(nds.arm9().size).toBe(0x40);
  });

  it('unpacks the module once', () => {
    const nds = cartridge(0);
    expect(nds.arm9()).toBe(nds.arm9());
  });
});

describe('Sdat', () => {
  it('caps damaged entry counts to the archive', () => {
    const b = new Uint8Array(0x80);
    b.set([0x53, 0x44, 0x41, 0x54], 0); // "SDAT"
    b.set(le32(0x40), 0x10); // SYMB block
    // SYMB: the sequence and sequence archive lists both at 0x60, counting 0xFFFFFFFF entries.
    b.set(le32(0x20), 0x40 + 8);
    b.set(le32(0x20), 0x40 + 12);
    b.set(le32(0xffffffff), 0x60);
    const sdat = new Sdat(b);
    expect(sdat.names('seq')).toEqual([null, null, null, null, null, null, null]);
    expect(sdat.arcNames().size).toBe(0);
  });
});

describe('renderSequence', () => {
  it('ends a track that jumps to itself without waiting', () => {
    // An SSEQ whose only command (at 0x1C, base 0) is "jump to 0x1C".
    const data = new Uint8Array(0x20);
    data.set([0x94, 0x1c, 0x00, 0x00], 0x1c);
    const sdat = {
      seq: () => ({ data, bank: 0, volume: 127, start: 0x1c }),
      bank: () => ({ data: new Uint8Array(0x40), waveArcs: [null, null, null, null] }),
      waveArc: () => null,
    } as unknown as Sdat;
    const song = renderSequence(sdat, 0, 1, 8000);
    expect(song).not.toBeNull();
    expect(song!.left.length).toBeLessThan(100);
  });
});

describe('SparseMemory', () => {
  it('leaves the kit segments in their order', () => {
    const segments = [
      { addr: 0x08000010, data: new Uint8Array([7]) },
      { addr: 0x08000000, data: new Uint8Array([5]) },
    ];
    const mem = new SparseMemory(segments);
    expect(segments.map((s) => s.addr)).toEqual([0x08000010, 0x08000000]);
    expect(mem.byte(0x08000000)).toBe(5);
    expect(mem.byte(0x08000010)).toBe(7);
  });
});

describe('tileConditions', () => {
  /**
   * `return owner(2, 0) == 1` as AW2 builds it (row table, terrain grid, `lsrs #5`), ending
   * with `movs r0, #1; mov pc, lr`; the bytes after the `mov pc` must not be run.
   */
  it('takes `mov pc, lr` as a return', () => {
    const code = [
      0x4908, // ldr r1, =0x08000030 (a ROM word holding the map's RAM address)
      0x6809, // ldr r1, [r1]
      0x4b08, // ldr r3, =0x417a (row table)
      0x18cb, // adds r3, r1, r3
      0x881a, // ldrh r2, [r3]: row 0
      0x4b08, // ldr r3, =0x1432 (terrain grid)
      0x18d3, // adds r3, r2, r3
      0x185b, // adds r3, r3, r1
      0x7898, // ldrb r0, [r3, #2]: tile (2, 0)
      0x0940, // lsrs r0, r0, #5: its owner
      0x2801, // cmp r0, #1
      0xd103, // bne 0x20
      0x2001, // movs r0, #1
      0x46f7, // mov pc, lr
      0x2000, // movs r0, #0 (not reached)
      0x4770, // bx lr
      0x2000, // 0x20: movs r0, #0
      0x4770, // bx lr
    ].flatMap(le16);
    const bytes = new Uint8Array([...code, ...le32(0x08000030), ...le32(0x417a), ...le32(0x1432), ...le32(0x02000000)]);
    expect(tileConditions(new GbaRom(bytes), 0x08000001)).toEqual([{ type: 'owner', x: 2, y: 0, slot: 1 }]);
  });
});
