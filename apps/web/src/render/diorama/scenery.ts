import { BufferAttribute, BufferGeometry, Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import { Container, Sprite, type Texture as PixiTexture } from 'pixi.js';
import type { TerrainId } from '@awm/engine';
import { asideOffset, easeAside } from './aside.js';
import { BAYER } from './billboard.js';
import { projectBox, screenBox, type ScreenBox } from './occlusion.js';
import { drawingTile, SKIRT, voxelize, voxelizeTrees, type VoxelKind, type VoxelMesh } from './voxels.js';

/**
 * The scenery standing on the diorama: every mountain, wood, building and structure the theme
 * draws standing, as a volume of its own pixels (`voxels.ts`). One volume is built per drawing
 * (a building's drawing per army: a capture swaps it) and drawn once for all its tiles
 * (instancing). Volumes that hide a unit, the cursor or a marked tile fade out of the way, in a
 * pixel dither; volumes on a marked tile take the mark's colour. The volume of a tile a unit
 * stands on steps aside so its terrain shows around the unit (`aside.ts`): a wood is then drawn
 * as its two trees, parted.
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

/** A wood's two trees, drawn instead of the whole wood while a unit parts them (instances packed each frame). */
type Trees = readonly [Model, Model];

/** A drawing standing on the board, as one instance of its volume. */
interface Item {
  sprite: Sprite;
  model: Model;
  slot: number;
  kind: VoxelKind;
  /** How far it stands aside for a unit on its tile (0 to 1), and whether it must be placed again this frame. */
  part: number;
  due: boolean;
  /** Its mark's linear colour and strength, for its trees. */
  mark: [number, number, number, number];
  /** Its tile (y * width + x), its footprint's west and south edges (tiles), its base's height. */
  tile: number;
  left: number;
  front: number;
  base: number;
  fade: number;
  tint: number;
  box: ScreenBox;
}

/** What makes the scenery step aside this frame. */
export interface Room {
  /** The camera's turn (radians, 0: from the south). */
  yaw: number;
  /** Whether a unit stands on `tile` (y * width + x), seen and on the ground. */
  occupied(tile: number): boolean;
  /** The units' facing on tile (x, y) (`Facing.width`). */
  turn(x: number, y: number): number;
}

const matrix = new Matrix4();
/** An instance drawn nowhere (a wood whose trees stand in its place). */
const gone = new Matrix4().makeScale(0, 0, 0);
const colour = new Color();
const offset: [number, number] = [0, 0];
const PIECES = [-1, 1] as const;

export class Scenery {
  readonly group = new Group();
  private readonly material = sceneryMaterial();
  private readonly models = new Map<PixiTexture, Model>();
  private readonly trees = new Map<PixiTexture, Trees | null>();
  private items: Item[] = [];
  private builtFor: Container | null = null;
  /** Per tile, the item standing there (picking), -1 for none. */
  private onTile = new Int32Array(0);
  private width = 0;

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
    // The board's layer is made again after every action: what stood aside stays aside.
    const parts = new Map(this.items.map((it) => [it.tile, it.part]));
    const standing: { sprite: Sprite; x: number; y: number }[] = [];
    // Pictures standing in the layer (flat ones, below 0, are the ground's picture).
    for (const c of theme.children) if (c.zIndex >= 0) collect(c, theme.x, theme.y, standing);
    this.items = [];
    for (const { sprite, x, y } of standing) {
      const left = x / size;
      const front = (y + sprite.texture.frame.height * sprite.scale.y) / size;
      const [tx, ty] = drawingTile(left, front);
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const tile = ty * width + tx;
      const kind = kindOf(terrainAt(tile));
      const model = this.model(sprite.texture, kind);
      if (!model) continue;
      const v = model.voxels;
      const base = stand(left + v.width / 32, front - v.depth / 32);
      this.items.push({ sprite, model, slot: model.used++, kind, part: parts.get(tile) ?? 0, due: true, mark: [0, 0, 0, 0], tile, left, front, base, fade: 1, tint: -1, box: screenBox() });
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
   * `viewProjection`, and their tile), over `dt` ms; steps aside those units stand on (`room`);
   * follows the fog's tint of their drawing.
   */
  step(dt: number, viewProjection: ArrayLike<number>, hidden: (box: ScreenBox, tile: number) => boolean, room: Room): void {
    const k = 1 - Math.exp(-dt / FADE_MS);
    for (const pair of this.trees.values()) for (const m of pair ?? []) m.used = 0;
    for (const it of this.items) {
      const part = easeAside(it.part, room.occupied(it.tile) ? 1 : 0, dt);
      // A camera turning moves what stands aside.
      it.due ||= part > 0 || part !== it.part;
      it.part = part;
      for (const m of this.treesAside(it) ?? []) m.used++;
    }
    // Room for the parted trees, then packed again from the first slot as they are placed.
    for (const pair of this.trees.values()) {
      for (const m of pair ?? []) {
        this.size(m);
        m.used = 0;
      }
    }
    for (const it of this.items) {
      const v = it.model.voxels;
      const [dx0, dz0, dx1, dz1] = this.reach(it, room);
      const [x0, z0, x1, z1] = [it.left + dx0, it.front + dz0 - v.depth / 16, it.left + dx1 + v.width / 16, it.front + dz1];
      projectBox(viewProjection, x0, it.base - SKIRT, z0, x1, it.base + v.height, z1, it.box);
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
      if (it.due) this.place(it, room);
    }
  }

  /** The farthest its pieces stand aside, x and z (tiles): [least x, least z, most x, most z]. */
  private reach(it: Item, room: Room): [number, number, number, number] {
    let r: [number, number, number, number] = [0, 0, 0, 0];
    if (!it.part) return r;
    for (const piece of this.treesAside(it) ? PIECES : ([0] as const)) {
      const [x, z] = asideOffset(it.kind, piece, it.part, room.yaw, this.turnOf(it, room), offset);
      r = [Math.min(r[0], x), Math.min(r[1], z), Math.max(r[2], x), Math.max(r[3], z)];
    }
    return r;
  }

  /** Puts `it` where it stands, aside as far as it is: a wood standing aside as its two trees. */
  private place(it: Item, room: Room): void {
    it.due = false;
    it.model.mesh.instanceMatrix.needsUpdate = true;
    const turn = this.turnOf(it, room);
    const trees = this.treesAside(it);
    if (!trees) {
      const [x, z] = asideOffset(it.kind, 0, it.part, room.yaw, turn, offset);
      it.model.mesh.setMatrixAt(it.slot, matrix.makeTranslation(it.left + x, it.base, it.front + z));
      return;
    }
    it.model.mesh.setMatrixAt(it.slot, gone);
    trees.forEach((m, k) => {
      const slot = m.used++;
      const [x, z] = asideOffset(it.kind, PIECES[k]!, it.part, room.yaw, turn, offset);
      m.mesh.setMatrixAt(slot, matrix.makeTranslation(it.left + x, it.base, it.front + z));
      m.mesh.setColorAt(slot, colour.setHex(it.tint));
      m.fade.setX(slot, it.fade);
      m.mark.setXYZW(slot, ...it.mark);
      m.mesh.instanceMatrix.needsUpdate = true;
      m.fade.needsUpdate = true;
      m.mark.needsUpdate = true;
      if (m.mesh.instanceColor) m.mesh.instanceColor.needsUpdate = true;
    });
  }

  /** How far the trees of tile (x, y) stand parted (0 to 1; 0 where no wood stands), as last stepped. */
  parted(x: number, y: number): number {
    const tile = y * this.width + x;
    const it = x >= 0 && y >= 0 && x < this.width ? this.items[this.onTile[tile] ?? -1] : undefined;
    return it && it.tile === tile && this.treesAside(it) ? it.part : 0;
  }

  /** The trees `it` stands aside as (a wood a unit parts), or null. */
  private treesAside(it: Item): Trees | null {
    return it.kind === 'wood' && it.part > 0 ? this.treesOf(it.sprite.texture) : null;
  }

  private turnOf(it: Item, room: Room): number {
    return room.turn((it.tile % this.width) + 0.5, Math.floor(it.tile / this.width) + 0.5);
  }

  /** Colours the volumes standing on marked tiles (`markOf(tile)`: an sRGB colour and its strength, or null). */
  mark(markOf: (tile: number) => readonly [number, number] | null): void {
    for (const it of this.items) {
      const m = markOf(it.tile);
      colour.setHex(m ? m[0] : 0);
      it.mark = [colour.r, colour.g, colour.b, m ? m[1] : 0];
      it.model.mark.setXYZW(it.slot, ...it.mark);
      it.model.mark.needsUpdate = true;
    }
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
    const model = this.modelOf(voxels);
    this.models.set(texture, model);
    return model;
  }

  /** The two trees of wood picture `texture` (built once), or null when it shows a single crown. */
  private treesOf(texture: PixiTexture): Trees | null {
    if (this.trees.has(texture)) return this.trees.get(texture) ?? null;
    const pair = treesOf(texture, this.drawnShadow);
    const trees = pair ? ([this.modelOf(pair[0]), this.modelOf(pair[1])] as const) : null;
    this.trees.set(texture, trees);
    return trees;
  }

  private modelOf(voxels: VoxelMesh): Model {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(voxels.positions, 3));
    g.setAttribute('normal', new BufferAttribute(voxels.normals, 3));
    g.setAttribute('color', new BufferAttribute(voxels.colors, 3));
    g.setIndex(new BufferAttribute(voxels.indices, 1));
    return { mesh: new InstancedMesh(g, this.material, 0), voxels, fade: new InstancedBufferAttribute(new Float32Array(0), 1), mark: new InstancedBufferAttribute(new Float32Array(0), 4), used: 0, capacity: 0 };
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
    for (const m of [...this.models.values(), ...[...this.trees.values()].flatMap((pair) => pair ?? [])]) {
      m.mesh.geometry.dispose();
      m.mesh.dispose();
    }
    this.material.dispose();
  }
}

