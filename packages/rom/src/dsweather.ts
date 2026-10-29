import type { Weather } from '@awm/engine';
import { objectFromOam, readSpriteFile, tileBytesUsed, type SpriteObject } from './dsanim.js';
import { u16s } from './bytes.js';
import { lz77File, type NdsRom } from './nds.js';

/**
 * Dual Strike's weather over the map (sturmds `WeatherFx_*`): 32 drops, flakes or grains of
 * sand drifting over a 256-pixel field that repeats over the map, and in clear weather four
 * birds flying across. Kept on the device with the battle kit.
 */
export interface WeatherKit {
  /** OBJ palette 1 of the map screen (`ObjGfx_LoadLanguageTiles`), which every weather sprite uses. */
  palette: Uint16Array;
  /** By weather: the particles' tiles and the object each `frame` of the speed table draws. */
  particles: Record<Exclude<Weather, 'clear'>, { tiles: Uint8Array; frames: SpriteObject[] }>;
  /**
   * `gWeatherParticleSpeeds`: particle i takes row i % 16: x and y speed in 1/256 pixel per
   * frame (rain: x3 and x8, sand: x20 sideways) and its frame.
   */
  speeds: [number, number, number][];
  /** The birds (`WeatherFx_UpdateClouds`): tiles, cell sets and the (frames, cell set) steps of their flight, looped. */
  birds: { tiles: Uint8Array; cells: SpriteObject[][]; animation: [number, number][] };
  /** `gWeatherCloudSpeeds`: each bird's x and y speed in 1/256 pixel per frame. */
  birdSpeeds: [number, number][];
}

export const WEATHER_PARTICLES = 32;
export const WEATHER_BIRDS = 4;
/** The particle field repeats every 256 pixels (16-bit positions in 1/256 pixel). */
export const WEATHER_FIELD = 256;

/** US ROM addresses: OBJ palette 1's colours, the speed tables, the OAM lists of each weather, the birds' animation file. */
const PALETTE = 0x02139248;
const PARTICLE_SPEEDS = 0x02139370;
const BIRD_SPEEDS = 0x021393d0;
const SPRITES: Record<Exclude<Weather, 'clear'>, { tiles: string; oam: number; frames: number }> = {
  snow: { tiles: '0b0', oam: 0x02166d00, frames: 3 },
  rain: { tiles: '0b1', oam: 0x02166ce8, frames: 3 },
  sandstorm: { tiles: '0b2', oam: 0x02166ce0, frames: 1 },
};
const BIRDS = { tiles: '0b3', anim: 0x0213f0e4 };
const SPEED_ROWS = 16;

export function readDsWeather(nds: NdsRom): WeatherKit | undefined {
  const a = nds.arm9();
  const at = (addr: number) => addr - a.base;
  const particles: Partial<WeatherKit['particles']> = {};
  for (const [weather, def] of Object.entries(SPRITES) as [Exclude<Weather, 'clear'>, (typeof SPRITES)[Exclude<Weather, 'clear'>]][]) {
    const raw = nds.file(`bmap/${def.tiles}`);
    const tiles = raw && lz77File(raw);
    if (!tiles) return undefined;
    const frames: SpriteObject[] = [];
    // `Oam_PutObjList`: an object count then attributes 0-2 of each; the weather's lists hold one object each.
    for (let f = 0; f < def.frames; f++) {
      const o = at(def.oam) + f * 8;
      if (a.u16(o) !== 1) return undefined;
      const object = objectFromOam(a.u16(o + 2), a.u16(o + 4), a.u16(o + 6));
      if (!object) return undefined;
      frames.push(object);
    }
    if (tileBytesUsed([frames]) > tiles.length) return undefined;
    particles[weather] = { tiles, frames };
  }
  const speeds: [number, number, number][] = [];
  for (let r = 0; r < SPEED_ROWS; r++) {
    const o = at(PARTICLE_SPEEDS) + r * 6;
    speeds.push([a.u16(o), a.u16(o + 2), a.u16(o + 4)]);
  }
  if (speeds.some(([, , frame]) => frame >= SPRITES.snow.frames)) return undefined;
  const birdSpeeds: [number, number][] = [];
  for (let i = 0; i < WEATHER_BIRDS; i++) {
    const o = at(BIRD_SPEEDS) + i * 12;
    birdSpeeds.push([a.u32(o) | 0, a.u32(o + 4) | 0]);
  }
  const birdRaw = nds.file(`bmap/${BIRDS.tiles}`);
  const birdTiles = birdRaw && lz77File(birdRaw);
  const file = readSpriteFile(a, BIRDS.anim);
  if (!birdTiles || !file || tileBytesUsed(file.sets) > birdTiles.length) return undefined;
  // `SpriteFile_Queue` shows the frame counter's step of animation 0, which loops.
  const animation: [number, number][] = [];
  for (const [frames, value] of file.animations[0] ?? []) if (frames) animation.push([frames, value]);
  if (!animation.length) return undefined;
  const { snow, rain, sandstorm } = particles;
  if (!snow || !rain || !sandstorm) return undefined;
  return {
    palette: u16s(a.bytes, at(PALETTE), 16),
    particles: { snow, rain, sandstorm },
    speeds,
    birds: { tiles: birdTiles, cells: file.sets, animation },
    birdSpeeds,
  };
}
