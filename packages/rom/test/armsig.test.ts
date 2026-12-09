import { describe, expect, it } from 'vitest';
import { codePath, codeSignature, followCode, literalLoads } from '../src/armsig.js';
import { GbaRom } from '../src/bytes.js';

// Hand-assembled ARM: a loader that loads a table's address and calls a helper, the helper
// loading a word of its own, and the table. The same code linked twice, at other addresses.
const PUSH = 0xe92d4010;
const POP = 0xe8bd4010;
const BX_LR = 0xe12fff1e;
const ldrPc = (at: number, pool: number) => 0xe59f0000 + (pool - at - 8);
const bl = (at: number, to: number) => (0xeb000000 | (((to - at - 8) >> 2) & 0xffffff)) >>> 0;

/** An image at `base` with the loader at `loader`, the helper at `helper` and the table at `table` (offsets). */
function image(base: number, loader: number, helper: number, table: number, copies = 1): GbaRom {
  const words = new Uint32Array(0x100);
  const put = (off: number, ...ws: number[]) => ws.forEach((w, i) => (words[(off >> 2) + i] = w));
  for (let c = 0; c < copies; c++) {
    const l = loader + c * 0x20;
    put(l, PUSH, ldrPc(l + 4, l + 0x14), bl(l + 8, helper), POP, BX_LR, base + table);
  }
  put(helper, PUSH, ldrPc(helper + 4, helper + 0x10), POP, BX_LR, 0x1234);
  put(table, 0xaaaa, 0xbbbb);
  return new GbaRom(new Uint8Array(words.buffer), base);
}

describe('functions found by their code', () => {
  const us = image(0x02000000, 0x00, 0x40, 0x80);
  const eu = image(0x02100000, 0x60, 0x20, 0xc0);
  const loader = codeSignature(us, 0x02000000)!;

  it('signs a function the same wherever it is linked', () => {
    expect(codeSignature(eu, 0x02100060)).toBe(loader);
    expect(codeSignature(us, 0x02000040)).not.toBe(loader);
  });

  it('lists the words a function loads from its literal pool', () => {
    expect(literalLoads(us, 0x02000000)).toEqual([0x02000080]);
    expect(literalLoads(eu, 0x02100020)).toEqual([0x1234]);
  });

  it('follows a path of literals, calls and table entries in each build', () => {
    for (const [img, table] of [[us, 0x02000080], [eu, 0x021000c0]] as const) {
      expect(followCode(img, codePath(loader, { literal: 0 }))).toBe(table);
      expect(followCode(img, codePath(loader, { literal: 0 }, { word: 4 }))).toBe(0xbbbb);
      expect(followCode(img, codePath(loader, { call: 0 }, { literal: 0 }))).toBe(0x1234);
    }
  });

  it('leads nowhere from an unknown or ambiguous anchor, or past the steps there are, and takes the next path then', () => {
    const twice = image(0x02000000, 0x00, 0xa0, 0xc0, 2);
    expect(followCode(twice, codePath(loader, { literal: 0 }))).toBeNull();
    expect(followCode(us, codePath(loader, { literal: 1 }))).toBeNull();
    expect(followCode(us, codePath(loader, { call: 1 }))).toBeNull();
    expect(followCode(us, codePath(0x12345678, { literal: 0 }), codePath(loader, { literal: 0 }, { word: 0 }))).toBe(0xaaaa);
  });
});
