import { CANNON_FACING_ANIMATION, ERUPTION_OFFSET, MISSILE_FALL, MISSILE_RISE, MUZZLE_OFFSET, ROCK_FALL, SIDE_FLASH_OFFSET, type ShotKit, type SpriteSheet } from '@awm/rom';
import { FACINGS, type Facing } from '@awm/engine';
import { pixelCanvas } from '../../brand/pixels.js';
import { drawnAnimation } from '../explosion/pictures.js';
import { cellBounds, cellCanvas, texture } from '../sprite-cells.js';
import { loopedSteps, type TileAnimation } from '../tile-effects.js';
import { DRAWN_COLOURS, FLASH_ROWS, FLASH_STEPS, MISSILE_ROWS, missileDownRows, ROCK_ROWS } from './drawn.js';

/** Game pixels in a map tile. */
const TILE = 16;
/** Frames of our own missile and rock loops (the game's loop two pictures every 2 frames). */
const DRAWN_LOOP: readonly (readonly [number, number])[] = [[2, 0], [2, 1]];

/** Where a sprite's own origin sits in the tile: its bottom centre, or its centre 8 pixels up. */
type Anchor = 'bottom' | 'centre';

const made = new WeakMap<SpriteSheet, Map<string, TileAnimation>>();

/**
 * Animation `index` of a Dual Strike sheet as a tile animation, its pictures made once per
 * sheet: the sprite's origin at the tile's bottom centre (`SpriteAnimTask_Start` at x * 16 + 8,
 * y * 16 + 16) or at its centre (the Black Bomb's blast, the landed rock at y * 16 + 8).
 */
export function sheetAnimation(sheet: SpriteSheet, index: number, anchor: Anchor): TileAnimation | null {
  const key = `${index}:${anchor}`;
  let cache = made.get(sheet);
  if (!cache) made.set(sheet, (cache = new Map()));
  const hit = cache.get(key);
  if (hit) return hit;
  const steps = sheet.animations[index];
  if (!steps?.length) return null;
  const used = [...new Set(steps.map(([, c]) => c))];
  const sets = used.map((c) => sheet.cells[c] ?? []);
  const box = cellBounds(sets);
  const anim: TileAnimation = {
    textures: sets.map((objects) => texture(cellCanvas(objects, sheet.tiles, sheet.palettes, box))),
    steps: steps.map(([n, c]) => [n, used.indexOf(c)]),
    origin: [-box.x, -box.y + (anchor === 'centre' ? TILE / 2 : 0)],
  };
  cache.set(key, anim);
  return anim;
}

/** The same pictures with other steps and offsets (a loop played for a while, a sprite moved from its tile). */
const varied = (anim: TileAnimation, steps: TileAnimation['steps'], offsets?: TileAnimation['offsets']): TileAnimation => ({
  ...anim,
  steps,
  ...(offsets ? { offsets } : {}),
});

const drawnPictures = new Map<string, TileAnimation>();

/** One of our own pictures, made once: `rows` frames drawn in the shots' colours, `origin` their anchor pixel. */
function drawnPicture(key: string, rows: readonly (readonly string[])[], steps: TileAnimation['steps'], origin: readonly [number, number]): TileAnimation {
  let anim = drawnPictures.get(key);
  if (!anim) drawnPictures.set(key, (anim = { textures: rows.map((r) => texture(pixelCanvas([...r], DRAWN_COLOURS))), steps, origin }));
  return anim;
}

/** Offsets of a sprite moving `speed` pixels a frame from `start` (game pixels), one per frame of `frames`. */
const moving = (frames: number, start: readonly [number, number], speed: readonly [number, number]): [number, number][] =>
  Array.from({ length: Math.max(1, frames) }, (_, i) => [start[0] + speed[0] * i, start[1] + speed[1] * i]);

/** Where a cannon's muzzle flash starts, from its top-left tile: the ROM's point, but at our own barrel on the Black Cannon's sides. */
export function muzzlePoint(type: 'blackCannon' | 'minicannon', facing: Facing): [number, number] {
  return type === 'blackCannon' && (facing === 'left' || facing === 'right') ? SIDE_FLASH_OFFSET[facing] : MUZZLE_OFFSET[type];
}

/** The pictures of the shots: Dual Strike's when the kit has them, ours otherwise. */
export class ShotPictures {
  constructor(private readonly kit: ShotKit | undefined) {}

