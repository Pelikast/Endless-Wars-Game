import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import { Container, Sprite, type Texture as PixiTexture } from 'pixi.js';
import type { TerrainId } from '@awm/engine';
import { collect } from './cards.js';
import { TILE_PX } from './relief.js';
import { drawingTile, voxelize, type VoxelKind, type VoxelMesh } from './voxels.js';
import type { DrawnShadows } from '../drawn-shadow.js';

/**
 * The scenery standing on a battle's plinths: every mountain, wood, building and structure the
 * theme draws standing, as a volume of its own pixels (`voxels.ts`). One volume is built per
 * drawing (a building's drawing per army) and drawn once for all its tiles (instancing). The
 * board's own scenery stands as cards of the very sprites instead (`cards.ts`).
 */

interface Model {
  mesh: InstancedMesh;
  voxels: VoxelMesh;
  /** Instances this time, and how many the mesh holds. */
  used: number;
  capacity: number;
}

const matrix = new Matrix4();

export class Scenery {
  readonly group = new Group();
  private readonly material = new MeshLambertMaterial({ vertexColors: true });
  private readonly models = new Map<PixiTexture, Model>();
  private builtFor: Container | null = null;

  constructor(
    /** The colours the land's drawings paint their shadow with (left out: the diorama casts real ones). */
    private readonly drawnShadows: DrawnShadows | undefined,
  ) {}

  /** Follows the theme's terrain layer `theme` (drawn at `size` pixels per tile); true when it was rebuilt. */
  follow(theme: Container, size: number, width: number, height: number, terrainAt: (tile: number) => TerrainId, stand: (x: number, z: number) => number): boolean {
    if (theme === this.builtFor) return false;
    this.builtFor = theme;
    for (const m of this.models.values()) m.used = 0;
    const standing: { sprite: Sprite; x: number; y: number }[] = [];
    // Pictures standing in the layer (flat ones, below 0, are the ground's picture; the marks drawn over every row are no scenery).
    for (const c of theme.children) if (c.zIndex >= 0 && c.zIndex < height) collect(c, theme.x, theme.y, standing);
    const items: { model: Model; slot: number; left: number; front: number; base: number }[] = [];
    for (const { sprite, x, y } of standing) {
      const left = x / size;
      const front = (y + sprite.texture.frame.height * sprite.scale.y) / size;
      const [tx, ty] = drawingTile(left, front, (sprite.texture.frame.width * Math.abs(sprite.scale.x)) / size);
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      // A picture painted finer than the board's pixels (a com tower's letter on its city) is read at them.
      const model = this.model(sprite.texture, kindOf(terrainAt(ty * width + tx)), (Math.abs(sprite.scale.x) * TILE_PX) / size);
      if (!model) continue;
      const v = model.voxels;
      items.push({ model, slot: model.used++, left, front, base: stand(left + v.width / 32, front - v.depth / 32) });
    }
    for (const m of this.models.values()) this.size(m);
    for (const it of items) it.model.mesh.setMatrixAt(it.slot, matrix.makeTranslation(it.left, it.base, it.front));
    for (const m of this.models.values()) m.mesh.instanceMatrix.needsUpdate = true;
    return true;
  }

  /** The volume of picture `texture` (built once, `k` of its pixels to a board pixel), or null when it is not a canvas of the theme. */
  private model(texture: PixiTexture, kind: VoxelKind, k: number): Model | null {
    const hit = this.models.get(texture);
    if (hit) return hit;
    const voxels = volumeOf(texture, kind, this.drawnShadows, k);
    if (!voxels) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(voxels.positions, 3));
    g.setAttribute('normal', new BufferAttribute(voxels.normals, 3));
    g.setAttribute('color', new BufferAttribute(voxels.colors, 3));
    g.setIndex(new BufferAttribute(voxels.indices, 1));
    const model: Model = { mesh: new InstancedMesh(g, this.material, 0), voxels, used: 0, capacity: 0 };
    this.models.set(texture, model);
    return model;
  }

  /** Gives `m`'s mesh room for its instances this time (a new mesh when it grows), or takes it off the plinth when unused. */
  private size(m: Model): void {
    if (m.used > m.capacity) {
      this.group.remove(m.mesh);
      m.mesh.dispose();
      m.capacity = m.used;
      m.mesh = new InstancedMesh(m.mesh.geometry, this.material, m.capacity);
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

/** Volumes already built, per picture: a battle staged again does not read its canvases again. */
const volumes = new WeakMap<PixiTexture, VoxelMesh>();

/** The volume of picture `texture` drawing a `kind` (`k` of its pixels to a board pixel), or null when it is not a canvas of the theme. */
function volumeOf(texture: PixiTexture, kind: VoxelKind, drawnShadows: DrawnShadows | undefined, k: number): VoxelMesh | null {
  const hit = volumes.get(texture);
  if (hit) return hit;
  const resource: unknown = texture.source.resource;
  if (!(resource instanceof HTMLCanvasElement)) return null;
  const { x, y, width, height } = texture.frame;
  const [w, h] = [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(resource, x, y, width, height, 0, 0, w, h);
  const voxels = voxelize(ctx.getImageData(0, 0, w, h).data, w, h, kind, drawnShadows);
  volumes.set(texture, voxels);
  return voxels;
}

const kindOf = (terrain: TerrainId): VoxelKind => (terrain === 'mountain' ? 'mountain' : terrain === 'wood' ? 'wood' : 'building');
