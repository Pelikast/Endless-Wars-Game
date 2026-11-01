import { BufferAttribute, BufferGeometry, MathUtils, Points, ShaderMaterial } from 'three';
import type { Weather } from '@awm/engine';
import { FOV } from './rig.js';

/**
 * Particles in the diorama's space: rain streaks and snowflakes (or sand) falling around the
 * view, dust kicked up by moving units, sparks from impacts. Square pixels, as the games' own
 * effects are; one draw for all of them, no allocation per frame.
 */
const VERTEX = /* glsl */ `
attribute vec4 aColour;
attribute float aSize;
attribute float aStreak;
uniform float uScale;
varying vec4 vColour;
varying float vStreak;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, aSize * uScale / -mv.z);
  vColour = aColour;
  vStreak = aStreak;
}`;

const FRAGMENT = /* glsl */ `
varying vec4 vColour;
varying float vStreak;
void main() {
  if (vColour.a <= 0.0) discard;
  // A rain streak is the middle column of its square.
  if (vStreak > 0.5 && abs(gl_PointCoord.x - 0.5) > 0.035) discard;
  gl_FragColor = vColour;
  #include <colorspace_fragment>
}`;

/** Most weather particles at full quality, and how many bursts (dust, sparks) may fly at once. */
const WEATHER_MAX = 1400;
const BURST_MAX = 400;
/** Half the side of the box of weather around the view's target, and its height (tiles). */
const BOX = 13;
const BOX_HEIGHT = 7;

interface Look {
  colour: [number, number, number, number];
  size: number;
  fall: number;
  drift: number;
  streak: boolean;
}

const LOOKS: Partial<Record<Weather, Look>> = {
  rain: { colour: [0.75, 0.82, 1, 0.38], size: 0.32, fall: 9, drift: 0.8, streak: true },
  snow: { colour: [1, 1, 1, 0.9], size: 0.055, fall: 0.9, drift: 0.35, streak: false },
  sandstorm: { colour: [0.9, 0.72, 0.45, 0.6], size: 0.06, fall: 0.3, drift: 5, streak: false },
};

export class Particles {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private readonly count = WEATHER_MAX + BURST_MAX;
  private readonly pos = new Float32Array(this.count * 3);
  private readonly vel = new Float32Array(this.count * 3);
  private readonly colour = new Float32Array(this.count * 4);
  private readonly size = new Float32Array(this.count);
  private readonly streak = new Float32Array(this.count);
  /** Seconds a burst particle has left (0: free), and its full life. */
  private readonly life = new Float32Array(this.count);
  private readonly span = new Float32Array(this.count);
  /** A burst particle's pull downwards (tiles per second squared): sparks and dust fall, smoke rises. */
  private readonly pull = new Float32Array(this.count);
  private next = WEATHER_MAX;
  private shown: Weather | null = null;

