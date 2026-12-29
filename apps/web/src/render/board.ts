import { Container, Graphics, Text } from 'pixi.js';
import { canSeeUnit, shownHp, tileAt, unitById, type GameEvent, type Unit } from '@awm/engine';
import type { Controller } from '../game/controller.js';
import { sameTile } from '../game/cursor.js';
import { hpHidden, hpText } from '../game/hidden-hp.js';
import { droppedGhosts, ghostOf, pendingOf } from '../game/modes.js';
import { supplyBlink } from '../game/supply-marks.js';
import type { Tile } from '@awm/ai';
import type { Camera } from './camera.js';
import { armySides, looksRight } from './army-sides.js';
import { sideAlong } from './heading.js';
import { terrainFogs, type BoardTheme, type TerrainFog, type UnitLook } from './theme.js';
import { Cues } from './cues.js';
import { markedPath, tileMarks } from './overlay-marks.js';
import { TileEffects, type TileAnimation } from './tile-effects.js';
import { UnitSides } from './unit-sides.js';
import { marchOf, UnitWalks } from './unit-walks.js';
import { WeatherLayer } from './weather.js';
import type { WeatherKit } from '@awm/rom';

/** Shade over a tile hidden by fog, and the same shade as a tint for standing drawings. */
const FOG_ALPHA = 0.38;
const FOG_TINT = 0x9e9e9e;

const FX_MS = 900;
const FRAME_MS = 1000 / 60;

/** The board's layers as `BoardView.scene` gives them. */
export interface BoardScene {
  /** Board pixels per tile the layers are drawn at (0 before the first frame). */
  tileSize: number;
  /** The theme's terrain layer: ground blocks (`zIndex` below 0), standing drawings, structures. */
  terrain: Container;
  /** Each unit's resting view by id (hidden while its walker shows). */
  units: ReadonlyMap<number, Container>;
  /** Each walking (or marching) unit's walker by id. */
  walkers: ReadonlyMap<number, Container>;
  /** Units kept drawn until their fight or explosion shows. */
  ghosts: Container;
  /** Animations on tiles: explosions, shots, power effects, labels. */
  effects: Container;
  /** Hit points popping up (`Text`). */
  numbers: Container;
}

interface Fx {
  x: number;
  y: number;
  text: string;
  t: number;
  view: Text | null;
}

/**
 * Draws the board from the controller's state: terrain, fog, highlights,
 * path, units, cursor and small effects. Animations run on elapsed time, so
 * they look the same at any frame rate.
 */
export class BoardView {
  readonly root = new Container();
  private terrain = new Container();
  private fog = new Graphics();
  private terrainFog: TerrainFog | null = null;
  private overlay = new Graphics();
  private pathG = new Graphics();
  private units = new Container();
  private cursorG = new Graphics();
  private fxLayer = new Container();

  private size = 0;
  /** Length of the game log the terrain layer was drawn for (captures change it). */
  private terrainLog = -1;
  private unitsKey = '';
  private overlayVersion = -1;
  private views = new Map<number, Container>();
  private lastPos = new Map<number, Tile>();
  /** The unit walking ahead of its order's answer (`walkAhead`) and the tile it walks to. */
  private ahead: { unit: number; end: Tile } | null = null;
  private walks: UnitWalks;
  private sides = new UnitSides((u, faceRight, size) => this.theme.unit(u, { ...this.lookOf(u), faceRight }, size));
  /** The side each army looks to at rest, from the starting map (`armySides`). */
  private readonly armyLooks: readonly boolean[];
  /** Animations on tiles: a CO's power on the units it touches, explosions. */
  readonly effects = new TileEffects();
  /** Timed steps of the sequences played on the board (shots): camera moves, sounds, shakes. */
  readonly cues = new Cues();
  /** What waits for the moves to end: explosions (with the destroyed units shown until then), shots. */
  private afterMoves: (() => void)[] = [];
  private ghosts = new Container();
  /** HP shown instead of the state's while a fight waits to be shown, and the units it destroyed. */
  private heldHp = new Map<number, number>();
  private kept = new Map<number, Container>();
  /** Frames left of a screen shake and its amplitude in game pixels (`ScreenShake_Start`), of a white flash (`ScreenFlash_Start`). */
  private shaking = { frames: 0, amplitude: 0 };
  private flashing = 0;
  private flashG = new Graphics();
  /** Rain, snow, sand and the clear sky's birds over the map. */
  private weather: WeatherLayer;
  private fx: Fx[] = [];
  private clock = 0;
  /** Tiles the dialogue line on screen points at (an arrow bobs above each). */
  marks: readonly { x: number; y: number }[] = [];
  /** Per tile, the fog's shade over it (0: in sight), and how many times the units were drawn again. */
  readonly shade: Float32Array;
  unitsDrawn = 0;

