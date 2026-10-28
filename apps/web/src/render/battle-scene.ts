import { BATTLE_ANGRY, BATTLE_GROUNDS, BATTLE_HAPPY, battleAir, type BattleSky, battleFrameBounds, battleSea, paintBattleFrame, type BattleKit, type BattleLayer, type BattleUnit } from '@awm/rom';
import { LANDSCAPES, PROPERTY_TERRAINS, shownHp, type Landscape, type TerrainId, type UnitTypeId } from '@awm/engine';

/**
 * The battle screen of Dual Strike, drawn from the player's ROM (`BattleKit`): each side's
 * figures (one per 2 HP, or one large figure) play the game's own animation scripts (idle,
 * advance, fire, destroyed) and their cues give the sounds. The choreography around them
 * (who fires when, impacts, flashes) is ours; the game's effect sprites (muzzle flashes,
 * projectiles, sparks, explosions, dust) play their own scripts. Drawn on a 256x192 canvas, the DS top screen, scaled up.
 */

export interface BattleSideSpec {
  type: UnitTypeId;
  /** Index in `ARMY_ORDER` (palette and army style). */
  army: number;
  hpBefore: number;
  hpAfter: number;
  terrain: TerrainId;
  /** Fires its secondary weapon. */
  secondary: boolean;
  /** Army index of the tile's owner (an HQ's background), -1 for none. */
  tileArmy: number;
  /** Dual Strike CO id (`DS_COS`) of the unit's player, for the face and its line; 0 or absent: none. */
  co?: number;
  /** Terrain defence x10 of the unit's tile (`terrainDefense10`), for the stars of the panel. */
  defense?: number;
}

export interface BattleSpec {
  /** Left and right sides. */
  sides: [BattleSideSpec, BattleSideSpec];
  attacker: 0 | 1;
  countered: boolean;
  /** The map's landscape (backgrounds of Dual Strike's tilesets); normal when absent. */
  landscape?: Landscape;
}

const W = 256;
const H = 192;
/** Ground line (z = 0) and how far depth moves a figure down the screen. */
const GROUND = 116;
const DEPTH_Y = 0.42;
/** Perspective: figures shrink with depth (z from -80, far, to 80, near). */
const depthScale = (z: number) => 1 + z / 260;
/** Gap kept between the figures and the middle of the screen. */
/** Air units fly: their figures stand this far up, over a sky with the land far below. */
const AIR_GROUND = 100;
/** Where a large flying figure's drawing is centred up in the sky, and the widest a formation may be in its half. */
const AIR_CENTRE = 66;
const SINGLE_WIDTH = 116;
/** How far an attacker that advances moves towards the middle before firing. */
const ADVANCE = 16;
/** Bottom of the backdrop, and rows of floor below it down to the panel's bottom. */
const HORIZON = 76;
const FLOOR_ROWS = 160 - HORIZON;
/** Width of a Piperunner's rail under the figure, for the figure's width. */
const RAIL_WIDTH = 1;
const FPS = 60;

/** One running animation script (`BattleSpriteTask_Update`). */
class Script {
  pos = 0;
  count = 0;
  frame = 0;
  /** 'ff' ended, 'fe' holds its last frame. */
  end: 'ff' | 'fe' | null = null;

  constructor(readonly entries: number[]) {}

  /** Advances one frame; returns the cues met. */
  step(): number[] {
    const cues: number[] = [];
    if (this.end) return cues;
    for (let guard = 0; guard < 300; guard++) {
      const e = this.entries[this.pos];
      if (e === undefined) {
        this.end = 'ff';
        return cues;
      }
      const op = e & 0xff00;
      if (op === 0xff00) this.end = 'ff';
      else if (op === 0xfe00) this.end = 'fe';
      else if (op === 0xfd00) {
        this.pos = 0;
        this.count = 0;
        continue;
      } else if (op === 0xfc00) {
        cues.push(e & 0xff);
        this.pos++;
        continue;
      } else {
        this.frame = e >> 8;
        if (this.count === (e & 0xff)) {
          this.pos++;
          this.count = 0;
        }
        this.count++;
      }
      return cues;
    }
    return cues;
  }
}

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

