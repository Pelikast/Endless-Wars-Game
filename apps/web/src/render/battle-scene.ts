import { battleAir, battleFrameBounds, type BattleKit, type BattleLayer } from '@awm/rom';
import { battleCast } from './battle/co.js';
import { ADVANCE, centre, railOf } from './battle/formation.js';
import { BattlePainter } from './battle/paint.js';
import type { Effect, Figure, Pose, Shot, Side, SideShown } from './battle/parts.js';
import { BattlePictures, isBlank, put } from './battle/pieces.js';
import { brighten } from './battle/pictures.js';
import { Script } from './battle/script.js';
import { depthScale, H, W } from './battle/screen.js';
import { otherSide, type BattleSideSpec, type BattleSpec } from './battle/spec.js';
import { impactDelay } from './battle/timing.js';
import { figuresFor, fireKind, matchup, shotsFired, shotTargets } from './battle/volley.js';
import type { BattleView } from './battle/view.js';

export type { BattleSideSpec, BattleSpec } from './battle/spec.js';
export { tilePicture } from './battle/pictures.js';

/**
 * The battle screen of Dual Strike, drawn from the player's ROM (`BattleKit`): each side's
 * figures (one per 2 HP, or one large figure) play the game's own animation scripts (idle,
 * advance, fire, destroyed) and their cues give the sounds. The choreography around them
 * (who fires when, impacts, flashes) is ours; the game's effect sprites (muzzle flashes,
 * projectiles, sparks, explosions, dust) play their own scripts. Drawn on a 256x192 canvas, the DS top screen, scaled up
 * (`battle/paint.ts`); what it shows each frame (`view`) is also what the HD-2D battle draws.
 */

/** The game's frame rate: scripts and choreography step at this rate whatever the display's. */
const FPS = 60;

/** The weapon a side fires (0 primary, 1 secondary), as the engine picked it (`pickWeapon`). */
const weaponOf = (side: Side): 0 | 1 => (side.spec.secondary ? 1 : 0);
/** A side's HP now: after the shot that hit it. */
const hpNow = (side: Side): number => (side.impact >= 0 ? side.spec.hpAfter : side.spec.hpBefore);

export class BattleScene {
  readonly el: HTMLCanvasElement;
  private readonly sides: [Side, Side];
  private readonly pictures: BattlePictures;
  private readonly painter: BattlePainter;
  /** Per side: the unit's palette and its flash (halfway to white). */
  private readonly palettes: [[Uint16Array, Uint16Array], [Uint16Array, Uint16Array]];
  private t = 0;
  private acc = 0;
  private phase: 'intro' | 'move' | 'stop' | 'fire' | 'counter' | 'outro' | 'done' = 'intro';
  private phaseT = 0;
  private shooter: 0 | 1;
  private played = new Set<number>();
  private effects: Effect[] = [];
  private shots: Shot[] = [];
  /** What the screen shows (`view`). */
  private readonly shownView: { t: number; open: number; ending: boolean; saying: boolean; sides: readonly [SideShown, SideShown] };
  /** Frames of the outro before the panels slide out: longer when a CO has a line. */
  private readonly hold: number;
  done = false;

  constructor(
    private readonly kit: BattleKit,
    private readonly spec: BattleSpec,
    private readonly sound: (seq: number) => void,
  ) {
    this.el = document.createElement('canvas');
    this.el.width = W;
    this.el.height = H;
    this.el.className = 'battle-scene';
    this.painter = new BattlePainter(this.el.getContext('2d')!, kit, spec);
    this.pictures = new BattlePictures(kit);
    this.palettes = spec.sides.map((s) => {
      const u = kit.units[s.type];
      const p = (u && kit.palettes[u.palettes[s.army] ?? 0]) || new Uint16Array(32);
      return [p, brighten(p)] as [Uint16Array, Uint16Array];
    }) as BattleScene['palettes'];
    this.sides = spec.sides.map((s) => this.makeSide(s)) as [Side, Side];
    this.shooter = spec.attacker;
    this.shownView = { t: 0, open: 0, ending: false, saying: false, sides: [this.sides[0].view, this.sides[1].view] };
    const cast = battleCast(kit, spec);
    this.hold = cast.lines.some((l) => l) ? 76 : 36;
    this.sides.forEach((side, i) => {
      const v = side.view;
      v.rail = railOf(kit, side);
      v.faces = cast.faces[i] ?? null;
      v.line = cast.lines[i] ?? null;
    });
  }

