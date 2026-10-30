import type { LabelKit } from '@awm/rom';
import { UI } from '../brand/pixels.js';
import type { LabelKind } from '../game/service.js';
import { hdFactor, pictureCache } from './hd/textures.js';
import { cellBounds, cellCanvas, texture } from './sprite-cells.js';
import type { TileAnimation } from './tile-effects.js';

/**
 * The labels popped up at a unit (Dual Strike's `ZoomSpriteTask`): drawn at twice their size,
 * then halved toward their own each frame (0x200, 0x180... 0x104, then 0x100), held while the
 * game counts the service's cost (16 frames), or while "TRAP!" shakes and rests.
 */
export const LABEL_ZOOM: readonly number[] = [512, 384, 320, 288, 272, 264, 256].map((v) => v / 256);
/** How long a label stays: the zoom and the count (`ServiceCostPopup_Begin`: a cost in 16 steps); the trap's own time. */
export const LABEL_FRAMES: Record<LabelKind, number> = { supply: 24, repair: 24, trap: 48 };
/** `ZoomSpriteTask_Start` and the file's animations: trap 0, supply 2, repair 4; the next one points the other way. */
const ANIMATIONS: Record<LabelKind, number> = { trap: 0, supply: 2, repair: 4 };

/** `steps` with their last picture held up to `frames` in all. */
export function heldSteps(steps: readonly (readonly [number, number])[], frames: number): [number, number][] {
  const out = steps.map(([n, c]) => [n, c] as [number, number]);
  const used = out.reduce((n, [f]) => n + f, 0);
  const last = out.at(-1);
  if (last && used < frames) last[0] += frames - used;
  return out;
}

const made = new WeakMap<LabelKit, Map<string, TileAnimation>>();

/** Dual Strike's label; `left`: the one that points left, for a unit on the right half of the screen. */
function romLabel(kit: LabelKit, kind: LabelKind, left: boolean): TileAnimation | null {
  // Pictures of each graphics mode (classic, HD) apart.
  const key = `${hdFactor()}:${kind}:${left}`;
  let cache = made.get(kit);
  if (!cache) made.set(kit, (cache = new Map()));
  const hit = cache.get(key);
  if (hit) return hit;
  const steps = kit.animations[ANIMATIONS[kind] + (left ? 1 : 0)];
  if (!steps?.length) return null;
  const used = [...new Set(steps.map(([, c]) => c))];
  const sets = used.map((c) => kit.cells[c] ?? []);
  const box = cellBounds(sets);
  const anim: TileAnimation = {
    textures: sets.map((objects) => texture(cellCanvas(objects, kit.tiles, kit.palette, box))),
    steps: heldSteps(
      steps.map(([n, c]) => [n, used.indexOf(c)]),
      LABEL_FRAMES[kind],
    ),
    origin: [-box.x, -box.y],
    ...(kind === 'trap' ? {} : { zoom: LABEL_ZOOM }),
  };
  cache.set(key, anim);
  return anim;
}

const drawn = pictureCache<string, TileAnimation>();

/** Ours: a white plate with the translated word, its point toward the unit (64 pixels wide like the game's). */
function drawnLabel(kind: LabelKind, text: string, left: boolean): TileAnimation {
  const key = `${kind}:${left}:${text}`;
  const hit = drawn.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 16;
  const g = c.getContext('2d')!;
  // Plate with a 1-pixel outline, the point on the unit's side, a shadow row below.
  const tip = left ? 63 : 0;
  const body = left ? 0 : 6;
  g.fillStyle = UI.ink;
  g.fillRect(body, 0, 58, 15);
  for (let i = 0; i < 6; i++) g.fillRect(left ? 58 + i : 5 - i, i + 1, 1, 13 - 2 * i);
  g.fillStyle = '#f8f8f8';
  g.fillRect(body + 1, 1, 56, 12);
  for (let i = 0; i < 5; i++) g.fillRect(left ? 58 + i : 5 - i, i + 2, 1, 11 - 2 * i);
  g.fillStyle = '#a8a8b8';
  g.fillRect(body + 1, 14, 56, 1);
  g.fillRect(tip, 7, 1, 1);
  g.font = "8px 'Tiny5', monospace";
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillStyle = kind === 'trap' ? '#c82818' : UI.ink;
  g.fillText(text.toUpperCase(), body + 29, 8, 54);
  // The plate sits beside the tile's top half, like the game's (y -24 to -8 from the tile's bottom).
  const anim: TileAnimation = {
    textures: [texture(c)],
    steps: [[LABEL_FRAMES[kind], 0]],
    origin: left ? [67, 24] : [-3, 24],
    ...(kind === 'trap' ? {} : { zoom: LABEL_ZOOM }),
  };
  drawn.set(key, anim);
  return anim;
}

/** The label: Dual Strike's when the kit has it, ours otherwise (`text`: its translated word). */
export function labelAnimation(kit: LabelKit | undefined, kind: LabelKind, left: boolean, text: string): TileAnimation {
  return (kit && romLabel(kit, kind, left)) || drawnLabel(kind, text, left);
}
