import { playerAt, unitStats, type Unit } from '@awm/engine';
import { type Actor, type Outcome } from './context.js';
import { attackKind } from './kinds.js';
import { perform } from './perform.js';
import { manhattan } from './range.js';
import { occupant, reachable, reachCost } from './tiles.js';

/**
 * Missile silos for foot soldiers (ai_service.c AiUnit_LaunchSilo, the silo
 * branches of ai_foot.c, copowers/strike_find_best_site.c in its AI_FUNDS
 * mode): a silo is fired when the 3 HP blast is worth 9000 funds more to the
 * enemy than to the army.
 */

/** StrikeScore_FundsDamage with 30 HP of damage: the funds / 10 the blast takes off a unit. */
function blastValue(a: Actor, u: Unit, enemy: boolean): number {
  if (u.type === 'oozium') return 0;
  if (u.hp <= 10) return 2;
  const unarmed = attackKind(a.t.rules, u.type) === 'none';
  if (unarmed && enemy) return 2;
  const value = Math.floor(unitStats(a.t.rules, u.type).cost / 10) * (u.hp > 30 ? 30 : u.hp - 1);
  return unarmed ? Math.floor(value / 2) : value;
}

/**
 * Strike_FindBestSite(AI_FUNDS) for a soldier about to stand on `silo`: the
 * centre (row-major, first on ties) whose blast within 2 tiles is worth the
 * most to the enemy, net of the army's losses, if that is 9000 or more;
 * only units the team sees count, one more for an enemy on the centre.
 */
function strikeSite(a: Actor, silo: number): number | null {
  const { t } = a;
  const { s } = t;
  const seen = (idx: number) => (idx === silo ? a.u : occupant(a, idx));
  let best = -1;
  let bestScore = 0;
  for (let c = 0; c < s.tiles.length; c++) {
    let own = 0;
    let enemy = 0;
    const cx = c % s.width;
    const cy = Math.floor(c / s.width);
    for (let y = Math.max(0, cy - 2); y <= Math.min(s.height - 1, cy + 2); y++) {
      for (let x = Math.max(0, cx - 2); x <= Math.min(s.width - 1, cx + 2); x++) {
        const idx = y * s.width + x;
        const u = manhattan(t, c, idx) <= 2 ? seen(idx) : undefined;
        if (!u) continue;
        const foe = playerAt(s, u.owner).team !== t.view.team;
        if (foe) enemy += blastValue(a, u, true);
        else own += blastValue(a, u, false);
      }
    }
    const centre = seen(c);
    if (centre && playerAt(s, centre.owner).team !== t.view.team) enemy++;
    const net = enemy - own < 9000 ? 0 : enemy - own;
    if (net <= bestScore) continue;
    best = c;
    bestScore = net;
  }
  return best < 0 ? null : best;
}

/** Fire `silo` at the best site, if any is worth it. */
export function launchFrom(a: Actor, silo: number): Outcome {
  const site = strikeSite(a, silo);
  return site === null ? null : perform(a, silo, { type: 'launch', x: site % a.t.s.width, y: Math.floor(site / a.t.s.width) });
}

/** A free silo the soldier reaches this turn, by `better` on its walk cost (strict: the first wins ties). */
export function siloInReach(a: Actor, better: (cost: number, best: number) => boolean, start: number): number {
  let best = -1;
  let bestCost = start;
  for (const idx of reachable(a)) {
    if (a.t.s.tiles[idx]!.terrain !== 'silo' || occupant(a, idx) || !a.moves.ends.has(idx)) continue;
    if (!better(reachCost(a, idx), bestCost)) continue;
    best = idx;
    bestCost = reachCost(a, idx);
  }
  return best;
}

/** AiUnit_LaunchSilo (in the service step): the farthest free silo in reach. */
export function launchSilo(a: Actor): Outcome {
  if (a.u.type !== 'infantry' && a.u.type !== 'mech') return null;
  const silo = siloInReach(a, (c, b) => c > b, -1);
  return silo < 0 ? null : launchFrom(a, silo);
}
