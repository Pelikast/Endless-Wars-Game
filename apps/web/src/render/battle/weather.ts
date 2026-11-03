import type { Weather } from '@awm/engine';
import { WEATHER_FIELD, type WeatherKit } from '@awm/rom';
import { fieldCopies, pixels, seedParticles, stepParticles, type Particle } from '../weather/field.js';
import { PARTICLE_ALPHA, particlePictures, particleSpeeds, type ParticlePictures } from '../weather/pictures.js';
import { H, W } from './screen.js';

/**
 * The weather falling over the battle screen, as over the map: snow, rain or sand drifting across
 * the fight (the GBA games' battles show their weather; the HD-2D battle has its own particles).
 * The board's field (`weather/field.ts`), on the 256x192 screen, stepped once per frame of the battle.
 */
export class BattleWeather {
  private readonly particles: Particle[];
  private readonly pictures: ParticlePictures;
  /** Frames the particles have moved. */
  private frame = 0;

  constructor(kit: WeatherKit | undefined, weather: Exclude<Weather, 'clear'>, random: () => number = Math.random) {
    this.particles = seedParticles(weather, particleSpeeds(kit), random);
    this.pictures = particlePictures(kit, weather);
  }

  /** Paints the particles as they are at battle frame `t` over the whole screen (the caller's clip keeps them to a side). */
  paint(ctx: CanvasRenderingContext2D, t: number): void {
    for (; this.frame < t; this.frame++) stepParticles(this.particles);
    const { canvases, origins } = this.pictures;
    ctx.globalAlpha = PARTICLE_ALPHA;
    for (const ky of fieldCopies(0, H)) {
      for (const kx of fieldCopies(0, W)) {
        for (const p of this.particles) {
          const c = canvases[p.frame] ?? canvases[0];
          if (!c) continue;
          const [ox, oy] = origins[p.frame] ?? [0, 0];
          ctx.drawImage(c, kx * WEATHER_FIELD + pixels(p.x) - ox, ky * WEATHER_FIELD + pixels(p.y) - oy);
        }
      }
    }
    ctx.globalAlpha = 1;
  }
}
