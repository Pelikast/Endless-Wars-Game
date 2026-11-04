import { Container, Sprite, Texture } from 'pixi.js';
import type { Tile } from '@awm/ai';

const FRAME_MS = 1000 / 60;
/** Game pixels in a map tile. */
const TILE_PX = 16;

/** An animation played on a map tile: its pictures, `[frames, picture]` steps, and where the tile's anchor sits in them. */
export interface TileAnimation {
  readonly textures: readonly Texture[];
  readonly steps: readonly (readonly [number, number])[];
  /** The game pixel of the pictures drawn at the tile's bottom centre (`TileEffectTask_Update`: x * 16 + 8, y * 16 + 16). */
  readonly origin: readonly [number, number];
  /** Scale about the origin on each frame from the start, the last one held (none: 1). */
  readonly zoom?: readonly number[];
  /** Game pixels the pictures move from the tile on each frame from the start, the last one held (a missile rising or falling). */
  readonly offsets?: readonly (readonly [number, number])[];
  /** Opacity on each frame from the start, the last one held (none: 1): a picture blended in and out. */
  readonly alpha?: readonly number[];
}

/** Frames an animation lasts. */
export const lengthOf = (steps: TileAnimation['steps']) => steps.reduce((n, [frames]) => n + frames, 0);

/** `steps` repeated until they cover `frames` frames (the last one cut short): a looping animation played for a while. */
export function loopedSteps(steps: TileAnimation['steps'], frames: number): [number, number][] {
  const out: [number, number][] = [];
  const cycle = lengthOf(steps);
  if (!cycle) return out;
  for (let left = frames; left > 0; ) {
    for (const [n, picture] of steps) {
      if (left <= 0) break;
      out.push([Math.min(n, left), picture]);
      left -= n;
    }
  }
  return out;
}

/** The picture an animation shows `frame` frames after it starts, or -1 once it is over (nothing is held). */
export function stepAt(steps: TileAnimation['steps'], frame: number): number {
  if (frame < 0) return -1;
  let left = frame;
  for (const [frames, picture] of steps) {
    if (left < frames) return picture;
    left -= frames;
  }
  return -1;
}

/** A per-frame value of an animation on `frame`, its last one held, `none` without values. */
function held<T>(values: readonly T[] | undefined, frame: number, none: T): T {
  return values?.length ? (values[Math.min(frame, values.length - 1)] ?? none) : none;
}

interface Playing {
  anim: TileAnimation;
  tile: Tile;
  start: number;
  view: Sprite | null;
  /** Shown until the animation starts (a destroyed unit until its explosion). */
  until: Container | null;
  ended?: () => void;
}

/** Animations on map tiles (power effects, explosions), each from its own start, on the board's clock. */
export class TileEffects {
  readonly layer = new Container();
  private playing: Playing[] = [];
  private clock = 0;

  /**
   * Plays `anim` on `tile`, `delay` frames from now; `until` shows on the board before it
   * starts, `ended` runs when it is over.
   */
  play(anim: TileAnimation, tile: Tile, delay = 0, until: Container | null = null, ended?: () => void): void {
    if (until) this.layer.addChild(until);
    this.playing.push({ anim, tile, start: this.clock + delay, view: null, until, ...(ended ? { ended } : {}) });
  }

  step(dtMs: number, size: number): void {
    if (!this.playing.length) return;
    this.clock += dtMs / FRAME_MS;
    const scale = size / TILE_PX;
    for (const p of this.playing) {
      const frame = Math.floor(this.clock - p.start);
      if (frame < 0) continue;
      p.until?.destroy({ children: true });
      p.until = null;
      const picture = stepAt(p.anim.steps, frame);
      if (picture < 0) continue;
      p.view ??= this.layer.addChild(new Sprite());
      const texture = p.anim.textures[picture] ?? Texture.EMPTY;
      p.view.texture = texture;
      const zoom = held(p.anim.zoom, frame, 1);
      p.view.alpha = held(p.anim.alpha, frame, 1);
      const px = scale * zoom;
      p.view.width = texture.width * px;
      p.view.height = texture.height * px;
      const [ox, oy] = p.anim.origin;
      const [dx, dy] = held(p.anim.offsets, frame, [0, 0] as const);
      p.view.position.set(Math.round((p.tile[0] + 0.5) * size + dx * scale - ox * px), Math.round((p.tile[1] + 1) * size + dy * scale - oy * px));
    }
    this.playing = this.playing.filter((p) => {
      if (this.clock - p.start < lengthOf(p.anim.steps)) return true;
      p.view?.destroy();
      p.ended?.();
      return false;
    });
  }

  get busy(): boolean {
    return this.playing.length > 0;
  }

  /** Stops every animation at once, without running their ends (the action they belong to was taken back). */
  clear(): void {
    for (const p of this.playing) {
      p.view?.destroy();
      p.until?.destroy({ children: true });
    }
    this.playing = [];
  }
}
