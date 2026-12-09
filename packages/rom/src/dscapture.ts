import { codePath, followCode } from './armsig.js';
import { u16s, type GbaRom } from './bytes.js';
import { readSpriteFile } from './dsanim.js';
import { bmapFile, bmapName, codeFile, laneName } from './dsnames.js';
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
  /** The card (64x64, tiles in rows of 8) then the banner (64x32), the language's `/national` file. */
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

/**
 * Where the main module's code names the capture's files (`docs/research/regions.md` § 8.5).
 * `CapturePicture_Init` gives `SpriteAnim_Create` the soldier's, the property's and the card's
 * animation files; the European build compiled it anew (other literal pools), so it is reached
 * there by its own signature (US 0x020EC5CC, EU 0x020EF688). The card's file is also the first
 * load of a function both builds share.
 */
const INIT_US = 0x26717222;
const INIT_EU = 0xfee0bcc2;
const SOLDIER_ANIM = [
  codePath(INIT_US, { literal: 6 }),
  codePath(INIT_EU, { literal: 2 }),
];
const PROPERTY_ANIM = [
  codePath(INIT_US, { literal: 8 }),
  codePath(INIT_EU, { literal: 4 }),
];
const CARD_ANIM = codePath(0x80166791, { literal: 0 });
/** The card's colours (`/bmap/0ba`, EU `0c5`), named by `CapturePicture_Init`. */
const TEXT_PALETTE = [
  codePath(INIT_US, { literal: 5 }),
  codePath(INIT_EU, { literal: 1 }),
];
/**
 * The `/national` file of the card by language: five names indexed by the language byte (US
 * overlay 0 0x022F66C4, read by `CapturePicture_Init`; EU main module 0x0218B954, read by the
 * function the European init calls for it, 0x020EF318).
 */
const TEXT_FILES = [
  codePath(INIT_US, { literal: 3 }),
  codePath(0xfa391c17, { literal: 2 }),
];
/** `data_02168d30` (EU 0x02186764): the soldier file by army style (0 and 1 are both Orange Star), read by `CaptureArmyGfx_Load`. */
const SOLDIER_FILES = [
  codePath(0x82f90acb, { literal: 4 }),
  codePath(0x5cc7b5a6, { literal: 4 }),
];
/** `PropertyPicture_Load`: the properties' tiles (`/bmap/0bb`, EU `0c6`) and the army colours (`0b9`, EU `0c4`). */
const PROPERTY_FILES = codePath(0x61655c85, { literal: 4 });
const ARMY_PALETTES = codePath(0x61655c85, { literal: 5 });

const PROPERTY_BYTES = 0x400;
const PROPERTIES = 10;
const SOLDIER_FRAMES = 4;
const FRAME_BYTES = 0x100;
const TEXT_BYTES = 96 * 32;
const ARMY_COLOURS = 6;

/**
 * The capture in language `lane`. The Italian build draws three property kinds' banner from
 * another file (`/national/01e`, a different word ending): the kit keeps the language's own.
 */
export function readDsCapture(nds: NdsRom, lane = 0): CaptureKit | undefined {
  const a = nds.arm9();
  const properties = codeFile(nds, PROPERTY_FILES);
  const colours = codeFile(nds, ARMY_PALETTES);
  const textColours = codeFile(nds, ...TEXT_PALETTE);
  const textName = laneName(nds, followCode(a, ...TEXT_FILES), lane);
  const textRaw = textName ? nds.file(`national/${textName}`) : null;
  const text = textRaw && lz77File(textRaw);
  const soldier = readAnimation(a, followCode(a, ...SOLDIER_ANIM));
  const property = readAnimation(a, followCode(a, ...PROPERTY_ANIM));
  const card = readAnimation(a, followCode(a, CARD_ANIM));
  const soldierFiles = followCode(a, ...SOLDIER_FILES);
  if (!properties || properties.length < PROPERTIES * PROPERTY_BYTES || !colours || colours.length < ARMY_COLOURS * 32) return undefined;
  if (!textColours || textColours.length < 32 || !text || text.length < TEXT_BYTES || !soldier || !property || !card || soldierFiles === null) return undefined;
  const soldiers: Uint8Array[] = [];
  // Army styles 1-5 are the armies in `ARMY_ORDER`.
  for (let style = 1; style <= 5; style++) {
    const name = a.isPtr(soldierFiles) ? bmapName(a, a.u32(a.off(soldierFiles) + style * 4)) : null;
    const raw = name ? bmapFile(nds, name) : null;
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

/** An animation file as the capture uses it: the first object of each cell set, steps up to the first command. */
function readAnimation(rom: GbaRom, addr: number | null): SpriteAnimation | null {
  const file = addr === null ? null : readSpriteFile(rom, addr);
  if (!file || file.sets.some((set) => !set.length)) return null;
  const cells = file.sets.map((set) => {
    const { x, y, w, h, tile } = set[0]!;
    return { x, y, w, h, tile };
  });
  const animations: [number, number][][] = [];
  for (const steps of file.animations) {
    const end = steps.findIndex(([duration]) => !duration);
    const shown = end < 0 ? steps : steps.slice(0, end);
    if (!shown.length) return null;
    animations.push(shown);
  }
  return { cells, animations };
}
