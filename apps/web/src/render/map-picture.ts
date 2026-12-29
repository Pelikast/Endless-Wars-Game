import { Container, Rectangle, type Renderer } from 'pixi.js';
import { GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { mosaicMap } from '../brand/title-maps.js';
import { previewState } from '../editor/doc.js';
import { armySides } from './army-sides.js';
import { animatedSprites, extractCanvas } from './readback.js';
import { restingUnits } from './resting-units.js';
import type { BoardTheme } from './theme.js';

/** Pixels per tile of the picture: the GBA tiles' own size (Dual Strike's 32-pixel units are halved, as on a small board). */
const TILE = 16;

/**
 * A map drawn once as the board draws it, by its theme, one canvas per frame
 * of the units' idle animation, each one period of the map's endless mosaic
 * (copies laid side by side join without a seam).
 */
export interface MapPicture {
  frames: HTMLCanvasElement[];
  /** How long each frame shows. */
  frameMs: number;
}

/**
 * Draws `map` with `theme` through `renderer` (the board's), terrain then units,
 * in the middle of its 3 x 3 mosaic (`mosaicMap`), and keeps the middle copy.
 * Each canvas is written once and never again: Safari draws a canvas lazily,
 * and a canvas rewritten after it was drawn shows its last content everywhere
 * it was drawn (the scrambled title of session 57).
 */
export function mapPicture(renderer: Renderer, theme: BoardTheme, map: MapDef): MapPicture {
  const s = previewState(mosaicMap(map), resolveRuleset(map.rules, GAME_RULES));
  const armies = s.players.map((p) => p.army);
  const root = new Container();
  root.addChild(theme.terrain(s, armies, TILE, map.landscape));
  const units = root.addChild(new Container());
  for (const c of restingUnits(theme, s.units, armies, armySides(map), TILE)) units.addChild(c);
  const anims = animatedSprites(units);
  for (const a of anims) a.stop();
  const count = Math.max(1, ...anims.map((a) => a.totalFrames));
  const frame = new Rectangle(map.width * TILE, map.height * TILE, map.width * TILE, map.height * TILE);
  const frames = Array.from({ length: count }, (_, f) => {
    for (const a of anims) a.currentFrame = f % a.totalFrames;
    return extractCanvas(renderer, root, frame);
  });
  // The theme's textures are its cache, kept for the board.
  root.destroy({ children: true });
  // The sprites' own speed: frames per tick of 60 a second.
  const speed = anims[0]?.animationSpeed ?? 0;
  return { frames, frameMs: speed > 0 ? 1000 / 60 / speed : Infinity };
}
