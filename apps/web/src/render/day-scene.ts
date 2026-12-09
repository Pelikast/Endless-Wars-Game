import { dayAt, dayFrames, type DayFrame } from './day/timeline.js';
import type { DayPictures } from './day/pictures.js';
import { H as SCREEN_H, W } from './power/pictures.js';
import { SceneClock, sceneCanvas } from './scene-clock.js';
import { fitScreen } from './screen-fit.js';

const BAND = 256;
/**
 * The game's 192-line screen cuts the disc at its top and bottom; over our larger map the cut
 * would show as hard edges, so the canvas is the disc's full height with the screen in its middle.
 */
const H = BAND;
const TOP = (H - SCREEN_H) / 2;

/**
 * The "DAY N" banner at the start of a turn, over the map, which stays visible under it
 * (`timeline.ts` says what each frame shows). A tap skips it, like the game's A, B or touch.
 */
export class DayScene {
  readonly el: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly clock: SceneClock;
  private scale = 0;

  constructor(private readonly pictures: DayPictures) {
    ({ el: this.el, canvas: this.canvas, ctx: this.ctx } = sceneCanvas('day-scene', W, H));
    this.clock = new SceneClock(dayFrames(pictures.sprites.length));
    this.draw();
  }

  get done(): boolean {
    return this.clock.done;
  }

  update(dtMs: number): void {
    if (this.done) return;
    this.scale = fitScreen(this.el, this.canvas, W, H, this.scale);
    if (this.clock.advance(dtMs)) this.draw();
  }

  skip(): void {
    this.clock.done = true;
  }

  private draw(): void {
    const f = dayAt(this.pictures.sprites.length, this.clock.frame);
    const g = this.ctx;
    g.clearRect(0, 0, W, H);
    if (f) this.drawFrame(g, f);
  }

  private drawFrame(g: CanvasRenderingContext2D, f: DayFrame): void {
    const [sx, sy] = f.scroll;
    // The layer wraps round horizontally; above and below the disc its rows are cleared (`DayBanner_RefreshLayer`).
    const x = -(((sx % BAND) + BAND) % BAND);
    g.globalAlpha = f.alpha;
    g.drawImage(this.pictures.band, x, TOP - sy);
    g.drawImage(this.pictures.band, x + BAND, TOP - sy);
    g.globalAlpha = 1;
    this.pictures.sprites.forEach((s, i) => {
      const scale = f.sprites[i];
      if (!scale) return;
      const { width: w, height: h } = s.image;
      // Affine sprites scale about their centre.
      const dw = Math.max(1, Math.round(w * scale[0]));
      const dh = Math.max(1, Math.round(h * scale[1]));
      g.drawImage(s.image, Math.round(s.x + (w - dw) / 2), TOP + Math.round(s.y + (h - dh) / 2), dw, dh);
    });
  }
}
