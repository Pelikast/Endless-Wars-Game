import { ARMY_ORDER, destroyEffect, type ExplosionKit } from '@awm/rom';
import type { StructureType } from '@awm/engine';
import type { BlastCause } from '../../game/blasts.js';
import { pixelCanvas } from '../../brand/pixels.js';
import { hdFactor, pictureCache } from '../hd/textures.js';
import { cellBounds, cellCanvas, texture } from '../sprite-cells.js';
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

const romAnimations = new WeakMap<ExplosionKit, Map<string, TileAnimation>>();
const drawnAnimations = pictureCache<string, TileAnimation>();

/** Dual Strike's effect `effect` (`MapSpriteTask_LoadKindGraphics`), made once per kit. */
function romAnimation(kit: ExplosionKit, effect: number): TileAnimation | null {
  let made = romAnimations.get(kit);
  if (!made) romAnimations.set(kit, (made = new Map()));
  // Pictures of each graphics mode (classic, HD) apart.
  const key = `${hdFactor()}:${effect}`;
  const hit = made.get(key);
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
  made.set(key, anim);
  return anim;
}

/** Ours: fire, or spray when a ship sinks (the shots' impacts reuse it). */
export function drawnAnimation(sea: boolean): TileAnimation {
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
