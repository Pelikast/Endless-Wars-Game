import { CanvasTexture, Group, Mesh, MeshBasicMaterial, NearestFilter, PlaneGeometry, SRGBColorSpace, type BufferGeometry } from 'three';
import type { Tile } from '@awm/ai';
import type { TileMark } from '../overlay-marks.js';
import { TILE_PX, WATER_LEVEL, type Relief } from './relief.js';
import { paintOutlined } from './glyphs.js';
import { groundGeometry } from './terrain.js';

/**
 * What the flat board paints over the ground, laid on the diorama's relief: the fog, a unit's
 * reach and threat, targets, the path, in pixels of the games' size (16 per tile); the cursor's
 * corners and the dialogue's arrows above it.
 */
export class Overlay {
  readonly group = new Group();
  private readonly canvas = document.createElement('canvas');
  private readonly texture = new CanvasTexture(this.canvas);
  private readonly sheet = new Mesh<BufferGeometry, MeshBasicMaterial>(undefined, new MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  private readonly cursor = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: cornersTexture(), transparent: true, depthTest: false, depthWrite: false }));
  private readonly arrows: Mesh<PlaneGeometry, MeshBasicMaterial>[] = [];
  private readonly arrowMaterial = new MeshBasicMaterial({ map: arrowTexture(), alphaTest: 0.5 });
  /** What the sheet was painted for: the controller's version, the units' drawing, the cursor. */
  private painted = [-1, -1, -1, -1];

  constructor(
    /** Height of what stands at (x, z) tiles. */
    private readonly stand: (x: number, z: number) => number,
  ) {
    this.texture.magFilter = NearestFilter;
    this.texture.colorSpace = SRGBColorSpace;
    this.sheet.renderOrder = 3;
    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.renderOrder = 10;
    this.group.add(this.sheet, this.cursor);
  }

  /** Lays the sheet over `relief` (and the water). */
  build(relief: Relief, width: number, height: number): void {
    this.sheet.geometry?.dispose();
    this.sheet.geometry = groundGeometry(relief, width, height, WATER_LEVEL, 0.006);
    this.canvas.width = width * TILE_PX;
    this.canvas.height = height * TILE_PX;
    this.painted[0] = -1;
  }

  /**
   * Paints the marks again when the controller (`version`), the units (`drawn`) or the cursor
   * changed: fog `shade` per tile, the tiles marked, the path.
   */
  paint(version: number, drawn: number, cx: number, cy: number, width: number, shade: Float32Array, marks: () => readonly TileMark[], path: () => readonly Tile[] | null): void {
    const p = this.painted;
    if (p[0] === version && p[1] === drawn && p[2] === cx && p[3] === cy) return;
    p[0] = version;
    p[1] = drawn;
    p[2] = cx;
    p[3] = cy;
    const ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const at = (i: number): [number, number] => [(i % width) * TILE_PX, Math.floor(i / width) * TILE_PX];
    for (let i = 0; i < shade.length; i++) {
      if (!shade[i]) continue;
      ctx.fillStyle = `rgba(0,0,0,${shade[i]})`;
      ctx.fillRect(...at(i), TILE_PX, TILE_PX);
    }
    for (const m of marks()) {
      const [x, y] = at(m.tile);
      ctx.fillStyle = css(m.color, m.alpha);
      ctx.fillRect(x, y, TILE_PX, TILE_PX);
      // A pixel frame inside each tile keeps the grid readable on the relief.
      ctx.fillStyle = css(m.color, Math.min(1, m.alpha + (m.outlined ? 0.55 : 0.25)));
      ctx.fillRect(x, y, TILE_PX, 1);
      ctx.fillRect(x, y + TILE_PX - 1, TILE_PX, 1);
      ctx.fillRect(x, y + 1, 1, TILE_PX - 2);
      ctx.fillRect(x + TILE_PX - 1, y + 1, 1, TILE_PX - 2);
    }
    const steps = path();
    if (steps) paintPath(ctx, steps);
    this.texture.needsUpdate = true;
  }

  /** The cursor's corners on its tile (pulsing; none: hidden) and the arrows over the tiles `marks`, facing a camera turned by `yaw`. */
  place(cursor: Tile | null, clock: number, marks: readonly { x: number; y: number }[], yaw: number): void {
    this.cursor.visible = !!cursor;
    if (cursor) {
      const pulse = 1.12 + 0.05 * Math.sin(clock / 180);
      this.cursor.position.set(cursor[0] + 0.5, this.stand(cursor[0] + 0.5, cursor[1] + 0.5) + 0.02, cursor[1] + 0.5);
      this.cursor.scale.set(pulse, pulse, 1);
    }
    while (this.arrows.length < marks.length) {
      const g = new PlaneGeometry(0.5, 0.5);
      g.translate(0, 0.25, 0);
      this.group.add(this.arrows[this.arrows.push(new Mesh(g, this.arrowMaterial)) - 1]!);
    }
    this.arrows.forEach((a, i) => {
      const m = marks[i];
      a.visible = !!m;
      if (!m) return;
      a.position.set(m.x + 0.5, this.stand(m.x + 0.5, m.y + 0.5) + 1.05 + 0.12 * Math.sin(clock / 160), m.y + 0.5);
      a.rotation.y = yaw;
    });
  }

  dispose(): void {
    this.sheet.geometry?.dispose();
    this.sheet.material.dispose();
    this.texture.dispose();
    this.cursor.geometry.dispose();
    this.cursor.material.map?.dispose();
    this.cursor.material.dispose();
    for (const a of this.arrows) a.geometry.dispose();
    this.arrowMaterial.map?.dispose();
    this.arrowMaterial.dispose();
  }
}

