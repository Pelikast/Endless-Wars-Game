import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NdsRom } from '../src/nds.js';
import { readDsSound, Sdat } from '../src/sound.js';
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
