import type { Action, GameEvent, GameState, TileState, Unit, UnitTypeId, Weather } from '@awm/engine';
import type { BattleKit } from '@awm/rom';
import type { Controller } from '../game/controller.js';
import { unitLabels } from '../game/service.js';
import { mapShots } from '../game/shots.js';
import { drops } from '../game/unloads.js';
import { BattleScene, type BattleSpec } from '../render/battle-scene.js';
import { battleSpecOf } from '../render/battle/spec.js';
import type { BoardView } from '../render/board.js';
import type { Camera } from '../render/camera.js';
import { AI_SPEEDS } from '../settings.js';
import type { BoardDisplay } from './board-display.js';
import { captureShow } from './capture-show.js';
import { unshownCaptureSound } from './capture-sound.js';
import { app, dom, music } from './context.js';
import { dayShow } from './day-show.js';
import { FadedShow } from './fade-show.js';
import { playBlasts } from './map-blasts.js';
import { playLabels } from './map-labels.js';
import { playShots } from './map-shots.js';
import { powerShow } from './power-show.js';
import type { Show } from './show.js';

/**
 * Presents an action once it is played (docs/MATCHES.md § 8): from the game as it was before it
 * (`note`), the action, its events and the game after it, the board's animations, the battle
 * screens, the power cut-ins and captures, the day banner, the map's shots, blasts and labels, and
 * the sounds. Whoever played the action (a person, the computer, a battle's server) it shows the same.
 */
export class StepPlayer {
  /** Battles waiting for the board to finish moving, with the units they show. */
  private battles: { spec: BattleSpec; units: number[] }[] = [];
  /** Power cut-ins and captures to show after the battles, made when their turn comes. */
  private shows: (() => Show | null)[] = [];
  private scene: Show | null = null;
  /** Units before each action: a destroyed unit's sound needs its type, the battle screen its HP and weapon. */
  private unitTypes = new Map<number, UnitTypeId>();
  private before = new Map<number, Unit>();
  /** The weather before each action: a change plays its sound (`WeatherTask_PlaySound`). */
  private weatherBefore: Weather = 'clear';
  /** The tiles before each action: a capture shows the points and owner it started from. */
  private tilesBefore: TileState[] = [];

  constructor(
    private ctrl: Controller,
    private board: BoardView,
    private camera: Camera,
    private display: BoardDisplay,
  ) {
    this.note(ctrl.session.state);
  }

  /** The game as it stands, before the next action: what that action's presentation starts from. */
  note(s: GameState): void {
    this.weatherBefore = s.weather;
    this.unitTypes.clear();
    this.before.clear();
    for (const u of s.units) {
      this.unitTypes.set(u.id, u.type);
      this.before.set(u.id, { ...u });
    }
    this.tilesBefore = s.tiles.map((t) => ({ ...t }));
  }

  /**
   * Shows `action` and its `events`, played since the last `note`, on the game as it now stands;
   * `glimpse`: units a battle's step shows only crossing the seat's sight, as first seen.
   */
  present(action: Action | undefined, events: GameEvent[], glimpse: readonly Unit[] = []): void {
    const session = this.ctrl.session;
    const before = new Map(this.before);
    for (const u of glimpse) {
      before.set(u.id, u);
      this.unitTypes.set(u.id, u.type);
    }
    const shown = this.queueBattles(events, before);
    const going = this.board.onEvents(events, before, shown);
    // A transport that walked ahead of its answer is on its way already: its cargo steps out when it arrives.
    const ahead = action?.type === 'move' && going.has(action.unit) ? this.board.walkLeft(action.unit) : null;
    for (const d of drops(events, session.state, before)) this.board.dropOff(d.unit, d.path, ahead ?? d.wait);
    const tiles = this.tilesBefore;
    const animateCaptures = app.settings.capture;
    for (const e of events) {
      if (e.type === 'turn') this.queueDay();
      if (e.type === 'power') this.shows.push(() => powerShow(e, session, before, this.board, this.camera, (use) => music.effect(use)));
      if (e.type !== 'capturing' && e.type !== 'captured') continue;
      const tile = tiles[e.y * session.state.width + e.x];
      if (!tile) continue;
      this.shows.push(() => {
        if (animateCaptures) return captureShow(e, session, tile, this.camera, (use) => music.effect(use));
        // No scene, but the result is still heard, in its turn after the battles.
        const use = unshownCaptureSound(e, session, tile);
        if (use) music.effect(use);
        return null;
      });
    }
    // A Black Bomb going off shows its blast, not the explosion of a destroyed unit.
    if (action?.type === 'move' && action.then.type === 'explode') shown.add(action.unit);
    playBlasts(this.board, session, events, before, tiles, shown);
    // After the battles and the day banner: the board's effects hold the next show back while they play.
    const shots = mapShots(action, events, session.state, before, session.view());
    if (shots.length) {
      this.shows.push(() => {
        playShots(this.board, this.camera, shots, (use) => music.effect(use));
        return null;
      });
    }
    if (session.state.weather !== this.weatherBefore) music.effect(`weather:${session.state.weather}`);
    const labels = unitLabels(events, session.state, before, session.view());
    if (labels.length)
      this.shows.push(() => {
        playLabels(this.board, this.camera, labels, (use) => music.effect(use));
        return null;
      });
    // The battle screen plays the shots and explosions of the battles it shows; a move walking ahead of its answer made its sound already.
    const quiet = events.filter(
      (e) => !(shown.has(e.type === 'battle' ? e.attacker : -1) || (e.type === 'destroyed' && shown.has(e.unit)) || (e.type === 'moved' && going.has(e.unit))),
    );
    music.effectsFor(quiet, session.rules, this.unitTypes);
  }

