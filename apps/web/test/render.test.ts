import { describe, expect, it } from 'vitest';
import { BATTLE_ANGRY, BATTLE_HAPPY } from '@awm/rom';
import type { GameEvent, GameState, Ruleset } from '@awm/engine';
import { Script } from '../src/render/battle/script.js';
import { ANGRY, HAPPY, moods, NORMAL, pickLine } from '../src/render/battle/co.js';
import { globeFill, hpFigure } from '../src/render/battle/panel.js';
import { brighten, putRgb } from '../src/render/battle/pictures.js';
import { backgroundShift, groundKey, skyKey } from '../src/render/battle/background.js';
import { otherSide, type BattleSideSpec, type BattleSpec } from '../src/render/battle/spec.js';
import { effectKinds } from '../src/audio/effects.js';

const side = (over: Partial<BattleSideSpec> = {}): BattleSideSpec => ({ type: 'tank', army: 0, hpBefore: 100, hpAfter: 100, terrain: 'plain', secondary: false, tileArmy: -1, ...over });

describe('battle animation scripts', () => {
  it('shows each frame for its duration, then meets cues and the end', () => {
    const s = new Script([0x0102, 0x0201, 0xfc20, 0xff00]);
    const frames: number[] = [];
    const cues: number[][] = [];
    for (let k = 0; k < 6; k++) {
      cues.push(s.step());
      frames.push(s.frame);
    }
    expect(frames).toEqual([1, 1, 1, 2, 2, 2]);
    expect(cues).toEqual([[], [], [], [], [0x20], []]);
    expect(s.end).toBe('ff');
    expect(s.loops).toBe(false);
  });

  it('loops forever, holds a last frame, and never hangs on a script without frames', () => {
    const loop = new Script([0x0300, 0xfd00]);
    for (let k = 0; k < 10; k++) loop.step();
    expect(loop.end).toBeNull();
    expect(loop.frame).toBe(3);
    expect(loop.loops).toBe(true);
    const hold = new Script([0x0400, 0xfe00]);
    hold.step();
    hold.step();
    expect(hold.end).toBe('fe');
    expect(hold.frame).toBe(4);
    const cuesOnly = new Script([0xfc01, 0xfd00]);
    expect(cuesOnly.step()).toHaveLength(150);
    expect(cuesOnly.end).toBeNull();
  });
});

describe('battle screen helpers', () => {
  it('pairs the sides', () => {
    expect(otherSide(0)).toBe(1);
    expect(otherSide(1)).toBe(0);
  });

  it('picks the CO moods before and after the fight', () => {
    const spec: BattleSpec = { sides: [side({ co: 1 }), side({ co: 2, hpAfter: 0 })], attacker: 0, countered: false };
    // The attacker is calm and wins; the other side cannot hit back, is not far ahead, and is destroyed.
    expect(moods(spec, 0)).toEqual([NORMAL, HAPPY]);
    expect(moods(spec, 1)).toEqual([ANGRY, ANGRY]);
    expect(moods({ ...spec, sides: [side(), spec.sides[1]] }, 0)).toEqual([NORMAL, NORMAL]);
  });

  it("picks a CO's own lines, else the first three", () => {
    expect(pickLine(12, HAPPY, () => 0)).toBe(BATTLE_HAPPY[4]);
    expect(pickLine(99, ANGRY, () => 0.99)).toBe(BATTLE_ANGRY[2]);
  });

  it('fills the HP globe and shows the HP figure', () => {
    expect([globeFill(0), globeFill(1), globeFill(100)]).toEqual([1, 2, 35]);
    expect([0, 1, 10, 11, 100].map(hpFigure)).toEqual([0, 1, 1, 2, 10]);
  });

  it('converts 15-bit colours as the scenes always have', () => {
    const d = new Uint8ClampedArray(8);
    putRgb(d, 0, 31);
    putRgb(d, 4, 1 | (16 << 5) | (31 << 10));
    expect([...d]).toEqual([255, 0, 0, 255, 8, 132, 255, 255]);
    expect([...brighten(Uint16Array.of(0, 0x7fff))]).toEqual([15 | (15 << 5) | (15 << 10), 0x7fff]);
  });

  it('picks backgrounds, skies and their scrolling', () => {
    expect(groundKey(side({ terrain: 'hq' }))).toBe('hq:0');
    expect(groundKey(side({ type: 'battleship' }))).toBe('sea');
    expect(groundKey(side({ terrain: 'lab' }))).toBe('base');
    expect(groundKey(side({ terrain: 'comTower' }))).toBe('city');
    expect(skyKey(side({ type: 'fighter' }))).toBe('air');
    expect(skyKey(side({ terrain: 'wood' }))).toBe('wood');
    expect(skyKey(side({ terrain: 'silo' }))).toBe('city');
    expect(skyKey(side())).toBe('plain');
    expect([backgroundShift(side({ type: 'fighter' }), 7), backgroundShift(side({ terrain: 'reef' }), 7), backgroundShift(side(), 7)]).toEqual([3, 1, 0]);
  });
});

describe('sound effects of an action', () => {
  it("finds a firing structure by its id (the volcano's own sound)", () => {
    const s = { structures: [{ id: 1, type: 'minicannon' }, { id: 2, type: 'volcano' }], tiles: [], width: 1 } as unknown as GameState;
    const fired = (structure: number) => [{ type: 'structureFired', structure, tiles: [], hits: [] }] as GameEvent[];
    expect([...effectKinds(fired(2), s, {} as Ruleset, new Map())]).toEqual(['volcano']);
    expect([...effectKinds(fired(1), s, {} as Ruleset, new Map())]).toEqual(['minicannon']);
  });
});
