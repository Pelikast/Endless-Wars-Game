import { Group, Vector3 } from 'three';
import type { GameState } from '@awm/engine';
import { battleSea, type BattleKit } from '@awm/rom';
import { BattleScene } from '../../battle-scene.js';
import { BattlePainter } from '../../battle/paint.js';
import { H, W } from '../../battle/screen.js';
import type { BattleSpec } from '../../battle/spec.js';
import type { BoardTheme } from '../../theme.js';
import type { Focus } from '../post.js';
import { WATER_LEVEL } from '../relief.js';
import { BASE_Y } from '../terrain.js';
import { FOV } from '../rig.js';
import { Backdrop } from './backdrop.js';
import { battleCamera, screenBox, type CameraPlace } from './camera.js';
import { Figures } from './figures.js';
import { battleLayout, FORMATION_Z, plinthPlan, plinthX, PX_PER_TILE, type BattleLayout } from './layout.js';
import { Plinth } from './plinth.js';
import { Sky } from './sky.js';
import type { BattleTheatre } from './theatre.js';

/**
 * One battle on the HD-2D theatre's stage: the battle screen's own timeline (`BattleScene`, which
 * decides everything: who fires when, what each figure shows, the hits, the HP) played unseen,
 * and what it shows raised in 3D each frame: the sides' plinths sliding in and shaking as the
 * battle screen's halves do, its pictures standing on them, light flaring on every shot and
 * explosion with sparks, smoke and dust, and the camera moving slowly; its panels over it all.
 */

/** How far a side's plinth stands out when its half has not slid in yet (tiles). */
const SLIDE = 6;
/** Frames the view shakes after an explosion. */
const BLAST_SHAKE = 12;
/** How far above its picture's bottom a ship meets the water (tiles: its wake is drawn below). */
const WATERLINE = 0.12;
/** The depth of field: the plinths sharp, the flats behind softly blurred. */
const BLUR = 0.25;

export class BattleSet {
  readonly el: HTMLElement;
  private readonly battle: BattleScene;
  private readonly painter: BattlePainter;
  private readonly plinths: [Plinth, Plinth];
  private readonly backdrop: Backdrop;
  private readonly sky: Sky;
  private readonly figures = new Figures();
  private readonly group = new Group();
  private readonly layout: BattleLayout;
  private readonly weather: GameState['weather'];
  private readonly place: CameraPlace = { position: [0, 0, 0], target: [0, 0, 0] };
  private readonly jitter: [number, number] = [0, 0];
  private readonly focus: Focus = { depth: 1, range: 1, span: 6, strength: BLUR };
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly aim = new Vector3();
  /** The widest ship picture of the side being placed: its waterline's ground point and its width (tiles). */
  private readonly hull = { x: 0, z: 0, width: 0 };
  private readonly noteHull = (anchor: Vector3, width: number): void => {
    if (width <= this.hull.width) return;
    // The ray from the camera through the picture's waterline (a little above its bottom, the wake), down to the sea.
    const cam = this.theatre.camera.position;
    const a = this.aim.copy(anchor).addScaledVector(this.up, WATERLINE);
    const k = (WATER_LEVEL - cam.y) / (a.y - cam.y);
    this.hull.x = cam.x + (a.x - cam.x) * k;
    this.hull.z = cam.z + (a.z - cam.z) * k;
    this.hull.width = width;
  };
  private ms = 0;
  private kick = 0;
  private disposed = false;

  constructor(
    private readonly theatre: BattleTheatre,
    kit: BattleKit,
    spec: BattleSpec,
    sound: (seq: number) => void,
    theme: BoardTheme,
    game: GameState,
    drawnShadow: readonly [number, number, number] | undefined,
  ) {
    this.el = theatre.el;
    this.battle = new BattleScene(kit, spec, sound);
    theatre.hud.width = W;
    theatre.hud.height = H;
    this.painter = new BattlePainter(theatre.hud.getContext('2d')!, kit, spec, false);
    const sides = this.battle.view.sides;
    const plans = sides.map((s) => plinthPlan(s.spec.type, s.spec.terrain, s.reach));
    this.layout = battleLayout(plans[0]!, plans[1]!);
    this.plinths = [0, 1].map((i) => new Plinth(theme, game, plans[i]!, sides[i]!.spec.tileArmy, drawnShadow)) as [Plinth, Plinth];
    this.backdrop = new Backdrop(kit, spec.landscape, [sides[0].spec, sides[1].spec], this.layout);
    this.sky = new Sky(kit, spec.landscape, [sides[0].spec, sides[1].spec]);
    theatre.camera.add(this.sky.group);
    this.group.add(this.plinths[0].group, this.plinths[1].group, this.backdrop.group, this.figures.group);
    theatre.scene.add(this.group);
    this.weather = game.weather;
    theatre.lights.set(game.weather, this.layout.width, this.layout.depth);
  }

