import { describe, expect, it } from 'vitest';
import type { Unit } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { DS_COS } from '@awm/rom';
import { effectCo, powerTiles, takesUnit } from '../src/game/power-targets.js';
import { cutinAt, ease, totalFrames } from '../src/render/power/timeline.js';
import { letterLayout } from '../src/render/power/pictures.js';
import { POWER_STEPS } from '../src/render/power-effects.js';
import { stepAt } from '../src/render/tile-effects.js';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ      abcdefghijklmnopqrstuvwxyz      ';

describe('power cut-in timeline (Dual Strike)', () => {
  it('eases like Math_Ease, in whole numbers', () => {
    expect(ease(4, 128, 0, 0, 44)).toBe(128);
    expect(ease(4, 128, 0, 44, 44)).toBe(0);
    expect(ease(4, 128, 0, 22, 44)).toBe(32);
    expect(ease(1, 0, -240, 22, 44)).toBe(-60);
    expect(ease(0, 16, 8, 16, 32)).toBe(12);
  });

  it('lasts as long as the game: fades, letters 3 frames apart, a hold shorter for long names', () => {
    // "Hyper Repair": 12 letters. 16 + 32 + 44 + 24 + 44 + 32 + 16.
    expect(totalFrames('power', 12)).toBe(208);
    expect(totalFrames('power', 6)).toBe(16 + 32 + 26 + 60 + 26 + 32 + 16);
    expect(totalFrames('superPower', 13)).toBe(32 + 32 + 48 + 16 + 47 + 60 + 8 + 25 + 16);
    expect(cutinAt('power', 12, 208)).toBeNull();
  });

  it('fades the map to black, then slides the CO in while each letter shrinks to its size', () => {
    const start = cutinAt('power', 12, 0)!;
    expect(start.map).toBe(true);
    expect(start.veil).toEqual({ white: false, amount: expect.any(Number) });
    expect(cutinAt('power', 12, 15)!.veil.amount).toBe(1);
    const first = cutinAt('power', 12, 48)!; // first frame of the shrink-in
    expect(first.map).toBe(false);
    expect(first.co!.slide).toBeGreaterThan(100);
    expect(first.letters.map((l) => l.index)).toEqual([0]);
    expect(first.letters[0]!.scale).toBeGreaterThan(1.5);
    const rest = cutinAt('power', 12, 48 + 44)!; // the hold
    expect(rest.co!.slide).toBe(0);
    expect(rest.letters.every((l) => l.scale === 1)).toBe(true);
    expect(rest.letters).toHaveLength(12);
  });

  it('turns the Super to white, pops its letters with a sound each, and flashes', () => {
    const f = cutinAt('superPower', 5, 0)!;
    expect(f.veil.white).toBe(true);
    const pop = 32 + 32 + 48 + 16;
    const sounds = Array.from({ length: 23 }, (_, i) => cutinAt('superPower', 5, pop + i)!.popped).reduce((a, b) => a + b, 0);
    expect(sounds).toBe(5);
    const flashEnd = cutinAt('superPower', 5, pop + 23 + 60 + 8 + 24)!;
    expect(flashEnd.burst).toEqual({ alpha: 1, white: 13 / 16 });
  });

  it('lays the name out like BreakText_Load: letters centred in 16-pixel cells', () => {
    const { cells, width } = letterLayout('Hyper Repair', LETTERS);
    expect(cells.map((c) => c.glyph)).toEqual([7, 56, 47, 36, 49, 26, 17, 36, 47, 32, 40, 49]);
    expect(cells[0]!.x).toBe(0);
    expect(cells[5]!.x).toBe(15 * 5 - 6); // the space: 4 wide, centred
    expect(width).toBe(15 * 9 + 4 + 8 + 15);
    expect(letterLayout('A-1', LETTERS).cells[1]!.glyph).toBe(-1);
  });
});

describe('power effect on the map', () => {
  it('steps through its 8 frames like TileSpriteTask_Animate', () => {
    expect([0, 2, 3, 12, 13, 14, 19].map((f) => stepAt(POWER_STEPS, f))).toEqual([0, 0, 1, 4, 4, 5, 7]);
    expect(stepAt(POWER_STEPS, 20)).toBe(-1);
    expect(stepAt(POWER_STEPS, -1)).toBe(-1);
  });

  it('plays on the units the filter takes, then on the enemies the power hurt', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const s = session.state;
    const mine = s.units.filter((u) => u.owner === 0);
    const theirs = s.units.find((u) => u.owner === 1)!;
    expect(mine.length).toBeGreaterThan(0);
    const before = new Map<number, Unit>(s.units.map((u) => [u.id, { ...u }]));
    theirs.hp -= 20;
    const tiles = powerTiles(before, s, session.rules, 0, 'all');
    expect(tiles).toEqual([...mine.map((u) => [u.x, u.y]), [theirs.x, theirs.y]]);
    expect(powerTiles(before, s, session.rules, 0, undefined)).toEqual([[theirs.x, theirs.y]]);
    const foot = mine.filter((u) => session.rules.units[u.type]?.unitClass === 'foot');
    expect(powerTiles(before, s, session.rules, 0, 'foot')).toHaveLength(foot.length + 1);
    // Eagle: only the non-foot units that had acted.
    expect(mine.some((u) => takesUnit('nonFootWaited', session.rules, u, { ...u, done: false }))).toBe(false);
  });

  it("plays Von Bolt's effect for Sturm, whom Dual Strike lacks (his meteor used to show nothing)", () => {
    expect(effectCo('sturm')).toBe(DS_COS.indexOf('vonBolt'));
    expect(effectCo('olaf')).toBe(DS_COS.indexOf('olaf'));
    expect(effectCo('nobody')).toBe(-1);
  });
});
