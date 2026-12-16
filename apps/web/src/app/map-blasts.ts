import { unitStats, type GameEvent, type TileState, type Unit } from '@awm/engine';
import { mapBlasts } from '../game/blasts.js';
import type { GameSession } from '../game/session.js';
import type { BoardView } from '../render/board.js';
import { blastAnimation } from '../render/explosion/pictures.js';
import { app } from './context.js';

/**
 * Plays on the board the explosions of an action that the battle screen does not show
 * (`shown`: the units it plays), with Dual Strike's effects when its battle kit has them.
 */
export function playBlasts(board: BoardView, session: GameSession, events: GameEvent[], before: ReadonlyMap<number, Unit>, tiles: readonly TileState[], shown: ReadonlySet<number>): void {
  const kit = app.battleKit?.explosions;
  for (const b of mapBlasts(events, session.state, before, tiles, shown, session.view())) {
    const sea = b.cause.kind === 'unit' && unitStats(session.rules, b.cause.type).unitClass === 'navy';
    board.blast(blastAnimation(kit, b.cause, sea), [b.x, b.y], b.unit);
  }
}
