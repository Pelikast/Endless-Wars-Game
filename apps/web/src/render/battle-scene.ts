import { battleAir, battleFrameBounds, type BattleHud, type BattleKit, type BattleLayer, type BattleUnit } from '@awm/rom';
import { shownHp } from '@awm/engine';
import type { Rail } from './battle/background.js';
import { SideBackdrop } from './battle/backdrop.js';
import { moods, NORMAL, pickLine } from './battle/co.js';
import { BattleFrames, drawPicture, picture, sideSprites, type Picture } from './battle/frames.js';
import { globeFill, hpFigure, paintPanel } from './battle/panel.js';
import { ARMY_COLOURS, brighten, faceBack, tilePicture } from './battle/pictures.js';
import { Script } from './battle/script.js';
import { AIR_GROUND, DEPTH_Y, depthScale, FLOOR_ROWS, GROUND, H, HORIZON, W } from './battle/screen.js';
import { otherSide, type BattleSideSpec, type BattleSpec } from './battle/spec.js';
import { impactDelay } from './battle/timing.js';
import { paintGlow } from './hd/bloom.js';
import { HD_EFFECTS } from './hd/effects.js';
import { hdFactor } from './hd/textures.js';
import { paintVignette } from './hd/vignette.js';

export type { BattleSideSpec, BattleSpec } from './battle/spec.js';
export { tilePicture } from './battle/pictures.js';

/**
 * The battle screen of Dual Strike, drawn from the player's ROM (`BattleKit`): each side's
 * figures (one per 2 HP, or one large figure) play the game's own animation scripts (idle,
 * advance, fire, destroyed) and their cues give the sounds. The choreography around them
 * (who fires when, impacts, flashes) is ours; the game's effect sprites (muzzle flashes,
 * projectiles, sparks, explosions, dust) play their own scripts. Drawn on a 256x192 canvas, the DS top screen, scaled up;
 * in HD the canvas has the pictures' enlargement factor more pixels, with the enlarged pictures, parallax and a vignette.
 */

/** Where a large flying figure's drawing is centred up in the sky, and the widest a formation may be in its half. */
const AIR_CENTRE = 66;
const SINGLE_WIDTH = 116;
/** How far an attacker that advances moves towards the middle before firing. */
const ADVANCE = 16;
/** Width of a Piperunner's rail under the figure, for the figure's width. */
const RAIL_WIDTH = 1;
/** The game's frame rate: scripts and choreography step at this rate whatever the display's. */
const FPS = 60;

type Pose = 'idle' | 'move' | 'stop' | 'fire' | 'destroyed';

interface Figure {
  x: number;
  y: number;
  z: number;
  /** Moved towards the middle. */
  dx: number;
  pose: Pose;
  scripts: Script[];
  gone: boolean;
  /** Fades out (large figures without a destroyed animation). */
  fade: number;
  delay: number;
  /** Its fall has started (explosion played). */
  fell: boolean;
  /** Explosion effect when it falls. */
  blast: number | null;
}

/** An effect sprite (sparks, explosion, dust) playing one script where it was started. */
interface Effect {
  sprite: number;
  script: Script;
  x: number;
  y: number;
  z: number;
  delay: number;
  side: 0 | 1;
  age: number;
  /** Muzzle flash: drawn like its figure (its scale), moved by these sprite pixels. */
  at?: { ox: number; oy: number; scale: number };
}

/** A projectile: leaving its figure (script 0), or coming in on a target (script 1) until it gets there. */
interface Shot {
  sprite: number;
  script: Script;
  side: 0 | 1;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  delay: number;
  age: number;
  /** Incoming: where it lands, and what happens then. */
  target: { x: number; y: number; hx: number; hy: number; arrive: () => void } | null;
}

interface Side {
  spec: BattleSideSpec;
  unit: BattleUnit;
  layers: BattleLayer[];
  figures: Figure[];
  /** Figures still standing, by HP: ceil(shown HP / 2), or 1 for large ones. */
  shown: number;
  flash: number;
  shake: number;
  impact: number;
  /** Added to every figure's distance from the middle so the formation is centred in its half. */
  offset: number;
  /** Large flying figure: how far it is moved to stand up in the sky. */
  lift: number;
  /** Spacing of the figures across (the game's x times this), less for wide figures. */
  spread: number;
}

