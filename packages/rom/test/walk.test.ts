import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { UnitTypeId } from '@awm/engine';
import { ARMY_ORDER, readRom, WALK_HEADINGS, walkPixels, type ArtKit, type UnitWalk } from '../src/index.js';

/** A palette that gives each colour index its own colour, so that pictures compare by index. */
const INDICES = Array.from({ length: 16 }, (_, i) => i);

/** Frame `frame` of `walk`, one number per pixel (the colour index; -1 transparent). */
function picture(walk: UnitWalk, frame: number, mirrored: boolean): number[] {
  const rgba = walkPixels(walk, frame, INDICES, mirrored);
  return Array.from({ length: walk.size * walk.size }, (_, i) => (rgba[i * 4 + 3] ? rgba[i * 4]! : -1));
}

/** True when `a` is `b`, or `b` moved by up to a pixel sideways (the games mirror some cells a pixel off). */
function sameNearly(a: number[], b: number[], size: number): boolean {
  return [0, 1, -1].some((dx) => a.every((v, i) => v === ((i % size) + dx < 0 || (i % size) + dx >= size ? -1 : b[i + dx])));
}

const roms = [
  ['AdvanceWars1', 18],
  ['AdvanceWars2', 19],
] as const;

// Needs the working ROMs in roms/ (ignored by git); only shapes and counts are checked, never contents.
for (const [name, types] of roms) {
  const pathOf = (file: string) => fileURLToPath(new URL(`../../../roms/${file}.gba`, import.meta.url));
  const read = (file: string): ArtKit => readRom(new Uint8Array(readFileSync(pathOf(file)))).art!;

  describe.skipIf(!existsSync(pathOf(name)))(`${name}: units on the move`, () => {
    const kit = existsSync(pathOf(name)) ? read(name) : undefined;
    const walk = () => kit!.walk!;
    const ids = () => Object.keys(walk().units) as UnitTypeId[];

    it('has drawings for every unit of the game, in each army', () => {
      expect(ids().sort()).toEqual(Object.keys(kit!.units).sort());
      expect(ids()).toHaveLength(types);
      for (const id of ids()) expect(walk().units[id]).toHaveLength(ARMY_ORDER.length);
    });

    it('loops over frames of the kit for every heading', () => {
      const frames = walk().tiles.length / ((walk().size * walk().size) / 2);
      for (const id of ids()) {
        const cycles = walk().cycles[id]!;
        expect(cycles).toHaveLength(WALK_HEADINGS.length);
        for (const steps of cycles) {
          expect(steps.length).toBeGreaterThan(1);
          for (const [frame, , ticks] of steps) {
            expect(ticks).toBeGreaterThan(0);
            for (const first of walk().units[id]!) expect(first + frame).toBeLessThan(frames);
          }
        }
      }
    });

    it('lasts as long as in the games (seen in the emulator)', () => {
      const ticks = (id: UnitTypeId) => walk().cycles[id]![0]!.map((s) => s[2]);
      expect(ticks('infantry')).toEqual([8, 5, 8, 5]);
      expect(ticks('tank')).toEqual([5, 3, 5]);
      expect(ticks('bCopter')).toEqual([1, 2]);
    });

    it('looks right as it looks left, mirrored; down and up have drawings of their own', () => {
      for (const id of ids()) {
        const first = walk().units[id]![0]!;
        const [left, right, down, up] = walk().cycles[id]!.map((steps) => steps.map(([f, mirrored]) => picture(walk(), first + f, mirrored)));
        right!.forEach((p, i) => {
          const mirror = picture(walk(), first + walk().cycles[id]![0]![i]![0], !walk().cycles[id]![0]![i]![1]);
          expect(sameNearly(p, mirror, walk().size), `${id} right ${i}`).toBe(true);
        });
        expect(down![0], id).not.toEqual(left![0]);
        expect(up![0], id).not.toEqual(down![0]);
      }
    });

    it('draws a unit-sized picture in every frame', () => {
      for (const id of ids()) {
        for (const first of walk().units[id]!) {
          for (const [frame, mirrored] of walk().cycles[id]!.flat()) {
            const opaque = picture(walk(), first + frame, mirrored).filter((v) => v >= 0).length;
            expect(opaque, id).toBeGreaterThan(60);
            expect(opaque, id).toBeLessThan(600);
          }
        }
      }
    });

    it("colours them as the game does: AW2's in palettes of their own", () => {
      expect(walk().palettes?.length).toBe(name === 'AdvanceWars2' ? ARMY_ORDER.length * 16 : undefined);
    });

    it.skipIf(!existsSync(pathOf(`${name}-EU`)))('reads the same from the European ROM', () => {
      expect(read(`${name}-EU`).walk).toEqual(walk());
    });
  });
}
