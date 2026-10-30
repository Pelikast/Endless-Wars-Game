import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { Landscape, Weather } from '@awm/engine';
import type { SpriteObject, WeatherKit } from '@awm/rom';
import { pixelCanvas } from '../brand/pixels.js';
import type { Camera } from './camera.js';
import { hdFactor } from './hd/textures.js';
import { cellBounds, cellCanvas, texture } from './sprite-cells.js';
import { stepAt, type TileAnimation } from './tile-effects.js';
import { DRAWN_COLOURS, DRAWN_PICTURES, DRAWN_SPEEDS } from './weather/drawn.js';
import { fieldCopies, pixels, seedBirds, seedParticles, stepBirds, stepParticles, type Bird, type Particle } from './weather/field.js';

const FRAME_MS = 1000 / 60;
/** Frames caught up at most in one update (a tab left in the background does not storm ahead). */
const MAX_STEP = 4;
/** Game pixels in a map tile. */
const TILE = 16;
/** The game draws half of the particles each frame, alternating: on a screen that keeps its picture, half their colour. */
const PARTICLE_ALPHA = 0.5;

/** The pictures of one weather's particles, by the speed table's frame. */
interface Pictures {
  textures: Texture[];
  /** Where each picture's own origin sits in it (an OBJ's top-left corner is the particle's position). */
  origins: [number, number][];
}

/**
 * The weather over the board (Dual Strike's `WeatherFx_*`, or our own drawing): rain, snow and
 * sand drifting over the map, birds crossing clear skies when the kit has them. Drawn in map
 * pixels under the board's root, so the camera moves it with the terrain.
 */
export class WeatherLayer {
  readonly layer = new Container();
  /** Clips the particles to the map (a drop over its edge is not drawn past it). */
  private readonly mask = new Graphics();
  private masked = { w: 0, h: 0, size: 0 };
  private weather: Weather = 'clear';
  private particles: Particle[] = [];
  private birds: Bird[] = [];
  private sprites: Sprite[] = [];
  private birdSprites: Sprite[] = [];
  /** By graphics mode (classic, HD) and weather. */
  private pictures = new Map<string, Pictures>();
  private flight: { factor: number; anim: TileAnimation } | null = null;
  private flightLength = 0;
  private pending = 0;
  private seeded = { w: 0, h: 0 };

  constructor(
    private readonly kit: WeatherKit | undefined,
    private readonly random: () => number = Math.random,
  ) {}

  /** Advances the weather by the time elapsed and draws what the camera shows; `landscape`: the birds fly over the normal one only. */
  update(dtMs: number, weather: Weather, camera: Camera, mapW: number, mapH: number, size: number, landscape: Landscape | undefined): void {
    if (weather !== this.weather || this.seeded.w !== mapW || this.seeded.h !== mapH) this.start(weather, mapW, mapH);
    if (this.masked.w !== mapW || this.masked.h !== mapH || this.masked.size !== size) {
      this.masked = { w: mapW, h: mapH, size };
      this.mask.clear().rect(0, 0, mapW * size, mapH * size).fill(0xffffff);
      this.layer.addChild(this.mask);
      this.layer.mask = this.mask;
    }
    this.pending += dtMs / FRAME_MS;
    let frames = Math.min(MAX_STEP, Math.floor(this.pending));
    this.pending -= Math.floor(this.pending);
    for (; frames > 0; frames--) {
      stepParticles(this.particles);
      stepBirds(this.birds, mapW, mapH);
    }
    const scale = size / TILE;
    // Map pixels the camera shows (on screen a tile is `camera.tile` wide, the board being scaled to it).
    const shown = camera.tile / TILE;
    const left = Math.max(0, Math.floor(-camera.x / shown));
    const top = Math.max(0, Math.floor((camera.insetTop - camera.y) / shown));
    const right = Math.min(mapW * TILE, Math.ceil((camera.viewW - camera.x) / shown));
    const bottom = Math.min(mapH * TILE, Math.ceil((camera.viewH - camera.insetBottom - camera.y) / shown));
    this.drawParticles(left, top, right, bottom, scale);
    this.drawBirds(weather === 'clear' && (landscape ?? 'normal') === 'normal', mapW, mapH, scale);
  }

  private start(weather: Weather, mapW: number, mapH: number): void {
    this.weather = weather;
    this.seeded = { w: mapW, h: mapH };
    this.particles = weather === 'clear' ? [] : seedParticles(weather, this.kit?.speeds ?? DRAWN_SPEEDS, this.random);
    this.birds = this.kit ? seedBirds(this.kit.birdSpeeds, mapW, mapH, this.random) : [];
  }

