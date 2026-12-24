import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, Mesh, MeshLambertMaterial, NearestFilter, PlaneGeometry, RepeatWrapping, SRGBColorSpace, type Material } from 'three';
import type { Container } from 'pixi.js';
import type { GameState, TerrainId } from '@awm/engine';
import { clearDrawnShadows, liquidPixels, paintGlow, paintGround, type Liquid } from './ground.js';
import { sharpTexture } from './pictures.js';
import { buildRelief, heightAt, SUBDIVISIONS, WATER_LEVEL, type Relief } from './relief.js';
import type { DrawnShadows } from '../drawn-shadow.js';

/** Bottom of the diorama's block, where it stands on the table. */
export const BASE_Y = -1.1;
/** A building's plinth: its side (tiles) and how far its top stands above the ground. */
const PLINTH_SIDE = 0.84;
const PLINTH_RISE = 0.09;
const PLINTHS = new Set<TerrainId>(['city', 'base', 'airport', 'port', 'hq', 'lab', 'comTower', 'silo', 'siloUsed']);
/** The table's side (tiles): to the horizon, the camera seeing past any edge from low down (the fog fades it out). */
const HORIZON = 4000;
/** How much lava shines of its own colours: it keeps them in the shade and glows a little in the sun (the bloom catches it). */
const LAVA_GLOW = 0.15;

/**
 * The diorama's land: the ground's picture on its relief (lava glowing in it), the buildings'
 * plinths, the block's earth and glass sides, and the table it stands on. Rebuilt when the
 * ground's picture or the terrain changes (a capture repaints a building's ground, a broken seam
 * changes the relief, the snow turns lava to water).
 */
export class Terrain {
  readonly group = new Group();
  relief: Relief | null = null;
  private readonly atlas = document.createElement('canvas');
  private readonly atlasTexture = sharpTexture(this.atlas);
  /** Lava's own light: the ground's picture where it shows lava, black elsewhere (1 black pixel without lava). */
  private readonly glow = blackPixel();
  private readonly glowTexture = sharpTexture(this.glow);
  private readonly groundMaterial = new MeshLambertMaterial({ map: this.atlasTexture, emissive: 0xffffff, emissiveIntensity: LAVA_GLOW, emissiveMap: this.glowTexture });
  private readonly stone = new MeshLambertMaterial({ color: 0xd8d0bc, side: DoubleSide });
  private readonly earth = new MeshLambertMaterial({ map: strata(), vertexColors: true, side: DoubleSide });
  private readonly glass = new MeshLambertMaterial({ color: 0x2a6fb0, transparent: true, opacity: 0.55, side: DoubleSide, depthWrite: false });
  private readonly table = new Mesh(new PlaneGeometry(1, 1), new MeshLambertMaterial({ color: 0x3a2c22 }));
  private meshes: Mesh[] = [];
  private paintedFor: Container | null = null;
  private reliefKey = '';
  /** The water's pixels the relief was built from. */
  private water: Uint8Array = new Uint8Array(0);
  /** Per tile, the top of its plinth (none: -Infinity). */
  private plinthTop = new Float32Array(0);
  private width = 0;

  constructor(
    /** The colours the theme paints drawings' shadows with (`BoardTheme.drawnShadows`). */
    private readonly drawnShadows: DrawnShadows | undefined,
    /** Stands on its own table (a battle's two plinths share one). */
    table = true,
  ) {
    this.table.rotation.x = -Math.PI / 2;
    this.table.scale.set(HORIZON, HORIZON, 1);
    // Shadows fall on the board's top only: what stands near an edge casts nothing on the table.
    if (table) this.group.add(this.table);
  }

  /** Follows the board's terrain layer (`layer`, drawn at `tileSize`): repaints the ground, rebuilds the relief if it changed. */
  update(layer: Container, tileSize: number, s: GameState): boolean {
    const theme = layer.children[0];
    if (!theme || theme === this.paintedFor || !tileSize) return false;
    this.paintedFor = theme;
    paintGround(this.atlas, layer, tileSize, s.width, s.height);
    if (this.drawnShadows?.length) clearDrawnShadows(this.atlas, this.drawnShadows);
    this.atlasTexture.needsUpdate = true;
    const { width, height } = this.atlas;
    const picture = this.atlas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const liquid = liquidPixels(picture, s);
    this.paintGlow(picture, liquid, width, height);
    // Lava neither sinks nor takes the water's surface: it lies flat and glows.
    const water = liquid.lava ? new Uint8Array(liquid.pixels.length) : liquid.pixels;
    const key = s.tiles.map((t) => t.terrain).join();
    // The water's outline is the pictures' own: new pictures may draw it elsewhere on the same terrain.
    if (key !== this.reliefKey || water.length !== this.water.length || water.some((v, i) => v !== this.water[i])) {
      this.reliefKey = key;
      this.water = water;
      this.build(s, water);
    }
    return true;
  }

