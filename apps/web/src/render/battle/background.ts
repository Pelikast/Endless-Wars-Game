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

/**
 * Paints side `i`'s background (128x192) on `c`: sky, the game's backdrop on the horizon and
 * its floor in perspective (2 pixels per texel at the front, as the game draws it), scrolled by
 * `shift` towards the other side.
 */
export function paintBackground(c: HTMLCanvasElement, kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec, i: 0 | 1, shift: number, rail: Rail | null): void {
  const air = battleAir(spec.type);
  c.width = 128;
  c.height = H;
  const { layer, land } = sources(kit, landscape, spec);
  const img = new ImageData(128, H);
  const d = img.data;
  // In the air the land is only a strip far below, at the bottom of the panel.
  const horizon = air ? 160 : HORIZON;
  const pipe = rail && kit.pipe;
  for (let y = 0; y < H; y++) {
    // The backdrop runs on across both panels, as one strip; the floor below it.
    const back = land && y >= horizon - 64 && y < horizon ? land : undefined;
    const floor = land && y >= horizon ? land : undefined;
    const far = FLOOR_ROWS / (y - horizon + 1);
    const fv = Math.floor(FLOOR_ROWS * far * 0.5) & 127;
    const k = Math.min(1, y / horizon);
    for (let x = 0; x < 128; x++) {
      const o = (y * 128 + x) * 4;
      if (floor) {
        // Columns count from the middle of the screen.
        const mx = i === 0 ? 128 - x : x;
        const u = Math.floor((mx / 2) * far + (i === 0 ? -shift : shift)) & 127;
        let col = floor.floorPalette[texel(floor.floor, 128, u, fv)] ?? 0;
        const r = rail ? (mx * far - rail.from) / rail.width : -1;
        if (rail && pipe && r >= 0 && r < 1) {
          const t = texel(pipe.texture, 64, 63 - Math.floor(r * 64), Math.floor((FLOOR_ROWS * far * 64) / rail.width) & 63);
          if (t) col = pipe.palette[t] ?? 0;
        }
        putRgb(d, o, col);
        continue;
      }
      if (back) {
        const u = air ? (i === 0 ? x + shift : x - shift) : x + i * 128;
        const v = texel(back.back, 128, u & 127, y - (horizon - 64));
        if (v) {
          putRgb(d, o, back.backPalette[v] ?? 0);
          continue;
        }
      }
      if (layer) {
        const u = (i * 128 + x + (i === 0 ? shift : -shift)) & 255;
        putRgb(d, o, layer.palette[layer.pixels[y * 256 + u]!] ?? 0);
      } else skyGradient(d, o, k);
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
}

/** The floor texel row the battle screen shows at its front (its bottom row: `paintBackground` at `far` 1). */
const FRONT_TEXEL_ROW = (FLOOR_ROWS / 2) & 127;

/**
 * Side `i`'s floor laid flat (`width` x `depth` texels, one per pixel, the back row first) on `c`,
 * as the battle screen runs it: its columns counted from the middle of the screen, its front row
 * the one the screen shows at its bottom. False (nothing painted) for a side shown without land.
 */
export function paintFloor(c: HTMLCanvasElement, kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec, i: 0 | 1, width: number, depth: number): boolean {
  const { land } = sources(kit, landscape, spec);
  if (!land) return false;
  c.width = width;
  c.height = depth;
  const img = new ImageData(width, depth);
  for (let y = 0; y < depth; y++) {
    const v = (FRONT_TEXEL_ROW + depth - 1 - y) & 127;
    for (let x = 0; x < width; x++) {
      const u = (i === 0 ? width - 1 - x : x) & 127;
      putRgb(img.data, (y * width + x) * 4, land.floorPalette[texel(land.floor, 128, u, v)] ?? 0);
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return true;
}

/**
 * What a side's background is painted from: the game's sky layer (scrolled with the ground,
 * each side's way; absent from kits read before) and its land (backdrop and floor), none when
 * flying under a sky layer (the game shows only its sky, a sea of clouds below).
 */
function sources(kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec): { layer: BattleSkyLayer | undefined; land: BattleGround | undefined } {
  // The landscape's backgrounds (snow, desert, wasteland), else the default tileset's.
  const set = kit.tilesets?.[LANDSCAPES.indexOf(landscape ?? 'normal') - 1];
  const grounds = set?.grounds.plain ? set.grounds : kit.grounds;
  const g = grounds[groundKey(spec)] ?? grounds.plain;
  const layer = (set ?? kit).skies?.[skyKey(spec)];
  return { layer, land: battleAir(spec.type) && layer ? undefined : g };
}

/** Our sky for kits without the game's: blue, paler down to the horizon (`k`: 0 at the top, 1 there). */
function skyGradient(d: Uint8ClampedArray, o: number, k: number): void {
  d[o] = 93 + k * 98;
  d[o + 1] = 156 + k * 70;
  d[o + 2] = 232 + k * 16;
  d[o + 3] = 255;
}

/** The rows of the screen a flying side's backboard shows: the sea of clouds below it (76 rows, as many as a ground side's sky and horizon). */
const AIR_BACKBOARD_FROM = 84;
/** The rows left under them down to the screen's bottom: the sea of clouds a flying side's floor shows. */
const AIR_FLOOR_FROM = AIR_BACKBOARD_FROM + HORIZON;

type Sources = ReturnType<typeof sources>;

/** Rows `from` on (`rows` of them) of a side's picture, 256 wide and unscrolled: its backdrop on the horizon, over its sky. */
function paintRows(c: HTMLCanvasElement, { layer, land }: Sources, from: number, rows: number): void {
  c.width = 256;
  c.height = rows;
  const img = new ImageData(256, rows);
  const d = img.data;
  for (let y = 0; y < rows; y++) {
    const row = from + y;
    for (let x = 0; x < 256; x++) {
      const o = (y * 256 + x) * 4;
      const v = land && row >= HORIZON - 64 && row < HORIZON ? texel(land.back, 128, x & 127, row - (HORIZON - 64)) : 0;
      if (land && v) putRgb(d, o, land.backPalette[v] ?? 0);
      else if (layer) putRgb(d, o, layer.palette[layer.pixels[row * 256 + x]!] ?? 0);
      else skyGradient(d, o, Math.min(1, row / HORIZON));
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
}

/**
 * A side's backboard for the HD-2D battle (256 x 76, the battle screen's columns): its picture
 * above the horizon, the backdrop over its sky (`HORIZON` rows from the top); a flying side's
 * clouds from `AIR_BACKBOARD_FROM` down. Unscrolled.
 */
export function paintBackboard(c: HTMLCanvasElement, kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec): void {
  paintRows(c, sources(kit, landscape, spec), battleAir(spec.type) ? AIR_BACKBOARD_FROM : 0, HORIZON);
}

/**
 * A flying side's floor for the HD-2D battle (256 x 32): the game shows no land under aircraft,
 * only its sky's sea of clouds (`sources`), so the floor is the rows of it left under the
 * backboard's, which the board's picture runs on to. False (nothing painted) for a side with land
 * under it: on the ground, or flying in a kit read before the game's skies.
 */
export function paintCloudFloor(c: HTMLCanvasElement, kit: BattleKit, landscape: Landscape | undefined, spec: BattleSideSpec): boolean {
  const from = sources(kit, landscape, spec);
  if (from.land || !from.layer) return false;
  paintRows(c, from, AIR_FLOOR_FROM, H - AIR_FLOOR_FROM);
  return true;
}
