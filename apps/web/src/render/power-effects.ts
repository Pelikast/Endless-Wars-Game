import { Texture } from 'pixi.js';
import type { Tile } from '@awm/ai';
import { tilePicture } from './battle/pictures.js';
import type { TileAnimation, TileEffects } from './tile-effects.js';

/** `PowerBonus_ApplyNextUnit`: one more unit every 5 frames. */
const GAP_FRAMES = 5;
/** `TileSpriteTask_Animate`: each of the 8 frames shows until frame 3, 6, 9, 12, 14, 16, 18, 20. */
export const POWER_STEPS: readonly (readonly [number, number])[] = [3, 3, 3, 3, 2, 2, 2, 2].map((frames, i) => [frames, i] as const);
/** The effect is 32x32 game pixels centred on the 16-pixel tile: its centre is 8 pixels above the tile's bottom. */
const ORIGIN = [16, 24] as const;

/** The effect's 8 frames (32x32 4-bit tiles in rows of 4, one after the other). */
export function powerAnimation(tiles: Uint8Array, palette: Uint16Array): TileAnimation {
  const textures = POWER_STEPS.map((_, i) => {
    const t = Texture.from(tilePicture(tiles.subarray(i * 512, i * 512 + 512), 4, 4, palette));
    t.source.scaleMode = 'nearest';
    return t;
  });
  return { textures, steps: POWER_STEPS, origin: ORIGIN };
}

/** The effect a power plays on each unit it touches (Dual Strike's `PowerEffect_Start`), one after the other. */
export function playPowerEffect(effects: TileEffects, anim: TileAnimation, tiles: Tile[]): void {
  tiles.forEach((tile, i) => effects.play(anim, tile, i * GAP_FRAMES));
}