  /** Height a drawing standing at (x, z) tiles stands on: the ground, a building's plinth or the water. */
  standHeight(x: number, z: number): number {
    if (!this.relief) return 0;
    const tile = Math.floor(z) * this.width + Math.floor(x);
    const top = x >= 0 && z >= 0 && x < this.width ? (this.plinthTop[tile] ?? -Infinity) : -Infinity;
    return Math.max(heightAt(this.relief, x, z), WATER_LEVEL, top);
  }

  /** Paints lava's glow from the ground's `picture` (`width` x `height`), or blacks it out without lava. */
  private paintGlow(picture: Uint8ClampedArray, liquid: Liquid, width: number, height: number): void {
    if (!liquid.lava && this.glow.width === 1) return;
    const [w, h] = liquid.lava ? [width, height] : [1, 1];
    // A texture keeps the size it was first sent to the GPU with: a new size needs a new one.
    if (w !== this.glow.width || h !== this.glow.height) this.glowTexture.dispose();
    paintGlow(this.glow, picture, liquid.lava ? liquid.pixels : new Uint8Array(1), w, h);
    this.glowTexture.needsUpdate = true;
  }

  /** Builds the relief from the map's terrain and the ground pixels that show `water`. */
  private build(s: GameState, water: Uint8Array): void {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    const relief = buildRelief(s.width, s.height, s.tiles.map((t) => t.terrain), water);
    this.relief = relief;
    this.width = s.width;
    const ground = new Mesh(groundGeometry(relief, s.width, s.height), this.groundMaterial);
    ground.receiveShadow = true;
    const plinths = this.plinths(s, relief);
    const [earth, glass] = sideGeometries(relief);
    this.meshes = [ground, plinths, new Mesh(earth, this.earth), new Mesh(glass, this.glass)];
    plinths.castShadow = true;
    plinths.receiveShadow = true;
    for (const m of this.meshes) this.group.add(m);
    this.table.position.set(s.width / 2, BASE_Y, s.height / 2);
  }

  /** A low block under each building, its top showing the ground picture of its tile. */
  private plinths(s: GameState, relief: Relief): Mesh {
    this.plinthTop = new Float32Array(s.tiles.length).fill(-Infinity);
    const pos: number[] = [];
    const uv: number[] = [];
    const sides: number[] = [];
    const half = PLINTH_SIDE / 2;
    for (let i = 0; i < s.tiles.length; i++) {
      if (!PLINTHS.has(s.tiles[i]!.terrain)) continue;
      const x = (i % s.width) + 0.5;
      const z = Math.floor(i / s.width) + 0.5;
      const top = Math.max(0, heightAt(relief, x, z)) + PLINTH_RISE;
      this.plinthTop[i] = top;
      const [x0, x1, z0, z1] = [x - half, x + half, z - half, z + half];
      const u = (vx: number) => vx / s.width;
      const v = (vz: number) => 1 - vz / s.height;
      pos.push(x0, top, z0, x0, top, z1, x1, top, z1, x0, top, z0, x1, top, z1, x1, top, z0);
      uv.push(u(x0), v(z0), u(x0), v(z1), u(x1), v(z1), u(x0), v(z0), u(x1), v(z1), u(x1), v(z0));
      const low = top - PLINTH_RISE - 0.12;
      for (const [ax, az, bx, bz] of [[x0, z1, x1, z1], [x1, z1, x1, z0], [x1, z0, x0, z0], [x0, z0, x0, z1]] as const) {
        sides.push(ax, top, az, ax, low, az, bx, low, bz, ax, top, az, bx, low, bz, bx, top, bz);
      }
    }
    const g = new BufferGeometry();
    const tops = pos.length / 3;
    g.setAttribute('position', new BufferAttribute(new Float32Array([...pos, ...sides]), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array([...uv, ...new Array<number>((sides.length / 3) * 2).fill(0)]), 2));
    g.addGroup(0, tops, 0);
    g.addGroup(tops, sides.length / 3, 1);
    g.computeVertexNormals();
    const materials: Material[] = [this.groundMaterial, this.stone];
    return new Mesh(g, materials);
  }

  dispose(): void {
    for (const m of [...this.meshes, this.table]) m.geometry.dispose();
    for (const m of [this.groundMaterial, this.stone, this.earth, this.glass, this.table.material]) m.dispose();
    this.earth.map?.dispose();
    this.atlasTexture.dispose();
    this.glowTexture.dispose();
  }
}

/**
 * The ground's mesh: one vertex per relief height (raised to `floor` at least, plus `lift`: the
 * marks laid over the ground and the water), the ground picture spread over it.
 */
