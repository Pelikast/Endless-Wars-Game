import { u16s, type GbaRom } from './bytes.js';
import { readDsBolt, type BoltKit } from './dsbolt.js';
import { dsTexts } from './dsmodules.js';
import { lz77File, type NdsRom } from './nds.js';
import { layoutLayer } from './ui.js';

/**
 * What Dual Strike shows when a CO's power goes off (sturmds `src/game/main/copowers/`): the
 * cut-in screen (`CoPowerScreen_SetUp`, `SuperBreak_SetUpScreen`: the scrolling `res_syogunbreak`
 * backdrop in the army's colours, the CO's large picture, the power's name in the
 * `res_breakfont` letters), the CO's lines (`CoQuote_StartRandom`) and the effect played on each
 * unit the power touches (`PowerBonus_ApplyNextUnit`, `TileSpriteTask_Animate`). Kept on the
 * device with the battle kit, like everything read from a ROM.
 */
export interface PowerKit {
  /** The cut-in backdrop, 256x192, one palette index per pixel (index 0 is the screen's colour). */
  backdrop: { allied: Uint8Array; blackHole: Uint8Array; palettes: Uint16Array[] };
  /**
   * The Super's two other layers (`SuperBreak_SetUpScreen`), 256x192: bubbles drawn with the
   * backdrop's palette (index 0 clear), and the burst (`res_syogunchange`) with its 3 palettes.
   */
  superLayers?: { bubbles: Uint8Array; burst: Uint8Array; burstPalette: Uint16Array };
  /** The power name's letters, `BreakText_Load`: 16x32 4-bit tiles in rows of 2, by `letters` index. */
  font: { letters: string; glyphs: (Uint8Array | null)[]; palette: Uint16Array };
  /** By Dual Strike CO id (`DS_COS`, 1-27). */
  cos: (PowerCo | null)[];
  /** Map effects by `PowerCo.effects[].effect` (0: none): 8 frames of 32x32 4-bit tiles in rows of 4. */
  effects: (Uint8Array | null)[];
  /** The effects' 16 colours by `PowerCo.effects[].colour`. */
  effectPalettes: (Uint16Array | null)[];
  /** Von Bolt's Ex Machina on the map; absent from kits read before. */
  bolt?: BoltKit;
}

/** The units a power's effect plays on (`CoPowerBlock.affectsUnit`); none for the rest. */
export type PowerTargets = 'all' | 'foot' | 'air' | 'direct' | 'indirect' | 'nonFootWaited';

export interface PowerCo {
  /** The large picture (`gCoGraphics` word 0): 144x192, 4-bit 8x8 tiles in rows of 18, and its 16 colours. */
  picture: Uint8Array;
  palette: Uint16Array;
  /** A Black Hole CO: the cut-in uses the Black Hole backdrop (`Co_GetNation`, `CoRecord.nation` 5). */
  blackHole: boolean;
  /** CO Power and Super CO Power names (empty when the CO has none). */
  names: [string, string];
  /** What the CO says when a power goes off (`CoRecord.powerQuotes`). */
  quotes: string[];
  /** Map effect of each power: graphics, colours and the units it plays on. */
  effects: [PowerEffect, PowerEffect];
}

export interface PowerEffect {
  effect: number;
  colour: number;
  targets?: PowerTargets;
}

/** gCoTable in the US ROM's main ARM9 (also `sound.ts`): 0x220 bytes per CO, power blocks of 0x80 from +0xA0. */
const CO_TABLE = 0x0215360c;
const CO_SIZE = 0x220;
const BLOCKS = 0xa0;
const BLOCK_SIZE = 0x80;
const QUOTES = 0x3c;
const NATION = 0x26;
const NATION_BLACK_HOLE = 5;

/** `affectsUnit` filters of the US ROM (sturmds `unit_highlight_*.c`). */
const TARGETS: Record<number, PowerTargets> = {
  0x020e24ac: 'nonFootWaited',
  0x020e24f0: 'air',
  0x020e2530: 'foot',
  0x020e2568: 'indirect',
  0x020e25a8: 'direct',
  0x020e25e8: 'all',
  0x020e2610: 'all',
};

