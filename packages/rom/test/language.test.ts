import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chooseLanguage, isRomLanguage, readRom, ROM_LANGUAGES } from '../src/index.js';

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

describe('chooseLanguage', () => {
  it('takes the requested language when the ROM holds it', () => {
    expect(chooseLanguage(['en', 'fr', 'de'], 'de')).toBe('de');
    expect(chooseLanguage(['fr'], 'fr')).toBe('fr');
  });

  it('falls back to English when the ROM lacks the requested language, or none was asked for', () => {
    expect(chooseLanguage(['en', 'fr'], 'it')).toBe('en');
    expect(chooseLanguage(['fr', 'en'], undefined)).toBe('en');
    expect(chooseLanguage(['en'], 'fr')).toBe('en');
  });

  it("falls back to the ROM's first language when it has no English either", () => {
    expect(chooseLanguage(['de', 'fr'], 'es')).toBe('de');
    expect(chooseLanguage(['it'], undefined)).toBe('it');
  });

  it('never fails on an empty list', () => {
    expect(chooseLanguage([], 'fr')).toBe('en');
  });
});

describe('isRomLanguage', () => {
  it('accepts the languages the games come in and nothing else (stored data is untrusted)', () => {
    for (const l of ROM_LANGUAGES) expect(isRomLanguage(l)).toBe(true);
    for (const v of ['pt', 'auto', 'EN', '', null, 5, 'toString']) expect(isRomLanguage(v)).toBe(false);
  });
});

describe('readRom languages', () => {
  const file = romPath('AdvanceWars2.gba');
  it.skipIf(!existsSync(file))('reports English only for a North American ROM, whatever is asked', () => {
    const bytes = new Uint8Array(readFileSync(file));
    const plain = readRom(bytes);
    expect(plain.languages).toEqual(['en']);
    expect(plain.language).toBe('en');
    const asked = readRom(bytes, () => {}, { language: 'fr' });
    expect(asked.languages).toEqual(['en']);
    expect(asked.language).toBe('en');
    // What is read does not depend on the request.
    expect(asked.missions.map((m) => m.name)).toEqual(plain.missions.map((m) => m.name));
  });
});