  constructor(private readonly share: number) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('aColour', new BufferAttribute(this.colour, 4));
    g.setAttribute('aSize', new BufferAttribute(this.size, 1));
    g.setAttribute('aStreak', new BufferAttribute(this.streak, 1));
    const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, uniforms: { uScale: { value: 1 } } });
    this.points = new Points(g, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  /** Dust at a unit's feet. */
  dust(x: number, y: number, z: number): void {
    for (let k = 0; k < 3; k++) this.burst(x + (Math.random() - 0.5) * 0.5, y + 0.03, z + (Math.random() - 0.5) * 0.25, [0.86, 0.78, 0.62, 0.85], 0.15, 0.45, 0.35, 0.8);
  }

  /** Sparks flying from an impact (bright: the bloom catches them); `count`: how many. */
  sparks(x: number, y: number, z: number, count = 28): void {
    for (let k = 0; k < count; k++) this.burst(x, y, z, [1.8, 1.3, 0.5, 1], 0.06, 3.2, 2.6, 0.45 + Math.random() * 0.35);
  }

  /** Smoke rising slowly from an explosion, dark grey puffs. */
  smoke(x: number, y: number, z: number): void {
    for (let k = 0; k < 24; k++) {
      const grey = 0.22 + Math.random() * 0.18;
      this.burst(x + (Math.random() - 0.5) * 0.6, y, z + (Math.random() - 0.5) * 0.3, [grey, grey * 0.95, grey * 0.9, 0.85], 0.08 + Math.random() * 0.08, 0.4, 0.5, 1.2 + Math.random() * 0.8, -0.35);
    }
  }

  private burst(x: number, y: number, z: number, c: readonly number[], size: number, speed: number, up: number, life: number, pull = 6): void {
    const i = this.next;
    this.next = this.next + 1 >= this.count ? WEATHER_MAX : this.next + 1;
    const a = Math.random() * Math.PI * 2;
    const s = speed * (0.4 + Math.random() * 0.6);
    this.pos.set([x, y, z], i * 3);
    this.vel.set([Math.cos(a) * s, up * (0.5 + Math.random() * 0.5), Math.sin(a) * s], i * 3);
    this.colour.set(c, i * 4);
    this.size[i] = size;
    this.streak[i] = 0;
    this.life[i] = life;
    this.span[i] = life;
    this.pull[i] = pull;
  }

  /** Moves everything by `dt` ms around the view's target (tx, tz); `viewH`: the screen's height in device pixels. */
  step(dt: number, weather: Weather, tx: number, tz: number, viewH: number): void {
    const s = dt / 1000;
    this.points.material.uniforms['uScale']!.value = viewH / (2 * Math.tan(MathUtils.degToRad(FOV / 2)));
    const look = LOOKS[weather];
    if (weather !== this.shown) this.scatter(weather, tx, tz);
    if (look) this.fall(look, s, tx, tz);
    for (let i = WEATHER_MAX; i < this.count; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i] = Math.max(0, this.life[i]! - s);
      const o = i * 3;
      this.vel[o + 1] = this.vel[o + 1]! - this.pull[i]! * s;
      for (let k = 0; k < 3; k++) this.pos[o + k] = this.pos[o + k]! + this.vel[o + k]! * s;
      // Dust grows and fades; sparks shrink and fade.
      const left = this.life[i]! / this.span[i]!;
      this.colour[i * 4 + 3] = left > 0 ? Math.min(1, left * 1.5) : 0;
    }
    const g = this.points.geometry;
    for (const name of ['position', 'aColour', 'aSize', 'aStreak']) g.getAttribute(name).needsUpdate = true;
  }

  /** The weather's particles strewn anew in the box (none for a clear sky). */
  private scatter(weather: Weather, tx: number, tz: number): void {
    this.shown = weather;
    const look = LOOKS[weather];
    const n = look ? Math.floor(WEATHER_MAX * this.share) : 0;
    for (let i = 0; i < WEATHER_MAX; i++) {
      const on = look && i < n;
      this.colour[i * 4 + 3] = 0;
      if (!on) continue;
      this.pos.set([tx + (Math.random() * 2 - 1) * BOX, Math.random() * BOX_HEIGHT, tz + (Math.random() * 2 - 1) * BOX], i * 3);
      this.colour.set(look.colour, i * 4);
      this.size[i] = look.size;
      this.streak[i] = look.streak ? 1 : 0;
    }
  }

  /** Falls the weather's particles, wrapping them in the box that follows the view. */
  private fall(look: Look, s: number, tx: number, tz: number): void {
    const t = performance.now() / 1000;
    const n = Math.floor(WEATHER_MAX * this.share);
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      let x = this.pos[o]! + look.drift * s * (look.streak ? 1 : Math.sin(t + i));
      let y = this.pos[o + 1]! - look.fall * s;
      let z = this.pos[o + 2]!;
      if (y < -0.2) y += BOX_HEIGHT;
      x = tx + wrap(x - tx);
      z = tz + wrap(z - tz);
      this.pos[o] = x;
      this.pos[o + 1] = y;
      this.pos[o + 2] = z;
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

/** A distance from the box's middle, brought back into the box. */
const wrap = (d: number) => ((((d + BOX) % (2 * BOX)) + 2 * BOX) % (2 * BOX)) - BOX;
