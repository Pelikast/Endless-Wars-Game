import { type TerrainId, type Unit } from '@awm/engine';
import { captureTarget, claimsLandmass } from './board.js';
import { newActor, type Actor, type Turn } from './context.js';
import { fillOverTurns } from './range.js';
import { searchMove } from './targets.js';

/**
 * The capture site a foot soldier heads for (AiFoot_HeadForCaptureSite),
 * and the ride it asks for on the way (MapUnit.transportWanted), shared by
 * the soldiers, the transports and the purchases.
 */

/** Terrain_IsHqBaseAirportPortOrTower. */
export const MAJOR: readonly TerrainId[] = ['hq', 'base', 'airport', 'port', 'comTower'];

/**
 * AiFoot_HeadForCaptureSite's choice: the property fewest turns away (the
 * big ones count half a turn less), the longer walk on ties, later on full
 * ties; claimed sites are left to others unless `allowClaimed`. The score is
 * twice the turns, less one for a big one.
 */
export function captureSiteFor(a: Actor, allowClaimed: boolean): { idx: number; score: number } | null {
  const { s } = a.t;
  const map = fillOverTurns(a.t, a.u, a.usable, searchMove(a));
  let best: number | null = null;
  let bestScore = 0x7fff;
  let bestRange = -1;
  for (let idx = 0; idx < map.turns.length; idx++) {
    if (map.turns[idx]! < 0 || !captureTarget(a.t, idx) || (!allowClaimed && a.t.claims[idx]! !== 0)) continue;
    const score = 2 * map.turns[idx]! - (MAJOR.includes(s.tiles[idx]!.terrain) ? 1 : 0);
    if (score > bestScore || (score === bestScore && bestRange > map.cost[idx]!)) continue;
    best = idx;
    bestScore = score;
    bestRange = map.cost[idx]!;
  }
  return best === null ? null : { idx: best, score: bestScore };
}

/**
 * MapUnit.transportWanted as AiFoot_HeadForCaptureSite leaves it, for the
 * purchases: 1 (an APC) when the site to take is more than two turns away,
 * 2 (a T-Copter or a boat) when there is none; hurt soldiers ask for
 * nothing. The original keeps it from the soldier's move; without memory it
 * is worked out again.
 */
function footTransportWish(t: Turn, u: Unit): number {
  if (u.carriedBy !== null || u.hp < 61 || claimsLandmass(t, u)) return 0;
  const site = captureSiteFor(newActor(t, u), true);
  if (!site) return 2;
  return site.score >> 1 > 2 ? 1 : 0;
}

/**
 * MapUnit.transportWanted of an own unit: what a phase set this decision
 * (AiTurn_ClaimCaptureTargets), else, once a foot soldier has had its turn
 * (acted or stayed), what its capture-site step leaves; 0 before (the
 * original clears it at the start of the turn).
 */
export function wishOf(t: Turn, u: Unit): number {
  const known = t.wishes.get(u.id);
  if (known !== undefined) return known;
  if (!(u.done || t.stayed.has(u.id)) || (u.type !== 'infantry' && u.type !== 'mech')) return 0;
  const w = footTransportWish(t, u);
  t.wishes.set(u.id, w);
  return w;
}