  get done(): boolean {
    return this.battle.done;
  }

  skip(): void {
    this.battle.skip();
  }

  update(dt: number): void {
    this.battle.advance(dt);
    // Taken off the stage (the board went back to classic): the battle plays on unseen to its end.
    if (this.disposed) return;
    this.ms += dt;
    const view = this.battle.view;
    const t = this.theatre;
    this.kick = Math.max(0, this.kick - (dt * 60) / 1000);
    const shake = Math.max(view.sides[0].shake, view.sides[1].shake, this.kick);
    this.jitter[0] = Math.random() * 2 - 1;
    this.jitter[1] = Math.random() * 2 - 1;
    const screen = screenBox(t.viewW, t.viewH, t.insets);
    const p = battleCamera(this.layout, screen, FOV, this.ms, shake, this.jitter, this.place);
    const cam = t.camera;
    cam.position.set(...p.position);
    cam.lookAt(...p.target);
    cam.updateMatrixWorld();
    this.right.setFromMatrixColumn(cam.matrixWorld, 0);
    this.up.setFromMatrixColumn(cam.matrixWorld, 1);
    this.figures.begin(this.right, this.up);
    view.sides.forEach((side, i) => {
      // The halves slide in from the screen's edges (and out at the end) and shake with the hits.
      const shift = (1 - view.open) * SLIDE + (side.shake ? (((side.shake % 4) - 1.5) * 1.5) / PX_PER_TILE : 0);
      const plinth = this.plinths[i]!;
      const x = plinthX(this.layout, i as 0 | 1) + (i === 0 ? -shift : shift);
      plinth.group.position.x = x;
      // Ripples ring a ship's hull: where its picture's waterline meets the sea, seen from the camera.
      this.hull.width = 0;
      this.figures.side(side, i as 0 | 1, this.layout, (fx, fz) => plinth.standHeight(fx - x, fz), shift, battleSea(side.spec.type) && !side.air ? this.noteHull : null);
      if (this.hull.width > 0) plinth.hull(this.hull.x - x, this.hull.z, this.hull.width / 2);
      else plinth.hull(0, 0, 0);
      plinth.step(dt);
    });
    this.figures.end();
    this.burst();
    t.lights.step(dt, this.figures.effects, this.figures.lastEffect);
    t.particles.step(dt, this.weather, this.layout.width / 2, FORMATION_Z, t.bufferHeight);
    // Upright, the sky stands just over the backdrops, where they rise above the plinths, and the bottom panels come under the plinths' front.
    const horizon = this.backdrop.horizon;
    this.sky.fit(screen, FOV, view.t, this.screenY(horizon.x, horizon.y, horizon.z, screen.viewH));
    const under = this.screenY(this.layout.middle, BASE_Y, this.layout.depth, screen.viewH);
    const distance = cam.position.distanceTo(this.aim.set(...p.target));
    this.focus.depth = distance;
    this.focus.range = this.layout.depth * 0.6 + 1.5;
    t.render(distance, this.focus);
    this.painter.paint(view);
    t.showHud(screen, under);
  }

  /** CSS pixels from the view's top (`viewH` tall) where the camera sees point (x, y, z). */
  private screenY(x: number, y: number, z: number, viewH: number): number {
    return ((1 - this.aim.set(x, y, z).project(this.theatre.camera).y) / 2) * viewH;
  }

  /** Light, sparks, smoke and dust where effects begin. */
  private burst(): void {
    const { lights, particles } = this.theatre;
    for (let k = 0; k < this.figures.freshCount; k++) {
      const f = this.figures.fresh[k]!;
      if (f.kind === 'shot') continue;
      if (f.kind === 'dust') {
        particles.dust(f.x, f.y - 0.25, f.z);
        continue;
      }
      lights.flash(f.x, f.y, f.z);
      particles.sparks(f.x, f.y, f.z, f.kind === 'muzzle' ? 5 : f.kind === 'spark' ? 12 : 28);
      if (f.kind === 'blast') {
        particles.smoke(f.x, f.y, f.z);
        this.kick = BLAST_SHAKE;
      }
    }
  }

  /** Takes the set off the stage once the screen is black again. */
  ended(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.theatre.scene.remove(this.group);
    for (const p of this.plinths) p.dispose();
    this.backdrop.dispose();
    this.theatre.camera.remove(this.sky.group);
    this.sky.dispose();
    this.figures.dispose();
  }
}
