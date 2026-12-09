/** What the day banner, capture and power cut-in scenes share: their canvas over the stage, and their 60 fps timeline clock. */

/** One frame of the consoles' 60 Hz screen. */
const FRAME_MS = 1000 / 60;

/** A scene's element (its CSS class) holding a w x h canvas drawn without smoothing. */
export function sceneCanvas(className: string, w: number, h: number): { el: HTMLDivElement; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const el = document.createElement('div');
  el.className = className;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  el.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return { el, canvas, ctx };
}

/** Steps a timeline of `frames` game frames by the milliseconds that pass, whatever the display's rate. */
export class SceneClock {
  frame = 0;
  private acc = 0;
  done = false;

  constructor(private readonly frames: number) {}

  /** Nothing has played yet (no time has been counted). */
  get atStart(): boolean {
    return this.frame === 0 && this.acc === 0;
  }

  /**
   * Counts `dtMs`; `onFrame` runs for each frame stepped into, the last one included. True when
   * the scene moved on and still plays (it must be drawn again).
   */
  advance(dtMs: number, onFrame?: (frame: number) => void): boolean {
    this.acc += dtMs;
    let stepped = false;
    while (this.acc >= FRAME_MS && !this.done) {
      this.acc -= FRAME_MS;
      this.frame++;
      stepped = true;
      if (this.frame >= this.frames) this.done = true;
      onFrame?.(this.frame);
    }
    return stepped && !this.done;
  }
}