/** A colour halfway to white, as the game makes its flash palettes. */
function brighten(p: Uint16Array): Uint16Array {
  return p.map((c) => (((((c >> 10) & 31) + 31) >> 1) << 10) | (((((c >> 5) & 31) + 31) >> 1) << 5) | (((c & 31) + 31) >> 1));
}

/** The background of a side: the unit's terrain (naval units always on the sea), an HQ by its owner. */
function groundKey(spec: BattleSideSpec): string {
  const t = spec.terrain;
  if (battleSea(spec.type) || t === 'sea' || t === 'reef') return 'sea';
  if (t === 'hq') return `hq:${Math.max(0, spec.tileArmy)}`;
  if (t === 'lab') return 'base';
  if (t === 'silo' || t === 'siloUsed' || t === 'comTower') return 'city';
  return (BATTLE_GROUNDS as readonly string[]).includes(t) ? t : 'plain';
}

/** The sky behind a side (`Battle_LoadSideTerrainLayers`): by the terrain it stands on, or the air one. */
function skyKey(spec: BattleSideSpec): BattleSky {
  if (battleAir(spec.type)) return 'air';
  const t = spec.terrain;
  if (t === 'wood' || t === 'mountain') return t;
  return PROPERTY_TERRAINS.has(t) || t === 'silo' || t === 'siloUsed' ? 'city' : 'plain';
}

const ARMY_COLOURS = ['#e8603c', '#3c78e8', '#48b048', '#e8c830', '#8a5aa8'];
const rgb = (c: number): [number, number, number] => [(c & 31) * 8.226, ((c >> 5) & 31) * 8.226, ((c >> 10) & 31) * 8.226];

