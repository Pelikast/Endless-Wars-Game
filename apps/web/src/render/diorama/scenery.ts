import { BufferAttribute, BufferGeometry, Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Vector2 } from 'three';
import { Container, Sprite, type Texture as PixiTexture } from 'pixi.js';
import type { TerrainId } from '@awm/engine';
import { BAYER } from './billboard.js';
import { projectBox, screenBox, type ScreenBox } from './occlusion.js';
import { UNIT_RAISE } from './sprites.js';
import { drawingTile, SKIRT, voxelize, type VoxelKind, type VoxelMesh } from './voxels.js';

/**
 * The scenery standing on the diorama: every mountain, wood, building and structure the theme
 * draws standing, as a volume of its own pixels (`voxels.ts`). One volume is built per drawing
 * (a building's drawing per army: a capture swaps it) and drawn once for all its tiles
 * (instancing). Volumes that hide a unit, the cursor or a marked tile fade out of the way, in a
 * pixel dither; volumes on a marked tile take the mark's colour.
 *
 * A unit's panel faces the camera and covers its whole tile, and takes its depth high enough to
 * show in front of its tile's scenery: seen from above, the view the board starts in, a wood or a
 * building lay entirely under the unit standing in it. So the part of the volume of a unit's tile
 * from the middle of the tile to its edge nearest the camera is drawn a second time over the
 * unit, see-through (its veil): the unit stands waist-deep in the wood or the town, its lower half
 * seen through the trees or the walls, its upper half clear. A unit on a mountain stands on its
 * summit instead (`perch.ts`).
 */

/** Milliseconds for a volume to fade out of the way, or back. */
const FADE_MS = 160;
/** How much of a faded volume still shows. */
const FADED = 0.3;
/** How much a mark lights the volume it colours (as a glow, past the shading). */
const MARK_GLOW = 0.45;
/**
 * How opaque a veil is over its unit (a wood's crowns, with gaps, a little more than a building's
 * walls and roof, which cover all of it), and the milliseconds it takes to show (a unit walking
 * in) or go.
 */
const VEIL: Record<VoxelKind, number> = { wood: 0.6, building: 0.5, mountain: 0 };
const VEIL_MS = 90;
/**
 * How strong veils are for a camera tilted by `pitch` (radians): full from above, where the
 * scenery lies under the unit; lighter seen at an angle, where the trees and the walls in front
 * of the unit rise over all of it and the rest of its tile shows around it anyway.
 */
function veilStrength(pitch: number): number {
  const t = (pitch * 180) / Math.PI;
  return Math.min(1, Math.max(0.6, 0.6 + (0.4 * (t - 30)) / 58));
}

/**
 * How far above each point a veil takes its depth (tiles): a little higher than the units do
 * (`billboard.ts`), so it is in front of the unit standing among its pixels, and of no unit that
 * really stands in front of them.
 */
const VEIL_RAISE = UNIT_RAISE + 0.05;
/**
 * Where a veil begins and ends (tiles from the middle of its tile towards the camera): a little
 * behind the middle, and at the unit's feet (`sprites.ts`: 0.38 in front of the middle); what
 * stands nearer is under the unit's feet, or over the head of the unit of the next tile.
 */
const VEIL_FROM = -0.15;
const VEIL_TO = 0.38;

/** Instances of a volume: their mesh, their fade and mark per instance, how many this time and how many it holds. */
interface Instances {
  mesh: InstancedMesh;
  fade: InstancedBufferAttribute;
  mark: InstancedBufferAttribute;
  used: number;
  capacity: number;
}

/** A drawing's volume: its instances on the board, and its veils over units (packed each frame). */
interface Model extends Instances {
  voxels: VoxelMesh;
  veil: Instances & { centre: InstancedBufferAttribute };
}

/** A drawing standing on the board, as one instance of its volume. */
interface Item {
  sprite: Sprite;
  model: Model;
  slot: number;
  /** Its tile (y * width + x), its footprint's west and south edges (tiles), its base's height. */
  tile: number;
  kind: VoxelKind;
  left: number;
  front: number;
  base: number;
  fade: number;
  /** How much its veil shows (0 to 1). */
  veil: number;
  /** Its mark's linear colour and strength, for its veil. */
  mark: [number, number, number, number];
  tint: number;
  box: ScreenBox;
}

const matrix = new Matrix4();
const colour = new Color();

