import type { Ruleset } from '@awm/engine';
import { isInt, isObject } from '../../validate.js';
import { isCoId } from '../fields.js';
import { checkKnownCos, MAX_ARMIES, MIN_ARMIES } from '../maps.js';
import type { PlannedSeat, SeatPlan } from './types.js';

/** The seat plan of a battle between devices (docs/MATCHES.md § 13.1): who plays each army, and on which team. */

const MAX_TEAM = 3;

/** One planned seat: a human's CO is chosen by the person who takes it, so only a computer seat carries one. */
function checkPlannedSeat(raw: unknown): PlannedSeat | null {
  if (!isObject(raw) || (raw.by !== 'human' && raw.by !== 'computer') || !isInt(raw.team, 0, MAX_TEAM)) return null;
  const { by, team } = raw;
  if (by === 'human') return raw.co === undefined && raw.tagCo === undefined ? { by, team } : null;
  if ((raw.co !== undefined && !isCoId(raw.co)) || (raw.tagCo !== undefined && !isCoId(raw.tagCo))) return null;
  return { by, team, ...(raw.co !== undefined ? { co: raw.co } : {}), ...(raw.tagCo !== undefined ? { tagCo: raw.tagCo } : {}) };
}

/**
 * A plan as sent for a map of `armies` armies: one seat per army, at least two humans and two
 * teams, COs (at most 64 characters, or null) on computer seats only; else null. Whether the COs
 * exist is `checkPlanCos`'s, which needs the rules.
 */
export function checkSeatPlan(raw: unknown, armies: number): SeatPlan | null {
  if (!isInt(armies, MIN_ARMIES, MAX_ARMIES) || !Array.isArray(raw) || raw.length !== armies) return null;
  const plan = raw.map(checkPlannedSeat);
  const seats = plan.flatMap((s) => (s ? [s] : []));
  if (seats.length !== armies) return null;
  const humans = seats.filter((s) => s.by === 'human').length;
  return humans >= 2 && new Set(seats.map((s) => s.team)).size >= 2 ? seats : null;
}

/** The computer seats' COs and tag partners against a ruleset's: null when all are known. */
export function checkPlanCos(plan: SeatPlan, cos: Ruleset['cos']): string | null {
  for (const s of plan) {
    const bad = s.by === 'computer' ? checkKnownCos(cos, s.co ?? null, s.tagCo ?? null) : null;
    if (bad) return bad;
  }
  return null;
}