  /** True when the kit can draw both units. */
  static canShow(kit: BattleKit, spec: BattleSpec): boolean {
    return spec.sides.every((s) => !!kit.units[s.type]);
  }

  /** The side's figures in their idle pose, placed; the kit must have its unit (`canShow`). */
  private makeSide(spec: BattleSideSpec): Side {
    const unit = this.kit.units[spec.type]!;
    const layers = unit.weapons[spec.secondary ? 1 : 0] ?? unit.weapons[0]!;
    const n = figuresFor(unit, spec.hpBefore);
    // The game shuffles which cells hold which HP step (Battle_ShuffleCellOrders).
    const order = unit.cells.map((c, i) => ({ c, k: Math.random(), i })).sort((a, b) => a.k - b.k);
    const figures: Figure[] = order.slice(0, n).map(({ c }) => ({
      x: c[0],
      y: c[1],
      z: c[2],
      dx: 0,
      pose: 'idle',
      scripts: [],
      gone: false,
      fade: 1,
      delay: 0,
      fell: false,
      blast: null,
    }));
    const air = battleAir(spec.type);
    const shown: SideShown = { spec, air, lift: 0, sink: 0, shake: 0, impact: -1, reach: 0, rail: null, faces: null, line: null, pieces: [] };
    const side: Side = { spec, unit, layers, figures, shown: n, flash: 0, shake: 0, impact: -1, offset: 0, lift: 0, sink: 0, spread: 0.85, reach: 0, view: shown };
    for (const f of figures) this.pose(side, f, 'idle');
    centre(this.kit, side, this.advances(side));
    shown.lift = side.lift;
    shown.sink = side.sink;
    shown.reach = side.reach;
    return side;
  }

  /** Whether the side's figures advance before they fire (attacker with an advance animation). */
  private advances(side: Side): boolean {
    return side.spec === this.spec.sides[this.spec.attacker] && !side.unit.single && side.layers.some((l) => l.move !== l.idle);
  }

  /** The side's matchup against the other (`matchup`). */
  private matchup(side: Side): 0 | 1 | 2 {
    return matchup(side.spec.type, this.spec.sides[otherSide(this.spec.sides.indexOf(side.spec) as 0 | 1)].type);
  }

  private pose(side: Side, f: Figure, pose: Pose): void {
    f.pose = pose;
    const pick = (l: BattleLayer) => {
      if (pose === 'idle') return l.idle;
      if (pose === 'move') return l.move;
      if (pose === 'stop') return l.stop;
      if (pose === 'destroyed') return l.destroyed;
      return l.fire[this.matchup(side)];
    };
    f.scripts = side.layers.map((l) => {
      const sp = l.sprites[side.spec.army] ?? l.sprites[0];
      const sprite = sp === null || sp === undefined ? null : this.kit.sprites[sp];
      return new Script(sprite?.scripts[pick(l)] ?? sprite?.scripts[l.idle] ?? [0x0010, 0xfd00]);
    });
  }

  /** Plays `dtMs` and paints the screen. */
  update(dtMs: number): void {
    if (this.done) return;
    this.advance(dtMs);
    this.painter.paint(this.view);
  }

  /** Plays `dtMs` without painting (another renderer draws `view`): frames run at the game's 60 per second whatever the display rate. */
  advance(dtMs: number): void {
    if (this.done) return;
    this.acc += Math.min(dtMs, 250);
    while (this.acc >= 1000 / FPS && !this.done) {
      this.acc -= 1000 / FPS;
      this.tick();
    }
    this.sides.forEach((side, i) => this.collect(side, i as 0 | 1));
  }

  /** What the screen shows now (as of the last `advance`). */
  get view(): BattleView {
    // Panels slide in from the sides, and out at the end.
    const slideIn = Math.min(1, this.phase === 'intro' ? this.phaseT / 14 : 1);
    const slideOut = this.phase === 'outro' ? Math.max(0, (this.phaseT - this.hold) / 14) : 0;
    const v = this.shownView;
    v.t = this.t;
    v.open = slideIn * (1 - slideOut);
    v.ending = this.phase === 'outro';
    v.saying = this.phase === 'outro' && this.phaseT >= 8;
    return v;
  }


