import { LANDSCAPES, WEATHERS, type Landscape, type Weather } from '@awm/engine';
import { clearLook, rgb555, type ArtKit, type MapLook } from '@awm/rom';
import type { DrawnShadows } from './drawn-shadow.js';

/**
 * The look a map is drawn in, whatever graphics the player chose: snowy while it snows and on
 * snow landscapes, wet in the rain, and Dual Strike's desert and wasteland grounds. A kit without
 * a weather's palette (Dual Strike has no rain one) gets it from its clear colours by the
 * tints below; the built-in theme tints its own colours the same way.
 */

/**
 * Least-squares fits of AW1's and AW2's own BG palettes, clear → rain and clear → snow: each
 * channel out of [r, g, b, full] (full: the channels' maximum, 31 or 255). Mean error 1.5 of 31
 * for the rain, 2.6 for the snow.
 */
const TINTS: Record<'rain' | 'snow', readonly (readonly [number, number, number, number])[]> = {
  rain: [
    [0.686, 0.169, 0.032, -0.034],
    [0.072, 0.78, 0.084, -0.032],
    [0.115, 0.299, 0.602, 0.002],
  ],
  snow: [
    [0.674, 0.263, 0.008, 0.116],
    [-0.115, 1.089, 0.129, 0.013],
    [-0.093, 0.683, 0.202, 0.285],
  ],
};

/** Channels (each 0..`full`) of a colour in the weather's tint. */
function tint(rgb: readonly [number, number, number], weather: 'rain' | 'snow', full: number): [number, number, number] {
  const [r, g, b] = rgb;
  const out = TINTS[weather].map(([wr, wg, wb, wf]) => Math.max(0, Math.min(full, Math.round(wr * r + wg * g + wb * b + wf * full))));
  return [out[0]!, out[1]!, out[2]!];
}

/** How much whiter the built-in colours get in the snow: they are darker than the games' own ground. */
const DRAWN_SNOW_WHITE = 0.4;

/** A 0xRRGGBB colour of the built-in drawings in the weather's tint (unchanged for a clear sky or a sandstorm). */
export function tintColour(colour: number, weather: Weather): number {
  if (weather !== 'rain' && weather !== 'snow') return colour;
  const white = weather === 'snow' ? DRAWN_SNOW_WHITE : 0;
  const up = (c: number) => Math.round(c + (255 - c) * white);
  const [r, g, b] = tint([(colour >> 16) & 255, (colour >> 8) & 255, colour & 255], weather, 255);
  return (up(r) << 16) | (up(g) << 8) | up(b);
}

/** A BGR555 palette in the weather's tint. */
export function tintPalette(palette: ArrayLike<number>, weather: 'rain' | 'snow'): Uint16Array {
  return Uint16Array.from({ length: palette.length }, (_, i) => {
    const c = palette[i] ?? 0;
    const [r, g, b] = tint([c & 31, (c >> 5) & 31, (c >> 10) & 31], weather, 31);
    return r | (g << 5) | (b << 10);
  });
}

/** The weather the built-in theme tints its colours with: the snow landscape is snowy in every weather. */
export const drawnWeather = (weather: Weather, landscape: Landscape | undefined): Weather => (landscape === 'snow' ? 'snow' : weather);

/** A kit's look for a map: `key` names it for caches; `weather`: the one it shows (snow: AW1's snowy buildings too). */
export interface ThemeLook extends MapLook {
  key: string;
  weather: Weather;
}

/** Derived palettes, per kit and look, made once. */
const derived = new WeakMap<ArtKit, Map<string, Uint16Array>>();

/**
 * A kit's palette in the weather's tint, made once, but for the buildings' own colours (4-15 of
 * their rows: neutral, then the five armies), which keep their army's colours: only the ground
 * around them changes, as in Dual Strike's snow palette.
 */
function derive(kit: ArtKit, key: string, palette: ArrayLike<number>, weather: 'rain' | 'snow'): Uint16Array {
  let byKey = derived.get(kit);
  if (!byKey) derived.set(kit, (byKey = new Map()));
  let p = byKey.get(key);
  if (p) return p;
  p = tintPalette(palette, weather);
  const rows = new Set(Object.values(kit.tallBuildings ?? {}).flatMap(([, row]) => [0, 1, 2, 3, 4, 5].map((a) => row + a)));
  for (const row of rows) for (let i = row * 16 + 4; i < row * 16 + 16 && i < p.length; i++) p[i] = palette[i] ?? 0;
  byKey.set(key, p);
  return p;
}

/**
 * The look of a map in `weather` on `landscape` with `kit`: its snow palette while it snows and on
 * snow landscapes (Dual Strike's is its snow landscape's, its own weather leaving the map as it
 * is); its desert or wasteland ground when it has one; its rain palette, or its clear one tinted.
 */
export function mapLook(kit: ArtKit, weather: Weather, landscape: Landscape | undefined): ThemeLook {
  const clear = clearLook(kit);
  if (drawnWeather(weather, landscape) === 'snow') {
    return { tiles: kit.bgTiles, palette: kit.bgPalettes[1] ?? derive(kit, 'snow', clear.palette, 'snow'), key: 'snow', weather: 'snow' };
  }
  const own = landscape && kit.landscapes?.palettes[landscape];
  const ground = own && kit.landscapes ? { tiles: kit.landscapes.tiles, palette: own } : clear;
  const name = own ? landscape : 'normal';
  if (weather !== 'rain') return { ...ground, key: name, weather };
  const rain = !own && kit.bgPalettes[2];
  return { tiles: ground.tiles, palette: rain || derive(kit, `${name}:rain`, ground.palette, 'rain'), key: `${name}:rain`, weather: 'rain' };
}

/** Colour 3 of every look of a kit: where Dual Strike's standing drawings paint their shadow on the plain. */
export function lookShadows(kit: ArtKit): DrawnShadows {
  const seen = new Map<number, [number, number, number]>();
  for (const weather of WEATHERS) {
    for (const landscape of LANDSCAPES) {
      const c = mapLook(kit, weather, landscape).palette[3] ?? 0;
      if (!seen.has(c)) seen.set(c, rgb555(c));
    }
  }
  return [...seen.values()];
}
