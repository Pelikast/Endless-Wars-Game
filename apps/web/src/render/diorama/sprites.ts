import { BufferAttribute, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshDepthMaterial, MeshLambertMaterial, PlaneGeometry, RGBADepthPacking, type Texture } from 'three';
import { Container, Sprite, Text } from 'pixi.js';
import { billboard, silhouetteMaterial } from './billboard.js';
import { aroundTile, Facing } from './facing.js';
import { pixelText, TEXT_HEIGHT, textWidth } from './glyphs.js';
import { textureOf } from './pictures.js';

/**
 * The board's moving drawings in the diorama: every picture the flat board shows over its land
 * (the units, their walkers, explosions and other tile animations, the numbers that pop up) as a
 * panel facing the camera whole (`billboard.ts`), at the size of its tile, in its own pixels.
 * The flat board keeps placing and animating them; each frame the panels follow. The units turn
 * round when the camera goes round the board, so each still looks the way it looks there
 * (`facing.ts`); figures and effects never mirror.
 */

/** What a drawing is: it decides how it is lit, what it shows in front of, and whether it casts a shadow. */
type Role = 'unit' | 'effect' | 'mark' | 'reflection';

/**
 * How far above its foot each kind takes its depth (tiles; `billboard.ts`): above the tallest
 * scenery, so a unit shows over its own tile's mountain or building; effects over units; marks
 * (figures) over everything (they are also drawn without the depth test).
 */
export const UNIT_RAISE = 1.6;
const RAISE: Record<Exclude<Role, 'reflection'>, number> = { unit: UNIT_RAISE, effect: 1.9, mark: 2.2 };
/**
 * How far in front of the middle of its tile a drawing stands (tiles): its feet on its near edge,
 * the bottom of its picture, so that seen from above it covers exactly the classic board's pixels.
 */
const FOOT = 0.5;
/** A ship's reflection stands further back, under its hull. */
const REFLECTION = 0.12;
/** A ship's reflection: its picture upside down under the water, squashed, faint. */
const REFLECTION_HEIGHT = 0.5;
const REFLECTION_ALPHA = 0.32;

/** A unit panel's plane: 1 x 1, standing on its bottom middle; lit as if it faced the sky (a sprite is lit evenly, never from behind). */
export const PLANE = (() => {
  const g = new PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  const normals = g.getAttribute('normal') as BufferAttribute;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  return g;
})();

interface Panel {
  mesh: Mesh<PlaneGeometry, MeshLambertMaterial | MeshBasicMaterial>;
  depth: MeshDepthMaterial;
  /** A unit's silhouette where the scenery hides it. */
  silhouette: Mesh<PlaneGeometry, MeshBasicMaterial> | null;
  role: Role;
  seen: number;
  /** The frame it began showing its picture. */
  born: number;
  /** A number popping up: the row it started from (board pixels). */
  startY: number;
}

/** Where a picture stands: its middle and bottom on the ground (tiles), its size. */
interface Placed {
  x: number;
  bottom: number;
  width: number;
  height: number;
}

const placed: Placed = { x: 0, bottom: 0, width: 0, height: 0 };
const spot: [number, number] = [0, 0];

/** A drawing's foot and size on the screen's plane, for picking and for what the scenery hides (tiles); its tile (its feet stand on its edge). */
interface Standing {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  tx: number;
  ty: number;
}

export class SpriteMirror {
  readonly group = new Group();
  private panels = new Map<object, Panel>();
  /** The key of each reflected picture's reflection. */
  private readonly reflections = new WeakMap<Sprite, object>();
  private pool = new Map<Role, Panel[]>();
  private stamp = 0;
  /** Effects showing this frame and the newest one's place (for its light and sparks). */
  effects = 0;
  readonly lastEffect = { x: 0, y: 0, z: 0, fresh: false };
  /** The units' panels this frame (their feet and sizes). */
  readonly units: Standing[] = [];
  private unitCount = 0;
  private readonly facing = new Facing();
  private clock = 0;
  private yaw = 0;
  private reach = 0;
  /** Where the last unit picture of the last `mirror` stands (its HP figure stands by it), if any. */
  private readonly foot = { x: 0, y: 0, z: 0, set: false };

