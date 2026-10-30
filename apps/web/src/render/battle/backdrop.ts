import type { BattleKit } from '@awm/rom';
import type { Landscape } from '@awm/engine';
import { HD_EFFECTS } from '../hd/effects.js';
import { hdFactor } from '../hd/textures.js';
import { backdropTexel, backgroundShift, backgroundSources, floorColour, paintBackground, putSky, skyColour, type BackgroundSources, type Rail } from './background.js';
import { drawPicture, picture, type Picture } from './frames.js';
import { putRgb } from './pictures.js';
import { H } from './screen.js';
import type { BattleSideSpec } from './spec.js';

/** HD parallax: how far the sky and the backdrop follow a side's advance, and the clouds' drift in pixels per frame. */
const SKY_FOLLOW = 0.15;
const BACKDROP_FOLLOW = 0.35;
const CLOUD_DRIFT = 1 / 24;

/**
 * One side's background on the battle screen. Classic: the game's picture (`paintBackground`),
 * painted again when it scrolls. HD: the same picture in layers, so each can move on its own
 * (parallax): the sky strip (smoothed), the backdrop strip (enlarged by our upscaler, once) and
 * the floor in perspective (painted again when it scrolls, smoothed).
 */
export class SideBackdrop {
  private classic: HTMLCanvasElement | null = null;
  private layers: { sky: Picture; backdrop: Picture | null; floor: HTMLCanvasElement | null } | null = null;
  private shownShift = -1;

  constructor(
    private kit: BattleKit,
    private landscape: Landscape | undefined,
    private spec: BattleSideSpec,
    private i: 0 | 1,
    /** The Piperunner's rail, known once the formation is placed. */
    private rail: () => Rail | null,
  ) {}

  /** Draws the background at frame `t`; `advance`: how far the side's figures have moved towards the middle. */
  draw(ctx: CanvasRenderingContext2D, t: number, advance: number): void {
    const shift = backgroundShift(this.spec, t);
    const x0 = this.i * 128;
    if (!hdFactor()) {
      if (!this.classic || shift !== this.shownShift) {
        this.classic ??= document.createElement('canvas');
        paintBackground(this.classic, this.kit, this.landscape, this.spec, this.i, shift, this.rail());
        this.shownShift = shift;
      }
      ctx.drawImage(this.classic, x0, 0);
      return;
    }
    const src = backgroundSources(this.kit, this.landscape, this.spec);
    const layers = (this.layers ??= { sky: skyStrip(src), backdrop: src.land ? backdropStrip(src) : null, floor: null });
    if (src.land && (!layers.floor || shift !== this.shownShift)) {
      layers.floor = floorRows(src, this.kit, this.i, shift, this.rail(), layers.floor);
      this.shownShift = shift;
    }
    // Moving towards the middle, the view follows: the far layers slide the other way, less and less far off.
    const follow = HD_EFFECTS.parallax ? (this.i === 0 ? advance : -advance) : 0;
    const drift = HD_EFFECTS.parallax && !src.air ? t * CLOUD_DRIFT : 0;
    const way = this.i === 0 ? shift : -shift;
    wrapped(ctx, layers.sky, x0, 0, this.i * 128 + way + follow * SKY_FOLLOW + drift, 256);
    if (layers.backdrop) wrapped(ctx, layers.backdrop, x0, src.horizon - 64, (src.air ? way : 0) + follow * BACKDROP_FOLLOW, 128);
    if (layers.floor) ctx.drawImage(layers.floor, x0, src.horizon);
  }
}

/** A strip `period` pixels wide repeating across the 128-pixel half from x0, scrolled so its column `offset` is at x0. */
function wrapped(ctx: CanvasRenderingContext2D, strip: Picture, x0: number, y: number, offset: number, period: number): void {
  const start = -(((offset % period) + period) % period);
  for (let x = start; x < 128; x += period) drawPicture(ctx, strip, x0 + x, y);
}

/** The sky as one 256-pixel strip (smooth: a plain enlargement reads best on gradients and clouds). */
function skyStrip(src: BackgroundSources): Picture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = H;
  const img = new ImageData(256, H);
  for (let y = 0; y < H; y++) for (let u = 0; u < 256; u++) putSky(img.data, (y * 256 + u) * 4, skyColour(src, u, y));
  c.getContext('2d')!.putImageData(img, 0, 0);
  return { c, w: 256, h: H, smooth: true };
}

/** The backdrop above the horizon as one 128-pixel strip, see-through where the sky shows, enlarged by our upscaler. */
function backdropStrip(src: BackgroundSources): Picture {
  const land = src.land!;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const img = new ImageData(128, 64);
  for (let row = 0; row < 64; row++) {
    for (let u = 0; u < 128; u++) {
      const v = backdropTexel(land, u, row);
      if (v) putRgb(img.data, (row * 128 + u) * 4, land.backPalette[v] ?? 0);
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return picture(c, { pixels: img.data, width: 128, height: 64 });
}

/** The floor below the horizon, in perspective, scrolled by `shift` (on `into` when given). */
function floorRows(src: BackgroundSources, kit: BattleKit, i: 0 | 1, shift: number, rail: Rail | null, into: HTMLCanvasElement | null): HTMLCanvasElement {
  const rows = H - src.horizon;
  const c = into ?? document.createElement('canvas');
  c.width = 128;
  c.height = rows;
  const img = new ImageData(128, rows);
  for (let r = 0; r < rows; r++) for (let x = 0; x < 128; x++) putRgb(img.data, (r * 128 + x) * 4, floorColour(src, kit, i, x, src.horizon + r, shift, rail));
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}
