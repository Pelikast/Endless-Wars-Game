import { BufferAttribute, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshDepthMaterial, MeshLambertMaterial, PlaneGeometry, RGBADepthPacking, type Texture } from 'three';
import { Container, Sprite, Text } from 'pixi.js';
import { pixelText, TEXT_HEIGHT, textWidth } from './glyphs.js';
import { textureOf, textureWithout } from './pictures.js';

/**
 * The board's drawings standing in the diorama: every picture the flat board shows (the theme's
 * mountains, woods, buildings and structures, the units, their walkers, explosions and other tile
 * animations) as an upright panel facing the camera, at the size of its tile, in its own pixels.
 * The flat board keeps placing and animating them; each frame the panels follow.
 */

/** What a drawing is: it decides how far in front of its tile's middle it stands and whether it is lit. */
type Role = 'standing' | 'unit' | 'effect' | 'mark' | 'reflection';

/** How far each kind stands from the bottom of its picture towards the back (tiles), so units show in front of a mountain, effects in front of units. */
const BACK: Record<Role, number> = { standing: 0.5, unit: 0.38, effect: 0.3, mark: 0.26, reflection: 0.38 };
/** A ship's reflection: its picture upside down under the water, squashed, faint. */
const REFLECTION_HEIGHT = 0.5;
const REFLECTION_ALPHA = 0.32;

/** A unit panel's plane: 1 x 1, standing on its bottom middle; lit as if it faced the sky (a sprite is lit evenly, never from behind). */
const PLANE = (() => {
  const g = new PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  const normals = g.getAttribute('normal') as BufferAttribute;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  return g;
})();

interface Panel {
  mesh: Mesh<PlaneGeometry, MeshLambertMaterial | MeshBasicMaterial>;
  depth: MeshDepthMaterial;
  role: Role;
  seen: number;
  /** The frame it began showing its picture. */
  born: number;
  /** A number popping up: the row it started from (board pixels). */
  startY: number;
}

/** Where a picture stands: its middle and bottom on the ground (tiles), its size, mirrored or not. */
interface Placed {
  x: number;
  bottom: number;
  width: number;
  height: number;
}

const placed: Placed = { x: 0, bottom: 0, width: 0, height: 0 };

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

  constructor(
    /** Height a drawing standing at (x, z) stands on. */
    private stand: (x: number, z: number) => number,
    /** The colour the land's drawings paint their shadow with (left out: the diorama casts real ones). */
    private drawnShadow: readonly [number, number, number] | undefined,
  ) {}

  begin(): void {
    this.stamp++;
    this.effects = 0;
    this.lastEffect.fresh = false;
  }

  /**
   * Mirrors every picture under `c` (board pixels, `size` per tile) as `role` panels, `lift`
   * tiles above what they stand on (aircraft fly). `skipFlat`: pictures lying flat (below 0 in
   * the theme's layer) are part of the ground's picture.
   */
  mirror(c: Container, size: number, role: Role, lift = 0, skipFlat = false): void {
    this.walk(c, 0, 0, 1, 1, 1, 0xffffff, size, role, lift, skipFlat);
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
      p.mesh.position.set(placed.x, level, placed.bottom - BACK.reflection);
      p.mesh.scale.set(c.scale.x * child.scale.x < 0 ? -placed.width : placed.width, -placed.height * REFLECTION_HEIGHT, 1);
    }
  }

  /** A picture of ours (an HP figure) at (x, z) tiles, `height` tall, standing `lift` above the ground. */
  extra(key: object, texture: Texture, x: number, z: number, width: number, height: number, lift: number): void {
    const p = this.panel(key, 'mark', texture);
    p.mesh.position.set(x, this.stand(x, z) + lift, z);
    p.mesh.scale.set(width, height, 1);
  }

  /** Removes the panels whose picture is gone, and turns the others to face a camera turned by `yaw`. */
  end(yaw: number): void {
    for (const [key, p] of this.panels) {
      if (p.seen === this.stamp) {
        p.mesh.rotation.y = yaw;
        continue;
      }
      this.panels.delete(key);
      this.group.remove(p.mesh);
      let free = this.pool.get(p.role);
      if (!free) this.pool.set(p.role, (free = []));
      free.push(p);
    }
  }

  private walk(c: Container, ox: number, oy: number, sx: number, sy: number, alpha: number, tint: number, size: number, role: Role, lift: number, skipFlat: boolean): void {
    if (!c.visible || c.alpha <= 0) return;
    const x = ox + c.x * sx;
    const y = oy + c.y * sy;
    const nsx = sx * c.scale.x;
    const nsy = sy * c.scale.y;
    const a = alpha * c.alpha;
    const t = c.tint !== 0xffffff ? c.tint : tint;
    if (c instanceof Text) this.number(c, x, y, size);
    else if (c instanceof Sprite) this.picture(c, x, y, nsx, nsy, a, t, size, role, lift);
    for (const child of c.children) {
      if (skipFlat && child.zIndex < 0) continue;
      this.walk(child, x, y, nsx, nsy, a, t, size, role, lift, false);
    }
  }

  private picture(sp: Sprite, x: number, y: number, sx: number, sy: number, alpha: number, tint: number, size: number, role: Role, lift: number): void {
    const texture = role === 'standing' && this.drawnShadow ? textureWithout(sp.texture, this.drawnShadow) : textureOf(sp.texture);
    if (!texture) return;
    this.placeBox(sp, x, y, sx, sy, size);
    const p = this.panel(sp, role, texture);
    const z = placed.bottom - BACK[role];
    p.mesh.position.set(placed.x, this.stand(placed.x, z) + lift, z);
    p.mesh.scale.set(sx < 0 ? -placed.width : placed.width, placed.height, 1);
    p.mesh.material.color.setHex(tint);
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
    const see = alpha < 1;
    p.mesh.material.opacity = alpha;
    if (p.mesh.material.transparent !== see) {
      p.mesh.material.transparent = see;
      p.mesh.material.needsUpdate = true;
    }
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
    p.mesh.material.opacity = text.alpha;
    p.mesh.material.transparent = true;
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
    }
    return p;
  }

  dispose(): void {
    const all = [...this.panels.values(), ...[...this.pool.values()].flat()];
    for (const p of all) {
      p.mesh.material.dispose();
      p.depth.dispose();
    }
    this.panels.clear();
    this.pool.clear();
  }
}

function makePanel(role: Role): Panel {
  // Effects and marks are their own light; the land's drawings and the units take the sun and the sky.
  const lit = role === 'standing' || role === 'unit';
  const material = lit ? new MeshLambertMaterial({ alphaTest: 0.5, side: DoubleSide }) : new MeshBasicMaterial({ alphaTest: 0.5, side: DoubleSide });
  // A reflection shows through the water drawn over it.
  if (role === 'reflection') {
    material.transparent = true;
    material.opacity = REFLECTION_ALPHA;
    material.alphaTest = 0.05;
    material.depthWrite = false;
  }
  const mesh = new Mesh(PLANE, material);
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, alphaTest: 0.5, side: DoubleSide });
  mesh.customDepthMaterial = depth;
  mesh.castShadow = lit;
  if (role === 'mark') mesh.renderOrder = 2;
  return { mesh, depth, role, seen: 0, born: 0, startY: 0 };
}
