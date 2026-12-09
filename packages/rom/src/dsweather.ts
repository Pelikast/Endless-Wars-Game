import type { Weather } from '@awm/engine';
import { codePath, followCode, type CodePath } from './armsig.js';
import { objectFromOam, readSpriteFile, tileBytesUsed, type SpriteObject } from './dsanim.js';
import { u16s } from './bytes.js';
import { codeFile } from './dsnames.js';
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

/**
 * Where the code names them (`docs/research/regions.md` § 8.5), from functions both builds share:
 * each weather's init (US 0x020D249C snow, 0x020D2378 rain, 0x020D2260 sand) loads its tiles' name
 * and the particles' speed table; the particles' draw (US 0x020D1C98) calls one function per
 * weather, which loads its OAM list; the clouds' init (US 0x020D2794) names the birds' tiles and
 * loads their speeds; the map's update (US 0x020BB05C) calls the birds' draw, which loads their
 * animation file. The OBJ colours are 0x40 bytes into the block `ObjGfx_LoadLanguageTiles` loads.
 */
const PALETTES = codePath(0xfea89f83, { literal: 4 });
const PALETTE_OFFSET = 0x40;
const PARTICLE_SPEEDS = codePath(0x33bf263c, { literal: 3 });
const BIRD_SPEEDS = codePath(0xb9a9ed1b, { literal: 6 });
const DRAW_PARTICLES = 0xa99e769a;
const SPRITES: Record<Exclude<Weather, 'clear'>, { tiles: CodePath; oam: CodePath; frames: number }> = {
  snow: { tiles: codePath(0x913b8354, { literal: 1 }), oam: codePath(DRAW_PARTICLES, { call: 0 }, { literal: 3 }), frames: 3 },
  rain: { tiles: codePath(0x8e97fdb0, { literal: 1 }), oam: codePath(DRAW_PARTICLES, { call: 1 }, { literal: 3 }), frames: 3 },
  sandstorm: { tiles: codePath(0x33bf263c, { literal: 1 }), oam: codePath(DRAW_PARTICLES, { call: 2 }, { literal: 3 }), frames: 1 },
};
const BIRDS = { tiles: codePath(0xb9a9ed1b, { literal: 2 }), anim: codePath(0xd0d42c48, { call: 1 }, { literal: 8 }) };
const SPEED_ROWS = 16;

export function readDsWeather(nds: NdsRom): WeatherKit | undefined {
  const a = nds.arm9();
  // File offsets of what the code points at (-1 when a path leads nowhere or out of the module).
  const at = (path: CodePath) => {
    const addr = followCode(a, path);
    return addr !== null && a.isPtr(addr) ? a.off(addr) : -1;
  };
  const palette = at(PALETTES);
  const speedRows = at(PARTICLE_SPEEDS);
  const birdRows = at(BIRD_SPEEDS);
  if (Math.min(palette, speedRows, birdRows) < 0) return undefined;
  const particles: Partial<WeatherKit['particles']> = {};
  for (const [weather, def] of Object.entries(SPRITES) as [Exclude<Weather, 'clear'>, (typeof SPRITES)[Exclude<Weather, 'clear'>]][]) {
    const raw = codeFile(nds, def.tiles);
    const tiles = raw && lz77File(raw);
    if (!tiles) return undefined;
    const frames: SpriteObject[] = [];
    // `Oam_PutObjList`: an object count then attributes 0-2 of each; the weather's lists hold one object each.
    const oam = at(def.oam);
    for (let f = 0; f < def.frames; f++) {
      const o = oam + f * 8;
      if (oam < 0 || a.u16(o) !== 1) return undefined;
      const object = objectFromOam(a.u16(o + 2), a.u16(o + 4), a.u16(o + 6));
      if (!object) return undefined;
      frames.push(object);
    }
    if (tileBytesUsed([frames]) > tiles.length) return undefined;
    particles[weather] = { tiles, frames };
  }
  const speeds: [number, number, number][] = [];
  for (let r = 0; r < SPEED_ROWS; r++) {
    const o = speedRows + r * 6;
    speeds.push([a.u16(o), a.u16(o + 2), a.u16(o + 4)]);
  }
  if (speeds.some(([, , frame]) => frame >= SPRITES.snow.frames)) return undefined;
  const birdSpeeds: [number, number][] = [];
  for (let i = 0; i < WEATHER_BIRDS; i++) {
    const o = birdRows + i * 12;
    birdSpeeds.push([a.u32(o) | 0, a.u32(o + 4) | 0]);
  }
  const birdRaw = codeFile(nds, BIRDS.tiles);
  const birdTiles = birdRaw && lz77File(birdRaw);
  const birdAnim = followCode(a, BIRDS.anim);
  const file = birdAnim === null ? null : readSpriteFile(a, birdAnim);
  if (!birdTiles || !file || tileBytesUsed(file.sets) > birdTiles.length) return undefined;
  // `SpriteFile_Queue` shows the frame counter's step of animation 0, which loops.
  const animation: [number, number][] = [];
  for (const [frames, value] of file.animations[0] ?? []) if (frames) animation.push([frames, value]);
  if (!animation.length) return undefined;
  const { snow, rain, sandstorm } = particles;
  if (!snow || !rain || !sandstorm) return undefined;
  return {
    palette: u16s(a.bytes, palette + PALETTE_OFFSET, 16),
    particles: { snow, rain, sandstorm },
    speeds,
    birds: { tiles: birdTiles, cells: file.sets, animation },
    birdSpeeds,
  };
}