  /** The flash on the silo as the missile leaves (`SiloMissileLaunch_Init`: animation 0). */
  launchFlash(): TileAnimation {
    return (this.kit && sheetAnimation(this.kit.silo, 0, 'bottom')) ?? drawnPicture('flash', FLASH_ROWS, FLASH_STEPS, [8, 16]);
  }

  /** The missile rising from the silo `MISSILE_RISE` pixels a frame until it is `height` pixels up. */
  missileRise(height: number): TileAnimation {
    const frames = Math.ceil(height / MISSILE_RISE);
    const base = (this.kit && sheetAnimation(this.kit.silo, 1, 'bottom')) ?? drawnPicture('missileUp', MISSILE_ROWS, DRAWN_LOOP, [4, 16]);
    return varied(base, loopedSteps(base.steps, frames), moving(frames, [0, 0], [0, -MISSILE_RISE]));
  }

  /** The missile falling on its target from `height` pixels above it, `MISSILE_FALL` a frame (`SiloMissileFall_Update`). */
  missileFall(height: number): TileAnimation {
    const frames = Math.ceil(height / MISSILE_FALL);
    const base = (this.kit && sheetAnimation(this.kit.silo, 2, 'bottom')) ?? drawnPicture('missileDown', [missileDownRows(0), missileDownRows(1)], DRAWN_LOOP, [4, 16]);
    return varied(base, loopedSteps(base.steps, frames), moving(frames, [0, -height], [0, MISSILE_FALL]));
  }

  /** The missile's blast (`SiloMissile_Explode`: animation 3). */
  missileBlast(): TileAnimation {
    return (this.kit && sheetAnimation(this.kit.silo, 3, 'bottom')) ?? drawnAnimation(false);
  }

  /** The Black Bomb's blast, centred on its tile (`BlackBombBlast_Hit`). */
  bombBlast(): TileAnimation {
    return (this.kit && sheetAnimation(this.kit.bomb, 0, 'centre')) ?? drawnAnimation(false);
  }

  /** A cannon's muzzle flash, at its muzzle (`CannonShotTask_PlayMuzzleFlash`), from the cannon's top-left tile. */
  muzzleFlash(type: 'blackCannon' | 'minicannon', facing: Facing): TileAnimation {
    const [mx, my] = muzzlePoint(type, facing);
    const offsets: [number, number][] = [[mx - TILE / 2, my - TILE]];
    const base = (this.kit && sheetAnimation(this.kit[type], CANNON_FACING_ANIMATION[FACINGS.indexOf(facing)] ?? 0, 'bottom')) ?? drawnPicture('flash', FLASH_ROWS, FLASH_STEPS, [8, 16]);
    return varied(base, base.steps, offsets);
  }

  /** A cannon's impact on the unit it hits (`CannonShotTask_PlayImpact`: the facing's animation 2 on). */
  impact(type: 'blackCannon' | 'minicannon', facing: Facing): TileAnimation {
    return (this.kit && sheetAnimation(this.kit[type], (CANNON_FACING_ANIMATION[FACINGS.indexOf(facing)] ?? 0) + 2, 'bottom')) ?? drawnAnimation(false);
  }

  /** The eruption over the volcano, from its top-left tile (`TileListTask_PlayEffect`). */
  eruption(): TileAnimation {
    const [ex, ey] = ERUPTION_OFFSET;
    const offsets: [number, number][] = [[ex - TILE / 2, ey - TILE]];
    const base = (this.kit && sheetAnimation(this.kit.eruption, 0, 'bottom')) ?? drawnPicture('flash', FLASH_ROWS, FLASH_STEPS, [8, 16]);
    return varied(base, base.steps, offsets);
  }

  /** A rock falling on a tile from `height` pixels above it, `ROCK_FALL` a frame (`TileStrikeTask_UpdateFall2d`). */
  rockFall(height: number): TileAnimation {
    const frames = Math.ceil(height / ROCK_FALL);
    const base = (this.kit && sheetAnimation(this.kit.rock, 0, 'bottom')) ?? drawnPicture('rock', ROCK_ROWS, DRAWN_LOOP, [4, 8]);
    return varied(base, loopedSteps(base.steps, frames), moving(frames, [0, -height], [0, ROCK_FALL]));
  }

  /** The rock's impact, centred on the tile. */
  rockImpact(): TileAnimation {
    return (this.kit && sheetAnimation(this.kit.rock, 1, 'centre')) ?? drawnAnimation(false);
  }
}