/** 4-bit 8x8 tiles in rows of `cols` tiles, colour 0 clear, as a canvas (mirrored if asked). */
export function tilePicture(tiles: Uint8Array, cols: number, rows: number, palette: Uint16Array, mirror = false): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = cols * 8;
  c.height = rows * 8;
  const img = new ImageData(c.width, c.height);
  for (let t = 0; t < cols * rows; t++) {
    for (let p = 0; p < 64; p++) {
      const v = ((tiles[t * 32 + (p >> 1)] ?? 0) >> ((p & 1) * 4)) & 15;
      if (!v) continue;
      const x = (t % cols) * 8 + (p & 7);
      const o = ((Math.floor(t / cols) * 8 + (p >> 3)) * c.width + (mirror ? c.width - 1 - x : x)) * 4;
      const [r, g, b] = rgb(palette[v] ?? 0);
      img.data.set([r, g, b, 255], o);
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

/** The army's colour inside a face's round frame: each row filled from the screen's edge to the frame. */
function faceBack(face: HTMLCanvasElement, colour: string, mirror: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = face.width;
  c.height = face.height;
  const px = face.getContext('2d')!.getImageData(0, 0, face.width, face.height).data;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = colour;
  for (let y = 0; y < c.height; y++) {
    let edge = -1;
    for (let x = 0; x < c.width; x++) if (px[(y * c.width + (mirror ? c.width - 1 - x : x)) * 4 + 3]) edge = x;
    if (edge >= 0) ctx.fillRect(mirror ? c.width - 1 - edge : 0, y, edge + 1, 1);
  }
  return c;
}

/**
 * The CO's face before and after the fight (`Battle_GetStartMood`, `Battle_GetSideMood`):
 * 0 normal, 1 happy (the other side was destroyed), 2 angry (destroyed, far behind, or
 * weak and unable to hit back). `fires`: the side hits in this fight.
 */
function moods(spec: BattleSpec, i: 0 | 1): [number, number] {
  const me = spec.sides[i];
  const other = spec.sides[(i + 1) & 1]!;
  if (!me.co) return [0, 0];
  const fires = (k: number) => k === spec.attacker || spec.countered;
  let start: number;
  if (!fires(i) || !fires((i + 1) & 1)) start = fires(i) || shownHp(me.hpBefore) >= shownHp(other.hpBefore) + 3 ? 0 : 2;
  else if (shownHp(me.hpBefore) <= 4 && shownHp(other.hpBefore) <= 4) start = 2;
  else start = shownHp(me.hpBefore) + 4 <= shownHp(other.hpBefore) ? 2 : 0;
  const end = me.hpAfter <= 0 ? 2 : other.hpAfter <= 0 ? 1 : shownHp(me.hpAfter) + 4 <= shownHp(other.hpAfter) ? 2 : 0;
  return [start, end];
}

/**
 * The lines each CO draws from (`Battle_PickHappyQuote`, `Battle_PickAngryQuote`), as indices
 * in `BATTLE_HAPPY` / `BATTLE_ANGRY`, by Dual Strike CO id; the rest use the first three.
 */
const HAPPY_PICKS: Record<number, number[]> = { 9: [0, 4], 11: [3, 4], 12: [4], 13: [2, 3], 14: [3], 15: [4], 18: [0], 19: [0], 22: [0], 25: [0, 3], 26: [0, 3], 27: [3] };
const ANGRY_PICKS: Record<number, number[]> = {
  1: [1, 2], 2: [0, 2], 3: [0, 2], 6: [2, 3], 9: [0, 3], 11: [3], 12: [3], 13: [0, 2], 14: [3], 15: [3], 18: [0, 3], 19: [1, 2, 3], 20: [3], 22: [0, 3], 25: [1, 2], 26: [0, 2], 27: [1, 3],
};

export class BattleScene {
  readonly el: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sides: [Side, Side];
  private readonly frames = new Map<string, { c: HTMLCanvasElement; ox: number; oy: number }>();
  private readonly palettes: [Uint16Array, Uint16Array][];
  private t = 0;
  private acc = 0;
  private phase: 'intro' | 'move' | 'stop' | 'fire' | 'counter' | 'outro' | 'done' = 'intro';
  private phaseT = 0;
  private shooter: 0 | 1;
  private played = new Set<number>();
  private effects: Effect[] = [];
  private shots: Shot[] = [];
  /** Per side: faces by mood (start, end), the bubble and line said at the end. */
  private readonly faces: ({ start: HTMLCanvasElement; end: HTMLCanvasElement; back: HTMLCanvasElement } | null)[];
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
    this.el.width = W;
    this.el.height = H;
    this.el.className = 'battle-scene';
    this.ctx = this.el.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.palettes = spec.sides.map((s) => {
      const u = kit.units[s.type];
      const p = (u && kit.palettes[u.palettes[s.army] ?? 0]) || new Uint16Array(32);
      return [p, brighten(p)] as [Uint16Array, Uint16Array];
    });
    this.sides = spec.sides.map((s) => this.makeSide(s)) as [Side, Side];
    this.shooter = spec.attacker;
    this.faces = spec.sides.map((s, i) => {
      const face = s.co ? kit.faces?.[s.co] : null;
      if (!face) return null;
      const [start, end] = moods(spec, i as 0 | 1);
      const pic = (m: number) => tilePicture(face.moods[m]!, 5, 6, face.palette, i === 1);
      const first = pic(start);
      return { start: first, end: start === end ? first : pic(end), back: faceBack(first, ARMY_COLOURS[s.army] ?? '#999', i === 1) };
    });
    this.lines = spec.sides.map((s, i) => {
      const end = moods(spec, i as 0 | 1)[1];
      const q = kit.quotes;
      if (!q || !end || !this.faces[i]) return null;
      const picks = (end === 1 ? HAPPY_PICKS : ANGRY_PICKS)[s.co!] ?? [0, 1, 2];
      const line = (end === 1 ? BATTLE_HAPPY : BATTLE_ANGRY)[picks[Math.floor(Math.random() * picks.length)]!]!;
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
    const other = this.sides?.[(this.sides.indexOf(side) + 1) & 1];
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
    const [a, b] = [this.sides[this.shooter], this.sides[(this.shooter + 1) & 1]!];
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
            this.shooter = ((this.shooter + 1) & 1) as 0 | 1;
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

  /** When the shot lands, from the start of the fire phase. */
  private impactAt = 40;

  private startFire(phase: 'fire' | 'counter' = 'fire'): void {
    const side = this.sides[this.shooter];
    const scripts = side.layers.map((l) => l.fire);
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
    // The shot lands at the first fire marker (cue 0x1C) or sound cue of the scripts, plus its flight.
    const probe = side.figures[0]?.scripts[0];
    let at = 40;
    if (probe) {
      let n = 0;
      for (const e of probe.entries) {
        if ((e & 0xff00) === 0xfc00) {
          const c = e & 0xff;
          if (c === 0x1c || c === 0x20 || (c >= 0x25 && c <= 0x29)) {
            at = n + 14;
            break;
          }
        } else if (e < 0xfc00) n += (e & 0xff) + 1;
        else break;
      }
    }
    this.impactAt = Math.min(at, 160);
    const looping = scripts.length && side.figures[0]?.scripts.every((s) => s.entries.at(-1) === 0xfd00);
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
          delay: i * 4,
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
        const still = f.scripts.every((s) => s.entries.at(-1) === 0xfd00);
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
    const other = this.sides[(e.side + 1) & 1]!;
    const gun = other.unit.gun[other.spec.secondary ? 1 : 0] ?? 1;
    const hit = gun === 2 ? (side.unit.sounds.hitLight ?? side.unit.sounds.hit) : side.unit.sounds.hit;
    if (cue === 0x21) this.play(hit);
    else if (cue >= 0x2a && cue <= 0x2e && other.shown === 5 - (cue - 0x2a)) this.play(hit);
    else if (cue === 0x24) this.play(side.unit.sounds.destroyed);
    else if (cue === 0x23) this.play(side.unit.sounds.destroyed);
    else if (cue === 0x02) side.shake = 10;
  }

  private cue(side: Side, cue: number): void {
    const own = side.shown;
    const fire = side.unit.sounds.fire[side.spec.secondary ? 1 : 0] ?? side.unit.sounds.fire[0];
    if (cue === 0x20 || cue === 0x23) this.play(fire);
    else if (cue >= 0x25 && cue <= 0x29 && own === 5 - (cue - 0x25)) this.play(fire);
    else if (cue === 0x02) side.shake = 10;
  }

  private sprite(spriteId: number, frame: number, pal: Uint16Array, palKey: string) {
    const key = `${spriteId}:${frame}:${palKey}`;
    let hit = this.frames.get(key);
    if (!hit) {
      const cells = this.kit.sprites[spriteId]?.frames[frame] ?? [];
      const [l, t, r, b] = battleFrameBounds(cells);
      const c = document.createElement('canvas');
      c.width = Math.max(1, r - l);
      c.height = Math.max(1, b - t);
      const img = new ImageData(c.width, c.height);
      paintBattleFrame(this.kit, spriteId, frame, pal, img.data, c.width, -l, -t);
      c.getContext('2d')!.putImageData(img, 0, 0);
      hit = { c, ox: -l, oy: -t };
      this.frames.set(key, hit);
    }
    return hit;
  }

  private draw(): void {
    const ctx = this.ctx;
    ctx.save();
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
    if (this.kit.hud) this.drawPanels(open);
    else this.drawHud(open);
    ctx.restore();
  }

  private drawSide(side: Side, i: 0 | 1): void {
    const ctx = this.ctx;
    const air = battleAir(side.spec.type);
    const x0 = i * 128;
    ctx.drawImage(this.background(i, side), x0, 0);
    // Figures, back to front; side 0 faces right (drawn mirrored), side 1 faces left.
    const figs = side.figures.filter((f) => !f.gone).sort((p, q) => p.z - q.z);
    const pal = this.palettes[i]!;
    const flashing = side.flash > 0 && (side.flash >> 1) % 2 === 1;
    for (const f of figs) {
      const scale = side.unit.single ? side.unit.scale : depthScale(f.z);
      // Flying figures drift up and down, each at its own pace.
      const bob = air ? Math.sin((this.t + f.x * 7 + f.z) / 16) * 3 : 0;
      const [sx, sy] = this.place(i, f.x - f.dx, f.y + bob, f.z, side.unit.single);
      this.ctx.globalAlpha = Math.max(0, Math.min(1, f.fade));
      f.scripts.forEach((s, li) => {
        const layer = side.layers[li]!;
        const sp = layer.sprites[side.spec.army] ?? layer.sprites[0];
        if (sp === null || sp === undefined) return;
        const fr = this.sprite(sp, s.frame, flashing ? pal[1] : pal[0], `${i}${flashing ? 'b' : ''}`);
        ctx.save();
        ctx.translate(Math.round(sx), Math.round(sy));
        ctx.scale(i === 0 ? -scale : scale, scale);
        ctx.drawImage(fr.c, -fr.ox, -fr.oy);
        ctx.restore();
      });
      this.ctx.globalAlpha = 1;
    }
    for (const sh of this.shots) {
      if (sh.side !== i || sh.age <= 0) continue;
      const [sx, sy] = this.place(i, sh.x, sh.y, sh.z, side.unit.single);
      const fr = this.sprite(sh.sprite, sh.script.frame, this.kit.fxPalette, 'fx');
      const scale = depthScale(sh.z);
      ctx.save();
      ctx.translate(Math.round(sx), Math.round(sy));
      ctx.scale(i === 0 ? -scale : scale, scale);
      ctx.drawImage(fr.c, -fr.ox, -fr.oy);
      ctx.restore();
    }
    for (const e of this.effects) {
      if (e.side !== i || e.delay > 0) continue;
      const [sx, sy] = this.place(i, e.x, e.y, e.z, side.unit.single);
      const fr = this.sprite(e.sprite, e.script.frame, this.kit.fxPalette, 'fx');
      const scale = e.at?.scale ?? depthScale(e.z);
      ctx.save();
      ctx.translate(Math.round(sx), Math.round(sy));
      ctx.scale(i === 0 ? -scale : scale, scale);
      ctx.drawImage(fr.c, (e.at?.ox ?? 0) - fr.ox, (e.at?.oy ?? 0) - fr.oy);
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

  private grounds: (HTMLCanvasElement | null)[] = [null, null];
  private groundAt = [-1, -1];

  /**
   * Sky, the game's backdrop on the horizon and its floor in perspective (2 pixels per texel at
   * the front, as the game draws it), the sea's scrolling towards the other side.
   */
  private background(i: 0 | 1, side: Side): HTMLCanvasElement {
    const sea = groundKey(side.spec) === 'sea';
    const air = battleAir(side.spec.type);
    // The sea rolls; under flying units the land far below passes by.
    const shift = air ? this.t >> 1 : sea ? this.t >> 2 : 0;
    const cached = this.grounds[i];
    if (cached && this.groundAt[i] === shift) return cached;
    const c = cached ?? document.createElement('canvas');
    c.width = 128;
    c.height = H;
    // The landscape's backgrounds (snow, desert, wasteland), else the default tileset's.
    const set = this.kit.tilesets?.[LANDSCAPES.indexOf(this.spec.landscape ?? 'normal') - 1];
    const grounds = set?.grounds.plain ? set.grounds : this.kit.grounds;
    const g = grounds[groundKey(side.spec)] ?? grounds.plain;
    const img = new ImageData(128, H);
    const d = img.data;
    // In the air the land is only a strip far below, at the bottom of the panel.
    const horizon = air ? 160 : HORIZON;
    // The game's sky layer, scrolled with the ground (each side's way); our gradient for kits read before.
    const layer = (set ?? this.kit).skies?.[skyKey(side.spec)];
    const sky = (x: number, y: number): [number, number, number] => {
      if (layer) {
        const u = (i * 128 + x + (i === 0 ? shift : -shift)) & 255;
        return rgb(layer.palette[layer.pixels[y * 256 + u]!] ?? 0);
      }
      const k = Math.min(1, y / horizon);
      return [93 + k * 98, 156 + k * 70, 232 + k * 16];
    };
    const texel = (tex: Uint8Array, w: number, u: number, v: number) => {
      const b = tex[(v * w + u) >> 1] ?? 0;
      return u & 1 ? b >> 4 : b & 15;
    };
    // A Piperunner's rail runs along the floor in depth, under the figure's base (`Battle_DrawSideGround`).
    let rail: { from: number; width: number } | null = null;
    if (this.kit.pipe && side.spec.type === 'piperunner' && !air) {
      let [near, far, bottom] = [Infinity, -Infinity, -Infinity];
      this.bounds(side, (n, f, _t, b) => {
        [near, far, bottom] = [Math.min(near, n), Math.max(far, f), Math.max(bottom, b)];
      });
      const z = side.unit.cells[0]?.[2] ?? 0;
      const depth = FLOOR_ROWS / Math.max(1, GROUND + z * DEPTH_Y + bottom - horizon);
      const width = (far - near) * RAIL_WIDTH;
      if (width > 0) rail = { from: (side.offset + (near + far - width) / 2) * depth, width: width * depth };
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < 128; x++) {
        let col: [number, number, number] = sky(x, y);
        // Flying, the game shows only its sky (a sea of clouds below), no land.
        if (air && layer) {
          // Nothing over the sky.
        } else if (g && y >= horizon - 64 && y < horizon) {
          // The backdrop runs on across both panels, as one strip.
          const u = air ? (i === 0 ? x + shift : x - shift) : x + i * 128;
          const v = texel(g.back, 128, u & 127, y - (horizon - 64));
          if (v) col = rgb(g.backPalette[v] ?? 0);
        } else if (g && y >= horizon) {
          const dy = y - horizon + 1;
          const far = FLOOR_ROWS / dy;
          const u = Math.floor(((i === 0 ? 128 - x : x) / 2) * far + (i === 0 ? -shift : shift)) & 127;
          const v = Math.floor(FLOOR_ROWS * far * 0.5) & 127;
          col = rgb(g.floorPalette[texel(g.floor, 128, u, v)] ?? 0);
          const across = rail ? ((i === 0 ? 128 - x : x) * far - rail.from) / rail.width : -1;
          if (rail && across >= 0 && across < 1) {
            const t = texel(this.kit.pipe!.texture, 64, 63 - Math.floor(across * 64), Math.floor((FLOOR_ROWS * far * 64) / rail.width) & 63);
            if (t) col = rgb(this.kit.pipe!.palette[t] ?? 0);
          }
        }
        const o = (y * 128 + x) * 4;
        d[o] = col[0];
        d[o + 1] = col[1];
        d[o + 2] = col[2];
        d[o + 3] = 255;
      }
    }
    c.getContext('2d')!.putImageData(img, 0, 0);
    this.grounds[i] = c;
    this.groundAt[i] = shift;
    return c;
  }

  /** Screen point of a figure's foot: x away from the middle, y up (negative), z towards the viewer. */
  private place(i: 0 | 1, x: number, y: number, z: number, single: boolean): [number, number] {
    const side = this.sides[i];
    const air = battleAir(side.spec.type);
    const d = side.offset + x * (single ? 1 : side.spread);
    return [128 + (i === 0 ? -d : d), (air ? AIR_GROUND + side.lift + z * DEPTH_Y * 0.7 : GROUND + z * DEPTH_Y) + y];
  }

  /** Per side: the panel drawn for its HP figure and globe, the key it was drawn for. */
  private panels: { key: string; c: HTMLCanvasElement }[] = [];

  /**
   * The game's side panels (`Battle_BuildSideTilemaps`): the face in the corner, the HP globe
   * that empties (`Battle_PutSideHpBar`: (HP + 2) / 3 + 1 of 34 steps), the HP figure and the
   * terrain stars (one per 10 of defence, `Battle_PutSideCells`); at the top for a ground unit,
   * at the bottom for an air unit. HP drains over 20 frames plus one per 5 HP lost
   * (`Battle_ShowQuote`). The panels come in from the screen's edges a column at a time
   * (`Battle_UpdateHud`).
   */
  private drawPanels(open: number): void {
    const ctx = this.ctx;
    const n = Math.round(open * 15);
    if (n <= 0) return;
    this.sides.forEach((side, i) => {
      const { hpBefore, hpAfter } = side.spec;
      const lost = hpBefore - hpAfter;
      const frames = Math.floor(lost / 5) + 20;
      const hp = side.impact >= 0 && lost > 0 ? Math.max(hpAfter, Math.round(hpBefore - (lost * Math.min(frames, this.t - side.impact)) / frames)) : hpBefore;
      const air = battleAir(side.spec.type);
      const panel = this.panel(i as 0 | 1, hp, air, side.spec);
      const dx = (15 - n) * 8 * (i === 0 ? -1 : 1);
      const face = this.faces[i];
      if (face) {
        const pic = this.phase === 'outro' ? face.end : face.start;
        const fx = (i === 0 ? 0 : 27 * 8) + dx;
        const fy = air ? 18 * 8 : 0;
        ctx.drawImage(face.back, fx, fy);
        ctx.drawImage(pic, fx, fy);
      }
      ctx.drawImage(panel, i * 128 + dx, 0);
    });
  }

  /** One side's half of the panel layer (128x192), redrawn when its HP figure or globe changes. */
  private panel(i: 0 | 1, hp: number, air: boolean, spec: BattleSideSpec): HTMLCanvasElement {
    const hud = this.kit.hud!;
    const fill = Math.floor((hp + 2) / 3) + 1;
    const figure = hp === 0 ? 0 : Math.floor((hp - 1) / 10) + 1;
    const key = `${fill},${figure},${air}`;
    const old = this.panels[i];
    if (old?.key === key) return old.c;
    const left = i === 0;
    const map = new Uint16Array(32 * 24);
    const pal = left ? 8 : 9;
    const block = (x: number, y: number, at: number, add: number) => {
      const b = hud.blocks;
      const w = b[at]!;
      let src = at + 2;
      for (let row = b[at + 1]!; row >= 0; row--) {
        for (let col = 0; col <= w; col++, src += 2) map[x + col + (y + row) * 32] = ((b[src]! | (b[src + 1]! << 8)) + add) & 0xffff;
      }
    };
    const rect = (x: number, y: number, w: number, tile: number) => {
      for (let col = x; col < x + w; col++) map[col + y * 32] = tile++ | (pal << 12);
    };
    // Battle_PutMeterRow: each row of the globe is full, empty, or a step between.
    const meter = (y: number, tile: number, full: number, end: number, split: number) => {
      if (fill < end) tile += fill <= split ? (full - 1) * 4 : (end - fill) * 4;
      rect(left ? 5 : 23, y, 4, tile);
    };
    const row = air ? 18 : 0;
    block(left ? 5 : 23, row, i * 50, pal << 12);
    const tile = left ? 0x20 : 0xa8;
    meter(row + 1, tile, 8, 34, 26);
    meter(row + 2, tile + 32, 9, 26, 17);
    meter(row + 3, tile + 68, 9, 17, 8);
    meter(row + 4, tile + 104, 8, 8, 0);
    block(left ? 9 : 17, row + 1, 0x64 + figure * 50, pal << 12);
    const cells = air ? 17 : 6;
    rect(left ? 0 : 28, cells, 4, 25);
    for (let k = 0; k < Math.floor((spec.defense ?? 0) / 10); k++) rect(left ? k + 4 : 27 - k, cells, 1, 29);
    const palette = hud.palettes[spec.army] ?? hud.palettes[0]!;
    const c = old?.c ?? document.createElement('canvas');
    c.width = 128;
    c.height = H;
    const img = new ImageData(128, H);
    for (let ty = 0; ty < 24; ty++) {
      for (let tx = 0; tx < 16; tx++) {
        const e = map[tx + i * 16 + ty * 32]!;
        const t = e & 0x3ff;
        if (!e || t >= 304) continue;
        for (let p = 0; p < 64; p++) {
          const px = e & 0x400 ? 7 - (p & 7) : p & 7;
          const py = e & 0x800 ? 7 - (p >> 3) : p >> 3;
          const v = ((hud.tiles[t * 32 + py * 4 + (px >> 1)] ?? 0) >> ((px & 1) * 4)) & 15;
          if (!v) continue;
          const [r, g, b] = rgb(palette[v] ?? 0);
          img.data.set([r, g, b, 255], ((ty * 8 + (p >> 3)) * 128 + tx * 8 + (p & 7)) * 4);
        }
      }
    }
    c.getContext('2d')!.putImageData(img, 0, 0);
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
        ctx.drawImage(pic, fx, 144);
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
