import { describe, expect, it } from 'vitest';
import type { TerrainId } from '@awm/engine';
import type { ArtKit } from '@awm/rom';
import { drawnWeather, lookShadows, mapLook, tintColour, tintPalette } from '../src/render/map-look.js';
import { shadowTest } from '../src/render/drawn-shadow.js';
import { drawTerrainTile } from '../src/render/theme.js';
import type { TilePen } from '../src/render/tile-pen.js';

const bgr = (r: number, g: number, b: number) => r | (g << 5) | (b << 10);
/** A palette of 16 colours: the plain's green, its shadow in colour 3. */
const palette = (plain: number, shadow: number) => Uint16Array.from({ length: 16 }, (_, i) => (i === 3 ? shadow : plain));
const clear = palette(bgr(20, 26, 6), bgr(16, 25, 19));
const snow = palette(bgr(30, 31, 31), bgr(29, 25, 31));
const desert = palette(bgr(31, 28, 14), bgr(30, 19, 19));

const kit = (over: Partial<ArtKit>): ArtKit => ({
  game: 'awds',
  version: 4,
  bgTiles: new Uint8Array(32),
  blocks: new Uint16Array(4),
  bgPalettes: [clear, snow],
  armyPalettes: new Uint16Array(160),
  buildings: {},
  unitTiles: new Uint8Array(0),
  units: {},
  frames: [0, 0, 0],
  autotile: {},
  ...over,
});
const dsKit = kit({ landscapes: { tiles: new Uint8Array(32), palettes: { desert, wasteland: desert } } });
const gbaKit = kit({ game: 'aw2', bgPalettes: [clear, snow, palette(bgr(15, 20, 8), bgr(12, 20, 15))] });
const luminance = (c: number) => (c & 31) + ((c >> 5) & 31) + ((c >> 10) & 31);
/** How far apart a colour's channels are: its saturation. */
const spread = (c: number) => Math.max(c & 31, (c >> 5) & 31, (c >> 10) & 31) - Math.min(c & 31, (c >> 5) & 31, (c >> 10) & 31);

describe('the look of the map in every weather and landscape', () => {
  it('snows on Dual Strike graphics: the snow landscape palette, while it snows and on snow maps', () => {
    // Dual Strike's kit used to hold its clear palette three times: Olaf's Blizzard left the map green.
    for (const [weather, landscape] of [['snow', undefined], ['snow', 'desert'], ['clear', 'snow'], ['rain', 'snow']] as const) {
      const look = mapLook(dsKit, weather, landscape);
      expect(look.palette).toBe(snow);
      expect(look.tiles).toBe(dsKit.bgTiles);
      expect(look.weather).toBe('snow');
    }
    expect(mapLook(gbaKit, 'clear', 'snow').palette).toBe(snow);
  });

  it('a kit without a snow palette gets its clear one tinted white', () => {
    const look = mapLook(kit({ bgPalettes: [clear] }), 'snow', undefined);
    expect(look.palette).not.toBe(clear);
    expect(luminance(look.palette[0]!)).toBeGreaterThan(luminance(clear[0]!) + 15);
  });

  it('rains with the GBA rain palette, else the clear one greyed like it', () => {
    expect(mapLook(gbaKit, 'rain', undefined).palette).toBe(gbaKit.bgPalettes[2]);
    const wet = mapLook(dsKit, 'rain', undefined);
    expect(wet.key).toBe('normal:rain');
    expect(wet.weather).toBe('rain');
    expect(spread(wet.palette[0]!)).toBeLessThan(spread(clear[0]!) - 5);
    // Made once per kit and look: the board's textures stay cached.
    expect(mapLook(dsKit, 'rain', undefined).palette).toBe(wet.palette);
    // The buildings keep their armies' colours; the ground around them (colours 1-3) gets wet.
    const army = new Uint16Array(32).fill(bgr(31, 4, 4));
    const built = kit({ bgPalettes: [Uint16Array.from([...clear, ...army])], tallBuildings: { city: [0, 1] } });
    const rainy = mapLook(built, 'rain', undefined).palette;
    expect(rainy[16 + 4]).toBe(army[4]);
    expect(rainy[16 + 15]).toBe(army[15]);
    expect(rainy[16 + 2]).not.toBe(army[2]);
    expect(rainy[2]).not.toBe(clear[2]);
  });

  it("draws Dual Strike's desert and wasteland grounds, the GBA kits' normal one", () => {
    const look = mapLook(dsKit, 'clear', 'desert');
    expect(look.palette).toBe(desert);
    expect(look.tiles).toBe(dsKit.landscapes!.tiles);
    expect(mapLook(dsKit, 'rain', 'desert').key).toBe('desert:rain');
    expect(mapLook(dsKit, 'sandstorm', 'wasteland').key).toBe('wasteland');
    expect(mapLook(gbaKit, 'clear', 'desert').palette).toBe(clear);
    expect(mapLook(gbaKit, 'clear', undefined).key).toBe('normal');
  });

  it('knows every look\'s painted shadow, so the diorama leaves them all out', () => {
    const shadows = lookShadows(dsKit);
    const test = shadowTest(shadows);
    expect(test(16 << 3 | 16 >> 2, 25 << 3 | 25 >> 2, 19 << 3 | 19 >> 2)).toBe(true);
    expect(test(29 << 3 | 29 >> 2, 25 << 3 | 25 >> 2, 31 << 3 | 31 >> 2)).toBe(true);
    expect(test(30 << 3 | 30 >> 2, 19 << 3 | 19 >> 2, 19 << 3 | 19 >> 2)).toBe(true);
    expect(shadows.length).toBe(new Set(shadows.map((c) => c.join())).size);
    expect(shadowTest(undefined)(0, 0, 0)).toBe(false);
  });
});

