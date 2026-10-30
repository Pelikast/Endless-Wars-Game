import { battleFrameBounds, paintBattleFrame, type BattleKit, type BattleUnit } from '@awm/rom';
import { hdCanvasLater, type Pixels } from '../hd/textures.js';
import { scriptFrames } from './script.js';

/**
 * A picture of the battle screen and its size in game pixels. In HD its canvas is swapped for
 * the enlarged one once the upscaler's worker has made it; until then it shows as sharp pixels.
 */
export interface Picture {
  c: HTMLCanvasElement;
  w: number;
  h: number;
  /** Drawn smoothed (enlarged, or a soft picture such as the sky). */
  smooth: boolean;
}

/** A game-pixel canvas as a picture of the current graphics mode (`pixels`: its pixels, when the caller has them). */
export function picture(c: HTMLCanvasElement, pixels?: Pixels): Picture {
  const p: Picture = { c, w: c.width, h: c.height, smooth: false };
  void hdCanvasLater(pixels ?? c).then((big) => {
    if (!big) return;
    p.c = big;
    p.smooth = true;
  });
  return p;
}

/** Draws a picture at its size in game pixels (the same pixels as a plain `drawImage` in classic mode). */
export function drawPicture(ctx: CanvasRenderingContext2D, p: Picture, x: number, y: number): void {
  const smoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = smoothing && p.smooth;
  ctx.drawImage(p.c, x, y, p.w, p.h);
  ctx.imageSmoothingEnabled = smoothing;
}

/** The sprites a side's figures use (army's drawings) and the effect sprites they play (shots, sparks, explosions, dust). */
export function sideSprites(unit: BattleUnit, army: number, weapon: number): { own: number[]; fx: number[] } {
  const own = (unit.weapons[weapon] ?? unit.weapons[0] ?? []).map((l) => l.sprites[army] ?? l.sprites[0]).filter((s): s is number => s !== null && s !== undefined);
  const fx = [unit.fx.hit[weapon], unit.fx.shell[weapon], unit.fx.blast, unit.fx.dust, unit.shots[weapon]?.sprite, unit.flashes?.[weapon]?.sprite];
  return { own, fx: fx.filter((s): s is number => s !== null && s !== undefined) };
}

/** The frames of the kit's sprites, each painted once per palette (`paintBattleFrame`) with the offset of its origin. */
export class BattleFrames {
  private cache = new Map<string, { pic: Picture; ox: number; oy: number }>();

  constructor(private kit: BattleKit) {}

  get(spriteId: number, frame: number, pal: Uint16Array, palKey: string): { pic: Picture; ox: number; oy: number } {
    const key = `${spriteId}:${frame}:${palKey}`;
    let hit = this.cache.get(key);
    if (!hit) {
      const cells = this.kit.sprites[spriteId]?.frames[frame] ?? [];
      const [l, t, r, b] = battleFrameBounds(cells);
      const c = document.createElement('canvas');
      c.width = Math.max(1, r - l);
      c.height = Math.max(1, b - t);
      const img = new ImageData(c.width, c.height);
      paintBattleFrame(this.kit, spriteId, frame, pal, img.data, c.width, -l, -t);
      c.getContext('2d')!.putImageData(img, 0, 0);
      hit = { pic: picture(c, { pixels: img.data, width: c.width, height: c.height }), ox: -l, oy: -t };
      this.cache.set(key, hit);
    }
    return hit;
  }

  /** HD: asks for every frame of the sprite's scripts at once, so they are enlarged before they show. */
  preload(spriteId: number, pal: Uint16Array, palKey: string): void {
    for (const script of this.kit.sprites[spriteId]?.scripts ?? []) for (const frame of scriptFrames(script)) this.get(spriteId, frame, pal, palKey);
  }
}