  constructor(
    private theme: BoardTheme,
    private camera: Camera,
    private ctrl: Controller,
    weatherKit?: WeatherKit,
  ) {
    this.shade = new Float32Array(ctrl.session.state.tiles.length);
    this.weather = new WeatherLayer(weatherKit);
    this.armyLooks = armySides(ctrl.session.setup.map);
    this.walks = new UnitWalks(
      (id, heading, size, passer) => {
        const unit = passer ?? unitById(this.ctrl.session.state, id);
        return unit ? (this.theme.walker?.(unit, this.lookOf(unit), heading, size) ?? null) : null;
      },
      (id, view, passer, points, steps) => {
        const unit = passer ?? unitById(this.ctrl.session.state, id);
        if (!unit) return view;
        const turned = this.sides.face(view, unit, sideAlong(points, steps, this.restsRight(unit.owner)), this.size);
        if (!passer) this.views.set(id, turned);
        return turned;
      },
    );
    this.root.addChild(this.terrain, this.overlay, this.pathG, this.units, this.ghosts, this.walks.layer, this.effects.layer, this.fog, this.weather.layer, this.flashG, this.cursorG, this.fxLayer);
  }

  /**
   * Called with the engine's events right after an action is played. A fight's units keep the HP
   * they had (`before`) until it is shown: the battle screen's for those in `shown` (released by
   * `release`), the attacker reaching its target for the others, whose numbers pop up then.
   * Returns the units whose walk was already under way (`walkAhead`) and goes on.
   */
  onEvents(events: GameEvent[], before: ReadonlyMap<number, Unit>, shown: ReadonlySet<number>): Set<number> {
    const going = new Set<number>();
    for (const e of events) {
      if (e.type === 'moved' && e.path.length) {
        if (this.walkMoved(e, before, events)) going.add(e.unit);
      } else if (e.type === 'battle') {
        const s = this.ctrl.session.state;
        const ids = [e.attacker, e.defender];
        for (const id of ids) {
          const u = before.get(id);
          if (u && unitById(s, id)) this.heldHp.set(id, u.hp);
        }
        this.unitsKey = '';
        if (shown.has(e.attacker)) continue;
        const def = unitById(s, e.defender);
        const atk = unitById(s, e.attacker);
        // A destroyed defender is gone from the state: its number shows where it stood.
        const defPos: Tile | undefined = def ? [def.x, def.y] : this.lastPos.get(e.defender);
        const team = this.ctrl.session.viewerTeam();
        const hpOf = (id: number, hp: number) => {
          const u = before.get(id);
          return u ? hpText(s, { owner: u.owner, hp }, team) : `${shownHp(hp)}`;
        };
        this.whenStill(() => {
          this.release(ids);
          if (defPos) this.fx.push({ x: defPos[0], y: defPos[1], text: hpOf(e.defender, e.defenderHp), t: 0, view: null });
          if (atk && e.countered) this.fx.push({ x: atk.x, y: atk.y, text: hpOf(e.attacker, e.attackerHp), t: -250, view: null });
        });
      } else if (e.type === 'structureHit') {
        const st = this.ctrl.session.state.structures.find((o) => o.id === e.structure);
        if (st) this.whenStill(() => this.fx.push({ x: st.x + Math.floor(st.width / 2), y: st.y + st.height - 1, text: `${shownHp(e.hp)}`, t: 0, view: null }));
      }
      // A structure's shots show their numbers when they land (`playShots`).
    }
    return going;
  }

