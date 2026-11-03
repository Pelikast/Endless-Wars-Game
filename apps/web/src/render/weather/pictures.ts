import type { Weather } from '@awm/engine';
import type { SpriteObject, WeatherKit } from '@awm/rom';
import { pixelCanvas } from '../../brand/pixels.js';
import { cellBounds, cellCanvas } from '../sprite-cells.js';
import { DRAWN_COLOURS, DRAWN_PICTURES, DRAWN_SPEEDS } from './drawn.js';
import type { SpeedRow } from './field.js';

/**
 * The pictures of the falling weather, shared by the board and the battle screen: Dual Strike's
 * particle objects (`WeatherFx_*`) when the kit has them, else our own rows.
 */

/** The game draws half of the particles each frame, alternating: on a screen that keeps its picture, half their colour. */
export const PARTICLE_ALPHA = 0.5;

/** One weather's particle pictures, by the speed table's frame. */
export interface ParticlePictures {
  canvases: HTMLCanvasElement[];
  /** Where each picture's own origin sits in it (an OBJ's top-left corner is the particle's position). */
  origins: [number, number][];
}

/** The speed table the particles move by: the kit's, else ours. */
export const particleSpeeds = (kit: WeatherKit | undefined): readonly SpeedRow[] => kit?.speeds ?? DRAWN_SPEEDS;

/** The pictures of `weather`'s particles: the kit's objects or our rows. */
export function particlePictures(kit: WeatherKit | undefined, weather: Exclude<Weather, 'clear'>): ParticlePictures {
  if (!kit) return { canvases: DRAWN_PICTURES[weather].map((rows) => pixelCanvas([...rows], DRAWN_COLOURS)), origins: DRAWN_PICTURES[weather].map(() => [0, 0]) };
  const part = kit.particles[weather];
  return {
    canvases: part.frames.map((o: SpriteObject) => cellCanvas([o], part.tiles, kit.palette, cellBounds([[o]]))),
    origins: part.frames.map((o) => [-o.x, -o.y]),
  };
}
