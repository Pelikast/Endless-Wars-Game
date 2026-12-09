import { u16s } from './bytes.js';
import { codePath, followCode, type CodePath } from './armsig.js';
import { readCodeSheet, type SheetPaths, type SpriteSheet } from './dsanim.js';
import { codeName } from './dsnames.js';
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

/**
 * `ExMachinaBolt_LoadGraphics` (US 0x020E4B84, EU 0x020E7B3C: compiled anew), reached through
 * the bolt's task script (entry 0x4C of the script its caller loads), names the directory and
 * the files it reads: tiles, map and colours of the bolt, then the impact's colours and tiles
 * (US `1fe`, `1fd`, `1ff`, `1fc`, `1fb`); the impact's animation file (`data_02134d68`, the
 * second screen's 2D path) comes from a function both builds share.
 */
const loaderWord = (literal: number) => codePath(0xc98bccea, { literal: 0 }, { word: 0x4c }, { literal });
const DIR = loaderWord(0);
const TILES = loaderWord(2);
const MAP = loaderWord(4);
const PALETTE = loaderWord(9);
const IMPACT: SheetPaths = { anim: codePath(0xff530fed, { literal: 4 }), tiles: loaderWord(17), palettes: [loaderWord(15)] };
/** The layer (a 256x256 picture in its first block) and where `ExMachinaBolt_ScrollPicture` puts the tile: scroll 40 - x, 208 - y. */
const LAYER = 256;
const TILE_AT: [number, number] = [40, 208];

export function readDsBolt(nds: NdsRom): BoltKit | undefined {
  const a = nds.arm9();
  const dirName = followCode(a, DIR);
  if (dirName === null || !a.isPtr(dirName)) return undefined;
  const dir = a.cString(a.off(dirName), 8).replace(/^\//, '');
  const file = (path: CodePath) => {
    const name = codeName(nds, path);
    return name === null ? null : nds.file(`${dir}/${name}`);
  };
  const unpacked = (path: CodePath) => {
    const raw = file(path);
    return raw && lz77File(raw);
  };
  const tiles = unpacked(TILES);
  const map = unpacked(MAP);
  const colours = file(PALETTE);
  const impact = readCodeSheet(nds, IMPACT, dir);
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
