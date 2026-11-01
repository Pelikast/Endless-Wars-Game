import type { TerrainId } from '@awm/engine';
import type { BattleSpec } from '../../battle/spec.js';

/**
 * Which battle screen shows a fight, pure: the HD-2D battle when the board is the HD-2D one and
 * its theatre could be made, for fights its plinths know how to build; else the battle screen
 * of Dual Strike, as in the classic board. (Kept apart from the theatre: the classic board
 * decides without loading three.js.)
 */
type BattleStage = 'hd2d' | 'classic';

/** Tiles no unit stands on (a structure's parts): no plinth is made of them. */
const UNBUILT: ReadonlySet<TerrainId> = new Set(['structure']);

export function battleStage(hd2dBoard: boolean, theatreFailed: boolean, spec: BattleSpec): BattleStage {
  if (!hd2dBoard || theatreFailed) return 'classic';
  return spec.sides.some((s) => UNBUILT.has(s.terrain)) ? 'classic' : 'hd2d';
}