  /**
   * A unit's move: it walks from where it stood, or from where it was first seen (a unit coming out
   * of the fog, or one only crossing the seat's sight: `MatchStep.glimpse`, in `before`), along the
   * tiles the path shows. One with no place on the board afterwards walks as a passer while in
   * sight; one the action destroys does not walk (its explosion shows it). A move already walking ahead (`walkAhead`)
   * goes on (true), unless the server stopped it elsewhere (a fog trap).
   */
  private walkMoved(e: Extract<GameEvent, { type: 'moved' }>, before: ReadonlyMap<number, Unit>, events: readonly GameEvent[]): boolean {
    const end = e.path[e.path.length - 1];
    if (this.ahead?.unit === e.unit) {
      const went = !!end && sameTile(this.ahead.end, end[0], end[1]);
      this.ahead = null;
      if (went) return true;
    }
    const was = before.get(e.unit);
    const from: Tile | undefined = this.lastPos.get(e.unit) ?? (was ? [was.x, was.y] : undefined);
    const first = e.path[0];
    const points = from && !(first && sameTile(from, first[0], first[1])) ? [from, ...e.path] : e.path;
    const s = this.ctrl.session.state;
    const now = unitById(s, e.unit);
    const view = this.ctrl.session.view();
    const rests = !!now && now.carriedBy === null && canSeeUnit(s, view.vis, view.team, now);
    const destroyed = events.some((d) => d.type === 'destroyed' && d.unit === e.unit);
    if (rests) {
      this.walks.start(e.unit, points);
      return false;
    }
    if (destroyed || !was || !this.size) return false;
    // A local game's state holds the units hidden in fog, and their whole paths: a passer shows only until it is out of sight.
    const hiddenAt = points.findIndex(([x, y]) => !canSeeUnit(s, view.vis, view.team, { ...was, x, y, carriedBy: null }));
    const walked = hiddenAt < 0 ? points : points.slice(0, hiddenAt);
    if (walked.length < 2) return false;
    this.walks.start(e.unit, walked, 0, { unit: was, view: this.ghosts.addChild(this.sides.make(was, this.restsRight(was.owner), this.size)) });
    return false;
  }

  /**
   * Walks a move whose order is with the battle's server (`pending`) at once, from where the unit
   * stands (false: it has nowhere to walk): its step then lets it go on (`walkMoved`), a refusal stops it (`recall`).
   */
  walkAhead(unit: number, path: Tile[]): boolean {
    const from = this.lastPos.get(unit);
    const end = path[path.length - 1];
    if (!from || !end) return false;
    this.ahead = { unit, end };
    this.walks.start(unit, [from, ...path]);
    return true;
  }

  /** Tiles' time left of unit `id`'s walk (a transport walking ahead of its answer: its cargo steps out when it arrives). */
  walkLeft(id: number): number {
    return this.walks.left(id);
  }

  /** The order walking ahead was refused: the unit shows where it stands. */
  recall(): void {
    if (!this.ahead) return;
    this.walks.stop(this.ahead.unit);
    this.ahead = null;
    this.unitsKey = '';
  }

  /**
   * Keeps `unit`, destroyed in a fight the battle screen shows, drawn at `tile` as it was until
   * `release` (the screen shows its end).
   */
  keepDrawn(unit: Unit, tile: Tile): void {
    if (!this.size || unitById(this.ctrl.session.state, unit.id)) return;
    const view = this.ghosts.addChild(this.theme.unit(unit, this.lookOf(unit), this.size));
    view.position.set(tile[0] * this.size, tile[1] * this.size);
    this.kept.set(unit.id, view);
  }

  /** The fight of these units has been shown: their HP and fate show on the board. */
  release(ids: readonly number[]): void {
    for (const id of ids) {
      if (this.heldHp.delete(id)) this.unitsKey = '';
      this.kept.get(id)?.destroy({ children: true });
      this.kept.delete(id);
    }
  }

  /**
   * Forgets what the board was showing of the actions played (the last one was taken back): the
   * walks, effects, held units and numbers stop, and the board draws the state anew.
   */
  reset(): void {
    this.walks.clear();
    this.ahead = null;
    this.effects.clear();
    this.cues.clear();
    this.afterMoves = [];
    for (const c of this.ghosts.removeChildren()) c.destroy({ children: true });
    this.kept.clear();
    this.heldHp.clear();
    for (const f of this.fx) f.view?.destroy();
    this.fx = [];
    this.shaking = { frames: 0, amplitude: 0 };
    this.flashing = 0;
    this.terrainLog = -1;
    this.unitsKey = '';
  }

  /** Pops the HP left at a tile, as a shot lands there. */
  popHp(tile: Tile, hp: number): void {
    this.fx.push({ x: tile[0], y: tile[1], text: `${shownHp(hp)}`, t: 0, view: null });
  }

  /** Runs `run` once the units have stopped moving (the attack, the launch come after the move). */
  whenStill(run: () => void): void {
    this.afterMoves.push(run);
  }