  skip(): void {
    this.done = true;
  }

  private play(seq: number | undefined): void {
    if (seq === undefined || this.played.has(seq)) return;
    this.played.add(seq);
    this.sound(seq);
  }

  private setPhase(p: BattleScene['phase']): void {
    this.phase = p;
    this.phaseT = 0;
  }

  private tick(): void {
    this.t++;
    this.phaseT++;
    this.played.clear();
    const [a, b] = [this.sides[this.shooter], this.sides[otherSide(this.shooter)]];
    const att = this.sides[this.spec.attacker];
    switch (this.phase) {
      case 'intro':
        if (this.phaseT >= 24) {
          if (this.advances(att)) {
            for (const f of att.figures) this.pose(att, f, 'move');
            this.play(att.unit.sounds.move);
            this.setPhase('move');
          } else this.startFire();
        }
        break;
      case 'move':
        for (const f of att.figures) f.dx = Math.min(ADVANCE, f.dx + 0.5);
        if (this.phaseT % 10 === 1) this.dust(att);
        if (this.phaseT >= 32) {
          for (const f of att.figures) this.pose(att, f, 'stop');
          this.setPhase('stop');
        }
        break;
      case 'stop':
        if (this.phaseT >= 12) this.startFire();
        break;
      case 'fire':
      case 'counter': {
        if (b.impact < 0 && this.phaseT >= this.impactAt) this.hit(a, b);
        const firing = a.figures.filter((f) => !f.gone && f.pose === 'fire');
        const settled = firing.every((f) => f.scripts.every((s) => s.end));
        if ((settled && this.phaseT >= this.impactAt + 40) || this.phaseT >= this.impactAt + 90) {
          for (const f of firing) this.pose(a, f, 'idle');
          if (this.phase === 'fire' && this.spec.countered && b.shown > 0) {
            this.shooter = otherSide(this.shooter);
            this.startFire('counter');
          } else this.setPhase('outro');
        }
        break;
      }
      case 'outro':
        if (this.phaseT >= this.hold + 14) this.done = true;
        break;
    }
    for (const side of this.sides) this.stepSide(side);
    this.stepShots();
    for (const e of this.effects) {
      if (e.delay > 0) {
        e.delay--;
        continue;
      }
      const cues = e.script.step();
      // A muzzle flash's cues repeat its figure's (fire sounds), which play them already.
      if (!e.at) for (const c of cues) this.effectCue(e, c);
    }
    this.effects = this.effects.filter((e) => e.script.end !== 'ff' && e.script.end !== 'fe' && ++e.age < 120);
  }

  /** When the shot lands, from the start of the fire phase (`impactDelay`). */
  private impactAt = 50;

  private startFire(phase: 'fire' | 'counter' = 'fire'): void {
    const side = this.sides[this.shooter];
    const w = weaponOf(side);
    const shot = side.unit.shots[w] ?? null;
    const sideIndex = this.sides.indexOf(side) as 0 | 1;
    const fl = side.unit.flashes?.[w];
    const fs = fl && this.kit.sprites[fl.sprite]?.scripts[fl.scripts[this.matchup(side)]];
    // A large figure fires once per 2 HP, each shot from its own gun, one after the other.
    const flashes = fl?.perShot ? shotsFired(side.unit, side.shown, hpNow(side)) : 1;
    side.figures.forEach((f, i) => {
      if (f.gone || f.pose === 'destroyed') return;
      f.delay = side.unit.single ? 0 : (i * 5 + Math.floor(Math.random() * 4)) % 14;
      this.pose(side, f, 'fire');
      if (fl && fs) {
        const scale = side.unit.single ? side.unit.scale : depthScale(f.z);
        for (let k = 0; k < flashes; k++) {
          const [ox, oy] = (fl.perShot ? fl.offsets[k] : fl.offsets[side.spec.army]) ?? fl.offsets[0] ?? [0, 0];
          this.effects.push({ role: fireKind(side.unit, w, 'muzzle'), sprite: fl.sprite, script: new Script(fs), x: f.x - f.dx, y: f.y, z: f.z, delay: f.delay + k * 12, side: sideIndex, age: 0, at: { ox, oy, scale } });
        }
      }
      const sc = shot && this.kit.sprites[shot.sprite]?.scripts[0];
      if (shot && sc) {
        this.shots.push({
          sprite: shot.sprite,
          script: new Script(sc),
          side: sideIndex,
          x: f.x - f.dx + shot.offset[0],
          y: f.y + shot.offset[1],
          z: f.z + 1,
          vx: shot.velocity[0],
          vy: shot.velocity[1],
          ax: shot.acceleration[0],
          ay: shot.acceleration[1],
          delay: f.delay + shot.delay,
          age: -f.delay,
          target: null,
        });
      }
    });
    this.impactAt = impactDelay(side.spec.type, side.unit.gun[w] ?? 1, !!side.unit.shots[w]);
    const looping = side.layers.length && side.figures[0]?.scripts.every((s) => s.loops);
    // Large figures fire through effect sprites we do not draw: a flash and the sound mark the shot.
    if (looping) {
      side.flash = 6;
      this.play(side.unit.sounds.fire[w] ?? side.unit.sounds.fire[0]);
    }
    this.setPhase(phase);
  }

