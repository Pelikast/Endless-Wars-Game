import { BufferAttribute, BufferGeometry, Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import { Container, Sprite, type Texture as PixiTexture } from 'pixi.js';
import type { TerrainId } from '@awm/engine';
import { BAYER } from './billboard.js';
import { projectBox, screenBox, type ScreenBox } from './occlusion.js';
import { SKIRT, voxelize, type VoxelKind, type VoxelMesh } from './voxels.js';

/**
 * The scenery standing on the diorama: every mountain, wood, building and structure the theme
 * draws standing, as a volume of its own pixels (`voxels.ts`). One volume is built per drawing
 * (a building's drawing per army: a capture swaps it) and drawn once for all its tiles
 * (instancing). Volumes that hide a unit, the cursor or a marked tile fade out of the way, in a
 * pixel dither; volumes on a marked tile take the mark's colour.
 */

/** Milliseconds for a volume to fade out of the way, or back. */
const FADE_MS = 160;
/** How much of a faded volume still shows. */
const FADED = 0.3;
/** How much a mark lights the volume it colours (as a glow, past the shading). */
const MARK_GLOW = 0.45;

interface Model {
  mesh: InstancedMesh;
  voxels: VoxelMesh;
  fade: InstancedBufferAttribute;
  mark: InstancedBufferAttribute;
  /** Instances this frame, and how many the mesh holds. */
  used: number;
  capacity: number;
}

/** A drawing standing on the board, as one instance of its volume. */
interface Item {
  sprite: Sprite;
  model: Model;
  slot: number;
  /** Its tile (y * width + x), its footprint's west and south edges (tiles), its base's height. */
  tile: number;
  left: number;
  front: number;
  base: number;
  fade: number;
  tint: number;
  box: ScreenBox;
}

const matrix = new Matrix4();
const colour = new Color();

export class Scenery {
  readonly group = new Group();
  private readonly material = sceneryMaterial();
  private readonly models = new Map<PixiTexture, Model>();
  private items: Item[] = [];
  private builtFor: Container | null = null;
  /** Per tile, the item standing there (picking), -1 for none. */
  private onTile = new Int32Array(0);
  private width = 0;
  /** The faces turned north are drawn (the free camera goes round the board). */
  private backs = false;

  constructor(
    /** The colour the land's drawings paint their shadow with (left out: the diorama casts real ones). */
    private readonly drawnShadow: readonly [number, number, number] | undefined,
  ) {}

  /** Follows the theme's terrain layer `theme` (drawn at `size` pixels per tile); true when it was rebuilt. */
  follow(theme: Container, size: number, width: number, height: number, terrainAt: (tile: number) => TerrainId, stand: (x: number, z: number) => number): boolean {
    if (theme === this.builtFor) return false;
    this.builtFor = theme;
    this.width = width;
    this.onTile = new Int32Array(width * height).fill(-1);
    for (const m of this.models.values()) m.used = 0;
    const standing: { sprite: Sprite; x: number; y: number }[] = [];
    // Pictures standing in the layer (flat ones, below 0, are the ground's picture).
    for (const c of theme.children) if (c.zIndex >= 0) collect(c, theme.x, theme.y, standing);
    this.items = [];
    for (const { sprite, x, y } of standing) {
      const left = x / size;
      const front = (y + sprite.texture.frame.height * sprite.scale.y) / size;
      // Its tile: the one its bottom-left pixel stands on.
      const tx = Math.floor(left + 0.01);
      const ty = Math.ceil(front) - 1;
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const tile = ty * width + tx;
      const model = this.model(sprite.texture, kindOf(terrainAt(tile)));
      if (!model) continue;
      const v = model.voxels;
      const base = stand(left + v.width / 32, front - v.depth / 32);
      this.items.push({ sprite, model, slot: model.used++, tile, left, front, base, fade: 1, tint: -1, box: screenBox() });
      // The tiles its footprint covers answer for it when picked.
      for (let dz = 0; dz < Math.ceil(v.depth / 16); dz++) {
        for (let dx = 0; dx < Math.ceil(v.width / 16); dx++) {
          if (tx + dx < width && ty - dz >= 0) this.onTile[(ty - dz) * width + tx + dx] = this.items.length - 1;
        }
      }
    }
    for (const m of this.models.values()) this.size(m);
    for (const it of this.items) {
      it.model.mesh.setMatrixAt(it.slot, matrix.makeTranslation(it.left, it.base, it.front));
      it.model.fade.setX(it.slot, 1);
    }
    for (const m of this.models.values()) {
      m.mesh.instanceMatrix.needsUpdate = true;
      m.fade.needsUpdate = true;
    }
    return true;
  }

  /**
   * Fades the volumes `hidden` says are in the way (given their rectangle on the screen through
   * `viewProjection`, and their tile), over `dt` ms; follows the fog's tint of their drawing.
   */
  step(dt: number, viewProjection: ArrayLike<number>, hidden: (box: ScreenBox, tile: number) => boolean): void {
    const k = 1 - Math.exp(-dt / FADE_MS);
    for (const it of this.items) {
      const v = it.model.voxels;
      projectBox(viewProjection, it.left, it.base - SKIRT, it.front - v.depth / 16, it.left + v.width / 16, it.base + v.height, it.front, it.box);
      const goal = !it.sprite.visible ? 0 : hidden(it.box, it.tile) ? FADED : 1;
      if (Math.abs(goal - it.fade) > 0.002) {
        it.fade += (goal - it.fade) * k;
        it.model.fade.setX(it.slot, it.fade);
        it.model.fade.needsUpdate = true;
      }
      const tint = it.sprite.tint;
      if (tint !== it.tint) {
        it.tint = tint;
        it.model.mesh.setColorAt(it.slot, colour.setHex(tint));
        if (it.model.mesh.instanceColor) it.model.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Colours the volumes standing on marked tiles (`markOf(tile)`: an sRGB colour and its strength, or null). */
  mark(markOf: (tile: number) => readonly [number, number] | null): void {
    for (const it of this.items) {
      const m = markOf(it.tile);
      colour.setHex(m ? m[0] : 0);
      it.model.mark.setXYZW(it.slot, colour.r, colour.g, colour.b, m ? m[1] : 0);
      it.model.mark.needsUpdate = true;
    }
  }

  /** Draws the faces turned north too, or leaves them out (the three angles never see them). */
  showBacks(on: boolean): void {
    if (on === this.backs) return;
    this.backs = on;
    for (const m of this.models.values()) this.drawRange(m);
  }

  private drawRange(m: Model): void {
    m.mesh.geometry.setDrawRange(0, this.backs ? Infinity : m.voxels.southIndices);
  }

  /** The top of the scenery at ground point (x, z) (tiles), -Infinity where none stands. */
  surface(x: number, z: number): number {
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (tx < 0 || tz < 0 || tx >= this.width) return -Infinity;
    const it = this.items[this.onTile[tz * this.width + tx] ?? -1];
    if (!it) return -Infinity;
    const v = it.model.voxels;
    const px = Math.floor((x - it.left) * 16);
    const pz = Math.floor((it.front - z) * 16);
    if (px < 0 || pz < 0 || px >= v.width || pz >= v.depth) return -Infinity;
    const top = v.tops[pz * v.width + px]!;
    return top > 0 ? it.base + top : -Infinity;
  }

  /** The volume of picture `texture` (built once), or null when it is not a canvas of the theme. */
  private model(texture: PixiTexture, kind: VoxelKind): Model | null {
    const hit = this.models.get(texture);
    if (hit) return hit;
    const voxels = volumeOf(texture, kind, this.drawnShadow);
    if (!voxels) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(voxels.positions, 3));
    g.setAttribute('normal', new BufferAttribute(voxels.normals, 3));
    g.setAttribute('color', new BufferAttribute(voxels.colors, 3));
    g.setIndex(new BufferAttribute(voxels.indices, 1));
    const model: Model = { mesh: new InstancedMesh(g, this.material, 0), voxels, fade: new InstancedBufferAttribute(new Float32Array(0), 1), mark: new InstancedBufferAttribute(new Float32Array(0), 4), used: 0, capacity: 0 };
    this.drawRange(model);
    this.models.set(texture, model);
    return model;
  }

  /** Gives `m`'s mesh room for its instances this time (a new mesh when it grows), or takes it off the board when unused. */
  private size(m: Model): void {
    if (m.used > m.capacity) {
      const g = m.mesh.geometry;
      this.group.remove(m.mesh);
      m.mesh.dispose();
      m.capacity = m.used;
      m.fade = new InstancedBufferAttribute(new Float32Array(m.capacity).fill(1), 1);
      m.mark = new InstancedBufferAttribute(new Float32Array(m.capacity * 4), 4);
      g.setAttribute('aFade', m.fade);
      g.setAttribute('aMark', m.mark);
      m.mesh = new InstancedMesh(g, this.material, m.capacity);
      m.mesh.castShadow = true;
      m.mesh.receiveShadow = true;
      // Each instance has its own place: the bounds of all of them are not kept up to date.
      m.mesh.frustumCulled = false;
    }
    m.mesh.count = m.used;
    if (m.used && !m.mesh.parent) this.group.add(m.mesh);
    if (!m.used) this.group.remove(m.mesh);
  }

  dispose(): void {
    for (const m of this.models.values()) {
      m.mesh.geometry.dispose();
      m.mesh.dispose();
    }
    this.material.dispose();
  }
}

/** Volumes already built, per picture: a diorama made again (the board switched back to HD-2D) does not read its canvases again. */
const volumes = new WeakMap<PixiTexture, VoxelMesh>();

/** The volume of picture `texture` drawing a `kind`, or null when it is not a canvas of the theme. */
function volumeOf(texture: PixiTexture, kind: VoxelKind, drawnShadow: readonly [number, number, number] | undefined): VoxelMesh | null {
  const hit = volumes.get(texture);
  if (hit) return hit;
  const resource: unknown = texture.source.resource;
  if (!(resource instanceof HTMLCanvasElement)) return null;
  const { x, y, width, height } = texture.frame;
  const pixels = resource.getContext('2d')?.getImageData(x, y, width, height).data;
  if (!pixels) return null;
  const voxels = voxelize(pixels, width, height, kind, drawnShadow);
  volumes.set(texture, voxels);
  return voxels;
}

/** The drawings under `c` (at `ox`, `oy` board pixels), with their places. */
function collect(c: Container, ox: number, oy: number, out: { sprite: Sprite; x: number; y: number }[]): void {
  const x = ox + c.x;
  const y = oy + c.y;
  if (c instanceof Sprite) out.push({ sprite: c, x: x - c.anchor.x * c.texture.frame.width * c.scale.x, y: y - c.anchor.y * c.texture.frame.height * c.scale.y });
  for (const child of c.children) collect(child, x, y, out);
}

const kindOf = (terrain: TerrainId): VoxelKind => (terrain === 'mountain' ? 'mountain' : terrain === 'wood' ? 'wood' : 'building');

/** The scenery's material: lit vertex colours, faded in a pixel dither per instance, tinted by its tile's mark. */
function sceneryMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float aFade;\nattribute vec4 aMark;\nvarying float vFade;\nvarying vec4 vMark;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;\nvMark = aMark;')}`;
    shader.fragmentShader = `varying float vFade;\nvarying vec4 vMark;\n${BAYER}\n${shader.fragmentShader
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (bayer4(gl_FragCoord.xy) >= vFade) discard;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vMark.rgb, vMark.a);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vMark.rgb * vMark.a * ${MARK_GLOW.toFixed(2)};`)}`;
  };
  m.customProgramCacheKey = () => 'scenery';
  return m;
}
