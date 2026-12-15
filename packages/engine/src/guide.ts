import type { DialogueLine } from './dialogue.js';

/**
 * AW1 Field Training's guidance: the setup script of these maps runs the whole tutorial, saying Nell's
 * lines, waiting for the player's button presses and testing them, and answering a wrong one with a
 * correction ("No, not there."). The reader turns it into this graph of steps (packages/rom,
 * aw1guide.ts); the client walks it as the player acts. Presentation only: the engine never reads it,
 * and like the dialogue it is read from the player's ROM and stays on the device.
 */
export interface MapGuide {
  /** The steps; the guidance starts at the first. */
  nodes: GuideNode[];
}

/**
 * What the player does that the script can see: the A presses that select a unit (`select`, the
 * game's event 0x2C), pick where it goes (`move`) or whom it fires at (`target`, event 0x0F), the
 * commands of the unit menu (Fire 0x19, Wait 0x21, Capture 0x18, Join 0x1F, Supply 0x20, Load 0x1C,
 * Drop 0x1D and its tile 0x1E, Dive 0x1B, Surface 0x1A), the map menu opened (`menu`, 0x11) and End
 * (0x29).
 */
export type GuideInput = 'select' | 'move' | 'target' | 'fire' | 'wait' | 'capture' | 'join' | 'supply' | 'load' | 'drop' | 'dropTile' | 'dive' | 'surface' | 'menu' | 'end';

/**
 * - `say`: lines (Nell's, Olaf's), then `next`;
 * - `input`: waits for the player's next input and holds it (ops 0x12 then 0x1C);
 * - `test`: the held input's tile is one of `tiles` (absent: any; with `idle`, none of the player's
 *   units still waits for orders) → `ok`, else `wrong` (the script's tests, then op 0x1E);
 * - `on`: waits for one of these inputs (op 0x27's event table); the others go through untouched;
 * - `accept`: the held input is played (the script presses A for the player, op 0x11), then `next`;
 * - `enemy`: the other armies play their turn (ops 0x3C and 0x32), then `next` when it is the player's again;
 * - `end`: the guidance is over: the player plays freely.
 * An input the guidance holds and never accepts is refused: the game stays as it was.
 */
export type GuideNode =
  | { type: 'say'; lines: DialogueLine[]; next: number }
  | { type: 'input'; next: number }
  | { type: 'test'; tiles?: { x: number; y: number }[]; idle?: boolean; ok: number; wrong: number }
  | { type: 'on'; events: { input: GuideInput; next: number }[] }
  | { type: 'accept'; next: number }
  | { type: 'enemy'; next: number }
  | { type: 'end' };
