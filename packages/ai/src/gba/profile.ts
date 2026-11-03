import type { GbaAiTypeRow, Unit, UnitTypeId } from '@awm/engine';
import { DsRng, mix } from '../ds/random.js';
import { rowOf, type GbaGame, type Turn } from './context.js';

/**
 * A unit's mode (unit +0x0B, modes.md): the map's (AW2 byte 9 of the unit
 * line, AW1 always 0), else rolled once for the unit's life as the original
 * rolls a bought or factory unit (sub_08061178; AW1 0x08067B78).
 */

/** Salt of the mode roll's stream (the game's seed and the unit's id: the same mode all its life). */
const MODE = 12;
const NO_MODE = 255;

/**
 * Types that get mode 0 when their first threshold is 255: AW2 tests the
 * type index `type − 1 ≤ 2` (sub_08061178: Infantry, Mech and Md Tank), AW1
 * the type itself `≤ 2` (0x08067B78: `ldrb [chosen, #6]; cmp #2`).
 */
const IDLE_WITHOUT_MODES: Record<GbaGame, readonly UnitTypeId[]> = { aw2: ['infantry', 'mech', 'mdTank'], aw1: ['infantry', 'mech'] };

/** sub_08061178: mode i + 1 for the first threshold other than 255 above `rand % 100`; none → 1; no first threshold → 0 for the types above, else 1. */
export function rollMode(row: GbaAiTypeRow, game: GbaGame, type: UnitTypeId, roll: number): number {
  if (row.modes[0] === NO_MODE) return IDLE_WITHOUT_MODES[game].includes(type) ? 0 : 1;
  const i = row.modes.findIndex((m) => m !== NO_MODE && m > roll);
  return i < 0 ? 1 : i + 1;
}

/** The mode of a unit, or of the unit a purchase is about to create (its id is the state's next one). */
export function modeOf(t: Turn, u: Pick<Unit, 'id' | 'type' | 'aiMode'>): number {
  if (u.aiMode !== undefined) return u.aiMode;
  const roll = new DsRng(mix(t.gameSeed, MODE, u.id)).below(100);
  return rollMode(rowOf(t, u.type), t.game, u.type, roll);
}
