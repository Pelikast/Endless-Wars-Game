import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NdsRom } from '../src/nds.js';
import { readDsSound, readGbaSound, Sdat } from '../src/sound.js';
import { M4a, SparseMemory } from '../src/m4a.js';
import { renderM4a } from '../src/m4arender.js';
import { renderSequence } from '../src/sseq.js';

// Needs the working ROM in roms/ (ignored by git); only shapes are checked.
const path = fileURLToPath(new URL('../../../roms/AdvanceWars3.nds', import.meta.url));

describe.skipIf(!existsSync(path))('Dual Strike music', () => {
  const kit = existsSync(path) ? readDsSound(new NdsRom(new Uint8Array(readFileSync(path)))) : null;

  it('finds every CO theme and the power and result music', () => {
    expect(Object.keys(kit!.themes)).toHaveLength(27);
    expect(kit!.blackHole).toContain('vonBolt');
    for (const use of ['power', 'superPower', 'tagPower', 'powerEnemy', 'victory', 'defeat', 'menu', 'editor', 'map']) expect(kit!.songs[use]).toBeTypeOf('number');
  });

  it('renders the interface sounds of the sequence archive', () => {
    const sdat = new Sdat(kit!.sdat);
    for (const use of ['ui:cursor', 'ui:menuCursor', 'ui:targetCursor', 'ui:confirm', 'ui:open', 'ui:close', 'ui:error']) {
      const s = renderSequence(sdat, kit!.effects[use]!, 3, 22050)!;
      expect(s.left.length).toBeGreaterThan(1000);
      expect(s.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(0.1);
    }
  });

  it('renders the capture sounds, voices included (sturmds Capture_PlayCompleteSound)', () => {
    const sdat = new Sdat(kit!.sdat);
    for (const use of ['capture:jump', 'capture:count', 'captured', 'capturedHq', 'capture:ally', 'capture:enemy']) {
      const s = renderSequence(sdat, kit!.effects[use]!, 3, 22050)!;
      expect(s.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(0.1);
    }
  });

  it('renders a theme with its loop, in range', () => {
    const song = renderSequence(new Sdat(kit!.sdat), kit!.themes.andy!, 240, 22050)!;
    expect(song.loop).not.toBeNull();
    expect(song.loop!.end - song.loop!.start).toBeGreaterThan(30);
    let peak = 0;
    let energy = 0;
    for (const v of song.left) {
      peak = Math.max(peak, Math.abs(v));
      energy += v * v;
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(Number.isFinite(energy)).toBe(true);
    expect(Math.sqrt(energy / song.left.length)).toBeGreaterThan(0.02);
  });
});

for (const [game, file] of [['aw1', 'AdvanceWars1.gba'], ['aw2', 'AdvanceWars2.gba']] as const) {
  const gba = fileURLToPath(new URL(`../../../roms/${file}`, import.meta.url));
  describe.skipIf(!existsSync(gba))(`${game} music`, () => {
    const rom = existsSync(gba) ? new Uint8Array(readFileSync(gba)) : new Uint8Array();
    const kit = existsSync(gba) ? readGbaSound(rom, game)! : null;

    it('finds every CO theme and keeps only the bytes the songs read', () => {
      expect(Object.keys(kit!.themes)).toHaveLength(game === 'aw1' ? 12 : 19);
      expect(kit!.themes.andy).toBe(209);
      expect(kit!.driver.mixRate).toBe(13379);
      const kept = kit!.segments.reduce((n, s) => n + s.data.length, 0);
      expect(kept).toBeLessThan(rom.length / 2);
    });

    it('renders the same song from the kept bytes as from the ROM', () => {
      const id = kit!.themes.andy!;
      const full = renderM4a(new M4a(rom), kit!.driver, new M4a(rom).song(id)!, 240, 11025);
      const kept = renderM4a(new SparseMemory(kit!.segments), kit!.driver, kit!.m4aSongs[id]!, 240, 11025);
      expect(kept.left).toEqual(full.left);
      expect(kept.loop!.end - kept.loop!.start).toBeGreaterThan(30);
      expect(kept.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(1);
    });
  });
}