  /** The shots land: one per shot fired, each on its figure of the target (`shotTargets`), which flashes and shakes; figures fall, the HP drops. */
  private hit(from: Side, to: Side): void {
    to.impact = this.t;
    const w = weaponOf(from);
    const gun = from.unit.gun[w] ?? 1;
    to.flash = gun === 2 ? 24 : 4;
    to.shake = 14;
    const spark = (from.unit.fx.hit[w] ?? null) ?? from.unit.fx.shell[w] ?? null;
    const toIndex = this.sides.indexOf(to) as 0 | 1;
    const standing = to.figures.filter((f) => !f.gone && f.pose !== 'destroyed');
    const shot = from.unit.shots[w] ?? null;
    const incoming = shot && this.kit.sprites[shot.sprite]?.scripts[1];
    const sparkKind = fireKind(from.unit, w, 'spark');
    // Sparks on the target's figures (when the projectile gets there); their scripts' cues give the hit sounds.
    shotTargets(shotsFired(from.unit, from.shown, hpNow(from)), standing.length).forEach((target, i) => {
      const f = standing[target];
      if (!f) return;
      const sparkle = () => spark !== null && this.effect(sparkKind, spark, 0, toIndex, f, 0);
      if (shot && incoming) {
        const tx = f.x - f.dx;
        const ty = f.y - this.midHeight(toIndex, f);
        this.shots.push({
          sprite: shot.sprite,
          script: new Script(incoming),
          side: toIndex,
          x: tx + shot.from[0],
          y: ty + shot.from[1],
          z: f.z + 1,
          vx: shot.direction[0],
          vy: shot.direction[1],
          ax: shot.turn[0],
          ay: shot.turn[1],
          // One hit per shot, 5 frames apart like the shots (the profiles' key offsets).
          delay: i * 5,
          age: 0,
          target: { x: tx, y: ty, hx: Math.sign(shot.turn[0] || shot.direction[0]), hy: Math.sign(shot.turn[1] || shot.direction[1]), arrive: sparkle },
        });
      } else if (spark !== null) this.effect(sparkKind, spark, 0, toIndex, f, i * 3 + (i % 2) * 2);
    });
    if (spark === null) this.play(gun === 2 ? (to.unit.sounds.hitLight ?? to.unit.sounds.hit) : to.unit.sounds.hit);
    const left = figuresFor(to.unit, to.spec.hpAfter);
    const blast = to.unit.fx.blast ?? from.unit.fx.shell[w] ?? null;
    standing.slice(left).forEach((f, i) => {
      f.delay = 8 + i * 7 + (incoming ? 8 : 0);
      f.blast = blast;
      this.pose(to, f, 'destroyed');
    });
    to.shown = left;
  }