export function groundGeometry(r: Relief, width: number, height: number, floor = -Infinity, lift = 0): BufferGeometry {
  const pos = new Float32Array(r.cols * r.rows * 3);
  const uv = new Float32Array(r.cols * r.rows * 2);
  for (let vy = 0; vy < r.rows; vy++) {
    for (let vx = 0; vx < r.cols; vx++) {
      const i = vy * r.cols + vx;
      pos.set([vx / SUBDIVISIONS, Math.max(floor, r.heights[i]!) + lift, vy / SUBDIVISIONS], i * 3);
      uv.set([vx / SUBDIVISIONS / width, 1 - vy / SUBDIVISIONS / height], i * 2);
    }
  }
  const index: number[] = [];
  for (let vy = 0; vy < r.rows - 1; vy++) {
    for (let vx = 0; vx < r.cols - 1; vx++) {
      const a = vy * r.cols + vx;
      index.push(a, a + r.cols, a + 1, a + 1, a + r.cols, a + r.cols + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** The vertices along the map's edge, clockwise from the top-left corner. */
function edgeVertices(r: Relief): [number, number][] {
  const out: [number, number][] = [];
  const [w, h] = [r.cols - 1, r.rows - 1];
  for (let x = 0; x < w; x++) out.push([x, 0]);
  for (let y = 0; y < h; y++) out.push([w, y]);
  for (let x = w; x > 0; x--) out.push([x, h]);
  for (let y = h; y > 0; y--) out.push([0, y]);
  return out;
}

/**
 * The block's sides: earth from the ground (or the sea floor) down to the base, darker with depth,
 * and a pane of glass over the water's cut, as a diorama's tank shows it.
 */
function sideGeometries(r: Relief): [BufferGeometry, BufferGeometry] {
  const earth: number[] = [];
  const earthUv: number[] = [];
  const colours: number[] = [];
  const glass: number[] = [];
  const edge = edgeVertices(r);
  const top = new Color(0xffffff);
  const deep = new Color(0x8a7a6a);
  let run = 0;
  for (let k = 0; k < edge.length; k++) {
    const [ax, ay] = edge[k]!;
    const [bx, by] = edge[(k + 1) % edge.length]!;
    const ha = r.heights[ay * r.cols + ax]!;
    const hb = r.heights[by * r.cols + bx]!;
    const [pax, paz, pbx, pbz] = [ax / SUBDIVISIONS, ay / SUBDIVISIONS, bx / SUBDIVISIONS, by / SUBDIVISIONS];
    earth.push(pax, ha, paz, pax, BASE_Y, paz, pbx, BASE_Y, pbz, pax, ha, paz, pbx, BASE_Y, pbz, pbx, hb, pbz);
    const ua = run;
    const ub = (run += 1 / SUBDIVISIONS);
    earthUv.push(ua, ha, ua, BASE_Y, ub, BASE_Y, ua, ha, ub, BASE_Y, ub, hb);
    for (const c of [top, deep, deep, top, deep, top]) colours.push(c.r, c.g, c.b);
    if (ha < WATER_LEVEL || hb < WATER_LEVEL) {
      glass.push(pax, WATER_LEVEL, paz, pax, ha, paz, pbx, hb, pbz, pax, WATER_LEVEL, paz, pbx, hb, pbz, pbx, WATER_LEVEL, pbz);
    }
  }
  const e = new BufferGeometry();
  e.setAttribute('position', new BufferAttribute(new Float32Array(earth), 3));
  e.setAttribute('uv', new BufferAttribute(new Float32Array(earthUv), 2));
  e.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3));
  e.computeVertexNormals();
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(glass), 3));
  g.computeVertexNormals();
  return [e, g];
}

/** A canvas of one black pixel. */
function blackPixel(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 1, 1);
  return c;
}

/** Our own pixel drawing of earth strata for the block's sides (16 pixels per tile, tiling). */
function strata(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  const bands = ['#c8b088', '#b89c74', '#a88a64', '#b89c74', '#987a58', '#a88a64', '#8c7050', '#987a58'];
  bands.forEach((b, i) => {
    ctx.fillStyle = b;
    ctx.fillRect(0, i * 2, 16, 2);
  });
  // A few pebbles, lit from the top left.
  ctx.fillStyle = '#d8c8a0';
  for (const [x, y] of [[3, 3], [11, 7], [6, 12], [14, 13]] as const) ctx.fillRect(x, y, 2, 1);
  ctx.fillStyle = '#6c5440';
  for (const [x, y] of [[4, 4], [12, 8], [7, 13], [1, 9]] as const) ctx.fillRect(x, y, 2, 1);
  const t = new CanvasTexture(c);
  t.magFilter = NearestFilter;
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  return t;
}
