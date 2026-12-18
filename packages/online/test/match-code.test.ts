import { describe, expect, it } from 'vitest';
import { drawCode, formatCode, inviteKey } from '../src/index.js';

/** Invitation codes (docs/MATCHES.md § 5): drawn, typed, shown. */

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

describe('invitation codes', () => {
  it('draws 8 symbols of the alphabet, one per five bits of a byte, whatever the byte\'s high bits', () => {
    expect(drawCode(() => Uint8Array.from([0, 1, 2, 31, 32, 33, 255, 224]))).toBe('234Z23Z2');
  });

  it('draws from the system\'s random bytes, all of the alphabet and nothing else', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 400; n++) {
      const code = drawCode();
      expect(code).toMatch(/^[23456789A-HJ-NP-Z]{8}$/);
      for (const c of code) seen.add(c);
    }
    expect([...seen].sort().join('')).toBe(ALPHABET);
  });

  it('reads what a player types: any case, a dash or spaces, and gives the bare code', () => {
    for (const typed of ['ABCD-EFGH', 'abcd-efgh', 'abcdefgh', ' ab cd - ef gh ', 'AbCd EfGh\n']) expect(inviteKey(typed)).toBe('ABCDEFGH');
    expect(inviteKey('2345-6789')).toBe('23456789');
  });

  it('refuses what is not a code: a wrong length, a symbol outside the alphabet (0 O 1 I), nothing', () => {
    for (const typed of ['', 'ABCD', 'ABCDEFGHJ', 'ABCD-EFG0', 'ABCD-EFGO', 'ABCD-EFG1', 'ABCD-EFGI', 'ABCD-EFG!']) expect(inviteKey(typed)).toBeNull();
  });

  it('keeps the token of an old invitation link as it is: case matters, nothing is removed', () => {
    const token = 'Ab-_Ab-_Ab-_Ab-_Ab-_Ab';
    expect(inviteKey(token)).toBe(token);
    expect(inviteKey(` ${token} `)).toBe(token);
    expect(inviteKey('A'.repeat(21))).toBeNull();
  });

  it('shows a code as ABCD-EFGH, and anything else as it is', () => {
    expect(formatCode('ABCDEFGH')).toBe('ABCD-EFGH');
    expect(formatCode(inviteKey('abcd efgh')!)).toBe('ABCD-EFGH');
    expect(formatCode('Ab-_Ab-_Ab-_Ab-_Ab-_Ab')).toBe('Ab-_Ab-_Ab-_Ab-_Ab-_Ab');
  });
});