  /** The pictures of a weather's particles, made once: the kit's objects or our rows. */
  private picturesOf(weather: Exclude<Weather, 'clear'>): Pictures {
    const key = `${hdFactor()}:${weather}`;
    const hit = this.pictures.get(key);
    if (hit) return hit;
    let made: Pictures;
    if (this.kit) {
      const part = this.kit.particles[weather];
      const palette = this.kit.palette;
      made = {
        textures: part.frames.map((o: SpriteObject) => texture(cellCanvas([o], part.tiles, palette, cellBounds([[o]])))),
        origins: part.frames.map((o) => [-o.x, -o.y]),
      };
    } else {
      made = { textures: DRAWN_PICTURES[weather].map((rows) => texture(pixelCanvas([...rows], DRAWN_COLOURS))), origins: DRAWN_PICTURES[weather].map(() => [0, 0]) };
    }
    this.pictures.set(key, made);
    return made;
  }

  private drawParticles(left: number, top: number, right: number, bottom: number, scale: number): void {
    const weather = this.weather;
    if (weather === 'clear' || !this.particles.length) {
      for (const sp of this.sprites) sp.visible = false;
      return;
    }
    const pics = this.picturesOf(weather);
    const columns = fieldCopies(left, right);
    const rows = fieldCopies(top, bottom);
    let n = 0;
    for (const ky of rows) {
      for (const kx of columns) {
        for (const p of this.particles) {
          const tex = pics.textures[p.frame] ?? pics.textures[0];
          const [ox, oy] = pics.origins[p.frame] ?? [0, 0];
          if (!tex) continue;
          const x = kx * 256 + pixels(p.x) - ox;
          const y = ky * 256 + pixels(p.y) - oy;
          if (x + tex.width < left || x > right || y + tex.height < top || y > bottom) continue;
          const sp = this.sprite(n++);
          sp.texture = tex;
          sp.alpha = PARTICLE_ALPHA;
          sp.width = tex.width * scale;
          sp.height = tex.height * scale;
          sp.position.set(Math.round(x * scale), Math.round(y * scale));
        }
      }
    }
    for (let i = n; i < this.sprites.length; i++) this.sprites[i]!.visible = false;
  }

  private sprite(i: number): Sprite {
    let sp = this.sprites[i];
    if (!sp) {
      sp = this.layer.addChild(new Sprite());
      this.sprites.push(sp);
    }
    sp.visible = true;
    return sp;
  }

  /** The birds' flight as a looping animation, made once from the kit. */
  private flightOf(kit: WeatherKit): TileAnimation {
    if (this.flight?.factor === hdFactor()) return this.flight.anim;
    const used = [...new Set(kit.birds.animation.map(([, c]) => c))];
    const sets = used.map((c) => kit.birds.cells[c] ?? []);
    const box = cellBounds(sets);
    const anim: TileAnimation = {
      textures: sets.map((objects) => texture(cellCanvas(objects, kit.birds.tiles, kit.palette, box))),
      steps: kit.birds.animation.map(([n, c]) => [n, used.indexOf(c)]),
      origin: [-box.x, -box.y],
    };
    this.flight = { factor: hdFactor(), anim };
    this.flightLength = kit.birds.animation.reduce((n, [f]) => n + f, 0);
    return anim;
  }

  private drawBirds(shown: boolean, mapW: number, mapH: number, scale: number): void {
    const kit = this.kit;
    if (!shown || !kit || !this.birds.length) {
      for (const sp of this.birdSprites) sp.visible = false;
      return;
    }
    const flight = this.flightOf(kit);
    this.birds.forEach((b, i) => {
      let sp = this.birdSprites[i];
      if (!sp) {
        sp = this.layer.addChild(new Sprite());
        this.birdSprites.push(sp);
      }
      const x = pixels(b.x);
      const y = pixels(b.y);
      // Only over the map itself (the game draws those on its screen).
      if (x < 0 || y < 0 || x >= mapW * TILE || y >= mapH * TILE) {
        sp.visible = false;
        return;
      }
      const tex = flight.textures[stepAt(flight.steps, b.frame % this.flightLength)] ?? Texture.EMPTY;
      sp.visible = true;
      sp.texture = tex;
      sp.width = tex.width * scale;
      sp.height = tex.height * scale;
      sp.position.set(Math.round((x - flight.origin[0]) * scale), Math.round((y - flight.origin[1]) * scale));
    });
  }
}