export class Scenery {
  readonly group = new Group();
  /** The camera's direction on the ground, towards it (x, z): a veil is the near part of a volume. */
  private readonly toCamera = { value: new Vector2(0, 1) };
  private veilStrength = 1;
  private readonly material = sceneryMaterial(null);
  private readonly veilMaterial = sceneryMaterial(this.toCamera);
  private readonly models = new Map<PixiTexture, Model>();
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
      this.items.push({ sprite, model, slot: model.used++, tile, kind, left, front, base, fade: 1, veil: 0, mark: [0, 0, 0, 0], tint: -1, box: screenBox() });
      // The tiles its footprint covers answer for it when picked.
      for (let dz = 0; dz < Math.ceil(v.depth / 16); dz++) {
        for (let dx = 0; dx < Math.ceil(v.width / 16); dx++) {
          if (tx + dx < width && ty - dz >= 0) this.onTile[(ty - dz) * width + tx + dx] = this.items.length - 1;
        }
      }
    }
    for (const m of this.models.values()) this.size(m, m.mesh.geometry, this.material);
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
   * `viewProjection`, and their tile), over `dt` ms; veils the units standing in a wood or a
   * building (`occupied`), seen from a camera turned by `yaw` and tilted by `pitch` (radians);
   * follows the fog's tint of their drawing.
   */
  step(dt: number, viewProjection: ArrayLike<number>, hidden: (box: ScreenBox, tile: number) => boolean, occupied: (tile: number) => boolean, { yaw, pitch }: { yaw: number; pitch: number }): void {
    this.toCamera.value.set(Math.sin(yaw), Math.cos(yaw));
    this.veilStrength = veilStrength(pitch);
    const k = 1 - Math.exp(-dt / FADE_MS);
    const kv = 1 - Math.exp(-dt / VEIL_MS);
    for (const m of this.models.values()) m.veil.used = 0;
    for (const it of this.items) {
      const v = it.model.voxels;
      projectBox(viewProjection, it.left, it.base - SKIRT, it.front - v.depth / 16, it.left + v.width / 16, it.base + v.height, it.front, it.box);
      // The scenery a unit stands in or on never fades: it is what the unit stands on (a unit behind it keeps its silhouette).
      const held = occupied(it.tile);
      const goal = !it.sprite.visible ? 0 : !held && hidden(it.box, it.tile) ? FADED : 1;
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
      // A unit on a mountain stands on its summit, unveiled.
      const veil = VEIL[it.kind] && held ? 1 : 0;
      it.veil = Math.abs(veil - it.veil) < 0.01 ? veil : it.veil + (veil - it.veil) * kv;
      if (it.veil) it.model.veil.used++;
    }
    for (const m of this.models.values()) {
      const v = m.veil;
      const grown = v.used > v.capacity;
      this.size(v, v.mesh.geometry, this.veilMaterial);
      if (grown) v.mesh.geometry.setAttribute('aCentre', (v.centre = new InstancedBufferAttribute(new Float32Array(v.capacity * 2), 2)));
      v.used = 0;
    }
    for (const it of this.items) if (it.veil) this.veil(it);
  }

  /** Draws `it` again over the unit standing among its pixels, see-through. */
  private veil(it: Item): void {
    const v = it.model.veil;
    const slot = v.used++;
    v.mesh.setMatrixAt(slot, matrix.makeTranslation(it.left, it.base, it.front));
    v.mesh.setColorAt(slot, colour.setHex(it.tint));
    v.fade.setX(slot, it.fade * it.veil * VEIL[it.kind] * this.veilStrength);
    v.mark.setXYZW(slot, ...it.mark);
    v.centre.setXY(slot, (it.tile % this.width) + 0.5, Math.floor(it.tile / this.width) + 0.5);
    v.mesh.instanceMatrix.needsUpdate = true;
    if (v.mesh.instanceColor) v.mesh.instanceColor.needsUpdate = true;
    v.fade.needsUpdate = true;
    v.mark.needsUpdate = true;
    v.centre.needsUpdate = true;
  }

  /** The top of the mountain standing on tile (x, y), in its middle (tiles), or null where none stands. */
  summit(x: number, y: number): number | null {
    const tile = y * this.width + x;
    const it = x >= 0 && y >= 0 && x < this.width ? this.items[this.onTile[tile] ?? -1] : undefined;
    if (!it || it.tile !== tile || it.kind !== 'mountain') return null;
    const top = this.surface(x + 0.5, y + 0.5);
    return top > -Infinity ? top : it.base + it.model.voxels.height;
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
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(voxels.positions, 3));
    g.setAttribute('normal', new BufferAttribute(voxels.normals, 3));
    g.setAttribute('color', new BufferAttribute(voxels.colors, 3));
    g.setIndex(new BufferAttribute(voxels.indices, 1));
    // The veils share the volume, with instances of their own.
    const veil = new BufferGeometry();
    for (const name of ['position', 'normal', 'color'] as const) veil.setAttribute(name, g.getAttribute(name));
    veil.setIndex(g.getIndex());
    const centre = new InstancedBufferAttribute(new Float32Array(0), 2);
    veil.setAttribute('aCentre', centre);
    const model: Model = { ...instances(g, this.material), voxels, veil: { ...instances(veil, this.veilMaterial), centre } };
    this.models.set(texture, model);
    return model;
  }

  /** Gives `m`'s mesh room for its instances this time (a new mesh of `g` and `material` when it grows), or takes it off the board when unused. */
  private size(m: Instances, g: BufferGeometry, material: MeshLambertMaterial): void {
    if (m.used > m.capacity) {
      this.group.remove(m.mesh);
      m.mesh.dispose();
      m.capacity = m.used;
      m.fade = new InstancedBufferAttribute(new Float32Array(m.capacity).fill(1), 1);
      m.mark = new InstancedBufferAttribute(new Float32Array(m.capacity * 4), 4);
      g.setAttribute('aFade', m.fade);
      g.setAttribute('aMark', m.mark);
      m.mesh = new InstancedMesh(g, material, m.capacity);
      // A veil casts no shadow: its volume already does.
      m.mesh.castShadow = material === this.material;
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
      m.veil.mesh.geometry.dispose();
      m.veil.mesh.dispose();
    }
    this.material.dispose();
    this.veilMaterial.dispose();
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

/** Instances of volume `g` drawn with `material`: none yet. */
function instances(g: BufferGeometry, material: MeshLambertMaterial): Instances {
  return { mesh: new InstancedMesh(g, material, 0), fade: new InstancedBufferAttribute(new Float32Array(0), 1), mark: new InstancedBufferAttribute(new Float32Array(0), 4), used: 0, capacity: 0 };
}

/**
 * The scenery's material: lit vertex colours, tinted by its tile's mark; faded in a pixel dither
 * per instance; or for a veil (given the camera's direction on the ground, `toCamera`)
 * see-through, as opaque as its instance's fade (`VEIL`), only from just behind the middle of its unit's
 * tile (`aCentre`) to the unit's feet, its depth taken `VEIL_RAISE` higher.
 */
function sceneryMaterial(toCamera: { value: Vector2 } | null): MeshLambertMaterial {
  const veil = toCamera !== null;
  const m = new MeshLambertMaterial({ vertexColors: true, transparent: veil, depthWrite: !veil });
  m.onBeforeCompile = (shader) => {
    let vertex = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;\nvMark = aMark;');
    let fragment = shader.fragmentShader;
    if (toCamera) {
      shader.uniforms['uToCamera'] = toCamera;
      vertex = `attribute vec2 aCentre;\nuniform vec2 uToCamera;\nvarying float vAhead;\n${vertex
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAhead = dot((instanceMatrix * vec4(transformed, 1.0)).xz - aCentre, uToCamera);')
        .replace('#include <project_vertex>', RAISED)}`;
      fragment = `varying float vAhead;\n${fragment.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif (vAhead < ${VEIL_FROM.toFixed(3)} || vAhead > ${VEIL_TO.toFixed(3)}) discard;`)}`;
    } else fragment = fragment.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (bayer4(gl_FragCoord.xy) >= vFade) discard;');
    shader.vertexShader = `attribute float aFade;\nattribute vec4 aMark;\nvarying float vFade;\nvarying vec4 vMark;\n${vertex}`;
    shader.fragmentShader = `varying float vFade;\nvarying vec4 vMark;\n${BAYER}\n${fragment
      .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vMark.rgb, vMark.a);${veil ? '\ndiffuseColor.a *= vFade;' : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vMark.rgb * vMark.a * ${MARK_GLOW.toFixed(2)};`)}`;
  };
  m.customProgramCacheKey = () => `scenery${veil ? 'veil' : ''}`;
  return m;
}

/** A veil's depth, taken `VEIL_RAISE` above each point (after `project_vertex`, `mvPosition` is in view space). */
const RAISED = /* glsl */ `#include <project_vertex>
vec4 raisedClip = projectionMatrix * (mvPosition + viewMatrix * vec4(0.0, ${VEIL_RAISE.toFixed(3)}, 0.0, 0.0));
gl_Position.z = raisedClip.z / raisedClip.w * gl_Position.w;`;