/**
 * The effects' files under `/bmap` (US ROM, read by `PowerHighlight_LoadGraphics` through
 * func_020e3554 / func_020e353c / func_020e3524): 12-byte rows of 3D graphics, 2D graphics and
 * palette names, by effect (the graphics) or colour (the palette).
 */
const EFFECT_TABLE = 0x02168850;
const EFFECT_COUNT = 9;
/** The 2D effects are 8 frames of 16 tiles (`TileSpriteTask_Animate`); the Super's sprite file is another format. */
const EFFECT_BYTES = 8 * 16 * 32;

/**
 * Where `gCoPortraitSprite` puts the large picture's OBJ cells (x, y from the picture's top
 * left, width and height in tiles); the tiles follow each other in this order.
 */
const PICTURE_CELLS: [number, number, number, number][] = [
  [0, 0, 8, 8], [64, 0, 8, 8], [0, 64, 8, 8], [64, 64, 8, 8], [0, 128, 8, 8], [64, 128, 8, 8],
  [128, 0, 2, 4], [128, 32, 2, 4], [128, 64, 2, 4], [128, 96, 2, 4], [128, 128, 2, 4], [128, 160, 2, 4],
];
const PICTURE_COLS = 18;
const PICTURE_BYTES = 0x3600;

/** `res_syogunbreak` offsets (`CoPowerScreen_SetUp`): the maps of the two sides, then a palette per army. */
const MAP_ALLIED = 0x2d8;
const MAP_BLACK_HOLE = 0x418;
const MAP_BUBBLES = 0x59c;
/** `res_syogunchange`: the burst's map and palettes (BG palettes 1-3). */
const BURST_MAP = 0x2540;
const BURST_PALETTES = 0x2b74;
const PALETTES = 0x8e0;

/** The letters of `res_breakfont` in glyph order (`data_02159684`); their file offsets follow at +0x44. */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ      abcdefghijklmnopqrstuvwxyz      ';
const FONT_PALETTE = 0x1624;
const GLYPH_BYTES = 0x100;

/** `lane`: the language's index in the game's texts (power names and quotes). */
export function readDsPowers(nds: NdsRom, coRow: number, lane: number): PowerKit | undefined {
  const backdrop = readBackdrop(nds);
  const font = readFont(nds);
  if (!backdrop || !font || coRow < 0) return undefined;
  const a = nds.arm9();
  const texts = dsTexts(nds, lane);
  const text = (id: number) => texts.dialogue(id) ?? '';
  const cos: (PowerCo | null)[] = [null];
  for (let co = 1; co <= 27; co++) cos.push(readCo(nds, a, coRow, co, text));
  const effects: (Uint8Array | null)[] = [];
  const effectPalettes: (Uint16Array | null)[] = [];
  for (let i = 0; i < EFFECT_COUNT; i++) {
    const row = EFFECT_TABLE - a.base + i * 12;
    const name = (w: number) => (a.isPtr(a.u32(row + w * 4)) ? a.cString(a.off(a.u32(row + w * 4)), 4) : '');
    const raw = i ? nds.file(`bmap/${name(1)}`) : null;
    const gfx = raw && lz77File(raw);
    effects.push(gfx && gfx.length === EFFECT_BYTES ? gfx : null);
    const pal = nds.file(`bmap/${name(2)}`);
    effectPalettes.push(pal && pal.length >= 32 ? u16s(pal, 0, 16) : null);
  }
  const superLayers = readSuperLayers(nds);
  const bolt = readDsBolt(nds);
  return { backdrop, font, cos, effects, effectPalettes, ...(superLayers ? { superLayers } : {}), ...(bolt ? { bolt } : {}) };
}

function readBackdrop(nds: NdsRom): PowerKit['backdrop'] | null {
  const res = nds.file('ohashi/res_syogunbreak');
  if (!res || res.length < PALETTES + 5 * 32) return null;
  const tiles = lz77File(res);
  const map = (o: number) => lz77File(res.subarray(o));
  const allied = map(MAP_ALLIED);
  const blackHole = map(MAP_BLACK_HOLE);
  if (!tiles || !allied || allied.length < 0x600 || !blackHole || blackHole.length < 0x600) return null;
  return {
    allied: layoutLayer(tiles, allied, 4, 256, 192),
    blackHole: layoutLayer(tiles, blackHole, 4, 256, 192),
    palettes: [0, 1, 2, 3, 4].map((army) => u16s(res, PALETTES + army * 32, 16)),
  };
}