  constructor(
    /** Height a drawing standing at (x, z) stands on. */
    private stand: (x: number, z: number) => number,
  ) {}

  /** Starts a frame at `clock` ms, the camera turned by `yaw` (radians). */
  begin(yaw: number, clock: number): void {
    this.facing.update(yaw, clock);
    this.clock = clock;
    this.yaw = yaw;
    this.stamp++;
    this.effects = 0;
    this.unitCount = 0;
    this.lastEffect.fresh = false;
  }

  /**
   * Mirrors every picture under `c` (board pixels, `size` per tile) as `role` panels, `lift` tiles
   * above what they stand on (aircraft fly); `reach`: how far they go below their tile (`reachBelow`).
   */
  mirror(c: Container, size: number, role: Role, lift = 0, reach = 0): void {
    this.foot.set = false;
    this.reach = reach;
    this.walk(c, 0, 0, 1, 1, 1, 0xffffff, size, role, lift);
  }

  /** Mirrors a ship's pictures (under `c`) in the water, below `level`. */
  reflect(c: Container, size: number, level: number): void {
    for (const child of c.children) {
      if (!(child instanceof Sprite) || !child.visible) continue;
      const texture = textureOf(child.texture);
      if (!texture) continue;
      this.placeBox(child, c.x + child.x * c.scale.x, c.y + child.y * c.scale.y, c.scale.x * child.scale.x, c.scale.y * child.scale.y, size);
      let key = this.reflections.get(child);
      if (!key) this.reflections.set(child, (key = {}));
      const p = this.panel(key, 'reflection', texture);
      const [rx, rz] = this.near(REFLECTION);
      p.mesh.position.set(rx, level, rz);
      const turn = this.facing.width(placed.x, placed.bottom - 0.5, this.clock);
      p.mesh.scale.set((c.scale.x * child.scale.x < 0 ? -placed.width : placed.width) * turn, -placed.height * REFLECTION_HEIGHT, 1);
    }
  }

  /**
   * A picture of ours (an HP figure, a mark), `width` x `height` tiles, `right` tiles right of
   * where the last unit picture stands, as the camera sees it, and `up` tiles above its foot.
   */
  beside(key: object, texture: Texture, right: number, width: number, height: number, up = 0): void {
    if (!this.foot.set) return;
    const p = this.panel(key, 'mark', texture);
    const [dx, dz] = aroundTile(this.yaw, right, 0, spot);
    p.mesh.position.set(this.foot.x + dx, this.foot.y + up, this.foot.z + dz);
    p.mesh.scale.set(width, height, 1);
  }

  /** Removes the panels whose picture is gone, and turns the reflections to stand across a camera turned by `yaw`. */
  end(yaw: number): void {
    this.units.length = this.unitCount;
    for (const [key, p] of this.panels) {
      if (p.seen === this.stamp) {
        if (p.role === 'reflection') p.mesh.rotation.y = yaw;
        continue;
      }
      this.panels.delete(key);
      this.group.remove(p.mesh);
      // The next picture to take this panel may not fade: a popped number's leftover opacity would hide it under the alpha test.
      // A reflection keeps its own, set once when made and never changed.
      if (p.role !== 'reflection') fade(p.mesh.material, 1, false);
      let free = this.pool.get(p.role);
      if (!free) this.pool.set(p.role, (free = []));
      free.push(p);
    }
  }