  private stepSide(side: Side): void {
    if (side.flash > 0) side.flash--;
    if (side.shake > 0) side.shake--;
    for (const f of side.figures) {
      if (f.gone) continue;
      if (f.delay > 0) {
        f.delay--;
        continue;
      }
      if (f.pose === 'destroyed' && !f.fell) {
        f.fell = true;
        // First frame of the fall: its explosion, whose script plays the sound (cue 0x24).
        if (f.blast !== null) {
          this.effect('blast', f.blast, 1, this.sides.indexOf(side) as 0 | 1, f, 0);
          // A large figure blinks out (its own script) amid a few more explosions across its body.
          if (side.unit.single) {
            for (let k = 1; k < 4; k++) this.effect('blast', f.blast, 1, this.sides.indexOf(side) as 0 | 1, f, k * 6, [((k % 3) - 1) * 26, (k & 1 ? -1 : 1) * 10]);
          }
        }
        else if (!side.layers.some((l) => l.destroyed !== l.idle)) this.play(side.unit.sounds.destroyed);
        side.shake = Math.max(side.shake, 8);
      }
      for (const s of f.scripts) {
        for (const cue of s.step()) this.cue(side, cue);
      }
      if (f.pose === 'destroyed') {
        const still = f.scripts.every((s) => s.loops);
        if (still) f.fade -= 1 / 30;
        if (f.scripts.every((s) => s.end === 'ff') || f.fade <= 0) f.gone = true;
      } else if ((f.pose === 'stop' || f.pose === 'move') && f.scripts.every((s) => s.end)) this.pose(side, f, 'idle');
    }
  }

  private effect(role: Effect['role'], sprite: number, script: number, side: 0 | 1, f: Figure, delay: number, at: [number, number] = [0, 0]): void {
    const sc = this.kit.sprites[sprite]?.scripts[script] ?? this.kit.sprites[sprite]?.scripts[0];
    if (!sc) return;
    const jitter = () => Math.round((Math.random() - 0.5) * 10);
    const tall = this.midHeight(side, f);
    this.effects.push({ role, sprite, script: new Script(sc), x: f.x - f.dx + at[0] + jitter(), y: f.y - tall + at[1] + jitter(), z: f.z + 1, delay, side, age: 0 });
  }

  /** Height of the middle of a figure's drawing above its foot. */
  private midHeight(side: 0 | 1, f: Figure): number {
    const sd = this.sides[side];
    const layer = sd.layers[0];
    const sp = layer ? (layer.sprites[sd.spec.army] ?? layer.sprites[0]) : null;
    const cells = sp === null || sp === undefined ? [] : (this.kit.sprites[sp]?.frames[f.scripts[0]?.frame ?? 0] ?? []);
    const [, top, , bottom] = battleFrameBounds(cells);
    return Math.round((-(top + bottom) / 2) * (sd.unit.single ? sd.unit.scale : 1));
  }

  private stepShots(): void {
    for (const sh of this.shots) {
      sh.age++;
      if (sh.age <= 0) continue;
      for (const c of sh.script.step()) if (!sh.target) this.cue(this.sides[sh.side], c);
      if (sh.delay > 0) {
        sh.delay--;
        continue;
      }
      if (sh.target) {
        const t = sh.target;
        sh.vx += sh.ax;
        sh.vy += sh.ay;
        const nx = sh.x + sh.vx;
        const ny = sh.y + sh.vy;
        const there = (h: number, n: number, goal: number) => h === 0 || (h > 0 ? n >= goal : n <= goal);
        sh.x = nx;
        sh.y = ny;
        if ((there(t.hx, nx, t.x) && there(t.hy, ny, t.y)) || sh.age > 90) {
          sh.age = 999;
          t.arrive();
        }
      } else {
        sh.x += sh.vx;
        sh.y += sh.vy;
        sh.vx += sh.ax;
        sh.vy += sh.ay;
      }
    }
    // Gone past the middle, off the panel, or landed.
    this.shots = this.shots.filter((sh) => sh.age < 150 && sh.x > -60 && sh.x < 200 && sh.y > -200 && sh.y < 120);
  }

  private dust(side: Side): void {
    const d = side.unit.fx.dust;
    if (d === null) return;
    const i = this.sides.indexOf(side) as 0 | 1;
    for (const f of side.figures) if (!f.gone) this.effects.push({ role: 'dust', sprite: d, script: new Script(this.kit.sprites[d]!.scripts[1] ?? this.kit.sprites[d]!.scripts[0] ?? []), x: f.x - f.dx + 14, y: f.y, z: f.z - 1, delay: 0, side: i, age: 0 });
  }