  /** Shakes the board for `frames` frames, `amplitude` game pixels either way (`ScreenShake_Start`). */
  shake(frames: number, amplitude: number): void {
    this.shaking = { frames, amplitude };
  }

  /** Whites the board out for `frames` frames (`ScreenFlash_Start`). */
  flash(frames: number): void {
    this.flashing = frames;
  }

  /** A unit steps out of its transport (`from`) after `wait` tiles' time. */
  dropOff(unit: number, path: Tile[], wait: number): void {
    this.walks.start(unit, path, wait);
  }

  /**
   * Plays an explosion on `tile` once the units have stopped moving (the attack comes after the
   * move); `unit`, destroyed by the action, stays drawn there until then.
   */
  blast(anim: TileAnimation, tile: Tile, unit: Unit | null): void {
    let view: Container | null = null;
    if (unit && this.size) {
      view = this.ghosts.addChild(this.theme.unit(unit, this.lookOf(unit), this.size));
      view.position.set(tile[0] * this.size, tile[1] * this.size);
    }
    this.whenStill(() => this.effects.play(anim, tile, 0, view));
  }

  frame(dt: number): void {
    this.clock += dt;
    const size = this.camera.drawTile;
    const ctrl = this.ctrl;
    const s = ctrl.session.state;
    const logLen = ctrl.session.log.length;
    if (size !== this.size) {
      this.size = size;
      this.terrainLog = -1;
      this.unitsKey = '';
      this.overlayVersion = -1;
    }
    if (logLen !== this.terrainLog) {
      this.terrainLog = logLen;
      for (const c of this.terrain.removeChildren()) c.destroy({ children: true });
      const layer = this.terrain.addChild(this.theme.terrain(s, s.players.map((p) => p.army), size, ctrl.session.setup.map.landscape));
      this.terrainFog = terrainFogs.get(layer) ?? null;
    }
    const ghost = ghostOf(ctrl.session.state, ctrl.mode);
    // Drops are only added or taken back at the end of the list: their number and the last one tell them apart.
    const drops = pendingOf(ctrl.mode)?.drops;
    const last = drops?.[drops.length - 1];
    const uKey = `${logLen}|${s.current}|${ctrl.mode.kind === 'turnStart'}|${ghost ? `${ghost.unit.id},${ghost.x},${ghost.y}` : ''}|${last ? `${drops.length},${last.unit},${last.x},${last.y}` : ''}`;
    if (uKey !== this.unitsKey) {
      this.unitsKey = uKey;
      this.buildUnits();
    }
    if (ctrl.version !== this.overlayVersion) {
      this.overlayVersion = ctrl.version;
      this.drawOverlay();
    }
    this.animate(dt);
    this.weather.update(dt, s.weather, this.camera, s.width, s.height, size, ctrl.session.setup.map.landscape);
    this.drawCursor();
    this.drawFlash();
    const shake = this.shaking.frames > 0 ? this.shaking.amplitude * (size / 16) : 0;
    this.root.scale.set(this.camera.tile / size);
    this.root.position.set(this.camera.x + (shake ? Math.round((Math.random() * 2 - 1) * shake) : 0), this.camera.y + (shake ? Math.round((Math.random() * 2 - 1) * shake) : 0));
  }

  private drawFlash(): void {
    const g = this.flashG;
    g.clear();
    if (this.flashing <= 0) return;
    const s = this.ctrl.session.state;
    g.rect(0, 0, s.width * this.size, s.height * this.size).fill({ color: 0xffffff, alpha: 0.75 });
  }

