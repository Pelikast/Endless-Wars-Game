import { METEOR_FRAMES, METEOR_SIZE, rgb555, type BoltKit, type MeteorKit } from '@awm/rom';
import { tilePicture } from '../battle/pictures.js';
import { drawnAnimation } from '../explosion/pictures.js';
import { texture } from '../sprite-cells.js';
import type { TileAnimation } from '../tile-effects.js';
import { sheetAnimation } from './pictures.js';
import { BOLT_FADE_IN, BOLT_FADE_OUT, BOLT_HOLD, boltFade, meteorFlight, METEOR_STAY } from './strike-motion.js';

/** Game pixels in a map tile. */
const TILE = 16;

/**
 * The pictures of the powers that strike the map: Dual Strike's bolt, AW1/AW2's meteor, made
 * once per kit. Without the ROM that holds one there is none (the show plays our explosion).
 */
export class StrikePictures {
  private boltAnim: TileAnimation | null = null;
  private meteorTexture: TileAnimation['textures'] | null = null;

  constructor(
    private readonly bolt: BoltKit | undefined,
    private readonly meteor: MeteorKit | undefined,
  ) {}

  get hasBolt(): boolean {
    return !!this.bolt;
  }

  get hasMeteor(): boolean {
    return !!this.meteor;
  }

  /**
   * The bolt over its tile (`ExMachinaBolt_ScrollPicture`), blended in, held, then out. The game
   * adds it to the map: each colour becomes as opaque as it is bright, which looks the same over
   * the map and stands up on the HD-2D board too.
   */
  boltStrike(): TileAnimation | null {
    const b = this.bolt;
    if (!b) return null;
    this.boltAnim ??= {
      textures: [texture(glowCanvas(b))],
      steps: [[BOLT_FADE_IN + BOLT_HOLD + BOLT_FADE_OUT, 0]],
      origin: [b.origin[0] + TILE / 2, b.origin[1] + TILE],
      alpha: boltFade(),
    };
    return this.boltAnim;
  }

  /** The bolt's impact on the tile's centre (`ExMachinaBolt_PlayAnim`); our explosion without the kit. */
  boltImpact(): TileAnimation {
    return (this.bolt && sheetAnimation(this.bolt.impact, 0, 'centre')) ?? drawnAnimation(false);
  }

  /** The meteor flying onto its tile from `dx` pixels across, then staying while the map shakes. */
  meteorFall(dx: number): TileAnimation | null {
    const m = this.meteor;
    if (!m) return null;
    this.meteorTexture ??= [texture(tilePicture(m.tiles, METEOR_SIZE / 8, METEOR_SIZE / 8, m.palette))];
    const { offsets, zoom } = meteorFlight(dx);
    return { textures: this.meteorTexture, steps: [[METEOR_FRAMES + METEOR_STAY, 0]], origin: [METEOR_SIZE / 2, METEOR_SIZE / 2], offsets, zoom };
  }
}

/** The bolt's picture with each pixel as opaque as its colour is bright (an additive layer drawn by blending). */
function glowCanvas(b: BoltKit): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = b.width;
  c.height = b.height;
  const img = new ImageData(b.width, b.height);
  for (let i = 0; i < b.picture.length; i++) {
    const v = b.picture[i] ?? 0;
    if (!v) continue;
    const [r, g, bl] = rgb555(b.palette[v] ?? 0);
    const a = Math.max(r, g, bl);
    if (a) img.data.set([(r * 255) / a, (g * 255) / a, (bl * 255) / a, a], i * 4);
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}
