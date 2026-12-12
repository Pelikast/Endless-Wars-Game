import { DoubleSide, Group, Mesh, MeshBasicMaterial, MeshDepthMaterial, MeshLambertMaterial, RGBADepthPacking, Vector3, type Texture } from 'three';
import type { BattlePiece, BattleSideView, PieceKind } from '../../battle/view.js';
import { billboard } from '../billboard.js';
import { sharpTexture } from '../pictures.js';
import { PLANE } from '../sprites.js';
import { footAt, PX_PER_TILE, underFloor, type BattleLayout } from './layout.js';

/**
 * The battle screen's pictures in the HD-2D battle: every figure, projectile and effect the
 * battle shows (`BattleView`), each a panel facing the camera whole (`billboard.ts`), in the
 * game's own pixels magnified by nearest neighbour, at its place on its plinth. The picture keeps
 * its place around its foot exactly as on the battle screen (the screen's up is the camera's up);
 * the figures take the sun and cast shadows, the effects are their own light (they glow).
 */

/** How far above its anchor (its picture's bottom) each kind takes its depth (tiles): effects and projectiles show over the figures they hit. */
const RAISE = { figure: 0.5, effect: 1 } as const;
/** Width of a half of the battle screen (pixels). */
const HALF = 127;
/** Effects shine past white (the bloom picks them up). */
const GLOW = 1.12;

interface Panel {
  mesh: Mesh<typeof PLANE, MeshLambertMaterial | MeshBasicMaterial>;
  depth: MeshDepthMaterial;
  /** How far above its anchor it takes its depth (tiles), set as it is placed. */
  raise: { value: number };
  seen: number;
}

/** An effect that began this frame, where it shows (tiles). */
interface Fresh {
  kind: PieceKind;
  x: number;
  y: number;
  z: number;
}

const textures = new WeakMap<HTMLCanvasElement, Texture>();
const textureOf = (c: HTMLCanvasElement): Texture => {
  let t = textures.get(c);
  if (!t) textures.set(c, (t = sharpTexture(c)));
  return t;
};

const foot: [number, number, number] = [0, 0, 0];

export class Figures {
  readonly group = new Group();
  private readonly panels = new Map<object, Panel>();
  private readonly pool: { lit: Panel[]; glow: Panel[] } = { lit: [], glow: [] };
  private stamp = 0;
  /** Effects that began this frame (`freshCount` of them), and how many effects show. */
  readonly fresh: Fresh[] = [];
  freshCount = 0;
  effects = 0;
  /** Where the newest effect shows. */
  readonly lastEffect = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();

  begin(cameraRight: Vector3, cameraUp: Vector3): void {
    this.stamp++;
    this.freshCount = 0;
    this.effects = 0;
    this.right.copy(cameraRight);
    this.up.copy(cameraUp);
  }

  /**
   * Stands up side `i`'s pieces: `stand(x, z)` is the ground's height under a foot, `shift` how far
   * the side has slid out and shaken (tiles, outwards positive).
   */
  side(side: BattleSideView, i: 0 | 1, layout: BattleLayout, stand: (x: number, z: number) => number, shift: number, hull: ((anchor: Vector3, width: number) => void) | null): void {
    for (const p of side.pieces) {
      // A projectile shows only over its half of the battle screen: past the middle the other side's own takes over.
      if (p.kind === 'shot' && (p.d < 1 || p.d > HALF)) continue;
      // Nor under a flying side's floor: an aircraft's bombs fall out of the picture, never onto the tile below it.
      if (p.kind === 'shot' && underFloor(side, p.y)) continue;
      const panel = this.piece(p, i, side, layout, stand, shift);
      if (hull && p.kind === 'figure') hull(panel.mesh.position, (p.picture.c.width * p.scale) / PX_PER_TILE);
    }
  }

