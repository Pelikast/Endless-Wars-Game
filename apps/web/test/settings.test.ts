import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGame, loadSettings } from '../src/settings.js';
import { applySettingsClick } from '../src/ui/settings-ui.js';
import { publishedId, rememberPublished } from '../src/online/client.js';

/** A localStorage holding `items` (node has none). */
function storage(items: Record<string, string>) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items[k] ?? null,
    setItem: (k: string, v: string) => void (items[k] = v),
    removeItem: (k: string) => void delete items[k],
  });
  return items;
}

afterEach(() => vi.unstubAllGlobals());

describe('stored data', () => {
  it('reads settings with defaults for anything missing, damaged or inherited', () => {
    storage({});
    const defaults = loadSettings();
    expect(defaults).toMatchObject({ fps: 60, music: 50, aiSpeed: 'aiSlow', battle: true, capture: true, mainRom: null });
    storage({ 'awm.settings': JSON.stringify({ fps: 30, aiSpeed: 'aiFast', lang: 'fr', battle: false, capture: false, mainRom: 'aw2' }) });
    expect(loadSettings()).toMatchObject({ fps: 30, aiSpeed: 'aiFast', lang: 'fr', battle: false, capture: false, mainRom: 'aw2' });
    // The withdrawn "Graphics: Classic / HD" setting (session 44) may still be stored: read, then ignored.
    storage({ 'awm.settings': JSON.stringify({ fps: 30, graphics: 'hd' }) });
    expect(loadSettings()).toEqual({ ...defaults, fps: 30 });
    // The board's display: HD-2D unless Classic was chosen in Options. Older settings always hold
    // a board, Classic when it was the default: without the mark of a choice, they read as HD-2D.
    expect(defaults).toMatchObject({ board: 'hd2d', boardChosen: false });
    storage({ 'awm.settings': JSON.stringify({ board: 'classic' }) });
    expect(loadSettings().board).toBe('hd2d');
    storage({ 'awm.settings': JSON.stringify({ board: 'classic', boardChosen: true }) });
    expect(loadSettings()).toMatchObject({ board: 'classic', boardChosen: true });
    storage({ 'awm.settings': JSON.stringify({ board: 'voxel', boardChosen: true }) });
    expect(loadSettings().board).toBe('hd2d');
    // The HD-2D board's old angles (session 45 to 47) still read without error, and are ignored.
    for (const boardAngle of ['plunge', 'free', 'sideways']) {
      storage({ 'awm.settings': JSON.stringify({ board: 'hd2d', boardAngle }) });
      expect(loadSettings()).toEqual(defaults);
    }
    // A choice made in Options is marked as made, and kept.
    expect(applySettingsClick(defaults, { dataset: { set: 'board', value: 'classic' } })).toMatchObject({ board: 'classic', boardChosen: true });
    // The HD-2D camera's right stick: not inverted unless chosen (older settings have neither field).
    expect(defaults).toMatchObject({ camInvertX: false, camInvertY: false });
    storage({ 'awm.settings': JSON.stringify({ camInvertX: true, camInvertY: 'yes' }) });
    expect(loadSettings()).toMatchObject({ camInvertX: true, camInvertY: false });
    // "toString" is a key of every object, not an AI speed (its pause would never pass).
    storage({ 'awm.settings': JSON.stringify({ aiSpeed: 'toString', lang: 'constructor', fps: 7, showFps: 'yes' }) });
    expect(loadSettings()).toEqual(defaults);
    for (const raw of ['5', 'null', '"text"', '[1]', '{']) {
      storage({ 'awm.settings': raw });
      expect(loadSettings()).toEqual(defaults);
    }
  });

  it('reads the language of the games\' texts: Automatic for older settings, and for anything that is not a language', () => {
    storage({});
    const defaults = loadSettings();
    expect(defaults.romLang).toBe('auto');
    // Settings kept before the field existed.
    storage({ 'awm.settings': JSON.stringify({ fps: 30, lang: 'fr' }) });
    expect(loadSettings()).toMatchObject({ lang: 'fr', romLang: 'auto' });
    for (const romLang of ['auto', 'en', 'fr', 'de', 'es', 'it']) {
      storage({ 'awm.settings': JSON.stringify({ romLang }) });
      expect(loadSettings().romLang).toBe(romLang);
    }
    // Portuguese is an interface language, not one of the games'; the rest is not a language at all.
    for (const romLang of ['pt', 'FR', 'toString', '', 3, null, ['fr']]) {
      storage({ 'awm.settings': JSON.stringify({ romLang }) });
      expect(loadSettings().romLang, JSON.stringify(romLang)).toBe('auto');
    }
    expect(applySettingsClick(defaults, { dataset: { set: 'romLang', value: 'de' } })).toMatchObject({ romLang: 'de' });
    expect(applySettingsClick(defaults, { dataset: { set: 'romLang', value: 'pt' } })).toBeNull();
    expect(applySettingsClick(defaults, { dataset: { set: 'romLang', value: 'auto' } })).toMatchObject({ romLang: 'auto' });
  });

  it('offers a saved game only when it is one', () => {
    storage({});
    expect(loadGame()).toBeNull();
    for (const raw of ['{}', '[]', '{"setup":{},"log":5}', '"x"']) {
      storage({ 'awm.save': raw });
      expect(loadGame()).toBeNull();
    }
    storage({ 'awm.save': '{"setup":{"mapId":"island"},"log":[]}' });
    expect(loadGame()?.log).toEqual([]);
    expect(loadGame()?.setup.aiRevision).toBeUndefined();
  });

  it('reads the scenes a saved game has shown, and drops a damaged list (taken up as an older save)', () => {
    const map = { dialogues: [{}, {}, {}] };
    storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'island', map }, log: [], scenes: [0, 2] }) });
    expect(loadGame()?.scenes).toEqual([0, 2]);
    for (const scenes of [[3], [0, 0], 'x', 7]) {
      storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'island', map }, log: [], scenes }) });
      expect(loadGame()?.scenes, JSON.stringify(scenes)).toBeUndefined();
    }
    storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'island' }, log: [], scenes: [0] }) });
    expect(loadGame()?.scenes).toBeUndefined();
  });

  it("reads a time limit's clock, and starts a damaged one again from zero", () => {
    storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'island' }, log: [], clock: 61500 }) });
    expect(loadGame()?.clock).toBe(61500);
    for (const clock of [-1, 'x', null]) {
      storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'island' }, log: [], clock }) });
      expect(loadGame()?.clock, JSON.stringify(clock)).toBeUndefined();
    }
  });

  it('keeps a ranked game saved before AI revisions on the revision the server replays it with (0)', () => {
    const ranked = { ticket: { runId: 'r', mapId: 'm', version: 1, seed: 1, level: 'normal' }, startedAt: 0 };
    storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'online:m' }, log: [], ranked }) });
    expect(loadGame()?.setup.aiRevision).toBe(0);
    storage({ 'awm.save': JSON.stringify({ setup: { mapId: 'online:m', aiRevision: 1 }, log: [], ranked: { ...ranked, ticket: { ...ranked.ticket, aiRevision: 1 } } }) });
    expect(loadGame()?.setup.aiRevision).toBe(1);
  });

  it('remembers published ids, starting again from a damaged record', () => {
    const items = storage({ 'awm-published': '"oops"' });
    expect(publishedId('m1')).toBeUndefined();
    rememberPublished('m1', 'p1');
    expect(publishedId('m1')).toBe('p1');
    expect(JSON.parse(items['awm-published'] ?? '')).toEqual({ m1: 'p1' });
    rememberPublished('m1', null);
    expect(publishedId('m1')).toBeUndefined();
    expect(publishedId('toString')).toBeUndefined();
  });
});
