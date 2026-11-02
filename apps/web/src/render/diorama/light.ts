import { Color, DirectionalLight, Group, HemisphereLight, PointLight } from 'three';
import type { Weather } from '@awm/engine';

/**
 * The diorama's light: a low sun from the top left (the games' light) casting real shadows, the
 * sky's light all around, both tinted by the weather (rain darker and colder, snow pale and
 * bright, a sandstorm warm), and a small light that flares where shots and explosions go off.
 */
interface Mood {
  sun: number;
  sunPower: number;
  sky: number;
  ground: number;
  skyPower: number;
  /** The empty space around the diorama. */
  background: number;
}

const MOODS: Record<Weather, Mood> = {
  // A flat tile in the sun gets about 1 (its pictures' own colours), in the shade the sky's part alone.
  clear: { sun: 0xfff0d8, sunPower: 0.62, sky: 0xe8eeff, ground: 0x8c7a5c, skyPower: 0.5, background: 0x1c1a1e },
  rain: { sun: 0xb0c0e0, sunPower: 0.16, sky: 0x8c9cc0, ground: 0x404858, skyPower: 0.52, background: 0x101418 },
  snow: { sun: 0xf4f8ff, sunPower: 0.5, sky: 0xf4f8ff, ground: 0xb8c0d0, skyPower: 0.62, background: 0x1c2028 },
  sandstorm: { sun: 0xffd8a0, sunPower: 0.5, sky: 0xf8d8a8, ground: 0x907050, skyPower: 0.52, background: 0x241a12 },
};

/** Where the sun shines from: left, high and behind the board, so shadows fall towards the bottom right. */
const SUN_DIRECTION = [-0.55, 1, -0.45] as const;
/**
 * Where it shines from in the top view: higher, so the cards' shadows stay short, about as long as
 * the shadows the games paint (seen from above, a card standing up casts the shadow of its whole
 * height across the tiles behind it).
 */
const TOP_SUN_DIRECTION = [-0.22, 1, -0.18] as const;

export class Lights {
  readonly group = new Group();
  readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly sky = new HemisphereLight(0xffffff, 0x000000, 1);
  /** Flares on shots and explosions (always there, dark when idle: lights coming and going recompile the shaders). */
  private readonly flare = new PointLight(0xffc070, 0, 3, 1.8);
  readonly background = new Color();
  private glow = 0;
  /** The board's middle and the sun's reach, and how much of the top view's sun it has. */
  private readonly middle = { x: 0, z: 0, reach: 1 };
  private top = -1;

  constructor(shadowMap: number) {
    this.sun.castShadow = shadowMap > 0;
    this.sun.shadow.mapSize.set(shadowMap, shadowMap);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 2;
    this.group.add(this.sun, this.sun.target, this.sky, this.flare);
  }

  /** Lights a `width` x `height` board in `weather`: the sun's shadows cover all of it. */
  set(weather: Weather, width: number, height: number): void {
    const m = MOODS[weather];
    this.sun.color.setHex(m.sun);
    // three.js lights are physical: a diffuse surface returns 1/π of what falls on it.
    this.sun.intensity = m.sunPower * Math.PI;
    this.sky.color.setHex(m.sky);
    this.sky.groundColor.setHex(m.ground);
    this.sky.intensity = m.skyPower * Math.PI;
    this.background.setHex(m.background);
    const reach = Math.hypot(width, height) / 2 + 3;
    this.middle.x = width / 2;
    this.middle.z = height / 2;
    this.middle.reach = reach;
    this.sun.target.position.set(width / 2, 0, height / 2);
    this.top = -1;
    this.aim(0);
    const cam = this.sun.shadow.camera;
    cam.left = -reach;
    cam.right = reach;
    cam.top = reach;
    cam.bottom = -reach;
    cam.near = 0.5;
    cam.far = reach * 4;
    cam.updateProjectionMatrix();
  }

  /** Puts the sun between its own place and the top view's (`top`: 0 to 1, `rig.topness`). */
  aim(top: number): void {
    if (top === this.top) return;
    this.top = top;
    const d = SUN_DIRECTION.map((v, k) => v + (TOP_SUN_DIRECTION[k]! - v) * top);
    const len = Math.hypot(d[0]!, d[1]!, d[2]!);
    const { x, z, reach } = this.middle;
    this.sun.position.set(x + (d[0]! / len) * reach * 2, (d[1]! / len) * reach * 2, z + (d[2]! / len) * reach * 2);
  }

  /** A shot or an explosion at (x, y, z) flares now; the flare dies down over a few frames. */
  flash(x: number, y: number, z: number): void {
    this.flare.position.set(x, y + 0.4, z);
    this.glow = 1;
  }

  /** Keeps a flare up while effects play (`effects`: how many), then lets it fade. */
  step(dt: number, effects: number, at: { x: number; y: number; z: number }): void {
    if (effects > 0) {
      this.flare.position.set(at.x, at.y + 0.4, at.z);
      this.glow = Math.max(this.glow, 0.55 + 0.15 * Math.sin(performance.now() / 40));
    } else this.glow = Math.max(0, this.glow - dt / 250);
    this.flare.intensity = this.glow * 2.2 * Math.PI;
  }
}
