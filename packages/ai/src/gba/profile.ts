import type { GbaAiTypeRow, Unit } from '@awm/engine';
import { DsRng, mix } from '../ds/random.js';
import { rowOf, type Turn } from './context.js';

/**
 * A unit's mode (unit +0x0B, modes.md): the map's (AW2 byte 9 of the unit
 * line, AW1 always 0), else rolled once for the unit's life as the original
 * rolls a bought or factory unit (sub_08061178; AW1 0x08067B78).
 */

/** Salt of the mode roll's stream (the game's seed and the unit's id: the same mode all its life). */
const MODE = 12;
const NO_MODE = 255;

/** sub_08061178: mode i + 1 for the first threshold other than 255 above `rand % 100`; none → 1; no first threshold → 0 for soldiers. */
export function rollMode(row: GbaAiTypeRow, soldier: boolean, roll: number): number {
  if (row.modes[0] === NO_MODE) return soldier ? 0 : 1;
  const i = row.modes.findIndex((m) => m !== NO_MODE && m > roll);
  return i < 0 ? 1 : i + 1;
}

export function modeOf(t: Turn, u: Unit): number {
  if (u.aiMode !== undefined) return u.aiMode;
  const roll = new DsRng(mix(t.gameSeed, MODE, u.id)).below(100);
  return rollMode(rowOf(t, u.type), u.type === 'infantry' || u.type === 'mech', roll);
}
