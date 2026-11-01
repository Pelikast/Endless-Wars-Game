import { Matrix4, Vector2, Vector3 } from 'three';
import { unitById } from '@awm/engine';
import type { Tile } from '@awm/ai';
import { battleAir, battleSea } from '@awm/rom';
import type { Controller } from '../../game/controller.js';
import type { BoardView } from '../board.js';
import type { Camera } from '../camera.js';
import { markedPath, tileMarks, type TileMark } from '../overlay-marks.js';
import { setViewport } from './billboard.js';
import { hpFigure } from './glyphs.js';
import { Lights } from './light.js';
import { projectBox, screenBox, Watched, type ScreenBox } from './occlusion.js';
import { markAlpha, Overlay } from './overlay.js';
import { Particles } from './particles.js';
import { Post, type Focus } from './post.js';
import { pickQuality, type DioramaQuality } from './quality.js';
import { WATER_LEVEL } from './relief.js';
import { groundAt, panFor, pickTile, pitchFor, type Angle, type FlatView } from './rig.js';
import { Scenery } from './scenery.js';
import { SpriteMirror, UNIT_RAISE } from './sprites.js';
import { Stage } from './stage.js';
import { Terrain } from './terrain.js';
import { Water } from './water.js';

export { BattleTheatre } from './battle/theatre.js';

/**
 * The HD-2D board (prototype): the game's board as a lit miniature, a diorama on a table, drawn
 * by three.js from the same state and the same pictures as the flat board. The flat board keeps
 * running underneath (unseen): it decides what is drawn where and animates it; the diorama
 * lifts its ground onto a relief, makes its scenery volumes of pixels, stands its units up facing
 * the camera, then lights and films the result.
 * Loaded on demand (`app/board-display.ts`): the classic board never loads three.js.
 */

/** Tiles an aircraft flies above the ground; how far a ship rocks (tiles) and how fast (ms per rock). */
const FLIGHT = 0.45;
const ROCK = 0.018;
const ROCK_MS = 900;
/** Milliseconds between two puffs of dust under a moving unit. */
const DUST_MS = 60;
/** How much of a unit, and of the cursor's or a marked tile, the scenery may cover before it fades. */
const UNIT_SHARE = 0.2;
const TILE_SHARE = 0.3;
/** The depth of field's strongest blur (the lowest angle); it fades out as the view steepens. */
const MAX_BLUR = 0.35;
/** A unit's panel as a tap finds it: its picture less its empty margins (shares of its width and height). */
const TAP_SIDE = 0.15;
const TAP_TOP = 0.2;

/** The flat camera as the pointer drives it, with the diorama's own turn. */
export interface PointerCamera {
  readonly tileDev: number;
  screenToTile(sx: number, sy: number): [number, number] | null;
  pan(dx: number, dy: number): void;
  zoomAt(factor: number, sx: number, sy: number): void;
  twist(radians: number): void;
}

/** The diorama's settings, read each frame. */
export interface DioramaOptions {
  /** The theme's painted shadows (`BoardTheme.drawnShadow`). */
  drawnShadow?: readonly [number, number, number];
  /** The tilt chosen in Options. */
  angle: () => Angle;
}

export class Diorama {
  readonly quality: DioramaQuality;
  /** The tactical view: the camera straight down, for reading the board. */
  tactical = false;
  private readonly stage: Stage;
  private readonly terrain: Terrain;
  private readonly scenery: Scenery;
  private readonly water = new Water();
  private readonly lights: Lights;
  private readonly sprites: SpriteMirror;
  private readonly overlay: Overlay;
  private readonly particles: Particles;
  private readonly watched = new Watched();
  private post: Post | null;
  private clock = 0;
  private dustDue = 0;
  private weather = '';
  /** What the marks were made for (controller version, units drawn, the cursor: the path and a silo's blast follow it), and the marks. */
  private marked = [-1, -1, -1, -1];
  private marks: readonly TileMark[] = [];
  private markColours = new Map<number, readonly [number, number]>();
  private readonly walked = new Map<number, number>();
  private readonly bufferSize = new Vector2();
  private readonly viewProjection = new Matrix4();
  private readonly focus: Focus = { depth: 60, range: 1, span: 1, strength: 0 };
  private readonly point = new Vector3();
  private readonly panelBox = screenBox();
  private readonly view: FlatView = { x: 0, y: 0, tile: 1, fitTile: 1, viewW: 1, viewH: 1, insetTop: 0, insetBottom: 0, mapW: 1, mapH: 1 };
  private readonly hidden = (box: ScreenBox, tile: number) => this.watched.hiddenBy(box, tile);

