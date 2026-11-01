import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGame, loadSettings } from '../src/settings.js';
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
    expect(defaults).toMatchObject({ fps: 60, music: 50, aiSpeed: 'aiSlow', battle: true, mainRom: null });
    storage({ 'awm.settings': JSON.stringify({ fps: 30, aiSpeed: 'aiFast', lang: 'fr', battle: false, mainRom: 'aw2' }) });
    expect(loadSettings()).toMatchObject({ fps: 30, aiSpeed: 'aiFast', lang: 'fr', battle: false, mainRom: 'aw2' });
    // The withdrawn "Graphics: Classic / HD" setting (session 44) may still be stored: read, then ignored.
    storage({ 'awm.settings': JSON.stringify({ fps: 30, graphics: 'hd' }) });
    expect(loadSettings()).toEqual({ ...defaults, fps: 30 });
    // The board's display: classic unless the HD-2D prototype was chosen.
    expect(defaults.board).toBe('classic');
    storage({ 'awm.settings': JSON.stringify({ board: 'hd2d' }) });
    expect(loadSettings().board).toBe('hd2d');
    storage({ 'awm.settings': JSON.stringify({ board: 'voxel' }) });
    expect(loadSettings().board).toBe('classic');
    // The HD-2D board's angle: balanced unless chosen; an unknown or missing one reads as balanced.
    expect(defaults.boardAngle).toBe('balanced');
    storage({ 'awm.settings': JSON.stringify({ board: 'hd2d', boardAngle: 'plunge' }) });
    expect(loadSettings().boardAngle).toBe('plunge');
    storage({ 'awm.settings': JSON.stringify({ boardAngle: 'sideways' }) });
    expect(loadSettings().boardAngle).toBe('balanced');
    storage({ 'awm.settings': JSON.stringify({ boardAngle: 'free' }) });
    expect(loadSettings().boardAngle).toBe('free');
    // The free camera's right stick: not inverted unless chosen (older settings have neither field).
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

  it('offers a saved game only when it is one', () => {
    storage({});
    expect(loadGame()).toBeNull();
    for (const raw of ['{}', '[]', '{"setup":{},"log":5}', '"x"']) {
      storage({ 'awm.save': raw });
      expect(loadGame()).toBeNull();
    }
    storage({ 'awm.save': '{"setup":{"mapId":"island"},"log":[]}' });
    expect(loadGame()?.log).toEqual([]);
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
