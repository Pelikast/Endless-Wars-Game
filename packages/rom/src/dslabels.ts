import { codePath, followCode } from './armsig.js';
import { u16s } from './bytes.js';
import { animationFrames, readSpriteFile, tileBytesUsed, type SpriteObject } from './dsanim.js';
import { codeFile, laneName } from './dsnames.js';
import { lz77File, type NdsRom } from './nds.js';

/**
 * The labels Dual Strike pops up at a unit on the map (sturmds `ZoomSpriteTask_*`): "TRAP!" when
 * a move runs into a hidden enemy, "SUPPLY" when the day's repairs and supplies serve it
 * (`DailyRepair_Step`, `DailySupply_Step`), "REPAIR" for a Black Boat's. Kept with the battle kit.
 */
export interface LabelKit {
  /** 4-bit OBJ tiles (1D) of the language's `/national` file. */
  tiles: Uint8Array;
  palette: Uint16Array;
  cells: SpriteObject[][];
  /** (frames, cell set) of each animation until it stops: 0-1 trap, 2-3 supply, 4-5 repair; the odd ones point left. */
  animations: [number, number][][];
}

/**
 * `ZoomSpriteTask_Init` hands `SpriteAnim_Create` the labels' animation file (US 0x0214A69C, EU
 * 0x02149754) and calls `ZoomSprite_LoadGraphics`, which names the palette and reads the
 * `/national` file of the language from a table of five (US overlay 0 0x022F6688, EU main module
 * 0x0218B918; EU groups `014`-`018`). Both builds share the init's code.
 */
const INIT = 0x9beb5ad1;
const ANIMATION = codePath(INIT, { literal: 2 });
const PALETTE = codePath(INIT, { call: 2 }, { literal: 8 });
const TEXT_FILES = codePath(INIT, { call: 2 }, { literal: 12 });

/** The labels in language `lane`. */
export function readDsLabels(nds: NdsRom, lane = 0): LabelKit | undefined {
  const a = nds.arm9();
  const textName = laneName(nds, followCode(a, TEXT_FILES), lane);
  const raw = textName ? nds.file(`national/${textName}`) : null;
  const tiles = raw && lz77File(raw);
  const colours = codeFile(nds, PALETTE);
  const animation = followCode(a, ANIMATION);
  const file = animation === null ? null : readSpriteFile(a, animation);
  if (!tiles || !colours || colours.length < 32 || !file) return undefined;
  const animations = file.animations.map((_, i) => animationFrames(file, i));
  if (tileBytesUsed(file.sets) > tiles.length || animations.some((steps) => !steps.length)) return undefined;
  return { tiles, palette: u16s(colours, 0, 16), cells: file.sets, animations };
}