  constructor(
    private readonly host: HTMLElement,
    private readonly board: BoardView,
    private readonly ctrl: Controller,
    private readonly camera: Camera,
    private readonly options: DioramaOptions,
  ) {
    this.terrain = new Terrain(options.drawnShadow);
    this.scenery = new Scenery(options.drawnShadow);
    this.quality = pickQuality(host.clientWidth, host.clientHeight, matchMedia('(pointer: coarse)').matches);
    this.stage = new Stage(this.quality.maxPixelRatio);
    this.lights = new Lights(this.quality.shadowMap);
    const stand = (x: number, z: number) => this.terrain.standHeight(x, z);
    this.sprites = new SpriteMirror(stand);
    this.overlay = new Overlay(stand);
    this.particles = new Particles(this.quality.particles);
    this.post = this.quality.post ? new Post(this.quality.blurScale) : null;
    this.stage.scene.add(this.terrain.group, this.scenery.group, this.water.mesh, this.lights.group, this.sprites.group, this.overlay.group, this.particles.points);
    host.prepend(this.stage.canvas);
    this.resize();
  }

  /** The canvas the pointer drives. */
  get canvas(): HTMLCanvasElement {
    return this.stage.canvas;
  }

  /** Turns the post-processing off or on (measures, and the lightest quality). */
  setPost(on: boolean): void {
    this.post?.dispose();
    this.post = on ? new Post(this.quality.blurScale) : null;
    this.resize();
  }

  resize(): void {
    this.stage.resize(this.host.clientWidth, this.host.clientHeight);
    const size = this.stage.renderer.getDrawingBufferSize(this.bufferSize);
    setViewport(size.x, size.y);
    this.post?.resize(size.x, size.y);
  }

  /** The tile under screen point (sx, sy) (CSS px): a unit's picture there, else the scenery or the ground the ray meets first. */
  pick(sx: number, sy: number): [number, number] | null {
    const s = this.ctrl.session.state;
    const cam = this.stage.camera;
    const nx = (sx / this.camera.viewW) * 2 - 1;
    const ny = 1 - (sy / this.camera.viewH) * 2;
    let best: [number, number] | null = null;
    let nearest = Infinity;
    const r = this.panelBox;
    for (const u of this.sprites.units) {
      this.panelOnScreen(u, r);
      const inset = (r.x1 - r.x0) * TAP_SIDE;
      if (nx < r.x0 + inset || nx > r.x1 - inset || ny < r.y0 || ny > r.y1 - (r.y1 - r.y0) * TAP_TOP || r.near >= nearest) continue;
      nearest = r.near;
      best = [Math.floor(u.x), Math.floor(u.z)];
    }
    if (best && best[0] >= 0 && best[1] >= 0 && best[0] < s.width && best[1] < s.height) return best;
    return pickTile(cam, this.camera.viewW, this.camera.viewH, sx, sy, s.width, s.height, (x, z) => Math.max(this.terrain.standHeight(x, z), this.scenery.surface(x, z)));
  }

  /** The flat camera for the pointer: drags move the ground under the finger, zooms keep the point under it. */
  pointerCamera(): PointerCamera {
    const cam = this.camera;
    return {
      get tileDev() {
        return cam.tileDev;
      },
      screenToTile: (sx, sy) => this.pick(sx, sy),
      pan: (dx, dy) => {
        const [px, py] = panFor(dx, dy, this.stage.pose, cam.tile);
        cam.pan(px, py);
      },
      zoomAt: (factor, sx, sy) => {
        const g = groundAt(this.stage.camera, cam.viewW, cam.viewH, sx, sy);
        cam.zoomAt(factor, g ? cam.x + g[0] * cam.tile : sx, g ? cam.y + g[1] * cam.tile : sy);
      },
      twist: (radians) => this.stage.twist(radians),
    };
  }