const figuresFor = (u: BattleUnit, hp: number) => (hp <= 0 ? 0 : u.single ? 1 : Math.ceil(shownHp(hp) / 2));

export class BattleScene {
  readonly el: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sides: [Side, Side];
  private readonly frames: BattleFrames;
  private readonly backdrops: [SideBackdrop, SideBackdrop];
  /** Canvas pixels per game pixel: 1, or the HD enlargement factor. */
  private readonly k = hdFactor() || 1;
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
  /** Per side: faces by mood (start, end), the bubble and line said at the end. */
  private readonly faces: ({ start: Picture; end: Picture; back: HTMLCanvasElement } | null)[];
  private readonly lines: ({ bubble: HTMLCanvasElement; line: HTMLCanvasElement } | null)[];
  /** Frames of the outro before the panels slide out: longer when a CO has a line. */
  private readonly hold: number;
  done = false;

  constructor(
    private readonly kit: BattleKit,
    private readonly spec: BattleSpec,
    private readonly sound: (seq: number) => void,
  ) {
    this.el = document.createElement('canvas');
    this.el.width = W * this.k;
    this.el.height = H * this.k;
    this.el.className = this.k > 1 ? 'battle-scene hd' : 'battle-scene';
    this.ctx = this.el.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.frames = new BattleFrames(kit);
    this.palettes = spec.sides.map((s) => {
      const u = kit.units[s.type];
      const p = (u && kit.palettes[u.palettes[s.army] ?? 0]) || new Uint16Array(32);
      return [p, brighten(p)] as [Uint16Array, Uint16Array];
    }) as BattleScene['palettes'];
    this.sides = spec.sides.map((s) => this.makeSide(s)) as [Side, Side];
    this.backdrops = this.sides.map((side, i) => new SideBackdrop(kit, spec.landscape, side.spec, i as 0 | 1, () => this.rail(side))) as [SideBackdrop, SideBackdrop];
    // HD: every frame of both sides' drawings, then of their effects, enlarged while the screen opens.
    if (this.k > 1) {
      const used = this.sides.map((side, i) => ({ i, ...sideSprites(side.unit, side.spec.army, side.spec.secondary ? 1 : 0) }));
      for (const { i, own } of used) for (const sp of own) this.frames.preload(sp, this.palettes[i]![0], `${i}`);
      for (const { fx } of used) for (const sp of fx) this.frames.preload(sp, kit.fxPalette, 'fx');
    }
    this.shooter = spec.attacker;
    this.faces = spec.sides.map((s, i) => {
      const face = s.co ? kit.faces?.[s.co] : null;
      if (!face) return null;
      const [start, end] = moods(spec, i as 0 | 1);
      const pic = (m: number) => tilePicture(face.moods[m]!, 5, 6, face.palette, i === 1);
      const first = pic(start);
      const shown = picture(first);
      return { start: shown, end: start === end ? shown : picture(pic(end)), back: faceBack(first, ARMY_COLOURS[s.army] ?? '#999', i === 1) };
    });
    this.lines = spec.sides.map((s, i) => {
      const end = moods(spec, i as 0 | 1)[1];
      const q = kit.quotes;
      if (!q || end === NORMAL || !s.co || !this.faces[i]) return null;
      const line = pickLine(s.co, end);
      return {
        bubble: tilePicture(q.bubbles[i + (battleAir(s.type) ? 2 : 0)]!, 8, 4, q.palette),
        line: tilePicture(q.lines[line]!, 8, 4, q.palette),
      };
    });
    this.hold = this.lines.some((l) => l) ? 76 : 36;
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
    const side: Side = { spec, unit, layers, figures, shown: n, flash: 0, shake: 0, impact: -1, offset: 0, lift: 0, spread: 0.85 };
    for (const f of figures) this.pose(side, f, 'idle');
    this.centre(side);
    return side;
  }

