import type { BattleKit } from './battle.js';
import { u16s, type GbaRom } from './bytes.js';
import { lz77File, type NdsRom } from './nds.js';

/**
 * What the battle screen of Dual Strike draws behind the units, named in the battle overlay:
 * the ground of each terrain (`Battle_LoadSideBackgrounds`, `Battle_LoadSideBackgroundPalettes`),
 * the sky layers (`Battle_LoadSideTerrainLayers`) and the Piperunner's rail (`Battle_DrawSideGround`).
 */

/** Skies behind the 3D scene: flying units (`air`), woods, mountains, buildings, everything else. */
export const BATTLE_SKIES = ['air', 'wood', 'mountain', 'city', 'plain'] as const;
export type BattleSky = (typeof BATTLE_SKIES)[number];

/** A sky as the screen shows it (256x192, no vertical scroll): colour indexes into 4 palettes of 16. */
export interface BattleSkyLayer {
  pixels: Uint8Array;
  palette: Uint16Array;
}

export interface BattleGround {
  back: Uint8Array;
  floor: Uint8Array;
  backPalette: Uint16Array;
  floorPalette: Uint16Array;
}

/** Terrains with a background of their own, in the order of the game's name tables; others get the plain. */
export const BATTLE_GROUNDS = ['sea', 'river', 'mountain', 'wood', 'road', 'bridge', 'shoal', 'airport', 'port', 'base', 'city'] as const;

/** The common texture "0c8" and the Piperunner's "1e6", whose names follow each other in the overlay. */
const COMMON_NAMES = [0x30, 0x63, 0x38, 0, 0x31, 0x65, 0x36, 0];
/** The air sky's tile and map files ("1ec", "1ed"), the first of the skies' names. */
const SKY_NAMES = [0x31, 0x65, 0x63, 0, 0x31, 0x65, 0x64, 0];

/** Offset in the overlay of the common texture names (each 4 bytes: "0c8", "1e6", then the effects' palette...), or -1. */
export const findCommonNames = (rom: GbaRom): number => rom.find(COMMON_NAMES);

/** The kit's backgrounds: the default tileset's and those of tilesets 1-3, and the rail. */
export function readBattleBackgrounds(nds: NdsRom, rom: GbaRom): Pick<BattleKit, 'pipe' | 'grounds' | 'tilesets' | 'skies'> {
  const names = findCommonNames(rom);
  return {
    pipe: names >= 0 ? readPipe(nds, rom, names) : undefined,
    grounds: names >= 0 ? readGrounds(nds, rom, names) : {},
    tilesets: names >= 0 ? [1, 2, 3].map((t) => ({ grounds: readGrounds(nds, rom, names, t), skies: readSkies(nds, rom, t) })) : undefined,
    skies: readSkies(nds, rom),
  };
}

/** The rail: texture "1e6" and the palette named after the effects' one (Battle_LoadSideGraphics). */
function readPipe(nds: NdsRom, rom: GbaRom, names: number): BattleKit['pipe'] {
  const pipeRaw = nds.file(`battle/${rom.cString(names + 4, 4)}`);
  const pipeTex = pipeRaw && lz77File(pipeRaw);
  const pipePal = nds.file(`battle/${rom.cString(names + 12, 4)}`);
  return pipeTex && pipeTex.length >= 0x800 && pipePal && pipePal.length >= 32 ? { texture: pipeTex.slice(0, 0x800), palette: u16s(pipePal, 0, 16) } : undefined;
}

/**
 * The skies' file names follow each other in the overlay, from the air's: by kind, tiles and
 * map, then palettes; woods, mountains and buildings have two tile and map pairs and four
 * palettes (by tileset), the plain and the air one pair and two. `tileset` 0 is the default one
 * (the last palette, the second pair).
 */