  /** Cues of an effect: the hit sounds (0x21, 0x2A-0x2E by the attacker's figures) and explosions (0x23, 0x24). */
  private effectCue(e: Effect, cue: number): void {
    const side = this.sides[e.side];
    const other = this.sides[otherSide(e.side)];
    const gun = other.unit.gun[weaponOf(other)] ?? 1;
    const hit = gun === 2 ? (side.unit.sounds.hitLight ?? side.unit.sounds.hit) : side.unit.sounds.hit;
    if (cue === 0x21) this.play(hit);
    else if (cue >= 0x2a && cue <= 0x2e && other.shown === 5 - (cue - 0x2a)) this.play(hit);
    else if (cue === 0x23 || cue === 0x24) this.play(side.unit.sounds.destroyed);
    else if (cue === 0x02) side.shake = 10;
  }

  private cue(side: Side, cue: number): void {
    const own = side.shown;
    const fire = side.unit.sounds.fire[weaponOf(side)] ?? side.unit.sounds.fire[0];
    if (cue === 0x20 || cue === 0x23) this.play(fire);
    else if (cue >= 0x25 && cue <= 0x29 && own === 5 - (cue - 0x25)) this.play(fire);
    else if (cue === 0x02) side.shake = 10;
  }

  /** Side `i`'s pieces this frame, in the game's drawing order: figures back to front (each layer), projectiles, effects. */
  private collect(side: Side, i: 0 | 1): void {
    const out = side.view.pieces;
    let n = 0;
    const single = side.unit.single;
    const figs = side.figures.filter((f) => !f.gone).sort((p, q) => p.z - q.z);
    const pal = this.palettes[i];
    const flashing = side.flash > 0 && (side.flash >> 1) % 2 === 1;
    for (const f of figs) {
      const scale = single ? side.unit.scale : depthScale(f.z);
      // Flying figures drift up and down, each at its own pace.
      const bob = side.view.air ? Math.sin((this.t + f.x * 7 + f.z) / 16) * 3 : 0;
      const alpha = Math.max(0, Math.min(1, f.fade));
      // One script per layer (`pose`).
      side.layers.forEach((layer, li) => {
        const s = f.scripts[li];
        const sp = layer.sprites[side.spec.army] ?? layer.sprites[0];
        if (!s || sp === null || sp === undefined || isBlank(this.kit, sp, s.frame)) return;
        const picture = this.pictures.frame(sp, s.frame, flashing ? pal[1] : pal[0], `${i}${flashing ? 'b' : ''}`);
        put(out, n++, 'figure', s, picture, this.distance(side, f.x - f.dx), f.y + bob, f.z, scale, 0, 0, alpha);
      });
    }
    for (const sh of this.shots) {
      if (sh.side !== i || sh.age <= 0 || isBlank(this.kit, sh.sprite, sh.script.frame)) continue;
      put(out, n++, 'shot', sh, this.pictures.frame(sh.sprite, sh.script.frame, this.kit.fxPalette, 'fx'), this.distance(side, sh.x), sh.y, sh.z, depthScale(sh.z), 0, 0, 1);
    }
    for (const e of this.effects) {
      // Nothing shows before an effect's first drawn frame (a muzzle flash waits on empty frames for its figure's shot).
      if (e.side !== i || e.delay > 0 || isBlank(this.kit, e.sprite, e.script.frame)) continue;
      const picture = this.pictures.frame(e.sprite, e.script.frame, this.kit.fxPalette, 'fx');
      put(out, n++, e.role, e, picture, this.distance(side, e.x), e.y, e.z, e.at?.scale ?? depthScale(e.z), e.at?.ox ?? 0, e.at?.oy ?? 0, 1);
    }
    out.length = n;
    const v = side.view;
    v.shake = side.shake;
    v.impact = side.impact;
  }

  /** How far from the middle a foot at the game's `x` stands (figures closer together in a crowded formation). */
  private distance(side: Side, x: number): number {
    return side.offset + x * (side.unit.single ? 1 : side.spread);
  }
}
