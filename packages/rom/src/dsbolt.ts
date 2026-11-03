import { u16s } from './bytes.js';
import { readSpriteSheet, type SpriteSheet } from './dsanim.js';
import { lz77File, type NdsRom } from './nds.js';
import { layoutLayer } from './ui.js';

/**
 * Von Bolt's Ex Machina on the map (sturmds `gExMachinaBoltScript`): the bolt, a BG picture
 * blended over the map on the struck tile (`ExMachinaBolt_LoadGraphics`, `_ScrollPicture`),
 * then the impact, a sprite animation on the tile's centre (`ExMachinaBolt_PlayAnim`). Kept on
 * the device with the battle kit.
 */
export interface BoltKit {
  /** The bolt, `width` x `height`, one palette index per pixel (0: clear). The game adds it to the map (EVA = EVB = 16). */
  picture: Uint8Array;
  width: number;
  height: number;
  palette: Uint16Array;
  /** The picture's pixel laid on the struck tile's top-left corner. */
  origin: [number, number];
  /** The impact: animation 0. */
  impact: SpriteSheet;
}

/** The file names `ExMachinaBolt_LoadGraphics` reads (US ROM's main module): the directory, then 1fe, 1fd, 1ff, 1fc, 1fb. */
const DIR = 0x02168b60;
const TILES = 0x02168b68;
const MAP = 0x02168b6c;
const PALETTE = 0x02168b70;
const SPRITE_PALETTE = 0x02168b78;
const SPRITE_TILES = 0x02168b7c;
/** The impact's animation file (`data_02134d68`, the second screen's 2D path). */
const IMPACT = 0x02134d68;
/** The layer (a 256x256 picture in its first block) and where `ExMachinaBolt_ScrollPicture` puts the tile: scroll 40 - x, 208 - y. */
const LAYER = 256;
const TILE_AT: [number, number] = [40, 208];

export function readDsBolt(nds: NdsRom): BoltKit | undefined {
  const a = nds.arm9();
  const name = (addr: number) => a.cString(a.off(addr), 8);
  const dir = name(DIR).replace(/^\//, '');
  const unpacked = (addr: number) => {
    const raw = nds.file(`${dir}/${name(addr)}`);
    return raw && lz77File(raw);
  };
  const tiles = unpacked(TILES);
  const map = unpacked(MAP);
  const colours = nds.file(`${dir}/${name(PALETTE)}`);
  const impact = readSpriteSheet(nds, IMPACT, name(SPRITE_TILES), [name(SPRITE_PALETTE)], undefined, dir);
  if (!tiles || !map || map.length < LAYER * LAYER / 32 || !colours || colours.length < 32 || !impact?.animations[0]?.length) return undefined;
  const layer = layoutLayer(tiles, map, 4, LAYER, LAYER);
  const box = paintedBox(layer, LAYER);
  if (!box) return undefined;
  const [left, top, width, height] = box;
  const picture = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) picture.set(layer.subarray((top + y) * LAYER + left, (top + y) * LAYER + left + width), y * width);
  return { picture, width, height, palette: u16s(colours, 0, 16), origin: [TILE_AT[0] - left, TILE_AT[1] - top], impact };
}

/** The smallest box [left, top, width, height] holding every painted pixel of a square layer, or null. */
function paintedBox(layer: Uint8Array, size: number): [number, number, number, number] | null {
  let [x0, y0, x1, y1] = [size, size, -1, -1];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!layer[y * size + x]) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}
