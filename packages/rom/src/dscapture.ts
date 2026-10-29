import { u16s, type GbaRom } from './bytes.js';
import { lz77File, type NdsRom } from './nds.js';

/**
 * What Dual Strike shows over the map while a property is captured (sturmds
 * `src/game/main/units/capture_*.c`): a white card with the property (`PropertyPicture_Load`,
 * squashed as the points go up), the capturing army's soldier who jumps on it
 * (`CaptureArmyGfx_Load`), the points left, and the "CAPT!" banner once it is taken
 * (`CaptureDone_Draw`). Kept on the device with the battle kit, like everything read from a ROM.
 */
export interface CaptureKit {
  /** `/bmap/0bb`: 32x64 4-bit tiles in rows of 4 (OBJ 1D): one HQ per army (`ARMY_ORDER`), then city, base, airport, port, lab. */
  properties: Uint8Array[];
  /** The soldiers by army (`ARMY_ORDER`, files `0b4`-`0b8`): 16x32 frames of 4-bit tiles in rows of 2, one after the other. */
  soldiers: Uint8Array[];
  /** `/bmap/0b9`: 16 colours by army colour (0 neutral, then `ARMY_ORDER` + 1). */
  palettes: Uint16Array[];
  /** The card (64x64, tiles in rows of 8) then the banner (64x32), `/national` file of the first language. */
  text: Uint8Array;
  /** Their 16 colours (`/bmap/0ba`). */
  textPalette: Uint16Array;
  /** The sprites' animation files (main module): the soldier's, the property's, the card and banner's. */
  soldier: SpriteAnimation;
  property: SpriteAnimation;
  card: SpriteAnimation;
}

/** A sprite animation file of the main module (SPRITE_ANIM_HALFWORD_FILE), first OAM cell of each cell set. */
export interface SpriteAnimation {
  /** Cell sets: where the cell sits from the sprite's position, its size and first tile. */
  cells: SpriteCell[];
  /** Animations: (frames, cell set) steps up to the first command (the last one then holds). */
  animations: [number, number][][];
}

export interface SpriteCell {
  x: number;
  y: number;
  w: number;
  h: number;
  tile: number;
}

/** Animation files given to `SpriteAnim_Create` by `CapturePicture_Init` (US ROM). */
const SOLDIER_ANIM = 0x0214a568;
const PROPERTY_ANIM = 0x0214a618;
const CARD_ANIM = 0x0214a670;
/** `data_02168d30`: the soldier file by army style (0 and 1 are both Orange Star). */
const SOLDIER_FILES = 0x02168d30;
/** Overlay 0's table of the capture text file by language (`data_ov000_022f66c4`). */
const TEXT_FILES = 0x022f66c4;

const PROPERTY_BYTES = 0x400;
const PROPERTIES = 10;
const SOLDIER_FRAMES = 4;
const FRAME_BYTES = 0x100;
const TEXT_BYTES = 96 * 32;
const ARMY_COLOURS = 6;

/** OBJ sizes by shape (square, wide, tall) and size bits, in pixels. */
const OBJ_SIZES: [number, number][][] = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];

export function readDsCapture(nds: NdsRom): CaptureKit | undefined {
  const a = nds.arm9();
  const ov = nds.overlay(0);
  const name = (rom: GbaRom, ptr: number) => (rom.isPtr(ptr) ? rom.cString(rom.off(ptr), 4) : '');
  const properties = nds.file('bmap/0bb');
  const colours = nds.file('bmap/0b9');
  const textColours = nds.file('bmap/0ba');
  const textRaw = ov ? nds.file(`national/${name(ov, ov.u32(TEXT_FILES - ov.base))}`) : null;
  const text = textRaw && lz77File(textRaw);
  const soldier = readAnimation(a, SOLDIER_ANIM);
  const property = readAnimation(a, PROPERTY_ANIM);
  const card = readAnimation(a, CARD_ANIM);
  if (!properties || properties.length < PROPERTIES * PROPERTY_BYTES || !colours || colours.length < ARMY_COLOURS * 32) return undefined;
  if (!textColours || textColours.length < 32 || !text || text.length < TEXT_BYTES || !soldier || !property || !card) return undefined;
  const soldiers: Uint8Array[] = [];
  // Army styles 1-5 are the armies in `ARMY_ORDER`.
  for (let style = 1; style <= 5; style++) {
    const raw = nds.file(`bmap/${name(a, a.u32(SOLDIER_FILES - a.base + style * 4))}`);
    const gfx = raw && lz77File(raw);
    if (!gfx || gfx.length < SOLDIER_FRAMES * FRAME_BYTES) return undefined;
    soldiers.push(gfx.slice(0, SOLDIER_FRAMES * FRAME_BYTES));
  }
  return {
    properties: Array.from({ length: PROPERTIES }, (_, i) => properties.slice(i * PROPERTY_BYTES, (i + 1) * PROPERTY_BYTES)),
    soldiers,
    palettes: Array.from({ length: ARMY_COLOURS }, (_, i) => u16s(colours, i * 32, 16)),
    text: text.slice(0, TEXT_BYTES),
    textPalette: u16s(textColours, 0, 16),
    soldier,
    property,
    card,
  };
}

/**
 * Halfword 0: offset of the cell set table, halfword 1: of the animation table; both tables
 * hold halfword offsets from their own start and end where the first thing they point at begins.
 * A cell set is a count then 6-byte OAM entries; an animation is (frames, cell set) halfword
 * pairs, frames 0 starting a command.
 */
function readAnimation(rom: GbaRom, addr: number): SpriteAnimation | null {
  const at = addr - rom.base;
  const h = (o: number) => rom.u16(at + o);
  const cellTable = h(0);
  const animTable = h(2);
  const cellCount = (animTable - cellTable) >> 1;
  const animCount = (cellTable + h(cellTable) - animTable) >> 1;
  if (at < 0 || at >= rom.size || cellCount < 1 || cellCount > 64 || animCount < 1 || animCount > 64) return null;
  const cells: SpriteCell[] = [];
  for (let c = 0; c < cellCount; c++) {
    const set = cellTable + h(cellTable + c * 2);
    if (h(set) < 1) return null;
    const [attr0, attr1, attr2] = [h(set + 2), h(set + 4), h(set + 6)];
    const size = OBJ_SIZES[attr0 >> 14]?.[attr1 >> 14];
    if (!size) return null;
    cells.push({ x: ((attr1 & 0x1ff) << 23) >> 23, y: ((attr0 & 0xff) << 24) >> 24, w: size[0], h: size[1], tile: attr2 & 0x3ff });
  }
  const animations: [number, number][][] = [];
  for (let n = 0; n < animCount; n++) {
    const steps: [number, number][] = [];
    for (let o = animTable + h(animTable + n * 2); steps.length < 64 && h(o); o += 4) {
      if (h(o + 2) >= cellCount) return null;
      steps.push([h(o), h(o + 2)]);
    }
    if (!steps.length) return null;
    animations.push(steps);
  }
  return { cells, animations };
}
