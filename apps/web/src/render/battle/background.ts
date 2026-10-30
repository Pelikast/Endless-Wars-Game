import { BATTLE_GROUNDS, battleAir, battleSea, type BattleGround, type BattleKit, type BattleSky, type BattleSkyLayer } from '@awm/rom';
import { LANDSCAPES, PROPERTY_TERRAINS, type Landscape } from '@awm/engine';
import { putRgb } from './pictures.js';
import { FLOOR_ROWS, H, HORIZON } from './screen.js';
import type { BattleSideSpec } from './spec.js';

/** The background of a side: the unit's terrain (naval units always on the sea), an HQ by its owner. */
export function groundKey(spec: BattleSideSpec): string {
  const t = spec.terrain;
  if (battleSea(spec.type) || t === 'sea' || t === 'reef') return 'sea';
  if (t === 'hq') return `hq:${Math.max(0, spec.tileArmy)}`;
  if (t === 'lab') return 'base';
  if (t === 'silo' || t === 'siloUsed' || t === 'comTower') return 'city';
  return (BATTLE_GROUNDS as readonly string[]).includes(t) ? t : 'plain';
}

/** The sky behind a side (`Battle_LoadSideTerrainLayers`): by the terrain it stands on, or the air one. */
export function skyKey(spec: BattleSideSpec): BattleSky {
  if (battleAir(spec.type)) return 'air';
  const t = spec.terrain;
  if (t === 'wood' || t === 'mountain') return t;
  return PROPERTY_TERRAINS.has(t) || t === 'silo' || t === 'siloUsed' ? 'city' : 'plain';
}

/** How far the side's background has scrolled at frame `t`: the sea rolls, the land far below flying units passes by. */
export function backgroundShift(spec: BattleSideSpec, t: number): number {
  return battleAir(spec.type) ? t >> 1 : groundKey(spec) === 'sea' ? t >> 2 : 0;
}

/** A Piperunner's rail along the floor: where it starts across the floor and how wide it is, in floor texels at the front. */
export interface Rail {
  from: number;
  width: number;
}

/** 4-bit texel (u, v) of a texture `w` texels wide, two per byte. */
function texel(tex: Uint8Array, w: number, u: number, v: number): number {
  const b = tex[(v * w + u) >> 1] ?? 0;
  return u & 1 ? b >> 4 : b & 15;
}

/** What a side's background is made of (`Battle_LoadSideTerrainLayers`). */
export interface BackgroundSources {
  air: boolean;
  /** Bottom of the backdrop; the floor runs below it. */
  horizon: number;
  /** The game's sky layer (256 pixels wide, wrapping); kits read before it have our gradient instead. */
  sky: BattleSkyLayer | undefined;
  /** The ground's backdrop and floor; none for a flying unit over the game's sky. */
  land: BattleGround | undefined;
}

export function backgroundSources(kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec): BackgroundSources {
  const air = battleAir(spec.type);
  // The landscape's backgrounds (snow, desert, wasteland), else the default tileset's.
  const set = kit.tilesets?.[LANDSCAPES.indexOf(landscape ?? 'normal') - 1];
  const grounds = set?.grounds.plain ? set.grounds : kit.grounds;
  const g = grounds[groundKey(spec)] ?? grounds.plain;
  // The game's sky layer, scrolled with the ground (each side's way); our gradient for kits read before.
  const sky = (set ?? kit).skies?.[skyKey(spec)];
  // In the air the land is only a strip far below, at the bottom of the panel; flying over the
  // game's sky, there is no land at all (a sea of clouds below).
  return { air, horizon: air ? 160 : HORIZON, sky, land: air && sky ? undefined : g };
}

/** The sky's colour at (u, y) of its 256-pixel strip, or our gradient's at row y. */
export function skyColour(src: BackgroundSources, u: number, y: number): number | [number, number, number] {
  if (src.sky) return src.sky.palette[src.sky.pixels[y * 256 + (u & 255)]!] ?? 0;
  const k = Math.min(1, y / src.horizon);
  return [93 + k * 98, 156 + k * 70, 232 + k * 16];
}

/** The backdrop's colour index at texel (u, row) above the horizon (0: see-through). */
export const backdropTexel = (land: NonNullable<BackgroundSources['land']>, u: number, row: number): number => texel(land.back, 128, u & 127, row);

/** The floor's colour at screen column x of side i and row y below the horizon, scrolled by `shift`. */
export function floorColour(src: BackgroundSources, kit: BattleKit, i: 0 | 1, x: number, y: number, shift: number, rail: Rail | null): number {
  const floor = src.land!;
  const far = FLOOR_ROWS / (y - src.horizon + 1);
  const fv = Math.floor(FLOOR_ROWS * far * 0.5) & 127;
  // Columns count from the middle of the screen.
  const mx = i === 0 ? 128 - x : x;
  const u = Math.floor((mx / 2) * far + (i === 0 ? -shift : shift)) & 127;
  let col = floor.floorPalette[texel(floor.floor, 128, u, fv)] ?? 0;
  const pipe = rail && kit.pipe;
  const r = rail ? (mx * far - rail.from) / rail.width : -1;
  if (rail && pipe && r >= 0 && r < 1) {
    const t = texel(pipe.texture, 64, 63 - Math.floor(r * 64), Math.floor((FLOOR_ROWS * far * 64) / rail.width) & 63);
    if (t) col = pipe.palette[t] ?? 0;
  }
  return col;
}

/** Writes a sky colour (BGR555 or our RGB) at byte `o`. */
export function putSky(d: Uint8ClampedArray, o: number, c: number | [number, number, number]): void {
  if (typeof c === 'number') return putRgb(d, o, c);
  d[o] = c[0];
  d[o + 1] = c[1];
  d[o + 2] = c[2];
  d[o + 3] = 255;
}

/**
 * Paints side `i`'s background (128x192) on `c`: sky, the game's backdrop on the horizon and
 * its floor in perspective (2 pixels per texel at the front, as the game draws it), scrolled by
 * `shift` towards the other side.
 */
export function paintBackground(c: HTMLCanvasElement, kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec, i: 0 | 1, shift: number, rail: Rail | null): void {
  const src = backgroundSources(kit, landscape, spec);
  const { air, horizon, land } = src;
  c.width = 128;
  c.height = H;
  const img = new ImageData(128, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    // The backdrop runs on across both panels, as one strip; the floor below it.
    const back = land && y >= horizon - 64 && y < horizon ? land : undefined;
    for (let x = 0; x < 128; x++) {
      const o = (y * 128 + x) * 4;
      if (land && y >= horizon) {
        putRgb(d, o, floorColour(src, kit, i, x, y, shift, rail));
        continue;
      }
      if (back) {
        const u = air ? (i === 0 ? x + shift : x - shift) : x + i * 128;
        const v = backdropTexel(back, u, y - (horizon - 64));
        if (v) {
          putRgb(d, o, back.backPalette[v] ?? 0);
          continue;
        }
      }
      putSky(d, o, skyColour(src, i * 128 + x + (i === 0 ? shift : -shift), y));
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
}