  /** Whether the side's figures advance before they fire (attacker with an advance animation). */
  private advances(side: Side): boolean {
    return side.spec === this.spec.sides[this.spec.attacker] && !side.unit.single && side.layers.some((l) => l.move !== l.idle);
  }

  /**
   * Places the formation: its drawings (all five places, idle frames) centred in their half of
   * the screen once it has advanced (so it starts further out); a large figure wider than its
   * half shows its front whole and runs off the outer edge, a flying one stands up in the sky.
   */
  private centre(side: Side): void {
    let near = Infinity;
    let far = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let pass = 0; pass < 4; pass++) {
      near = Infinity;
      far = -Infinity;
      this.bounds(side, (n, f, t, b) => {
        near = Math.min(near, n);
        far = Math.max(far, f);
        top = Math.min(top, t);
        bottom = Math.max(bottom, b);
      });
      // A large figure keeps its size (it overflows at the back); five figures stand closer together.
      if (far - near <= SINGLE_WIDTH || !Number.isFinite(near) || side.unit.single) break;
      side.spread = Math.max(0.4, side.spread - (far - near - SINGLE_WIDTH) / 64);
      top = Infinity;
      bottom = -Infinity;
    }
    if (!Number.isFinite(near)) return;
    // Centred in its half; one wider than its half shows its whole front near the middle, its back runs off the outer edge.
    const centred = 64 - (near + far) / 2;
    side.offset = (far - near > 124 ? 7 - near : centred) + (this.advances(side) ? ADVANCE : 0);
    if (side.unit.single && battleAir(side.spec.type)) side.lift = AIR_CENTRE - (AIR_GROUND + (top + bottom) / 2);
  }

  /** Extent of each place's idle drawing: distances from the middle, heights from the foot. */
  private bounds(side: Side, out: (near: number, far: number, top: number, bottom: number) => void): void {
    for (const [x, y, z] of side.unit.cells) {
      const scale = side.unit.single ? side.unit.scale : depthScale(z);
      for (const l of side.layers) {
        const sp = l.sprites[side.spec.army] ?? l.sprites[0];
        const sprite = sp === null || sp === undefined ? null : this.kit.sprites[sp];
        const frame = (sprite?.scripts[l.idle]?.[0] ?? 0) >> 8;
        const cellsOf = sprite?.frames[frame];
        if (!cellsOf?.length) continue;
        const [left, t, right, b] = battleFrameBounds(cellsOf);
        const d = x * (side.unit.single ? 1 : side.spread);
        out(d + left * scale, d + right * scale, y + t * scale, y + b * scale);
      }
    }
  }

  /** 0: same altitude, 1: ground at air, 2: air at ground (`Battle_GetAirGroundMatchup`). */
  private matchup(side: Side): 0 | 1 | 2 {
    // Undefined while the sides are being built (idle poses do not ask).
    const other = this.sides?.[otherSide(this.sides.indexOf(side) as 0 | 1)];
    const meAir = battleAir(side.spec.type);
    const themAir = other ? battleAir(other.spec.type) : false;
    return meAir === themAir ? 0 : meAir ? 2 : 1;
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

  /** Frames run at the game's 60 per second whatever the display rate. */
  update(dtMs: number): void {
    if (this.done) return;
    this.acc += Math.min(dtMs, 250);
    while (this.acc >= 1000 / FPS && !this.done) {
      this.acc -= 1000 / FPS;
      this.tick();
    }
    this.draw();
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
    const shot = side.unit.shots[side.spec.secondary ? 1 : 0] ?? null;
    const sideIndex = this.sides.indexOf(side) as 0 | 1;
    side.figures.forEach((f, i) => {
      if (f.gone || f.pose === 'destroyed') return;
      f.delay = side.unit.single ? 0 : (i * 5 + Math.floor(Math.random() * 4)) % 14;
      this.pose(side, f, 'fire');
      const fl = side.unit.flashes?.[side.spec.secondary ? 1 : 0];
      const fs = fl && this.kit.sprites[fl.sprite]?.scripts[fl.scripts[this.matchup(side)]];
      if (fl && fs) {
        const scale = side.unit.single ? side.unit.scale : depthScale(f.z);
        // A large figure fires once per 2 HP, each shot from its own gun, one after the other.
        const shots = fl.perShot ? Math.min(5, Math.ceil(shownHp(side.spec.hpBefore) / 2)) : 1;
        for (let k = 0; k < shots; k++) {
          const [ox, oy] = (fl.perShot ? fl.offsets[k] : fl.offsets[side.spec.army]) ?? fl.offsets[0] ?? [0, 0];
          this.effects.push({ sprite: fl.sprite, script: new Script(fs), x: f.x - f.dx, y: f.y, z: f.z, delay: f.delay + k * 12, side: sideIndex, age: 0, at: { ox, oy, scale } });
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
    const w = side.spec.secondary ? 1 : 0;
    this.impactAt = impactDelay(side.spec.type, side.unit.gun[w] ?? 1, !!side.unit.shots[w]);
    const looping = side.layers.length && side.figures[0]?.scripts.every((s) => s.loops);
    // Large figures fire through effect sprites we do not draw: a flash and the sound mark the shot.
    if (looping) {
      side.flash = 6;
      this.play(side.unit.sounds.fire[side.spec.secondary ? 1 : 0] ?? side.unit.sounds.fire[0]);
    }
    this.setPhase(phase);
  }

  /** The shot lands: the target flashes and shakes, figures fall, the HP drops. */
  private hit(from: Side, to: Side): void {
    to.impact = this.t;
    const gun = from.unit.gun[from.spec.secondary ? 1 : 0] ?? 1;
    to.flash = gun === 2 ? 24 : 4;
    to.shake = 14;
    const w = from.spec.secondary ? 1 : 0;
    const spark = (from.unit.fx.hit[w] ?? null) ?? from.unit.fx.shell[w] ?? null;
    const toIndex = this.sides.indexOf(to) as 0 | 1;
    const standing = to.figures.filter((f) => !f.gone && f.pose !== 'destroyed');
    const shot = from.unit.shots[w] ?? null;
    const incoming = shot && this.kit.sprites[shot.sprite]?.scripts[1];
    // Sparks on the target's figures (when the projectile gets there); their scripts' cues give the hit sounds.
    standing.forEach((f, i) => {
      const sparkle = () => spark !== null && this.effect(spark, 0, toIndex, f, 0);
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
          // One hit per shooter, 5 frames apart like their shots (the profiles' key offsets).
          delay: i * 5,
          age: 0,
          target: { x: tx, y: ty, hx: Math.sign(shot.turn[0] || shot.direction[0]), hy: Math.sign(shot.turn[1] || shot.direction[1]), arrive: sparkle },
        });
      } else if (spark !== null) this.effect(spark, 0, toIndex, f, i * 3 + (i % 2) * 2);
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
          this.effect(f.blast, 1, this.sides.indexOf(side) as 0 | 1, f, 0);
          // A large figure blinks out (its own script) amid a few more explosions across its body.
          if (side.unit.single) {
            for (let k = 1; k < 4; k++) this.effect(f.blast, 1, this.sides.indexOf(side) as 0 | 1, f, k * 6, [((k % 3) - 1) * 26, (k & 1 ? -1 : 1) * 10]);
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

  private effect(sprite: number, script: number, side: 0 | 1, f: Figure, delay: number, at: [number, number] = [0, 0]): void {
    const sc = this.kit.sprites[sprite]?.scripts[script] ?? this.kit.sprites[sprite]?.scripts[0];
    if (!sc) return;
    const jitter = () => Math.round((Math.random() - 0.5) * 10);
    const tall = this.midHeight(side, f);
    this.effects.push({ sprite, script: new Script(sc), x: f.x - f.dx + at[0] + jitter(), y: f.y - tall + at[1] + jitter(), z: f.z + 1, delay, side, age: 0 });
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
    for (const f of side.figures) if (!f.gone) this.effects.push({ sprite: d, script: new Script(this.kit.sprites[d]!.scripts[1] ?? this.kit.sprites[d]!.scripts[0] ?? []), x: f.x - f.dx + 14, y: f.y, z: f.z - 1, delay: 0, side: i, age: 0 });
  }

  /** Cues of an effect: the hit sounds (0x21, 0x2A-0x2E by the attacker's figures) and explosions (0x23, 0x24). */
  private effectCue(e: Effect, cue: number): void {
    const side = this.sides[e.side];
    const other = this.sides[otherSide(e.side)];
    const gun = other.unit.gun[other.spec.secondary ? 1 : 0] ?? 1;
    const hit = gun === 2 ? (side.unit.sounds.hitLight ?? side.unit.sounds.hit) : side.unit.sounds.hit;
    if (cue === 0x21) this.play(hit);
    else if (cue >= 0x2a && cue <= 0x2e && other.shown === 5 - (cue - 0x2a)) this.play(hit);
    else if (cue === 0x23 || cue === 0x24) this.play(side.unit.sounds.destroyed);
    else if (cue === 0x02) side.shake = 10;
  }

  private cue(side: Side, cue: number): void {
    const own = side.shown;
    const fire = side.unit.sounds.fire[side.spec.secondary ? 1 : 0] ?? side.unit.sounds.fire[0];
    if (cue === 0x20 || cue === 0x23) this.play(fire);
    else if (cue >= 0x25 && cue <= 0x29 && own === 5 - (cue - 0x25)) this.play(fire);
    else if (cue === 0x02) side.shake = 10;
  }

  private draw(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.k, 0, 0, this.k, 0, 0);
    // HD: the enlarged pictures are smoothed; the panels and the HUD (the interface) stay sharp pixels.
    ctx.imageSmoothingEnabled = this.k > 1;
    ctx.fillStyle = '#101018';
    ctx.fillRect(0, 0, W, H);
    // Panels slide in from the sides, and out at the end.
    const slideIn = Math.min(1, this.phase === 'intro' ? this.phaseT / 14 : 1);
    const slideOut = this.phase === 'outro' ? Math.max(0, (this.phaseT - this.hold) / 14) : 0;
    const open = slideIn * (1 - slideOut);
    this.sides.forEach((side, i) => {
      const off = (1 - open) * 128 * (i === 0 ? -1 : 1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(i * 128 + 1, 0, 126, this.kit.hud ? H : 160);
      ctx.clip();
      ctx.translate(Math.round(off + (side.shake ? ((side.shake % 4) - 1.5) * 1.5 : 0)), 0);
      this.drawSide(side, i as 0 | 1);
      ctx.restore();
    });
    if (this.k > 1 && HD_EFFECTS.vignette) paintVignette(ctx, W, this.kit.hud ? H : 160);
    ctx.imageSmoothingEnabled = false;
    const hud = this.kit.hud;
    if (hud) this.drawPanels(hud, open);
    else this.drawHud(open);
    ctx.restore();
  }

  private drawSide(side: Side, i: 0 | 1): void {
    const ctx = this.ctx;
    const air = battleAir(side.spec.type);
    const x0 = i * 128;
    this.backdrops[i].draw(ctx, this.t, side.figures[0]?.dx ?? 0);
    // Figures, back to front; side 0 faces right (drawn mirrored), side 1 faces left.
    const figs = side.figures.filter((f) => !f.gone).sort((p, q) => p.z - q.z);
    const pal = this.palettes[i];
    const flashing = side.flash > 0 && (side.flash >> 1) % 2 === 1;
    for (const f of figs) {
      const scale = side.unit.single ? side.unit.scale : depthScale(f.z);
      // Flying figures drift up and down, each at its own pace.
      const bob = air ? Math.sin((this.t + f.x * 7 + f.z) / 16) * 3 : 0;
      const [sx, sy] = this.place(i, f.x - f.dx, f.y + bob, f.z, side.unit.single);
      this.ctx.globalAlpha = Math.max(0, Math.min(1, f.fade));
      // One script per layer (`pose`).
      side.layers.forEach((layer, li) => {
        const s = f.scripts[li];
        if (!s) return;
        const sp = layer.sprites[side.spec.army] ?? layer.sprites[0];
        if (sp === null || sp === undefined) return;
        const fr = this.frames.get(sp, s.frame, flashing ? pal[1] : pal[0], `${i}${flashing ? 'b' : ''}`);
        ctx.save();
        ctx.translate(Math.round(sx), Math.round(sy));
        ctx.scale(i === 0 ? -scale : scale, scale);
        drawPicture(ctx, fr.pic, -fr.ox, -fr.oy);
        ctx.restore();
      });
      this.ctx.globalAlpha = 1;
    }
    for (const sh of this.shots) {
      if (sh.side !== i || sh.age <= 0) continue;
      const [sx, sy] = this.place(i, sh.x, sh.y, sh.z, side.unit.single);
      const fr = this.frames.get(sh.sprite, sh.script.frame, this.kit.fxPalette, 'fx');
      const scale = depthScale(sh.z);
      ctx.save();
      ctx.translate(Math.round(sx), Math.round(sy));
      ctx.scale(i === 0 ? -scale : scale, scale);
      paintGlow(ctx, this.k, () => drawPicture(ctx, fr.pic, -fr.ox, -fr.oy));
      ctx.restore();
    }
    for (const e of this.effects) {
      if (e.side !== i || e.delay > 0) continue;
      const [sx, sy] = this.place(i, e.x, e.y, e.z, side.unit.single);
      const fr = this.frames.get(e.sprite, e.script.frame, this.kit.fxPalette, 'fx');
      const scale = e.at?.scale ?? depthScale(e.z);
      ctx.save();
      ctx.translate(Math.round(sx), Math.round(sy));
      ctx.scale(i === 0 ? -scale : scale, scale);
      paintGlow(ctx, this.k, () => drawPicture(ctx, fr.pic, (e.at?.ox ?? 0) - fr.ox, (e.at?.oy ?? 0) - fr.oy));
      ctx.restore();
    }
    // The CO's line once the fight is over: a bubble under the figures, over them in the air.
    const said = this.lines[i];
    if (said && this.phase === 'outro' && this.phaseT >= 8) {
      const y = air ? 6 : 124;
      ctx.drawImage(said.bubble, x0 + 32, y);
      ctx.drawImage(said.line, x0 + 32, y);
    }
  }

  /** A Piperunner's rail runs along the floor in depth, under the figure's base (`Battle_DrawSideGround`). */
  private rail(side: Side): Rail | null {
    if (!this.kit.pipe || side.spec.type !== 'piperunner' || battleAir(side.spec.type)) return null;
    let [near, far, bottom] = [Infinity, -Infinity, -Infinity];
    this.bounds(side, (n, f, _t, b) => {
      [near, far, bottom] = [Math.min(near, n), Math.max(far, f), Math.max(bottom, b)];
    });
    const z = side.unit.cells[0]?.[2] ?? 0;
    const depth = FLOOR_ROWS / Math.max(1, GROUND + z * DEPTH_Y + bottom - HORIZON);
    const width = (far - near) * RAIL_WIDTH;
    return width > 0 ? { from: (side.offset + (near + far - width) / 2) * depth, width: width * depth } : null;
  }

  /** Screen point of a figure's foot: x away from the middle, y up (negative), z towards the viewer. */
  private place(i: 0 | 1, x: number, y: number, z: number, single: boolean): [number, number] {
    const side = this.sides[i];
    const air = battleAir(side.spec.type);
    const d = side.offset + x * (single ? 1 : side.spread);
    return [128 + (i === 0 ? -d : d), (air ? AIR_GROUND + side.lift + z * DEPTH_Y * 0.7 : GROUND + z * DEPTH_Y) + y];
  }

  /** A CO's face (a portrait, smoothed in HD) amid the sharp panels. */
  private drawFace(pic: Picture, x: number, y: number): void {
    this.ctx.imageSmoothingEnabled = this.k > 1;
    drawPicture(this.ctx, pic, x, y);
    this.ctx.imageSmoothingEnabled = false;
  }

  /** Per side: the panel drawn for its HP figure and globe, the key it was drawn for. */
  private panels: { key: string; c: HTMLCanvasElement }[] = [];

  /**
   * The game's side panels (`paintPanel`) with the face in the corner. HP drains over 20 frames plus one per 5 HP lost
   * (`Battle_ShowQuote`). The panels come in from the screen's edges a column at a time
   * (`Battle_UpdateHud`).
   */
  private drawPanels(hud: BattleHud, open: number): void {
    const ctx = this.ctx;
    const n = Math.round(open * 15);
    if (n <= 0) return;
    this.sides.forEach((side, i) => {
      const { hpBefore, hpAfter } = side.spec;
      const lost = hpBefore - hpAfter;
      const frames = Math.floor(lost / 5) + 20;
      const hp = side.impact >= 0 && lost > 0 ? Math.max(hpAfter, Math.round(hpBefore - (lost * Math.min(frames, this.t - side.impact)) / frames)) : hpBefore;
      const air = battleAir(side.spec.type);
      const panel = this.panel(hud, i as 0 | 1, hp, air, side.spec);
      const dx = (15 - n) * 8 * (i === 0 ? -1 : 1);
      const face = this.faces[i];
      if (face) {
        const pic = this.phase === 'outro' ? face.end : face.start;
        const fx = (i === 0 ? 0 : 27 * 8) + dx;
        const fy = air ? 18 * 8 : 0;
        ctx.drawImage(face.back, fx, fy);
        this.drawFace(pic, fx, fy);
      }
      ctx.drawImage(panel, i * 128 + dx, 0);
    });
  }

  /** One side's half of the panel layer (128x192), repainted when its HP figure or globe changes. */
  private panel(hud: BattleHud, i: 0 | 1, hp: number, air: boolean, spec: BattleSideSpec): HTMLCanvasElement {
    const fill = globeFill(hp);
    const figure = hpFigure(hp);
    const key = `${fill},${figure},${air}`;
    const old = this.panels[i];
    if (old?.key === key) return old.c;
    const c = old?.c ?? document.createElement('canvas');
    paintPanel(c, hud, i, fill, figure, air, spec);
    this.panels[i] = { key, c };
    return c;
  }

  private drawHud(open: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#1c1f2a';
    ctx.fillRect(0, 160, W, 32);
    ctx.fillStyle = '#000';
    ctx.fillRect(127, 0, 2, 160);
    this.sides.forEach((side, i) => {
      const hp = side.impact >= 0 ? Math.max(shownHp(side.spec.hpAfter), Math.ceil(shownHp(side.spec.hpBefore) - (this.t - side.impact) / 4)) : shownHp(side.spec.hpBefore);
      const face = this.faces[i];
      ctx.globalAlpha = open;
      if (face) {
        // The face in its round frame, in the corner of its side (Co_LoadMoodPicture).
        const pic = this.phase === 'outro' ? face.end : face.start;
        const fx = i === 0 ? 0 : W - 40;
        ctx.drawImage(face.back, fx, 144);
        this.drawFace(pic, fx, 144);
      }
      const x = i === 0 ? (face ? 44 : 8) : 136;
      ctx.fillStyle = ARMY_COLOURS[side.spec.army] ?? '#999';
      ctx.fillRect(x - 4, 166, 4, 20);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 16px monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${hp}`, x + 4, 177);
      const per = face ? 5.6 : 8;
      const bar = x + (face ? 24 : 28);
      ctx.fillStyle = '#3a3f52';
      ctx.fillRect(bar, 172, per * 10, 10);
      ctx.fillStyle = hp > 6 ? '#5ad25a' : hp > 3 ? '#e8c830' : '#e85a3c';
      ctx.fillRect(bar, 172, hp * per, 10);
      ctx.globalAlpha = 1;
    });
  }
}
