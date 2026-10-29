import type { GbaRom } from './bytes.js';

/** One OAM object of a cell set: where it sits from the sprite's position, its size, first tile and flips. */
export interface SpriteObject {
  x: number;
  y: number;
  w: number;
  h: number;
  tile: number;
  hflip: boolean;
  vflip: boolean;
}

/** A sprite animation file of the main module (SPRITE_ANIM_HALFWORD_FILE), as stored. */
export interface SpriteFile {
  /** Cell sets: the objects drawn together for one frame (a set may be empty). */
  sets: SpriteObject[][];
  /** Animations: (duration, value) steps; duration 0 makes value a command, the last step ends the animation. */
  animations: [number, number][][];
}

/** `SpriteAnim_Advance` commands that end an animation: hold the last frame, free the sprite, loop. */
export const ANIM_STOP = 0;
export const ANIM_FREE = 1;
export const ANIM_LOOP = 0xff;

/** OBJ sizes by shape (square, wide, tall) and size bits, in pixels. */
const OBJ_SIZES: [number, number][][] = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];
const MAX_SETS = 64;
const MAX_OBJECTS = 128;
const MAX_STEPS = 64;

/**
 * Halfword 0: offset of the cell set table, halfword 1: of the animation table; both tables
 * hold halfword offsets from their own start and end where the first thing they point at begins.
 * A cell set is a count then 6-byte OAM entries (attributes 0-2); an animation is (duration,
 * value) halfword pairs up to a command that ends it (`SpriteAnim_Advance`). Sets with affine
 * parameters (bit 15 of the count) are not read: none of the files read here has one.
 */
export function readSpriteFile(rom: GbaRom, addr: number): SpriteFile | null {
  const at = addr - rom.base;
  if (at < 0 || at + 4 > rom.size) return null;
  const h = (o: number) => rom.u16(at + o);
  const setTable = h(0);
  const animTable = h(2);
  const setCount = (animTable - setTable) >> 1;
  const animCount = (setTable + h(setTable) - animTable) >> 1;
  if (setCount < 1 || setCount > MAX_SETS || animCount < 1 || animCount > MAX_SETS) return null;
  const sets: SpriteObject[][] = [];
  for (let c = 0; c < setCount; c++) {
    const set = setTable + h(setTable + c * 2);
    const count = h(set);
    if (count > MAX_OBJECTS) return null;
    const objects: SpriteObject[] = [];
    for (let k = 0; k < count; k++) {
      const [attr0, attr1, attr2] = [h(set + 2 + k * 6), h(set + 4 + k * 6), h(set + 6 + k * 6)];
      const size = OBJ_SIZES[attr0 >> 14]?.[attr1 >> 14];
      if (!size) return null;
      objects.push({
        x: ((attr1 & 0x1ff) << 23) >> 23,
        y: ((attr0 & 0xff) << 24) >> 24,
        w: size[0],
        h: size[1],
        tile: attr2 & 0x3ff,
        hflip: !!(attr1 & 0x1000),
        vflip: !!(attr1 & 0x2000),
      });
    }
    sets.push(objects);
  }
  const animations: [number, number][][] = [];
  for (let n = 0; n < animCount; n++) {
    const steps: [number, number][] = [];
    for (let o = animTable + h(animTable + n * 2); steps.length < MAX_STEPS; o += 4) {
      const [duration, value] = [h(o), h(o + 2)];
      if (duration && value >= setCount) return null;
      steps.push([duration, value]);
      if (!duration && (value === ANIM_STOP || value === ANIM_FREE || value === ANIM_LOOP)) break;
    }
    animations.push(steps);
  }
  return { sets, animations };
}

/**
 * The frames an animation shows, as (frames, cell set) pairs, up to the command that ends it
 * (other commands only mark the sprite and are skipped). `speed` is `SpriteAnim.speed` (0x100:
 * one frame per unit), with its fraction carried from step to step as `SpriteAnim_Advance` does.
 */
export function animationFrames(file: SpriteFile, animation: number, speed = 0x100): [number, number][] {
  const frames: [number, number][] = [];
  let fraction = 0;
  for (const [duration, value] of file.animations[animation] ?? []) {
    if (!duration) continue;
    fraction += duration * speed;
    // Under a whole frame the step is skipped (the next one shows in the same frame).
    if (fraction < 0x100) continue;
    frames.push([fraction >> 8, value]);
    fraction &= 0xff;
  }
  return frames;
}

/** Bytes of 4-bit tiles the cell sets draw from (OBJ 1D: an object's tiles follow its first). */
export function tileBytesUsed(sets: readonly (readonly SpriteObject[])[]): number {
  return Math.max(0, ...sets.flat().map((o) => o.tile * 32 + (o.w * o.h) / 2));
}
