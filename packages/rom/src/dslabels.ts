import { u16s, type GbaRom } from './bytes.js';
import { animationFrames, readSpriteFile, tileBytesUsed, type SpriteObject } from './dsanim.js';
import { dsModules } from './dsmodules.js';
import { lz77File, type NdsRom } from './nds.js';

/**
 * The labels Dual Strike pops up at a unit on the map (sturmds `ZoomSpriteTask_*`): "TRAP!" when
 * a move runs into a hidden enemy, "SUPPLY" when the day's repairs and supplies serve it
 * (`DailyRepair_Step`, `DailySupply_Step`), "REPAIR" for a Black Boat's. Kept with the battle kit.
 */
export interface LabelKit {
  /** 4-bit OBJ tiles (1D) of the first language's `/national` file. */
  tiles: Uint8Array;
  palette: Uint16Array;
  cells: SpriteObject[][];
  /** (frames, cell set) of each animation until it stops: 0-1 trap, 2-3 supply, 4-5 repair; the odd ones point left. */
  animations: [number, number][][];
}

/** `ZoomSpriteTask_Init`'s animation file, `ZoomSprite_LoadGraphics`' palette name and text files by language (US ROM). */
const ANIMATION = 0x0214a69c;
const PALETTE_NAME = 0x02166cdc;
const TEXT_FILES = 0x022f6688;

export function readDsLabels(nds: NdsRom): LabelKit | undefined {
  const a = nds.arm9();
  const ov = dsModules(nds)?.data ?? null;
  const name = (rom: GbaRom, at: number) => rom.cString(at - rom.base, 4);
  const textName = ov && ov.isPtr(ov.u32(TEXT_FILES - ov.base)) ? ov.cString(ov.off(ov.u32(TEXT_FILES - ov.base)), 4) : '';
  const raw = textName ? nds.file(`national/${textName}`) : null;
  const tiles = raw && lz77File(raw);
  const colours = nds.file(`bmap/${name(a, PALETTE_NAME)}`);
  const file = readSpriteFile(a, ANIMATION);
  if (!tiles || !colours || colours.length < 32 || !file) return undefined;
  const animations = file.animations.map((_, i) => animationFrames(file, i));
  if (tileBytesUsed(file.sets) > tiles.length || animations.some((steps) => !steps.length)) return undefined;
  return { tiles, palette: u16s(colours, 0, 16), cells: file.sets, animations };
}