function readSkies(nds: NdsRom, rom: GbaRom, tileset = 0): Partial<Record<BattleSky, BattleSkyLayer>> {
  const at = rom.find(SKY_NAMES);
  if (at < 0) return {};
  const name = (k: number) => rom.cString(at + k * 4, 4);
  const out: Partial<Record<BattleSky, BattleSkyLayer>> = {};
  for (const k of BATTLE_SKIES) {
    const [t, m, p] = skyFiles(k, tileset).map(name) as [string, string, string];
    const tr = nds.file(`battle/${t}`);
    const mr = nds.file(`battle/${m}`);
    const pr = nds.file(`battle/${p}`);
    const tiles = tr && lz77File(tr);
    const map = mr && lz77File(mr);
    if (!tiles || !map || !pr || map.length < 0x800) continue;
    out[k] = { pixels: skyPixels(tiles, map), palette: u16s(pr, 0, 64) };
  }
  return out;
}

/**
 * Indexes in the skies' name list of a sky's tiles, map and palette. Sky and plain: tiles, map,
 * palettes of tileset 1 and the others. Woods, mountains and buildings: tiles and map of
 * tilesets 2 and 3, their palettes, then tiles, map, palettes of tileset 1 and the others.
 */
function skyFiles(sky: BattleSky, tileset: number): [number, number, number] {
  const one = tileset === 1 ? 0 : 1;
  if (sky === 'air') return [0, 1, 2 + one];
  if (sky === 'plain') return [28, 29, 30 + one];
  const b = 4 + ['wood', 'mountain', 'city'].indexOf(sky) * 8;
  return tileset === 2 || tileset === 3 ? [b, b + 1, b + tileset] : [b + 4, b + 5, b + 6 + one];
}

/** A 256x192 sky from its 4-bit tiles and 32x24 map: colour indexes into its 4 palettes, 0 for clear. */
function skyPixels(tiles: Uint8Array, map: Uint8Array): Uint8Array {
  const pixels = new Uint8Array(256 * 192);
  for (let e = 0; e < 32 * 24; e++) {
    const v = map[e * 2]! | (map[e * 2 + 1]! << 8);
    const tile = v & 0x3ff;
    const pal = (v >> 12) & 3;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const sx = v & 0x400 ? 7 - x : x;
        const sy = v & 0x800 ? 7 - y : y;
        const b = tiles[tile * 32 + sy * 4 + (sx >> 1)] ?? 0;
        const c = sx & 1 ? b >> 4 : b & 15;
        pixels[(Math.floor(e / 32) * 8 + y) * 256 + (e % 32) * 8 + x] = c ? (pal << 4) | c : 0;
      }
    }
  }
  return pixels;
}

/**
 * The background name tables sit before the common texture names: per terrain 4 texture names
 * (two tilesets: backdrop, floor), then the HQ's by tileset and army, then the plain's; before
 * them the palette names, 8 per terrain (four tilesets), the HQ's (4 tilesets x 5 armies x 2),
 * the plain's. The last pair of each group is the default tileset.
 */
function readGrounds(nds: NdsRom, rom: GbaRom, common: number, tileset = 0): Record<string, BattleGround> {
  const tex = common - 0x110;
  const pal = tex - 0x220;
  // Textures: one pair for tilesets 2 and 3, then the default pair; palettes: tilesets 2, 3, 1, then the default.
  const t = tileset === 2 || tileset === 3 ? 0 : 1;
  const p = [3, 2, 0, 1][tileset] ?? 3;
  const name = (o: number) => rom.cString(o, 4);
  const file = (n: string) => nds.file(`battle/${n}`);
  const palette = (n: string) => {
    const raw = file(n);
    return raw ? u16s(raw, 0, 16) : new Uint16Array(16);
  };
  const out: Record<string, BattleGround> = {};
  const add = (key: string, t: number, p: number) => {
    const back = file(name(t));
    const floor = file(name(t + 4));
    const b = back && lz77File(back);
    const f = floor && lz77File(floor);
    if (!b || !f || b.length < 0x1000 || f.length < 0x2000) return;
    out[key] = { back: b, floor: f, backPalette: palette(name(p)), floorPalette: palette(name(p + 4)) };
  };
  BATTLE_GROUNDS.forEach((k, i) => add(k, tex + i * 16 + t * 8, pal + i * 32 + p * 8));
  for (let a = 0; a < 5; a++) add(`hq:${a}`, tex + 0xb0 + t * 0x28 + a * 8, pal + 0x160 + p * 0x28 + a * 8);
  add('plain', tex + 0x100 + t * 8, pal + 0x200 + p * 8);
  return out;
}
