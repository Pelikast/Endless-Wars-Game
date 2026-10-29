import { Texture } from 'pixi.js';
import { ARMY_ORDER, destroyEffect, type ExplosionKit, type SpriteObject } from '@awm/rom';
import type { StructureType } from '@awm/engine';
import type { BlastCause } from '../../game/blasts.js';
import { pixelCanvas } from '../../brand/pixels.js';
import { tilePicture } from '../battle/pictures.js';
import type { TileAnimation } from '../tile-effects.js';
import { BLAST_COLOURS, blastRows, DRAWN_SIZE, DRAWN_STEPS } from './drawn.js';

/**
 * `MapHitTask_ShowResult`: the effect of a destroyed structure (a Minicannon and a Grand Bolt
 * weak point through `func_020eed28`); the others, which the game never destroys this way, take
 * the Black Cannon's. A hit that leaves HP plays effect 0, a pipe seam's effect 28.
 */
const STRUCTURE_EFFECTS: Partial<Record<StructureType, number>> = { minicannon: 26, gboltWeakPoint: 26, blackCannon: 25, blackCrystal: 29, blackObelisk: 30 };
const BIG_STRUCTURE_EFFECT = 25;
const HIT_EFFECT = 0;
const SEAM_EFFECT = 28;

/** The tile effect id Dual Strike plays for a cause. */
export function causeEffect(kit: ExplosionKit, cause: BlastCause): number {
  if (cause.kind === 'unit') return destroyEffect(kit, cause.type, ARMY_ORDER.indexOf(cause.army));
  if (cause.kind === 'seam') return SEAM_EFFECT;
  return cause.destroyed ? (STRUCTURE_EFFECTS[cause.type] ?? BIG_STRUCTURE_EFFECT) : HIT_EFFECT;
}

/** The box around every object of every cell set, from the sprite's position, so all frames line up. */
export function cellBounds(cells: readonly (readonly SpriteObject[])[]): { x: number; y: number; w: number; h: number } {
  const all = cells.flat();
  if (!all.length) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.min(...all.map((o) => o.x));
  const y = Math.min(...all.map((o) => o.y));
  return { x, y, w: Math.max(...all.map((o) => o.x + o.w)) - x, h: Math.max(...all.map((o) => o.y + o.h)) - y };
}

function texture(canvas: HTMLCanvasElement): Texture {
  const t = Texture.from(canvas);
  t.source.scaleMode = 'nearest';
  return t;
}

/** One cell set drawn like the OAM: the first object on top, flips applied. */
function cellCanvas(objects: readonly SpriteObject[], tiles: Uint8Array, palette: Uint16Array, box: ReturnType<typeof cellBounds>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = box.w;
  c.height = box.h;
  const g = c.getContext('2d')!;
  for (const o of [...objects].reverse()) {
    const picture = tilePicture(tiles.subarray(o.tile * 32), o.w / 8, o.h / 8, palette);
    g.save();
    g.translate(o.x - box.x + (o.hflip ? o.w : 0), o.y - box.y + (o.vflip ? o.h : 0));
    g.scale(o.hflip ? -1 : 1, o.vflip ? -1 : 1);
    g.drawImage(picture, 0, 0);
    g.restore();
  }
  return c;
}

const romAnimations = new WeakMap<ExplosionKit, Map<number, TileAnimation>>();
const drawnAnimations = new Map<string, TileAnimation>();

/** Dual Strike's effect `effect` (`MapSpriteTask_LoadKindGraphics`), made once per kit. */
function romAnimation(kit: ExplosionKit, effect: number): TileAnimation | null {
  let made = romAnimations.get(kit);
  if (!made) romAnimations.set(kit, (made = new Map()));
  const hit = made.get(effect);
  if (hit) return hit;
  const def = kit.effects[effect];
  const set = def && kit.sets[def.set];
  if (!def || !set) return null;
  const box = cellBounds(set.cells);
  const anim: TileAnimation = {
    textures: set.cells.map((objects) => texture(cellCanvas(objects, set.tiles, def.palette, box))),
    steps: set.frames,
    // The sprite is drawn at the tile's bottom centre (`TileEffectTask_Update`).
    origin: [-box.x, -box.y],
  };
  made.set(effect, anim);
  return anim;
}

/** Ours: fire, or spray when a ship sinks. */
function drawnAnimation(sea: boolean): TileAnimation {
  const key = sea ? 'water' : 'fire';
  let anim = drawnAnimations.get(key);
  if (!anim) {
    const textures = DRAWN_STEPS.map(([, frame]) => texture(pixelCanvas(blastRows(frame), BLAST_COLOURS[key])));
    drawnAnimations.set(key, (anim = { textures, steps: DRAWN_STEPS, origin: [DRAWN_SIZE / 2, DRAWN_SIZE] }));
  }
  return anim;
}

/** The explosion of a cause: Dual Strike's when the kit has it, ours otherwise. `sea`: a ship went down. */
export function blastAnimation(kit: ExplosionKit | undefined, cause: BlastCause, sea: boolean): TileAnimation {
  return (kit && romAnimation(kit, causeEffect(kit, cause))) || drawnAnimation(sea);
}