/** Volumes already built, per picture: a diorama made again (the board switched back to HD-2D) does not read its canvases again. */
const volumes = new WeakMap<PixiTexture, VoxelMesh>();

const treePairs = new WeakMap<PixiTexture, readonly [VoxelMesh, VoxelMesh] | null>();

/** The volume of picture `texture` drawing a `kind`, or null when it is not a canvas of the theme. */
function volumeOf(texture: PixiTexture, kind: VoxelKind, drawnShadow: readonly [number, number, number] | undefined): VoxelMesh | null {
  const hit = volumes.get(texture);
  if (hit) return hit;
  const pixels = pixelsOf(texture);
  if (!pixels) return null;
  const voxels = voxelize(pixels, texture.frame.width, texture.frame.height, kind, drawnShadow);
  volumes.set(texture, voxels);
  return voxels;
}

/** The two trees of wood picture `texture` (`voxelizeTrees`), or null. */
function treesOf(texture: PixiTexture, drawnShadow: readonly [number, number, number] | undefined): readonly [VoxelMesh, VoxelMesh] | null {
  if (treePairs.has(texture)) return treePairs.get(texture) ?? null;
  const pixels = pixelsOf(texture);
  const pair = pixels ? voxelizeTrees(pixels, texture.frame.width, texture.frame.height, drawnShadow) : null;
  treePairs.set(texture, pair);
  return pair;
}

/** The RGBA pixels of picture `texture`, or null when it is not a canvas of the theme. */
function pixelsOf(texture: PixiTexture): Uint8ClampedArray | null {
  const resource: unknown = texture.source.resource;
  if (!(resource instanceof HTMLCanvasElement)) return null;
  const { x, y, width, height } = texture.frame;
  return resource.getContext('2d')?.getImageData(x, y, width, height).data ?? null;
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