  private buildUnits(): void {
    const ctrl = this.ctrl;
    const s = ctrl.session.state;
    const size = this.size;
    const view = ctrl.session.view();
    const hideAll = ctrl.mode.kind === 'turnStart' && s.fog;
    const ghost = ghostOf(ctrl.session.state, ctrl.mode);
    for (const c of this.units.removeChildren()) c.destroy({ children: true });
    this.views.clear();
    this.fog.clear();
    // With standing drawings, fog goes under them and each one is tinted by its own tile;
    // structures and the turn-start curtain keep the shade on top.
    const tf = this.terrainFog;
    tf?.ground.clear();
    const onTop = new Set<number>();
    if (tf) for (const st of s.structures) for (let y = st.y; y < st.y + st.height; y++) for (let x = st.x; x < st.x + st.width; x++) onTop.add(y * s.width + x);
    this.unitsDrawn++;
    for (let i = 0; i < s.tiles.length; i++) {
      this.shade[i] = !hideAll && view.vis[i] ? 0 : hideAll ? 0.85 : FOG_ALPHA;
      if (!this.shade[i]) continue;
      const g = tf && !hideAll && !onTop.has(i) ? tf.ground : this.fog;
      g.rect((i % s.width) * size, Math.floor(i / s.width) * size, size, size).fill({ color: 0x000000, alpha: this.shade[i] });
    }
    if (tf) for (const [part, i] of tf.parts) part.tint = hideAll || view.vis[i] ? 0xffffff : FOG_TINT;
    if (hideAll) return;
    // The units a transport's order has dropped so far stand on their tiles already.
    const sorted = [...s.units, ...droppedGhosts(s, ctrl.mode)].sort((a, b) => a.y - b.y);
    for (const u of sorted) {
      if (u.carriedBy !== null || !canSeeUnit(s, view.vis, view.team, u)) continue;
      // Moved and waiting for its order, a unit without walking drawings keeps the side it arrived with.
      const moved = ghost && ghost.unit.id === u.id ? ghost : null;
      const resting = this.restsRight(u.owner);
      const right = moved && !this.theme.walks?.(u) ? sideAlong([[u.x, u.y], ...moved.path], moved.path.length, resting) : resting;
      const c = this.sides.make(u, right, size);
      const at: Tile = moved ? [moved.x, moved.y] : [u.x, u.y];
      c.position.set(at[0] * size, at[1] * size);
      this.units.addChild(c);
      this.views.set(u.id, c);
    }
    this.lastPos.clear();
    for (const u of s.units) this.lastPos.set(u.id, [u.x, u.y]);
  }

  private restsRight(player: number): boolean {
    return looksRight(this.armyLooks, player);
  }

  private lookOf(u: Unit): UnitLook {
    const s = this.ctrl.session.state;
    const tile = tileAt(s, u.x, u.y);
    const rules = this.ctrl.session.rules;
    const capturing = u.capture > 0 && tile.capturePoints < rules.general.capturePoints;
    const loaded = u.cargo.length > 0;
    return {
      army: s.players[u.owner]?.army ?? '',
      shownHp: shownHp(this.heldHp.get(u.id) ?? u.hp),
      hpHidden: hpHidden(s, u.owner, this.ctrl.session.viewerTeam()),
      done: u.done && u.owner === s.current,
      dived: u.dived,
      capturing,
      loaded,
      faceRight: this.restsRight(u.owner),
      supply: supplyBlink(rules, u, capturing || loaded),
    };
  }

  private drawOverlay(): void {
    const s = this.ctrl.session.state;
    const size = this.size;
    const g = this.overlay;
    g.clear();
    for (const { tile, color, alpha, outlined } of tileMarks(this.ctrl)) {
      const x = tile % s.width;
      const y = Math.floor(tile / s.width);
      g.rect(x * size, y * size, size, size).fill({ color, alpha });
      if (outlined) g.rect(x * size + 1, y * size + 1, size - 2, size - 2).stroke({ width: 2, color });
    }
    const p = this.pathG;
    p.clear();
    const pts = markedPath(this.ctrl);
    if (pts) {
      const c = (v: number) => v * size + size / 2;
      p.moveTo(c(pts[0]![0]), c(pts[0]![1]));
      for (const [x, y] of pts.slice(1)) p.lineTo(c(x), c(y));
      p.stroke({ width: Math.max(3, size * 0.2), color: 0xffffff, alpha: 0.9, cap: 'round', join: 'round' });
      const [ex, ey] = pts[pts.length - 1]!;
      p.circle(c(ex), c(ey), Math.max(4, size * 0.18)).fill(0xff7a00);
    }
  }

  private drawCursor(): void {
    const g = this.cursorG;
    g.clear();
    const m = this.ctrl.mode.kind;
    for (const t of this.marks) drawArrow(g, t.x, t.y, this.size, this.clock);
    if (m === 'turnStart' || m === 'gameOver') return;
    drawCursor(g, this.ctrl.cursor[0], this.ctrl.cursor[1], 1, 1, this.size, this.clock);
  }

