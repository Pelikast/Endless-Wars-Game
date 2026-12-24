import { Color, DoubleSide, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshDepthMaterial, MeshLambertMaterial, RGBADepthPacking, type Camera, type Texture } from 'three';
import { Container, Sprite, type Texture as PixiTexture } from 'pixi.js';
import { BAYER, billboard } from './billboard.js';
import { aroundTile } from './facing.js';
import { panelBox, screenBox, type ScreenBox } from './occlusion.js';
import { sharpTexture } from './pictures.js';
import { PLANE } from './sprites.js';
import { drawingTile } from './voxels.js';
import { shadowTest, type DrawnShadows } from '../drawn-shadow.js';

/**
 * The board's scenery as cards: every picture the theme draws standing (woods, mountains,
 * buildings, structures) stands as itself, a panel of its own pixels facing the camera like the
 * units (`billboard.ts`), its bottom edge on the near edge of its tile. Seen from straight above,
 * the view the board starts in, each card covers exactly the pixels the classic board shows, in
 * the classic board's order (a building's top over the tile behind it, what the theme draws over
 * every row, as structures and the marks of `render/marks.ts`, over all of them, the units over
 * all of it),
 * so its colours and its army read at once; tilted, the cards stand up in the lit model, as 2D
 * sprites do in HD-2D games, and cast their shadows. One instanced mesh per picture; cards that
 * hide a unit, the cursor or a marked tile fade in a pixel dither; those of marked tiles take the
 * mark's colour.
 */

/** Milliseconds for a card to fade out of the way, or back; how much of a faded card still shows. */
const FADE_MS = 160;
const FADED = 0.3;
/** How much a mark lights the card it colours (as a glow, past the shading). */
const MARK_GLOW = 0.45;
/**
 * How far above the table cards take their depth (tiles; `billboard.ts`): over the ground's
 * relief, under the units (1.6); and how much nearer each tile towards the camera takes it, so
 * that straight from above, where all cards lie at one depth, a nearer row covers the row behind
 * it as on the classic board.
 */
const CARD_DEPTH = 0.4;
const ROW_DEPTH = 0.002;

/**
 * A card's depth (`CARD_DEPTH` from its foot, raised over the ground's height `base`), nearer by
 * `along` tiles towards the camera (its row's place), and nearer than every row when the theme
 * draws it over them all (`over`) on a board of `span` (its width and height, in tiles).
 */
export function cardRaise(base: number, along: number, over: boolean, span: number): number {
  return CARD_DEPTH - base + ROW_DEPTH * (along + (over ? span : 0));
}

/** The cards of one picture: their mesh and their fade, mark and depth per instance. */
interface Deck {
  mesh: InstancedMesh<typeof PLANE, MeshLambertMaterial>;
  fade: InstancedBufferAttribute;
  mark: InstancedBufferAttribute;
  raise: InstancedBufferAttribute;
  used: number;
  capacity: number;
}

/** A picture standing on the board, as one card. */
interface Card {
  sprite: Sprite;
  deck: Deck;
  slot: number;
  /** Its tile (y * width + x); the middle of its footprint and half its side (tiles); its size (tiles). */
  tile: number;
  cx: number;
  cz: number;
  half: number;
  width: number;
  height: number;
  /** Height of the ground it stands on. */
  base: number;
  /** Drawn over every row of the board (structures, marks). */
  over: boolean;
  fade: number;
  tint: number;
  box: ScreenBox;
}

const matrix = new Matrix4();
const spot: [number, number] = [0, 0];

export class SceneryCards {
  readonly group = new Group();
  private readonly decks = new Map<PixiTexture, Deck>();
  private cards: Card[] = [];
  private builtFor: Container | null = null;
  /** The camera's turn the cards were last placed for. */
  private placedYaw = NaN;
  /** The board's width and height (tiles). */
  private span = 0;

  constructor(
    /** The colours the theme paints its drawings' shadows with (left out: the diorama casts real ones). */
    private readonly drawnShadows: DrawnShadows | undefined,
  ) {}