  frame(dt: number): void {
    this.clock += dt;
    const s = this.ctrl.session.state;
    const scene = this.board.scene;
    if (!scene.tileSize) return;
    if (this.terrain.update(scene.terrain, scene.tileSize, s) && this.terrain.relief) {
      this.water.build(this.terrain.relief, s.width, s.height);
      this.overlay.build(this.terrain.relief, s.width, s.height);
      this.weather = '';
    }
    const theme = scene.terrain.children[0];
    const stand = (x: number, z: number) => this.terrain.standHeight(x, z);
    if (theme && this.scenery.follow(theme, scene.tileSize, s.width, s.height, (i) => s.tiles[i]!.terrain, stand)) this.marked[0] = -1;
    if (this.weather !== s.weather) {
      this.weather = s.weather;
      this.lights.set(s.weather, s.width, s.height);
    }
    const kind = this.ctrl.mode.kind;
    const pitch = pitchFor(this.options.angle(), this.tactical, kind === 'selected' || kind === 'target');
    this.stage.update(dt, this.flatView(), pitch, this.board.shakeAmplitude / 16, this.lights.background);
    this.mirror(dt, scene.tileSize);
    this.lights.step(dt, this.sprites.effects, this.sprites.lastEffect);
    const e = this.sprites.lastEffect;
    if (e.fresh) {
      this.particles.sparks(e.x, e.y, e.z);
      this.lights.flash(e.x, e.y, e.z);
    }
    this.mark();
    this.keepInSight(dt);
    this.particles.step(dt, s.weather, this.stage.pose.tx, this.stage.pose.tz, this.bufferSize.y);
    this.water.step(dt, s.weather);
    this.draw();
  }

  /** Stands up the board's drawings: the units (aircraft aloft, ships rocking), their walkers, the effects. */
  private mirror(dt: number, size: number): void {
    const scene = this.board.scene;
    const m = this.sprites;
    m.begin();
    scene.units.forEach((c, id) => {
      const lift = this.lift(id);
      m.mirror(c, size, 'unit', lift);
      const u = unitById(this.ctrl.session.state, id);
      if (u && c.visible && battleSea(u.type)) m.reflect(c, size, WATER_LEVEL - 0.004);
      const hp = u && c.visible ? this.board.look(u).shownHp : 10;
      // In the tile's bottom right corner, standing where the unit stands.
      if (hp < 10) m.extra(c, hpFigure(hp), c.x / size + 0.78, c.y / size + 0.88, 5 / 16, 7 / 16, lift);
    });
    this.dustDue -= dt;
    scene.walkers.forEach((c, id) => {
      m.mirror(c, size, 'unit', this.lift(id));
      // Dust where a ground unit moves (not where it marches on the spot).
      const at = c.x * 7919 + c.y;
      const moved = this.walked.get(id) !== at;
      this.walked.set(id, at);
      const u = unitById(this.ctrl.session.state, id);
      if (!moved || this.dustDue > 0 || !u || battleAir(u.type) || battleSea(u.type)) return;
      const x = c.x / size + 0.5;
      const z = c.y / size + 0.62;
      this.particles.dust(x, this.terrain.standHeight(x, z), z);
    });
    if (this.dustDue <= 0) this.dustDue = DUST_MS;
    m.mirror(scene.ghosts, size, 'unit');
    m.mirror(scene.effects, size, 'effect');
    m.mirror(scene.numbers, size, 'mark');
    m.end(this.stage.yaw);
  }

  /** How far unit `id` stands above its ground: aircraft fly, ships rock on the water. */
  private lift(id: number): number {
    const u = unitById(this.ctrl.session.state, id);
    if (!u) return 0;
    if (battleAir(u.type)) return FLIGHT;
    return battleSea(u.type) ? -ROCK + ROCK * Math.sin(this.clock / ROCK_MS + u.x * 1.7 + u.y) : 0;
  }

  /** The marks over the ground and on the scenery (fog, reach, targets, path), the cursor and the dialogue's arrows. */
  private mark(): void {
    const ctrl = this.ctrl;
    const s = ctrl.session.state;
    const m = this.marked;
    const [cx, cy] = ctrl.cursor;
    if (m[0] !== ctrl.version || m[1] !== this.board.unitsDrawn || m[2] !== cx || m[3] !== cy) {
      m[0] = ctrl.version;
      m[1] = this.board.unitsDrawn;
      m[2] = cx;
      m[3] = cy;
      this.marks = tileMarks(ctrl);
      this.overlay.paint(s.width, this.board.shade, this.marks, markedPath(ctrl));
      this.markColours.clear();
      for (const mark of this.marks) this.markColours.set(mark.tile, [mark.color, Math.min(0.7, markAlpha(mark))]);
      this.scenery.mark((tile) => this.markColours.get(tile) ?? null);
    }
    this.overlay.place(this.cursor(), this.clock, this.board.marks, this.stage.yaw);
  }