const css = (color: number, alpha: number) => `rgba(${color >> 16},${(color >> 8) & 255},${color & 255},${alpha})`;

/** The path: a 3-pixel white line through the tiles' middles, an orange dot at its end. */
function paintPath(ctx: CanvasRenderingContext2D, path: readonly Tile[]): void {
  const mid = (v: number) => v * TILE_PX + TILE_PX / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (let k = 1; k < path.length; k++) {
    const [ax, ay] = path[k - 1]!;
    const [bx, by] = path[k]!;
    const x0 = Math.min(mid(ax), mid(bx)) - 1;
    const y0 = Math.min(mid(ay), mid(by)) - 1;
    ctx.fillRect(x0, y0, Math.abs(mid(bx) - mid(ax)) + 3, Math.abs(mid(by) - mid(ay)) + 3);
  }
  const [ex, ey] = path[path.length - 1]!;
  ctx.fillStyle = '#181830';
  ctx.fillRect(mid(ex) - 3, mid(ey) - 3, 7, 7);
  ctx.fillStyle = '#ff7a00';
  ctx.fillRect(mid(ex) - 2, mid(ey) - 2, 5, 5);
}

/** Our cursor: four white corners outlined in night blue, on a 20-pixel square (a tile and a bit). */
function cornersTexture(): CanvasTexture {
  const n = 20;
  const on = new Uint8Array(n * n);
  for (let k = 1; k < 7; k++) {
    for (const t of [1, 2]) {
      for (const [x, y] of [[k, t], [t, k]] as const) {
        // The same L in each corner, mirrored.
        for (const [mx, my] of [[x, y], [n - 1 - x, y], [x, n - 1 - y], [n - 1 - x, n - 1 - y]] as const) on[my * n + mx] = 1;
      }
    }
  }
  return sharp(paintOutlined(on, n, n, '#f8f8f8', '#181830'));
}

/** Our dialogue arrow: orange, pointing down, outlined. */
function arrowTexture(): CanvasTexture {
  const rows = ['..#####..', '..#ooo#..', '..#ooo#..', '###ooo###', '#ooooooo#', '.#ooooo#.', '..#ooo#..', '...#o#...', '....#....'];
  const c = document.createElement('canvas');
  c.width = 9;
  c.height = 9;
  const ctx = c.getContext('2d')!;
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      ctx.fillStyle = ch === '#' ? '#181830' : '#ffa21a';
      ctx.fillRect(x, y, 1, 1);
    }),
  );
  return sharp(c);
}

function sharp(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.magFilter = NearestFilter;
  t.colorSpace = SRGBColorSpace;
  return t;
}
