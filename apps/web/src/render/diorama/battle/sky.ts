import { ClampToEdgeWrapping, Group, Mesh, MeshBasicMaterial, PlaneGeometry, RepeatWrapping, type Texture } from 'three';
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

interface Half {
  mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  texture: Texture;
  /** Battle screen rows of its picture (fade rows left out). */
  rows: number;
  scroll: (t: number) => number;
}

export class Sky {
  /** Hung on the camera. */
  readonly group = new Group();
  private readonly halves: Half[];

  constructor(kit: BattleKit, landscape: Landscape | undefined, sides: readonly [BattleSideSpec, BattleSideSpec]) {
    this.halves = sides.map((spec, i) => {
      const painted = document.createElement('canvas');
      paintSky(painted, kit, landscape, spec);
      const texture = sharpTexture(heighten(painted));
      texture.wrapS = RepeatWrapping;
      texture.wrapT = ClampToEdgeWrapping;
      const mesh = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: texture, fog: false, depthWrite: false }));
      // Drawn first: everything else stands in front.
      mesh.renderOrder = -2;
      this.group.add(mesh);
      return { mesh, texture, rows: painted.height, scroll: (t: number) => backgroundShift(spec, t) * (i === 0 ? 1 : -1) };
    });
  }

  /** Fills the view of `screen` (vertical field `fov`) at the battle's frame `t`: each half its side's sky, placed and scaled as in the box. */
  fit(screen: BattleScreen, fov: number, t: number): void {
    const viewH = 2 * SKY_DISTANCE * Math.tan((fov * Math.PI) / 360);
    const viewW = (viewH * screen.viewW) / screen.viewH;
    // CSS pixels per battle screen pixel, and the box's top in battle screen rows (negative: above it).
    const px = screen.boxW / W;
    const top = -(screen.viewH - screen.boxH) / 2 / px;
    this.halves.forEach((h, i) => {
      h.mesh.scale.set(viewW / 2, viewH, 1);
      h.mesh.position.set(((i === 0 ? -1 : 1) * viewW) / 4, 0, -SKY_DISTANCE);
      const across = screen.viewW / 2 / px / W;
      const rows = h.rows + 2 * FADE_ROWS;
      // The left half's sky ends at the middle (its column 128), the right half's starts there, as on the battle screen.
      h.texture.repeat.set(across, screen.viewH / px / rows);
      h.texture.offset.x = (i === 0 ? 0.5 - across : 0.5) + h.scroll(t) / W;
      // Rows count down from the picture's top; textures run up from its bottom.
      h.texture.offset.y = 1 - (FADE_ROWS + top + screen.viewH / px) / rows;
    });
  }

  dispose(): void {
    for (const h of this.halves) {
      h.mesh.geometry.dispose();
      h.mesh.material.dispose();
      h.texture.dispose();
    }
  }
}
