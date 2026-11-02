import { CanvasTexture, ClampToEdgeWrapping, Group, LinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, RepeatWrapping, type Texture } from 'three';
import type { Landscape } from '@awm/engine';
import type { BattleKit } from '@awm/rom';
import { backgroundShift, paintSky } from '../../battle/background.js';
import { W } from '../../battle/screen.js';
import type { BattleSideSpec } from '../../battle/spec.js';
import { sharpTexture } from '../pictures.js';
import type { BattleScreen } from './camera.js';

/**
 * The battle screen's skies in the HD-2D battle: the farthest layer, carried with the camera (a
 * sky does not move as one walks by), each half the sky of its side exactly where the battle
 * screen shows it in its box (the clouds of a flying side down to the bottom), scrolling as on the
 * battle screen; beyond the box its edge rows fade into their average colour. The backdrops stand
 * nearer, on the table (`backdrop.ts`), and slide across it as the camera moves.
 */

/** How far in front of the camera the sky hangs (tiles: within its far plane, beyond everything else). */
const SKY_DISTANCE = 300;

/**
 * Rows over which a sky fades, past its top and its bottom, into its edge row's average colour,
 * which carries on beyond: the picture mirrored there, its contrast fading out (rather than its
 * edge columns drawn out into stripes, above it, and below it where a flying side has no backdrop
 * in front).
 */
const FADE_ROWS = 24;

/** Sky picture `c` with `FADE_ROWS` more at its top and at its bottom. */
function heighten(c: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = c.width;
  out.height = c.height + 2 * FADE_ROWS;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(c, 0, FADE_ROWS);
  const picture = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  fade(ctx, picture, c.width, c.height, true);
  fade(ctx, picture, c.width, c.height, false);
  return out;
}

/** Paints the fade above (`top`) or below the picture (`width` x `rows` RGBA pixels) on `ctx`. */
function fade(ctx: CanvasRenderingContext2D, picture: Uint8ClampedArray, width: number, rows: number, top: boolean): void {
  const edge = top ? 0 : rows - 1;
  const mean = [0, 1, 2].map((k) => {
    let sum = 0;
    for (let x = 0; x < width; x++) sum += picture[(edge * width + x) * 4 + k]!;
    return sum / width;
  });
  const img = ctx.createImageData(width, FADE_ROWS);
  for (let y = 0; y < FADE_ROWS; y++) {
    // Rows away from the picture: 1 next to it; the picture's row as far inside it, mirrored.
    const away = top ? FADE_ROWS - y : y + 1;
    const k = 1 - away / FADE_ROWS;
    const from = Math.min(rows - 1, top ? away - 1 : rows - away);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const p = (from * width + x) * 4;
      for (let ch = 0; ch < 3; ch++) img.data[o + ch] = mean[ch]! + (picture[p + ch]! - mean[ch]!) * k;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, top ? 0 : FADE_ROWS + rows);
}

/** How wide the two halves' skies blend into each other across the middle (battle screen pixels). */
const BLEND = 64;

interface Half {
  mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  texture: Texture;
  /** Battle screen rows of its picture (fade rows left out). */
  rows: number;
  scroll: (t: number) => number;
}

/** A ramp from clear to opaque (two texels, filtered linearly), for the right half's edge over the left. */
function ramp(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 1;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = '#fff';
  ctx.fillRect(1, 0, 1, 1);
  const t = new CanvasTexture(c);
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  return t;
}

export class Sky {
  /** Hung on the camera. */
  readonly group = new Group();
  private readonly halves: Half[];
  private readonly ramp = ramp();

  constructor(kit: BattleKit, landscape: Landscape | undefined, sides: readonly [BattleSideSpec, BattleSideSpec]) {
    this.halves = sides.map((spec, i) => {
      const painted = document.createElement('canvas');
      paintSky(painted, kit, landscape, spec);
      const texture = sharpTexture(heighten(painted));
      texture.wrapS = RepeatWrapping;
      texture.wrapT = ClampToEdgeWrapping;
      // The right half lies over the left one where they meet, fading in across the middle.
      const material = new MeshBasicMaterial({ map: texture, fog: false, depthWrite: false, ...(i === 1 ? { alphaMap: this.ramp, transparent: true } : {}) });
      const mesh = new Mesh(new PlaneGeometry(1, 1), material);
      // Drawn first: everything else stands in front.
      mesh.renderOrder = i === 0 ? -3 : -2;
      this.group.add(mesh);
      return { mesh, texture, rows: painted.height, scroll: (t: number) => backgroundShift(spec, t) * (i === 0 ? 1 : -1) };
    });
  }

  /**
   * Fills the view of `screen` (vertical field `fov`) at the battle's frame `t`: each half its
   * side's sky, placed and scaled as in the battle screen's box on a wide screen; upright, as wide
   * as the screen, its picture's foot at `horizon` (CSS pixels from the top: behind the
   * backdrops), its top colour carried on up to the top; the two halves blend across the middle.
   */
  fit(screen: BattleScreen, fov: number, t: number, horizon: number): void {
    const viewH = 2 * SKY_DISTANCE * Math.tan((fov * Math.PI) / 360);
    const viewW = (viewH * screen.viewW) / screen.viewH;
    // CSS pixels per battle screen pixel.
    const px = (screen.upright ? screen.viewW : screen.boxW) / W;
    // Each half reaches half the blend past the middle (CSS pixels, then the plane's units).
    const past = (BLEND / 2) * px;
    const width = screen.viewW / 2 + past;
    const across = width / px / W;
    this.halves.forEach((h, i) => {
      h.mesh.scale.set((width / screen.viewW) * viewW, viewH, 1);
      h.mesh.position.set(((i === 0 ? -1 : 1) * (screen.viewW / 2 - past) * viewW) / screen.viewW / 2, 0, -SKY_DISTANCE);
      const rows = h.rows + 2 * FADE_ROWS;
      const reach = past / px / W;
      // The left half's sky ends at the middle (its column 128), the right half's starts there, as on the battle screen.
      h.texture.repeat.set(across, screen.viewH / px / rows);
      h.texture.offset.x = (i === 0 ? 0.5 + reach - across : 0.5 - reach) + h.scroll(t) / W;
      // Rows count down from the picture's top; textures run up from its bottom.
      // The picture's row at the view's top: the box's (wide), or its foot at the horizon (upright).
      const top = screen.upright ? h.rows - horizon / px : -screen.boxTop / px;
      h.texture.offset.y = 1 - (FADE_ROWS + top + screen.viewH / px) / rows;
    });
    // The ramp's two texel centres (0.25 and 0.75) span the blend at the right half's left edge.
    this.ramp.repeat.x = (0.5 * width) / (2 * past);
    this.ramp.offset.x = 0.25;
  }

  dispose(): void {
    for (const h of this.halves) {
      h.mesh.geometry.dispose();
      h.mesh.material.dispose();
      h.texture.dispose();
    }
    this.ramp.dispose();
  }
}
