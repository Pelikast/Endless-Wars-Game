import { describe, expect, it } from 'vitest';
import { GbaRom } from '../src/bytes.js';
import { findTextTable, gbaText, textAt } from '../src/gbatext.js';

const latin1 = (...parts: (string | number)[]) => parts.map((p) => (typeof p === 'number' ? String.fromCharCode(p) : p)).join('');

describe('gbaText', () => {
  it('keeps the line breaks and pages and leaves the colour codes out, as in the US builds', () => {
    expect(gbaText(latin1('One', 0x0d, 'two', 0x0f, 0x83, 'red', 0x80, ' end', 0x0e, 0x0d, 0x0f))).toBe('One\ntwo\fred end');
  });

  it('writes a rank where the cartridge prints the name the player typed, in the language read', () => {
    expect(gbaText(latin1(0x15, '! Andy!'))).toBe('Commander! Andy!');
    expect(gbaText(latin1(0x15, '! Andy!'), 'fr')).toBe('Commandant! Andy!');
    expect(gbaText(latin1(0x15), 'de')).toBe('Kommandant');
  });

  it('decodes the Latin-1 letters of the European builds, and the Windows-1252 ones their font draws', () => {
    expect(gbaText(latin1(0xa1, 'H', 0xe9, ' ', 0xfc, 0xdf, 0xf1, 0xbf, 0xab, 0xbb))).toBe('¡Hé üßñ¿«»');
    expect(gbaText(latin1('c', 0x9c, 'ur ', 0x8c, 'il', 0x85))).toBe('cœur Œil…');
  });

  it('leaves the menu icons out (0x09 or 0x0A and their number) without eating a letter', () => {
    expect(gbaText(latin1(0x09, 0x85, 'A', 0x0a, 0x9c, 'B', 0x09, 'C'))).toBe('ABC');
  });
});

/** A ROM holding `ids` strings in `languages` interleaved languages ("id.lang") at 0x100, then the strings. */
function stringRom(ids: number, languages: number): GbaRom {
  const bytes = new Uint8Array(0x40000);
  const rom = new GbaRom(bytes);
  const view = new DataView(bytes.buffer);
  let text = 0x100 + ids * languages * 4 + 4;
  for (let i = 0; i < ids * languages; i++) {
    view.setUint32(0x100 + i * 4, rom.base + text, true);
    for (const c of `${Math.floor(i / languages)}.${i % languages}`) bytes[text++] = c.charCodeAt(0);
    text++;
  }
  return rom;
}

describe('findTextTable', () => {
  it('finds the table of interleaved languages and reads a text in each', () => {
    const rom = stringRom(250, 5);
    const table = findTextTable(rom, 5);
    expect(table).toEqual({ start: 0x100, ids: 250, languages: 5 });
    expect(textAt(rom, table!, 7, 0, 64)).toBe('7.0');
    expect(textAt(rom, table!, 249, 4, 64)).toBe('249.4');
    expect(textAt(rom, table!, 250, 0, 64)).toBeNull();
  });

  it('refuses a table whose length is not a whole number of ids, or too short a run', () => {
    expect(findTextTable(stringRom(250, 5), 3)).toBeNull();
    expect(findTextTable(stringRom(100, 5), 5)).toBeNull();
  });
});