  /** Follows the theme's terrain layer `theme` (drawn at `size` pixels per tile); true when it was rebuilt. */
  follow(theme: Container, size: number, width: number, height: number, stand: (x: number, z: number) => number): boolean {
    if (theme === this.builtFor) return false;
    this.builtFor = theme;
    for (const d of this.decks.values()) d.used = 0;
    this.span = width + height;
    const standing: { sprite: Sprite; x: number; y: number; over: boolean }[] = [];
    // Pictures standing in the layer (flat ones, below 0, are the ground's picture), and those drawn over every row.
    for (const c of theme.children) {
      if (c.zIndex < 0) continue;
      const pictures: { sprite: Sprite; x: number; y: number }[] = [];
      collect(c, theme.x, theme.y, pictures);
      for (const p of pictures) standing.push({ ...p, over: c.zIndex >= height });
    }
    this.cards = [];
    for (const { sprite, x, y, over } of standing) {
      const w = (sprite.texture.frame.width * Math.abs(sprite.scale.x)) / size;
      const h = (sprite.texture.frame.height * Math.abs(sprite.scale.y)) / size;
      const left = x / size;
      const front = y / size + h;
      const [tx, ty] = drawingTile(left, front, w);
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const deck = this.deck(sprite.texture);
      if (!deck) continue;
      // Its footprint: as deep as it is wide, from its bottom edge back.
      const half = w / 2;
      const card: Card = { sprite, deck, slot: deck.used++, tile: ty * width + tx, cx: left + half, cz: front - half, half, width: w, height: h, base: 0, over, fade: 1, tint: -1, box: screenBox() };
      card.base = stand(card.cx, card.cz);
      this.cards.push(card);
    }
    for (const d of this.decks.values()) this.size(d);
    for (const c of this.cards) {
      c.deck.fade.setX(c.slot, 1);
      c.deck.mark.setXYZW(c.slot, 0, 0, 0, 0);
    }
    for (const d of this.decks.values()) {
      d.fade.needsUpdate = true;
      d.mark.needsUpdate = true;
    }
    this.placedYaw = NaN;
    return true;
  }

