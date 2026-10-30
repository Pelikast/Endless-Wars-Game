import { Vector2 } from 'three';
import { unitById } from '@awm/engine';
import { battleAir, battleSea } from '@awm/rom';
import type { Controller } from '../../game/controller.js';
import type { BoardView } from '../board.js';
import type { Camera } from '../camera.js';
import { markedPath, tileMarks } from '../overlay-marks.js';
import { hpFigure } from './glyphs.js';
import { Lights } from './light.js';
import { Overlay } from './overlay.js';
import { Particles } from './particles.js';
import { Post } from './post.js';
import { pickQuality, type DioramaQuality } from './quality.js';
import { WATER_LEVEL } from './relief.js';
import { groundAt, panFor, tileAt } from './rig.js';
import { SpriteMirror } from './sprites.js';
import { Stage } from './stage.js';
import { Terrain } from './terrain.js';
import { Water } from './water.js';

/**
 * The HD-2D board (prototype): the game's board as a lit miniature, a diorama on a table, drawn
 * by three.js from the same state and the same pictures as the flat board. The flat board keeps
 * running underneath (unseen): it decides what is drawn where and animates it; the diorama
 * lifts its ground onto a relief and stands its drawings up, then lights and films the result.
 * Loaded on demand (`app/board-display.ts`): the classic board never loads three.js.
 */

/** Tiles an aircraft flies above the ground; how far a ship rocks (tiles) and how fast (ms per rock). */
const FLIGHT = 0.45;
const ROCK = 0.018;
const ROCK_MS = 900;
/** Milliseconds for the focus to settle on what the cursor points at. */
const FOCUS_MS = 120;
/** Milliseconds between two puffs of dust under a moving unit. */
const DUST_MS = 60;

/** The flat camera as the pointer drives it, with the diorama's own turn. */
export interface PointerCamera {
  readonly tileDev: number;
  screenToTile(sx: number, sy: number): [number, number] | null;
  pan(dx: number, dy: number): void;
  zoomAt(factor: number, sx: number, sy: number): void;
  twist(radians: number): void;
}

export class Diorama {
  readonly quality: DioramaQuality;
  private readonly stage: Stage;
  private readonly terrain: Terrain;
  private readonly water = new Water();
  private readonly lights: Lights;
  private readonly sprites: SpriteMirror;
  private readonly overlay: Overlay;
  private readonly particles: Particles;
  private post: Post | null;
  private clock = 0;
  private dustDue = 0;
  private focus = 10;
  private focused = false;
  private weather = '';
  private readonly walked = new Map<number, number>();
  private readonly bufferSize = new Vector2();
  private readonly marksNow = () => tileMarks(this.ctrl);
  private readonly pathNow = () => markedPath(this.ctrl);

  constructor(
    private readonly host: HTMLElement,
    private readonly board: BoardView,
    private readonly ctrl: Controller,
    private readonly camera: Camera,
    /** The theme's painted shadows (`BoardTheme.drawnShadow`). */
    drawnShadow?: readonly [number, number, number],
  ) {
    this.terrain = new Terrain(drawnShadow);
    this.quality = pickQuality(host.clientWidth, host.clientHeight, matchMedia('(pointer: coarse)').matches);
    this.stage = new Stage(this.quality.maxPixelRatio);
    this.lights = new Lights(this.quality.shadowMap);
    const stand = (x: number, z: number) => this.terrain.standHeight(x, z);
    this.sprites = new SpriteMirror(stand, drawnShadow);
    this.overlay = new Overlay(stand);
    this.particles = new Particles(this.quality.particles);
    this.post = this.quality.post ? new Post(this.quality.blurScale) : null;
    this.stage.scene.add(this.terrain.group, this.water.mesh, this.lights.group, this.sprites.group, this.overlay.group, this.particles.points);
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
    this.post?.resize(size.x, size.y);
  }

  /** The tile under screen point (sx, sy) (CSS px), a ray cast on the ground. */
  pick(sx: number, sy: number): [number, number] | null {
    const s = this.ctrl.session.state;
    const g = groundAt(this.stage.camera, this.camera.viewW, this.camera.viewH, sx, sy);
    return g && tileAt(g[0], g[1], s.width, s.height);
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
        const [px, py] = panFor(dx, dy, this.stage.goal);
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
    if (this.weather !== s.weather) {
      this.weather = s.weather;
      this.lights.set(s.weather, s.width, s.height);
    }
    this.stage.update(dt, this.camera, this.board.shakeAmplitude / 16, this.lights.background);
    this.mirror(dt, scene.tileSize);
    this.lights.step(dt, this.sprites.effects, this.sprites.lastEffect);
    const e = this.sprites.lastEffect;
    if (e.fresh) {
      this.particles.sparks(e.x, e.y, e.z);
      this.lights.flash(e.x, e.y, e.z);
    }
    this.mark(dt);
    this.particles.step(dt, s.weather, this.stage.pose.tx, this.stage.pose.tz, this.stage.renderer.domElement.height);
    this.water.step(dt, s.weather);
    this.draw();
  }

  /** Stands up the board's drawings: the land's, the units' (aircraft aloft, ships rocking), their walkers, the effects. */
  private mirror(dt: number, size: number): void {
    const scene = this.board.scene;
    const m = this.sprites;
    m.begin();
    // The theme's layer: what lies flat in it is already in the ground's picture.
    const land = scene.terrain.children[0];
    if (land) m.mirror(land, size, 'standing', 0, true);
    scene.units.forEach((c, id) => {
      const lift = this.lift(id);
      m.mirror(c, size, 'unit', lift);
      const u = unitById(this.ctrl.session.state, id);
      if (u && c.visible && battleSea(u.type)) m.reflect(c, size, WATER_LEVEL - 0.004);
      const hp = u && c.visible ? this.board.look(u).shownHp : 10;
      if (hp < 10) m.extra(c, hpFigure(hp), c.x / size + 0.78, c.y / size + 0.7, 5 / 16, 7 / 16, lift);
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

  /** The marks over the ground: fog, reach, targets, path, the cursor and the dialogue's arrows. */
  private mark(dt: number): void {
    const ctrl = this.ctrl;
    const [cx, cy] = ctrl.cursor;
    this.overlay.paint(ctrl.version, this.board.unitsDrawn, cx, cy, this.ctrl.session.state.width, this.board.shade, this.marksNow, this.pathNow);
    const kind = ctrl.mode.kind;
    const shown = kind !== 'turnStart' && kind !== 'gameOver';
    this.overlay.place(shown ? ctrl.cursor : null, this.clock, this.board.marks, this.stage.yaw);
    // The focus follows the cursor (what the player looks at), smoothly.
    const cam = this.stage.camera.position;
    const d = Math.hypot(cam.x - cx - 0.5, cam.y, cam.z - cy - 0.5);
    this.focus = this.focused ? this.focus + (d - this.focus) * (1 - Math.exp(-dt / FOCUS_MS)) : d;
    this.focused = true;
  }

  private draw(): void {
    const { renderer, scene, camera } = this.stage;
    if (this.post) this.post.render(renderer, scene, camera, this.focus, this.board.flashOn ? 0.75 : 0);
    else {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    }
  }

  destroy(): void {
    this.stage.canvas.remove();
    this.post?.dispose();
    this.terrain.dispose();
    this.water.dispose();
    this.sprites.dispose();
    this.overlay.dispose();
    this.particles.dispose();
    this.stage.dispose();
  }
}
