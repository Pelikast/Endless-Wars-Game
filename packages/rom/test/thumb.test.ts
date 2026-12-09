import { describe, expect, it } from 'vitest';
import { GbaRom } from '../src/bytes.js';
import { findThumbFunction } from '../src/thumb.js';

/** The two halfwords of a Thumb `bl` at file offset `at` to file offset `to`. */
function bl(at: number, to: number): number[] {
  const d = to - (at + 4);
  const hi = 0xf000 | ((d >> 12) & 0x7ff);
  const lo = 0xf800 | ((d >> 1) & 0x7ff);
  return [hi & 0xff, hi >> 8, lo & 0xff, lo >> 8];
}

describe('findThumbFunction', () => {
  const callee = [0x03, 0x49, 0x0a, 0x68, 0x70, 0x47];
  const wrapper = (at: number, to: number) => [0x00, 0xb5, 0x01, 0x20, ...bl(at + 4, to), 0x02, 0xbc, 0x08, 0x47];
  const sig = { bytes: wrapper(0, 0x40), calls: { 4: { bytes: callee } } };

  it('knows a function by where its calls lead, wherever the code moved', () => {
    const bytes = new Uint8Array(0x1000);
    bytes.set(callee, 0x800);
    bytes.set(wrapper(0x200, 0x800), 0x200);
    // Same code calling something else: not the function.
    bytes.set(wrapper(0x300, 0x900), 0x300);
    expect(findThumbFunction(new GbaRom(bytes), sig)).toBe(GbaRom.BASE + 0x201);
  });

  it('gives nothing when several functions match', () => {
    const bytes = new Uint8Array(0x1000);
    bytes.set(callee, 0x800);
    bytes.set(wrapper(0x200, 0x800), 0x200);
    bytes.set(wrapper(0x400, 0x800), 0x400);
    expect(findThumbFunction(new GbaRom(bytes), sig)).toBeNull();
  });
});