  /**
   * The day banner of the turn that starts (`DayBanner_*`: every player's turn), made when its
   * turn comes so it shows the new day. Not between two humans sharing the device (their own
   * screen says the day), nor for the computer when it plays without pause.
   */
  queueDay(): void {
    this.shows.push(() => {
      const kind = this.ctrl.mode.kind;
      if (kind === 'turnStart' || kind === 'gameOver' || (kind === 'ai' && AI_SPEEDS[app.settings.aiSpeed] === 0)) return null;
      return dayShow(this.ctrl.session);
    });
  }

  /** A battle's order went to its server: its move walks at once, not after the answer (`BoardView.walkAhead`). */
  sent(a: Action): void {
    if (a.type !== 'move' || !this.board.walkAhead(a.unit, a.path)) return;
    music.effectsFor([{ type: 'moved', unit: a.unit, path: a.path, trapped: false }], this.ctrl.session.rules, this.unitTypes);
  }

  /** The order sent was refused: its move stops, and the unit shows where it stands. */
  recalled(): void {
    this.board.recall();
  }

  /** The last action was taken back: what it set going stops, and the board draws the game as it was. */
  reset(): void {
    this.scene?.el.remove();
    this.scene = null;
    this.battles = [];
    this.shows = [];
    this.board.reset();
  }

  /** A battle screen or a show is on screen or waiting for its turn. */
  get showing(): boolean {
    return !!this.scene || this.battles.length > 0 || this.shows.length > 0;
  }

  /** A battle screen or a show covers the board. */
  get onScreen(): boolean {
    return !!this.scene;
  }

  /** Skips the battle screen or show on screen; false when there is none. */
  skip(): boolean {
    if (!this.scene) return false;
    this.scene.skip();
    return true;
  }

  /** Battles of an action to show on the battle screen; returns the units they involve. */
  private queueBattles(events: GameEvent[], before: Map<number, Unit>): Set<number> {
    const shown = new Set<number>();
    const kit = app.battleKit;
    if (!kit || !app.settings.battle) return shown;
    const { state: s, rules } = this.ctrl.session;
    for (const e of events) {
      if (e.type !== 'battle') continue;
      const atk = before.get(e.attacker);
      const def = before.get(e.defender);
      if (!atk || !def) continue;
      // The attacker fires from where it moved to.
      const moved = events.find((m): m is Extract<GameEvent, { type: 'moved' }> => m.type === 'moved' && m.unit === e.attacker);
      const [ax, ay] = moved?.path.at(-1) ?? [atk.x, atk.y];
      // In fog, only fights the player can see (one of the two units in sight or theirs).
      const { team, vis } = this.ctrl.session.view();
      const seen = (u: Unit, x: number, y: number) => s.players[u.owner]?.team === team || !!vis[y * s.width + x];
      if (!seen(atk, ax, ay) && !seen(def, def.x, def.y)) continue;
      const spec = battleSpecOf(s, rules, this.ctrl.session.setup.map.landscape, e, atk, def, [ax, ay]);
      if (!BattleScene.canShow(kit, spec)) continue;
      this.battles.push({ spec, units: [e.attacker, e.defender] });
      this.board.keepDrawn(atk, [ax, ay]);
      this.board.keepDrawn(def, [def.x, def.y]);
      // Rendered while the board finishes the move, so the first shots are on time.
      for (const sd of spec.sides) {
        const snd = kit.units[sd.type]?.sounds;
        if (!snd) continue;
        for (const id of [snd.move, ...snd.fire, snd.hit, snd.hitLight, snd.destroyed]) if (id !== undefined) void music.prepare(id);
      }
      shown.add(e.attacker);
      shown.add(e.defender);
    }
    return shown;
  }

  /** Starts the next battle screen or power cut-in once the board has stopped moving; plays the one on screen. */
  frame(dt: number): void {
    if (!this.scene && !this.board.busy) {
      const kit = app.battleKit;
      const battle = kit ? this.battles.shift() : undefined;
      // The fighters' hit points and losses show on the map while the screen is black, before it comes back.
      this.scene = kit && battle ? new FadedShow(this.battleShow(kit, battle.spec), () => this.board.release(battle.units)) : (this.shows.shift()?.() ?? null);
      this.scene?.el.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        this.scene?.skip();
      });
      if (this.scene) dom.stage.appendChild(this.scene.el);
    }
    if (!this.scene) return;
    this.scene.update(dt);
    if (this.scene.done) {
      this.scene.el.remove();
      this.scene.ended?.();
      this.scene = null;
    }
  }

  /** A fight's battle screen: the HD-2D one on the HD-2D board, else Dual Strike's. */
  private battleShow(kit: BattleKit, spec: BattleSpec): Show {
    const sound = (seq: number) => music.effectSeq(seq, true);
    return this.display.battle(kit, spec, sound) ?? new BattleScene(kit, spec, sound);
  }

  destroy(): void {
    this.scene?.el.remove();
  }
}