  private walk(c: Container, ox: number, oy: number, sx: number, sy: number, alpha: number, tint: number, size: number, role: Role, lift: number): void {
    if (!c.visible || c.alpha <= 0) return;
    const x = ox + c.x * sx;
    const y = oy + c.y * sy;
    const nsx = sx * c.scale.x;
    const nsy = sy * c.scale.y;
    const a = alpha * c.alpha;
    const t = c.tint !== 0xffffff ? c.tint : tint;
    // A unit's texts are the classic board's badges: the diorama stands its own beside it (`beside`).
    if (c instanceof Text) {
      if (role !== 'unit') this.number(c, x, y, size);
    } else if (c instanceof Sprite) this.picture(c, x, y, nsx, nsy, a, t, size, role, lift);
    for (const child of c.children) this.walk(child, x, y, nsx, nsy, a, t, size, role, lift);
  }

  private picture(sp: Sprite, x: number, y: number, sx: number, sy: number, alpha: number, tint: number, size: number, role: Role, lift: number): void {
    const texture = textureOf(sp.texture);
    if (!texture) return;
    this.placeBox(sp, x, y, sx, sy, size);
    // It stands on its own tile and hangs below its foot, or its shadow would fall away from it.
    placed.bottom -= this.reach;
    const p = this.panel(sp, role, texture);
    const [fx, z] = this.near(FOOT);
    // The height and the facing of its tile (its feet stand on the tile's edge).
    const mx = placed.x;
    const mz = placed.bottom - 0.5;
    p.mesh.position.set(fx, this.stand(mx, mz) + lift - this.reach, z);
    const turn = role === 'unit' ? this.facing.width(mx, mz, this.clock) : 1;
    p.mesh.scale.set((sx < 0 ? -placed.width : placed.width) * turn, placed.height, 1);
    p.mesh.material.color.setHex(tint);
    if (role === 'unit') {
      this.foot.x = fx;
      this.foot.y = p.mesh.position.y;
      this.foot.z = z;
      this.foot.set = true;
      this.noteUnit(p.mesh.position, placed);
    }
    // Effects glow (above 1: the bloom picks them up); they cast no shadow.
    if (role === 'effect') {
      p.mesh.material.color.multiplyScalar(1.25);
      this.effects++;
      const e = this.lastEffect;
      e.x = p.mesh.position.x;
      e.y = p.mesh.position.y + placed.height / 2;
      e.z = p.mesh.position.z;
      e.fresh ||= p.born === this.stamp;
    }
    fade(p.mesh.material, alpha, alpha < 1);
  }

  /** Keeps a unit panel's foot and size for this frame (`units`). */
  private noteUnit(at: { x: number; y: number; z: number }, size: Placed): void {
    const u = (this.units[this.unitCount++] ??= { x: 0, y: 0, z: 0, width: 0, height: 0, tx: 0, ty: 0 });
    u.x = at.x;
    u.y = at.y;
    u.z = at.z;
    u.width = size.width;
    u.height = size.height;
    u.tx = Math.floor(size.x);
    u.ty = Math.floor(size.bottom - 0.5);
  }

  /** The point `ahead` tiles in front of the middle of the tile `placed` stands on, towards the camera (`aroundTile`). */
  private near(ahead: number): [number, number] {
    aroundTile(this.yaw, 0, ahead, spot);
    spot[0] += placed.x;
    spot[1] += placed.bottom - 0.5;
    return spot;
  }

  /** Sets `placed` for picture `sp` placed at (x, y) board pixels, scaled by (sx, sy), `size` pixels per tile. */
  private placeBox(sp: Sprite, x: number, y: number, sx: number, sy: number, size: number): void {
    const { width: w, height: h } = sp.texture.frame;
    const xa = x + sx * -sp.anchor.x * w;
    const xb = x + sx * (1 - sp.anchor.x) * w;
    const top = y + sy * -sp.anchor.y * h;
    const bottom = y + sy * (1 - sp.anchor.y) * h;
    placed.x = (xa + xb) / 2 / size;
    placed.bottom = bottom / size;
    placed.width = Math.abs(xb - xa) / size;
    placed.height = (bottom - top) / size;
  }