  private animate(dt: number): void {
    const size = this.size;
    const m = this.ctrl.mode;
    const s = this.ctrl.session.state;
    if (this.afterMoves.length && !this.walks.busy) {
      const due = this.afterMoves;
      this.afterMoves = [];
      for (const run of due) run();
    }
    this.cues.step(dt);
    this.effects.step(dt, size);
    const frames = dt / FRAME_MS;
    if (this.shaking.frames > 0) this.shaking.frames -= frames;
    if (this.flashing > 0) this.flashing -= frames;
    const march = marchOf(m.kind === 'selected' ? unitById(s, m.unit) : undefined, ghostOf(s, m), (u) => !!this.theme.holdsHeading?.(u), this.armyLooks);
    this.walks.step(dt, size, this.views, march);
    for (const f of this.fx) {
      f.t += dt;
      if (f.t < 0) continue;
      if (!f.view) {
        f.view = new Text({
          text: f.text,
          style: { fontFamily: 'system-ui, sans-serif', fontWeight: '800', fontSize: Math.round(size * 0.45), fill: 0xffffff, stroke: { color: 0xc01010, width: 4 } },
        });
        f.view.anchor.set(0.5);
        this.fxLayer.addChild(f.view);
      }
      f.view.position.set(Math.round((f.x + 0.5) * size), Math.round((f.y + 0.3) * size - (f.t / FX_MS) * size * 0.5));
      f.view.alpha = 1 - Math.max(0, f.t / FX_MS - 0.6) / 0.4;
    }
    if (this.fx.length) this.fx = this.fx.filter((f) => {
      if (f.t < FX_MS) return true;
      f.view?.destroy();
      return false;
    });
  }

  /**
   * What the board shows, for a renderer that draws it another way (the HD-2D diorama,
   * `render/diorama/`): its layers in board pixels, `tileSize` per tile, made by the theme.
   */
  get scene(): BoardScene {
    return { tileSize: this.size, terrain: this.terrain, units: this.views, walkers: this.walks.views, ghosts: this.ghosts, effects: this.effects.layer, numbers: this.fxLayer };
  }

  /** How a unit is drawn (army, HP shown, done...). */
  look(u: Unit): UnitLook {
    return this.lookOf(u);
  }

  /** Game pixels the board shakes by either way now (0: still), and whether it is flashing white. */
  get shakeAmplitude(): number {
    return this.shaking.frames > 0 ? this.shaking.amplitude : 0;
  }

  get flashOn(): boolean {
    return this.flashing > 0;
  }

  /** True while something moves on the board (inputs can wait for it). */
  get busy(): boolean {
    return this.walks.busy || this.effects.busy || this.cues.busy || this.afterMoves.length > 0;
  }
}

/** A bobbing arrow pointing down at tile (x, y), as the games' dialogue shows. */
function drawArrow(g: Graphics, x: number, y: number, size: number, clock: number): void {
  const bob = ((Math.sin(clock / 160) + 1) / 2) * size * 0.18;
  const cx = (x + 0.5) * size;
  const tip = y * size + size * 0.2 - bob;
  const w = size * 0.3;
  const h = size * 0.42;
  g.poly([cx, tip, cx - w, tip - h * 0.55, cx - w * 0.4, tip - h * 0.55, cx - w * 0.4, tip - h, cx + w * 0.4, tip - h, cx + w * 0.4, tip - h * 0.55, cx + w, tip - h * 0.55]);
  g.fill({ color: 0xffa21a });
  g.stroke({ width: Math.max(2, size * 0.06), color: 0x1a1a1a, join: 'miter' });
}

/** The pulsing corner marks of the cursor, over w x h tiles from (x, y). */
export function drawCursor(g: Graphics, x: number, y: number, w: number, h: number, size: number, clock: number): void {
  const pulse = (Math.sin(clock / 180) + 1) / 2;
  const inset = -1 + pulse * Math.max(1, size * 0.06);
  const len = size * 0.32;
  const width = Math.max(2, Math.round(size * 0.07));
  const x0 = x * size + inset;
  const y0 = y * size + inset;
  const x1 = (x + w) * size - inset;
  const y1 = (y + h) * size - inset;
  const corners = [
    [x0, y0, 1, 1],
    [x1, y0, -1, 1],
    [x0, y1, 1, -1],
    [x1, y1, -1, -1],
  ] as const;
  for (const [stroke, color, alpha] of [
    [width + 2, 0x000000, 0.6],
    [width, 0xffffff, 1],
  ] as const) {
    for (const [ax, ay, dx, dy] of corners) g.moveTo(ax + dx * len, ay).lineTo(ax, ay).lineTo(ax, ay + dy * len);
    g.stroke({ width: stroke, color, alpha, join: 'miter' });
  }
}
