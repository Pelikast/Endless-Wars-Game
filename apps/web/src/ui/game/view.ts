/** What the pieces of the game's interface read to draw themselves. */
import type { GameState, Player, UnitTypeId } from '@awm/engine';
import type { Controller } from '../../game/controller.js';

export interface GameView {
  ctrl: Controller;
  /** CSS colour of player `owner`'s army. */
  color(owner: number): string;
  /** Numbers in the interface's language (funds, prices). */
  num: Intl.NumberFormat;
  /** The picture of a unit of player `owner`, drawn by the board's theme (data URL). */
  picture(type: UnitTypeId, owner: number): string;
}

/** Player `i` of the game; the engine keeps every index it hands out (owners, current) valid. */
export function playerAt(s: GameState, i: number): Player {
  const p = s.players[i];
  if (!p) throw new RangeError(`no player ${i}`);
  return p;
}

/** True while the player is in the middle of an order (a unit selected, a menu, a target): the top bar's commands wait. */
export function orderUnderway(ctrl: Controller): boolean {
  const kind = ctrl.mode.kind;
  return kind !== 'idle' && kind !== 'inspect' && kind !== 'structure';
}