  /** A number popping up on the board (`Text`): our pixel figures, rising from where it started. */
  private number(text: Text, x: number, y: number, size: number): void {
    const p = this.panel(text, 'mark', pixelText(text.text, 'pop'));
    if (p.born === this.stamp) p.startY = y;
    const z = p.startY / size + 0.35;
    // A text pixel is a twelfth of a tile.
    const k = 1 / 12;
    p.mesh.position.set(x / size, this.stand(x / size, z) + 0.55 + (p.startY - y) / size, z);
    p.mesh.scale.set(textWidth(text.text) * k, TEXT_HEIGHT * k, 1);
    fade(p.mesh.material, text.alpha, true);
  }

  /** The panel showing `key` this frame, made or taken from the pool. */
  private panel(key: object, role: Role, texture: Texture): Panel {
    let p = this.panels.get(key);
    if (!p) {
      p = this.pool.get(role)?.pop() ?? makePanel(role);
      p.born = this.stamp;
      this.panels.set(key, p);
      this.group.add(p.mesh);
    }
    p.seen = this.stamp;
    if (p.mesh.material.map !== texture) {
      p.mesh.material.map = texture;
      p.depth.map = texture;
      if (p.silhouette) p.silhouette.material.map = texture;
    }
    return p;
  }

  dispose(): void {
    const all = [...this.panels.values(), ...[...this.pool.values()].flat()];
    for (const p of all) {
      p.mesh.material.dispose();
      p.depth.dispose();
      p.silhouette?.material.dispose();
    }
    this.panels.clear();
    this.pool.clear();
  }
}

/** How far the picture of a unit's view goes below its tile, in tiles (AW1's and AW2's walking frames: `GBA_WALK_DROP`). */
export function reachBelow(view: Container, size: number): number {
  const picture = view.children.find((child) => child instanceof Sprite);
  return picture ? Math.max(0, (picture.y + (1 - picture.anchor.y) * picture.texture.frame.height * picture.scale.y) / size - 1) : 0;
}

/** Sets how see-through a panel is; three.js must rebuild its shader when transparency switches. */
function fade(material: Panel['mesh']['material'], opacity: number, transparent: boolean): void {
  material.opacity = opacity;
  if (material.transparent !== transparent) {
    material.transparent = transparent;
    material.needsUpdate = true;
  }
}

/** Draw order among the opaque things: the land first, then the silhouettes (tested against it alone), then the drawings. */
const ORDER = { silhouette: 1, drawing: 2, mark: 30 } as const;

function makePanel(role: Role): Panel {
  // Effects and figures are their own light; the units take the sun and the sky.
  const lit = role === 'unit';
  const material = lit ? new MeshLambertMaterial({ alphaTest: 0.5, side: DoubleSide }) : new MeshBasicMaterial({ alphaTest: 0.5, side: DoubleSide });
  if (role === 'reflection') {
    // A reflection shows through the water drawn over it.
    material.transparent = true;
    material.opacity = REFLECTION_ALPHA;
    material.alphaTest = 0.05;
    material.depthWrite = false;
  } else billboard(material, RAISE[role]);
  if (role === 'mark') {
    // Figures always read, whatever stands in front.
    material.depthTest = false;
    material.depthWrite = false;
  }
  const mesh = new Mesh(PLANE, material);
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, alphaTest: 0.5, side: DoubleSide });
  mesh.customDepthMaterial = depth;
  mesh.castShadow = lit;
  mesh.renderOrder = role === 'mark' ? ORDER.mark : ORDER.drawing;
  // A panel's mesh is not where it is drawn: the camera always sees it.
  mesh.frustumCulled = role === 'reflection';
  let silhouette: Panel['silhouette'] = null;
  if (role === 'unit') {
    silhouette = new Mesh(PLANE, silhouetteMaterial(null, RAISE.unit));
    silhouette.renderOrder = ORDER.silhouette;
    silhouette.frustumCulled = false;
    mesh.add(silhouette);
  }
  return { mesh, depth, silhouette, role, seen: 0, born: 0, startY: 0 };
}