describe('the weather tints of the built-in drawings', () => {
  it('whitens the snow, greys the rain, leaves a clear sky and a sandstorm alone', () => {
    const plain = 0x9fd46e;
    const channels = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
    const sum = (c: number) => channels(c).reduce((a, b) => a + b, 0);
    expect(sum(tintColour(plain, 'snow'))).toBeGreaterThan(sum(plain) + 100);
    const grey = (c: number) => Math.max(...channels(c)) - Math.min(...channels(c));
    expect(grey(tintColour(plain, 'rain'))).toBeLessThan(grey(plain) - 40);
    expect(tintColour(plain, 'clear')).toBe(plain);
    expect(tintColour(plain, 'sandstorm')).toBe(plain);
    // Snow stays bluish white, never past white.
    const [r, g, b] = channels(tintColour(0xffffff, 'snow'));
    expect(Math.min(r!, g!, b!)).toBeGreaterThan(220);
    expect(tintPalette([0x7fff], 'snow')[0]! & 31).toBeLessThanOrEqual(31);
  });

  it('the snow landscape is snowy in every weather', () => {
    expect(drawnWeather('clear', 'snow')).toBe('snow');
    expect(drawnWeather('rain', 'snow')).toBe('snow');
    expect(drawnWeather('rain', 'desert')).toBe('rain');
    expect(drawnWeather('clear', undefined)).toBe('clear');
  });
});

describe('the built-in drawing of the terrains a kit lacks', () => {
  /** The rectangles a tile's drawing paints, after its ground. */
  const rects = (terrain: TerrainId, around: Partial<Record<string, TerrainId>>) => {
    const out: number[][] = [];
    const pen: TilePen = { rect: (x, y, w, h) => void out.push([x, y, w, h]), roundRect: () => {}, poly: () => {}, circle: () => {} };
    drawTerrainTile(pen, terrain, (dx, dy) => around[`${dx},${dy}`] ?? null, 0, 0, 16, (c) => c);
    return out.slice(1);
  };

  it('runs a pipe towards its neighbouring pipes (it used to stand upright everywhere)', () => {
    expect(rects('pipe', { '-1,0': 'pipe', '1,0': 'pipeSeam' })).toEqual([[0, 5, 16, 6]]);
    expect(rects('pipe', { '0,-1': 'pipe' })).toEqual([[5, 0, 6, 11]]);
    // A seam lies across its pipe.
    expect(rects('pipeSeam', { '-1,0': 'pipe', '1,0': 'pipe' })).toEqual([[0, 5, 16, 6], [7, 4, 2, 8]]);
    expect(rects('pipeSeam', { '0,-1': 'pipe', '0,1': 'pipe' })).toEqual([[5, 0, 6, 16], [4, 7, 8, 2]]);
  });

  it('joins a road to roads, bridges and properties as before', () => {
    expect(rects('road', { '1,0': 'city' })).toEqual([[7.5, 7.5, 8.5, 1]]);
    expect(rects('road', {})).toEqual([[7.5, 7.5, 1, 1]]);
  });
});