  /**
   * Places the cards for a camera turned by `yaw` (each on the edge of its tile nearest the
   * camera), fades those `hidden` says are in the way (their rectangle on the screen of `camera`,
   * and their tile) over `dt` ms, and follows the fog's tint of their pictures.
   */
  step(dt: number, camera: Camera, yaw: number, hidden: (box: ScreenBox, tile: number) => boolean): void {
    if (yaw !== this.placedYaw) this.place(yaw);
    const k = 1 - Math.exp(-dt / FADE_MS);
    for (const c of this.cards) {
      const [dx, dz] = aroundTile(yaw, 0, c.half, spot);
      panelBox(camera, c.cx + dx, c.base + CARD_DEPTH, c.cz + dz, c.width, c.height, c.box);
      const goal = !c.sprite.visible ? 0 : hidden(c.box, c.tile) ? FADED : 1;
      if (Math.abs(goal - c.fade) > 0.002) {
        c.fade += (goal - c.fade) * k;
        c.deck.fade.setX(c.slot, c.fade);
        c.deck.fade.needsUpdate = true;
      }
      const tint = c.sprite.tint;
      if (tint !== c.tint) {
        c.tint = tint;
        c.deck.mesh.setColorAt(c.slot, colourOf(tint));
        if (c.deck.mesh.instanceColor) c.deck.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Colours the cards standing on marked tiles (`markOf(tile)`: an sRGB colour and its strength, or null). */
  mark(markOf: (tile: number) => readonly [number, number] | null): void {
    for (const c of this.cards) {
      const m = markOf(c.tile);
      const rgb = colourOf(m ? m[0] : 0);
      c.deck.mark.setXYZW(c.slot, rgb.r, rgb.g, rgb.b, m ? m[1] : 0);
      c.deck.mark.needsUpdate = true;
    }
  }

  /** Stands each card on the edge of its tile nearest a camera turned by `yaw`, its depth over the relief and nearer row by row towards the camera. */
  private place(yaw: number): void {
    this.placedYaw = yaw;
    const toX = Math.sin(yaw);
    const toZ = Math.cos(yaw);
    for (const c of this.cards) {
      const [dx, dz] = aroundTile(yaw, 0, c.half, spot);
      matrix.makeScale(c.width, c.height, 1).setPosition(c.cx + dx, c.base, c.cz + dz);
      c.deck.mesh.setMatrixAt(c.slot, matrix);
      // Its depth from one height for all (the relief would order the rows otherwise), a little nearer the nearer its row.
      c.deck.raise.setX(c.slot, cardRaise(c.base, c.cx * toX + c.cz * toZ, c.over, this.span));
    }
    for (const d of this.decks.values()) {
      d.mesh.instanceMatrix.needsUpdate = true;
      d.raise.needsUpdate = true;
    }
  }

  /** The cards of picture `texture` (made once), or null when it is not a canvas of the theme. */
  private deck(texture: PixiTexture): Deck | null {
    const hit = this.decks.get(texture);
    if (hit) return hit;
    const map = cardTexture(texture, this.drawnShadows);
    if (!map) return null;
    const material = cardMaterial(map);
    const deck: Deck = {
      mesh: new InstancedMesh(PLANE, material, 0),
      fade: new InstancedBufferAttribute(new Float32Array(0), 1),
      mark: new InstancedBufferAttribute(new Float32Array(0), 4),
      raise: new InstancedBufferAttribute(new Float32Array(0), 1),
      used: 0,
      capacity: 0,
    };
    this.decks.set(texture, deck);
    return deck;
  }

  /** Gives `d`'s mesh room for its cards this time (a new mesh when it grows), or takes it off the board when unused. */
  private size(d: Deck): void {
    if (d.used > d.capacity) {
      const material = d.mesh.material;
      this.group.remove(d.mesh);
      d.mesh.dispose();
      d.capacity = d.used;
      d.fade = new InstancedBufferAttribute(new Float32Array(d.capacity).fill(1), 1);
      d.mark = new InstancedBufferAttribute(new Float32Array(d.capacity * 4), 4);
      d.raise = new InstancedBufferAttribute(new Float32Array(d.capacity), 1);
      // Each deck has its own instanced attributes on its own copy of the plane.
      const g = PLANE.clone();
      g.setAttribute('aFade', d.fade);
      g.setAttribute('aMark', d.mark);
      g.setAttribute('aRaise', d.raise);
      d.mesh = new InstancedMesh(g, material, d.capacity);
      d.mesh.customDepthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, alphaTest: 0.5, map: material.map, side: DoubleSide });
      // The upright card casts the shadow (the shadow pass ignores the turn to the camera).
      d.mesh.castShadow = true;
      // A card is never where it is drawn: the camera always sees it.
      d.mesh.frustumCulled = false;
      d.mesh.renderOrder = CARD_ORDER;
    }
    d.mesh.count = d.used;
    if (d.used && !d.mesh.parent) this.group.add(d.mesh);
    if (!d.used) this.group.remove(d.mesh);
  }

  dispose(): void {
    for (const d of this.decks.values()) {
      if (d.mesh.geometry !== PLANE) d.mesh.geometry.dispose();
      d.mesh.customDepthMaterial?.dispose();
      d.mesh.material.map?.dispose();
      d.mesh.material.dispose();
      d.mesh.dispose();
    }
  }
}

/** Cards draw with the land, before the units' silhouettes (`sprites.ts`). */
const CARD_ORDER = 0;

const colour = new Color();

/** sRGB colour `hex` in the renderer's linear space (a shared colour: read it at once). */
const colourOf = (hex: number): Color => colour.setHex(hex);

/** Cards already cut, per picture: the board shown again does not read its canvases again. */
const textures = new WeakMap<PixiTexture, Texture>();

/** Picture `texture` as a sharp texture of its own, its painted shadow left out (the diorama casts real ones), or null when it is not a canvas. */
function cardTexture(texture: PixiTexture, drawnShadows: DrawnShadows | undefined): Texture | null {
  const hit = textures.get(texture);
  if (hit) return hit;
  const resource: unknown = texture.source.resource;
  if (!(resource instanceof HTMLCanvasElement)) return null;
  const { x, y, width, height } = texture.frame;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.drawImage(resource, x, y, width, height, 0, 0, width, height);
  if (drawnShadows?.length) {
    const isShadow = shadowTest(drawnShadows);
    const image = g.getImageData(0, 0, width, height);
    const px = image.data;
    for (let i = 0; i < px.length; i += 4) if (isShadow(px[i]!, px[i + 1]!, px[i + 2]!)) px[i + 3] = 0;
    g.putImageData(image, 0, 0);
  }
  const t = sharpTexture(canvas);
  textures.set(texture, t);
  return t;
}

/** A card's material: its picture lit like the ground under the sun, tinted by its tile's mark, faded in a pixel dither per instance. */
function cardMaterial(map: Texture): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ map, alphaTest: 0.5, side: DoubleSide });
  return billboard(m, 'each', (shader) => {
    shader.vertexShader = `attribute float aFade;\nattribute vec4 aMark;\nvarying float vFade;\nvarying vec4 vMark;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;\nvMark = aMark;')}`;
    shader.fragmentShader = `varying float vFade;\nvarying vec4 vMark;\n${BAYER}\n${shader.fragmentShader
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (bayer4(gl_FragCoord.xy) >= vFade) discard;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vMark.rgb, vMark.a);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vMark.rgb * vMark.a * ${MARK_GLOW.toFixed(2)};`)}`;
  });
}

/** The drawings under `c` (at `ox`, `oy` board pixels), with their places. */
export function collect(c: Container, ox: number, oy: number, out: { sprite: Sprite; x: number; y: number }[]): void {
  const x = ox + c.x;
  const y = oy + c.y;
  if (c instanceof Sprite) out.push({ sprite: c, x: x - c.anchor.x * c.texture.frame.width * c.scale.x, y: y - c.anchor.y * c.texture.frame.height * c.scale.y });
  for (const child of c.children) collect(child, x, y, out);
}
