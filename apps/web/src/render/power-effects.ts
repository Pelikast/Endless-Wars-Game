import { Container, Sprite, Texture } from 'pixi.js';
import type { Tile } from '@awm/ai';
import { tilePicture } from './battle/pictures.js';

const FRAME_MS = 1000 / 60;
/** `PowerBonus_ApplyNextUnit`: one more unit every 5 frames. */
const GAP_FRAMES = 5;
/** `TileSpriteTask_Animate`: each of the 8 frames shows until these frame counts. */
const FRAME_ENDS = [3, 6, 9, 12, 14, 16, 18, 20];
/** The effect is 32x32 game pixels over a 16-pixel tile, centred on it. */
const SPRITE_TILES = 2;

/** The frame of the effect shown `frame` frames after it starts, or -1 once over. */
export function effectFrame(frame: number): number {
  return FRAME_ENDS.findIndex((end) => frame < end);
}

/** The effect's 8 frames (32x32 4-bit tiles in rows of 4, one after the other) as textures. */
export function effectTextures(tiles: Uint8Array, palette: Uint16Array): Texture[] {
  return Array.from({ length: FRAME_ENDS.length }, (_, i) => {
    const t = Texture.from(tilePicture(tiles.subarray(i * 512, i * 512 + 512), 4, 4, palette));
    t.source.scaleMode = 'nearest';
    return t;
  });
}

interface Playing {
  tile: Tile;
  start: number;
  view: Sprite | null;
}

/**
 * The effect a power plays on each unit it touches (Dual Strike's `PowerEffect_Start`), one
 * after the other on the board.
 */
export class PowerEffects {
  readonly layer = new Container();
  private playing: Playing[] = [];
  private frames: Texture[] = [];
  private clock = 0;

  /** Plays `frames` (8 textures, 32x32) on each tile in turn. */
  play(frames: Texture[], tiles: Tile[]): void {
    this.clear();
    this.frames = frames;
    this.clock = 0;
    this.playing = tiles.map((tile, i) => ({ tile, start: i * GAP_FRAMES, view: null }));
  }

  step(dtMs: number, size: number): void {
    if (!this.playing.length) return;
    this.clock += dtMs / FRAME_MS;
    for (const p of this.playing) {
      const frame = effectFrame(Math.floor(this.clock - p.start));
      if (this.clock < p.start || frame < 0) {
        if (p.view) p.view.visible = false;
        continue;
      }
      if (!p.view) {
        p.view = new Sprite();
        p.view.anchor.set(0.5);
        this.layer.addChild(p.view);
      }
      p.view.visible = true;
      p.view.texture = this.frames[frame] ?? Texture.EMPTY;
      p.view.width = p.view.height = size * SPRITE_TILES;
      p.view.position.set(Math.round((p.tile[0] + 0.5) * size), Math.round((p.tile[1] + 0.5) * size));
    }
    const last = this.playing[this.playing.length - 1]!;
    if (this.clock - last.start >= FRAME_ENDS[FRAME_ENDS.length - 1]!) this.clear();
  }

  get busy(): boolean {
    return this.playing.length > 0;
  }

  private clear(): void {
    for (const p of this.playing) p.view?.destroy();
    this.playing = [];
  }
}