  private piece(p: BattlePiece, i: 0 | 1, side: BattleSideView, layout: BattleLayout, stand: (x: number, z: number) => number, shift: number): Panel {
    const pic = p.picture;
    const w = pic.c.width * p.scale;
    const h = pic.c.height * p.scale;
    // The picture's box around its foot, in battle pixels (screen down positive), mirrored on the left side.
    const left = (p.ox - pic.ox) * p.scale;
    const across = i === 0 ? -(left + w / 2) : left + w / 2;
    const bottom = (p.oy - pic.oy) * p.scale + h;
    footAt(layout, i, side, p.d, p.y, p.z, foot);
    const fx = foot[0] + (i === 0 ? -shift : shift);
    const ground = stand(fx, foot[2]);
    // Dust is lit like the figures it rises from; the rest is fire and glows.
    const glow = p.kind !== 'figure' && p.kind !== 'dust';
    const panel = this.panel(p.key, glow, textureOf(pic.c));
    const m = panel.mesh;
    // From the foot on the ground: up the battle screen's up (the camera's), across its across.
    const rise = foot[1] - bottom / PX_PER_TILE;
    m.position.set(fx, ground, foot[2]).addScaledVector(this.up, rise).addScaledVector(this.right, across / PX_PER_TILE);
    m.scale.set(((i === 0 ? -1 : 1) * w) / PX_PER_TILE, h / PX_PER_TILE, 1);
    // A picture drawn below its foot (a ship's hull and wake: the battle screen lifts far figures by their depth) takes its depth from its foot, not under the sea floor.
    panel.raise.value = (glow ? RAISE.effect : RAISE.figure) + Math.max(0, -rise);
    m.material.opacity = p.alpha;
    // Gunfire glows but is too small to light the set (no flare, no sparks flying).
    if (!glow || p.kind === 'gunfire') return panel;
    this.effects++;
    this.lastEffect.copy(m.position).addScaledVector(this.up, h / PX_PER_TILE / 2);
    if (!this.isNew(p.key)) return panel;
    const f = (this.fresh[this.freshCount++] ??= { kind: p.kind, x: 0, y: 0, z: 0 });
    f.kind = p.kind;
    f.x = this.lastEffect.x;
    f.y = this.lastEffect.y;
    f.z = this.lastEffect.z;
    return panel;
  }

  /** Keys of the effects shown, so an effect is new only the first frame it shows. */
  private readonly known = new WeakSet<object>();

  private isNew(key: object): boolean {
    if (this.known.has(key)) return false;
    this.known.add(key);
    return true;
  }

  /** Takes the panels no longer shown off the set. */
  end(): void {
    for (const [key, p] of this.panels) {
      if (p.seen === this.stamp) continue;
      this.panels.delete(key);
      this.group.remove(p.mesh);
      (p.mesh.material instanceof MeshLambertMaterial ? this.pool.lit : this.pool.glow).push(p);
    }
  }

  /** The panel showing `key` this frame, made or taken from the pool. */
  private panel(key: object, glow: boolean, texture: Texture): Panel {
    let p = this.panels.get(key);
    if (!p) {
      p = (glow ? this.pool.glow : this.pool.lit).pop() ?? makePanel(glow);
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
    for (const p of [...this.panels.values(), ...this.pool.lit, ...this.pool.glow]) {
      p.mesh.material.dispose();
      p.depth.dispose();
    }
    this.panels.clear();
  }
}

/** Draw order: the land and the flats first, then the figures, then what glows over them. */
const ORDER = { figure: 2, effect: 3 } as const;

function makePanel(glow: boolean): Panel {
  // Drawn with the see-through things, after the water: a ship's hull and wake, drawn below its foot, show over the sea as on the battle screen.
  const options = { alphaTest: 0.5, side: DoubleSide, transparent: true };
  const material = glow ? new MeshBasicMaterial(options) : new MeshLambertMaterial(options);
  if (glow) material.color.setScalar(GLOW);
  const raise = { value: glow ? RAISE.effect : RAISE.figure };
  billboard(material, raise);
  const mesh = new Mesh(PLANE, material);
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, alphaTest: 0.5, side: DoubleSide });
  mesh.customDepthMaterial = depth;
  mesh.castShadow = !glow;
  mesh.renderOrder = glow ? ORDER.effect : ORDER.figure;
  // A panel's mesh is not where it is drawn: the camera always sees it.
  mesh.frustumCulled = false;
  return { mesh, depth, raise, seen: 0 };
}