  /** The flat camera as the stage reads it (with its farthest zoom). */
  private flatView(): FlatView {
    const c = this.camera;
    const v = this.view;
    v.x = c.x;
    v.y = c.y;
    v.tile = c.tile;
    v.fitTile = c.fitTileDev / c.dpr;
    v.viewW = c.viewW;
    v.viewH = c.viewH;
    v.insetTop = c.insetTop;
    v.insetBottom = c.insetBottom;
    v.mapW = c.mapW;
    v.mapH = c.mapH;
    return v;
  }

  /** The cursor's tile while it shows. */
  private cursor(): Tile | null {
    const kind = this.ctrl.mode.kind;
    return kind !== 'turnStart' && kind !== 'gameOver' ? this.ctrl.cursor : null;
  }

  /** Fades the scenery standing in front of the units, the cursor and the marked tiles. */
  private keepInSight(dt: number): void {
    const cam = this.stage.camera;
    const vp = this.viewProjection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    const w = this.watched;
    const width = this.ctrl.session.state.width;
    w.begin();
    for (const u of this.sprites.units) {
      const depth = this.point.set(u.x, u.y + UNIT_RAISE, u.z).project(cam).z * 0.5 + 0.5;
      this.panelOnScreen(u, w.add(depth, Math.floor(u.z) * width + Math.floor(u.x), UNIT_SHARE));
    }
    const c = this.cursor();
    if (c) this.watchTile(vp, c[0], c[1]);
    for (const m of this.marks) this.watchTile(vp, m.tile % width, Math.floor(m.tile / width));
    this.scenery.step(dt, vp, this.hidden);
  }

  /** The rectangle (normalized device coordinates) of a panel facing the camera, standing on its foot's point; `near`: its foot's depth. */
  private panelOnScreen(u: { x: number; y: number; z: number; width: number; height: number }, out: ScreenBox): void {
    const cam = this.stage.camera;
    // Its size on the screen per tile, at its distance (the projection's scale over its depth).
    const away = -this.point.set(u.x, u.y, u.z).applyMatrix4(cam.matrixWorldInverse).z;
    const p = this.point.set(u.x, u.y, u.z).project(cam);
    const m = cam.projectionMatrix.elements;
    const half = (u.width * m[0]!) / away / 2;
    out.x0 = p.x - half;
    out.x1 = p.x + half;
    out.y0 = p.y;
    out.y1 = p.y + (u.height * m[5]!) / away;
    out.near = out.far = p.z * 0.5 + 0.5;
  }

  /** Keeps tile (x, y) in sight: its ground's rectangle on the screen, at its depth. */
  private watchTile(vp: ArrayLike<number>, x: number, y: number): void {
    const width = this.ctrl.session.state.width;
    const h = this.terrain.standHeight(x + 0.5, y + 0.5);
    const depth = this.point.set(x + 0.5, h, y + 0.5).project(this.stage.camera).z * 0.5 + 0.5;
    projectBox(vp, x, h, y, x + 1, h, y + 1, this.watched.add(depth, y * width + x, TILE_SHARE));
  }

  /** Where the view is sharp: a wide band around its middle; less blur the steeper it looks, none straight down. */
  private focusNow(): Focus {
    const pitch = this.stage.pose.pitch;
    // The depth the board's ground spans from the top of the screen to its bottom.
    const across = this.camera.viewH / this.stage.pose.scale / Math.tan(pitch);
    const f = this.focus;
    f.depth = this.stage.distance;
    f.range = across * 0.4 + 1.5;
    f.span = across * 0.3 + 1;
    f.strength = this.tactical ? 0 : Math.max(0, Math.min(MAX_BLUR, (70 - (pitch * 180) / Math.PI) / 40));
    return f;
  }

  private draw(): void {
    const { renderer, scene, camera } = this.stage;
    if (this.post) this.post.render(renderer, scene, camera, this.focusNow(), this.board.flashOn ? 0.75 : 0);
    else {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    }
  }

  destroy(): void {
    this.stage.canvas.remove();
    this.post?.dispose();
    this.terrain.dispose();
    this.scenery.dispose();
    this.water.dispose();
    this.sprites.dispose();
    this.overlay.dispose();
    this.particles.dispose();
    this.stage.dispose();
  }
}
