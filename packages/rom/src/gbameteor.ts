import { u16s, type GbaRom } from './bytes.js';

/**
 * Sturm's Meteor Strike on the map in AW1 and AW2 (AW2 `sub_08044A88` starts proc
 * 0x084A0858, whose `sub_08044968` calls `sub_0806AA80`): a 64x64 meteor (OBJ, affine,
 * double size) flies onto the struck tile's centre in `METEOR_FRAMES` frames from 128 pixels
 * above it and from the other side of the screen (`sub_0806A6F0`: start x = 240 - x), shrinking
 * from twice its size (`sub_0806A7B4`), then stays while the map shakes (`sub_0806A8E4`, a
 * path of `METEOR_SHAKE_STEPS` offsets played every other frame) before the units are hit.
 */
export interface MeteorKit {
  /** 64x64 pixels: 4-bit OBJ tiles, 8 by 8 in rows (OBJ 1D). */
  tiles: Uint8Array;
  palette: Uint16Array;
}

/** Frames of the flight (`unk5a` = 0x33). */
export const METEOR_FRAMES = 0x33;
/** The meteor starts this many pixels above its landing point. */
export const METEOR_HEIGHT = 128;
/** The GBA screen's width: the meteor starts at x = width - landing x. */
export const METEOR_SCREEN = 240;
/** The affine size (256: natural size) at the start, and what it loses each frame. */
export const METEOR_START_SIZE = 0x200;
export const METEOR_SIZE_STEP = 5;
/** Offsets of the shake after the landing (`gUnknown_08581608`, AW2), each held two frames. */
export const METEOR_SHAKE_STEPS = 65;
export const METEOR_SIZE = 64;
const TILE_BYTES = (METEOR_SIZE * METEOR_SIZE) / 2;

/**
 * The meteor's tiles and colours, found by the literal pool of the function that loads them
 * (AW2 0x0806A6F0, AW1 0x08073E98): the tiles, their OBJ VRAM address, the palette, `gPal`,
 * then 0x29E, the offset of the colours it clears.
 */
export function readGbaMeteor(rom: GbaRom): MeteorKit | undefined {
  const marker = [0x9e, 0x02, 0x00, 0x00];
  for (let at = rom.find(marker); at !== -1; at = rom.find(marker, at + 1)) {
    if (at % 4 || at < 16) continue;
    const tiles = rom.ptrAt(at - 16);
    const vram = rom.u32(at - 12);
    const palette = rom.ptrAt(at - 8);
    const ram = rom.u32(at - 4);
    if (tiles === null || palette === null || vram >>> 16 !== 0x0601 || ram >>> 24 !== 0x03) continue;
    if (tiles + TILE_BYTES > rom.size || palette + 32 > rom.size) continue;
    return { tiles: rom.bytes.slice(tiles, tiles + TILE_BYTES), palette: u16s(rom.bytes, palette, 16) };
  }
  return undefined;
}
