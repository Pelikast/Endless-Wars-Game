import { WEATHER_BIRDS, WEATHER_FIELD, WEATHER_PARTICLES } from '@awm/rom';
import type { Weather } from '@awm/engine';

/**
 * Dual Strike's weather over the map (sturmds `WeatherFx_Init*`, `WeatherFx_Update*`): 32
 * particles drifting over a 256-pixel field that repeats over the whole map, positions and
 * speeds in 1/256 pixel; in clear skies four birds flying over the map. Pure arithmetic; the
 * layer draws it.
 */
export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Which picture the particle shows (the speed table's third column). */
  frame: number;
}

export interface Bird {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Counts up each frame; the flight's step shows (`WeatherFx_UpdateClouds`). */
  frame: number;
}

/** The speed table's columns: (x, y, frame) per row, particle i taking row i % rows. */
export type SpeedRow = readonly [number, number, number];

/** How each weather scales the table (`WeatherFx_InitRain`: x3 and x8; `WeatherFx_InitSand`: x20 sideways). */
const SPEED_SCALE: Record<Exclude<Weather, 'clear'>, [number, number]> = { rain: [3, 8], snow: [1, 1], sandstorm: [20, 1] };
const SUB = 256;
const WRAP = WEATHER_FIELD * SUB;

/** The particles of a weather, each at a random place of the field (`random` in [0, 1)). */
export function seedParticles(weather: Exclude<Weather, 'clear'>, speeds: readonly SpeedRow[], random: () => number): Particle[] {
  const [sx, sy] = SPEED_SCALE[weather];
  const out: Particle[] = [];
  for (let i = 0; i < WEATHER_PARTICLES; i++) {
    const row = speeds[i % speeds.length] ?? [0, 0, 0];
    out.push({ x: Math.floor(random() * 255) * SUB, y: Math.floor(random() * 255) * SUB, vx: row[0] * sx, vy: row[1] * sy, frame: row[2] });
  }
  return out;
}

/** One frame: every particle moves and wraps around the field. */
export function stepParticles(particles: Particle[]): void {
  for (const p of particles) {
    p.x = (p.x + p.vx) % WRAP;
    p.y = (p.y + p.vy) % WRAP;
  }
}

/** Pixels the birds' positions wrap at: 512, or 1024 on a map 32 tiles or more across (`WeatherFx_InitClouds`). */
export const birdWrap = (tiles: number): number => (tiles >= 32 ? 1024 : 512);

/** The birds, each at a random place with its own speed and a random start of its flight. */
export function seedBirds(speeds: readonly (readonly [number, number])[], mapW: number, mapH: number, random: () => number): Bird[] {
  const out: Bird[] = [];
  for (let i = 0; i < WEATHER_BIRDS; i++) {
    const [vx, vy] = speeds[i] ?? [0, 0];
    out.push({ x: Math.floor(random() * birdWrap(mapW)) * SUB, y: Math.floor(random() * birdWrap(mapH)) * SUB, vx, vy, frame: Math.floor(random() * 255) });
  }
  return out;
}

/** One frame: every bird flies on, wrapping at the map's limits, and its flight counts a frame. */
export function stepBirds(birds: Bird[], mapW: number, mapH: number): void {
  const wx = birdWrap(mapW) * SUB;
  const wy = birdWrap(mapH) * SUB;
  for (const b of birds) {
    b.x = (((b.x + b.vx) % wx) + wx) % wx;
    b.y = (((b.y + b.vy) % wy) + wy) % wy;
    b.frame++;
  }
}

/** Game pixels of a position in 1/256 pixel. */
export const pixels = (v: number): number => Math.floor(v / SUB);

/**
 * The copies of the field that cover the map pixels from `from` to `to` (exclusive), as the
 * game draws the particles again every 256 pixels of the map: field indices.
 */
export function fieldCopies(from: number, to: number): number[] {
  const out: number[] = [];
  for (let k = Math.floor(from / WEATHER_FIELD); k * WEATHER_FIELD < to; k++) out.push(k);
  return out;
}