function readSuperLayers(nds: NdsRom): PowerKit['superLayers'] | null {
  const res = nds.file('ohashi/res_syogunbreak');
  const lang = ['E', 'F', 'G', 'I', 'S', 'J'].map((l) => nds.file(`ohashi/res_syogunbreak_lang_${l}`)).find((f) => f);
  const change = nds.file('ohashi/res_syogunchange');
  if (!res || !lang || !change || change.length < BURST_PALETTES + 96) return null;
  const tiles = lz77File(lang);
  const bubbles = lz77File(res.subarray(MAP_BUBBLES));
  const burstTiles = lz77File(change);
  const burstMap = lz77File(change.subarray(BURST_MAP));
  if (!tiles || !bubbles || bubbles.length < 0x600 || !burstTiles || !burstMap || burstMap.length < 0x600) return null;
  // The game adds 0x1000 to each entry: palette banks 1-3, where the three palettes go.
  for (let i = 1; i < 0x600; i += 2) burstMap[i] = (burstMap[i]! + 0x10) & 0xff;
  const burstPalette = new Uint16Array(64);
  burstPalette.set(u16s(change, BURST_PALETTES, 48), 16);
  return { bubbles: layoutLayer(tiles, bubbles, 4, 256, 192), burst: layoutLayer(burstTiles, burstMap, 4, 256, 192), burstPalette };
}

function readFont(nds: NdsRom): PowerKit['font'] | null {
  const res = nds.file('ohashi/res_breakfont');
  const a = nds.arm9();
  const at = a.find(Array.from(LETTERS, (c) => c.charCodeAt(0)));
  if (!res || at < 0 || res.length < FONT_PALETTE + 32) return null;
  const glyphs = Array.from(LETTERS, (_, i) => {
    const o = a.u16(at + 0x44 + i * 2);
    const g = o < res.length ? lz77File(res.subarray(o)) : null;
    return g && g.length >= GLYPH_BYTES ? g.slice(0, GLYPH_BYTES) : null;
  });
  return { letters: LETTERS, glyphs, palette: u16s(res, FONT_PALETTE, 16) };
}

function readCo(nds: NdsRom, a: GbaRom, coRow: number, co: number, text: (id: number) => string): PowerCo | null {
  const r = coRow + (co - 1) * 84;
  const file = a.isPtr(a.u32(r)) ? a.cString(a.off(a.u32(r)), 4) : '';
  const raw = nds.file(`syogun/${file}`);
  const cells = raw && lz77File(raw);
  const pp = a.u32(r + 80);
  if (!cells || cells.length < PICTURE_BYTES || !a.isPtr(pp)) return null;
  const rec = CO_TABLE - a.base + co * CO_SIZE;
  const block = (b: 1 | 2) => rec + BLOCKS + b * BLOCK_SIZE;
  const effect = (b: 1 | 2): PowerEffect => {
    const targets = TARGETS[a.u32(block(b) + 0x34)];
    return { effect: a.u8(block(b) + 0x30), colour: a.u8(block(b) + 0x31), ...(targets ? { targets } : {}) };
  };
  return {
    blackHole: a.u8(rec + NATION) === NATION_BLACK_HOLE,
    picture: pictureTiles(cells),
    palette: u16s(a.bytes, a.off(pp), 16),
    names: [text(a.u32(block(1))), text(a.u32(block(2)))],
    quotes: Array.from({ length: 6 }, (_, i) => text(a.u32(rec + QUOTES + i * 4))).filter((q) => q),
    effects: [effect(1), effect(2)],
  };
}

/** The picture's OBJ cells (`PICTURE_CELLS`) laid out as one block of tiles in rows of `PICTURE_COLS`. */
function pictureTiles(cells: Uint8Array): Uint8Array {
  const out = new Uint8Array(PICTURE_BYTES);
  let tile = 0;
  for (const [x, y, w, h] of PICTURE_CELLS)
    for (let ty = 0; ty < h; ty++)
      for (let tx = 0; tx < w; tx++, tile++) {
        const to = ((y / 8 + ty) * PICTURE_COLS + x / 8 + tx) * 32;
        out.set(cells.subarray(tile * 32, tile * 32 + 32), to);
      }
  return out;
}
