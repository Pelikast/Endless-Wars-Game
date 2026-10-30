import { Container, Graphics, Rectangle, Texture, type Filter, type Renderer } from 'pixi.js';
import type { Weather } from '@awm/engine';
import { bloomFilter } from './bloom.js';
import { HD_EFFECTS } from './effects.js';
import { weatherLight } from './light.js';
import { tiltShiftFilter, tiltShiftIdle } from './tilt-shift.js';
import { Vignette } from './vignette.js';

/**
 * HD: the "diorama" look of the board, around the enlarged drawings: the light of the weather,
 * a bloom on what shines, tilt-shift and a vignette (the soft shadows are drawn with the units
 * and buildings by the themes, `shadows.ts`). Each can be switched off in `effects.ts`.
 */

/** How much the effects may cost: small screens (phones) get a lighter tilt-shift and bloom. */
export type DioramaQuality = 'full' | 'light';

/** Phones and other small views: the lighter effects (fewer samples, a shorter reach). */
export const dioramaQuality = (cssWidth: number, cssHeight: number): DioramaQuality => (Math.min(cssWidth, cssHeight) < 600 ? 'light' : 'full');

export class Diorama {
  /** Above the board, below the interface: the light's veil and the vignette. */
  readonly overlay = new Container();
  private veil = new Graphics();
  private vignette = new Vignette();
  private tilt: Filter | null;
  private bloom: Filter | null;
  /** What the light and vignette were last fitted to: weather, then view and board sizes (no allocation per frame). */
  private litWeather: Weather | null = null;
  private litPlace = new Float64Array(6);
  private area = new Rectangle();

  /** `world`: the board (lit and tilt-shifted); `glowing`: its layer of tile effects (bloom). */
  constructor(
    private world: Container,
    private glowing: Container,
    quality: DioramaQuality,
    dpr: number,
    private renderer: Renderer,
  ) {
    const light = quality === 'light';
    this.tilt = HD_EFFECTS.tiltShift ? tiltShiftFilter((light ? 5 : 7) * dpr, light ? 8 : 12) : null;
    this.bloom = HD_EFFECTS.bloom ? bloomFilter((light ? 4 : 6) * dpr) : null;
    if (this.tilt) {
      world.filters = [this.tilt];
      world.filterArea = this.area;
    }
    if (this.bloom) glowing.filters = [this.bloom];
    this.overlay.addChild(this.veil);
    if (HD_EFFECTS.vignette) this.overlay.addChild(this.vignette.view);
    renderer.runners.postrender.add(this);
  }

  /**
   * After each frame, the filters let go of the frame's pooled textures: Pixi destroys those when
   * the screen is resized, and warns when a filter's bindings still hold one.
   */
  postrender(): void {
    for (const filter of [this.tilt, this.bloom]) {
      const bindings = filter?.groups[0];
      bindings?.setResource(Texture.EMPTY.source, 1);
      bindings?.setResource(Texture.EMPTY.source.style, 2);
    }
  }

  /**
   * Each frame: the weather's light, and the effects fitted to the view (w x h CSS pixels) and
   * to the board's place in it (`board`, CSS pixels: the light's veil covers the board only).
   */
  update(weather: Weather, w: number, h: number, board: { x: number; y: number; w: number; h: number }): void {
    // The tilt-shift's band is measured on the view, whatever part of it the board covers: the
    // filtered area is the view, in the board's own coordinates (it moves and zooms every frame).
    const { x, y } = this.world.position;
    const { x: sx, y: sy } = this.world.scale;
    this.area.x = -x / sx;
    this.area.y = -y / sy;
    this.area.width = w / sx;
    this.area.height = h / sy;
    // A board wholly inside the sharp band (a phone held upright) needs no tilt-shift pass.
    if (this.tilt) this.tilt.enabled = !tiltShiftIdle(board.y / h, (board.y + board.h) / h);
    const place = this.litPlace;
    if (weather === this.litWeather && place[0] === w && place[1] === h && place[2] === board.x && place[3] === board.y && place[4] === board.w && place[5] === board.h) return;
    this.litWeather = weather;
    place.set([w, h, board.x, board.y, board.w, board.h]);
    const light = weatherLight(weather);
    this.world.tint = HD_EFFECTS.light ? light.tint : 0xffffff;
    this.veil.clear();
    if (HD_EFFECTS.light && light.veil > 0) {
      const x0 = Math.max(0, board.x);
      const y0 = Math.max(0, board.y);
      this.veil.rect(x0, y0, Math.min(w, board.x + board.w) - x0, Math.min(h, board.y + board.h) - y0).fill({ color: light.veilColour, alpha: light.veil });
    }
    this.veil.blendMode = 'add';
    this.vignette.place(w, h);
  }

  /** Back to the plain board (the graphics mode changed during a game). */
  destroy(): void {
    this.renderer.runners.postrender.remove(this);
    this.world.filters = [];
    this.glowing.filters = [];
    this.world.tint = 0xffffff;
    this.world.filterArea = undefined;
    this.overlay.destroy({ children: true });
    this.tilt?.destroy();
    this.bloom?.destroy();
  }
}
