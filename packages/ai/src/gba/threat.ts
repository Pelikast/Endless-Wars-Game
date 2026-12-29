import { attackRange, COVER, hasSkill, inBounds, movePoints, tileIndex, unitStats, type Unit, type UnitStats, type UnitTypeId } from '@awm/engine';
import { fillMoves, ringAround } from '../ds/range.js';
import { countsPhantoms, isEnemy, mapUnit, readsCarried, searchClass, sides, visibleEnemies, type Actor, type Turn } from './context.js';

/**
 * The threat bitmap (sub_08062474 / sub_08062560; AW1 0x08068E18): every
 * tile some enemy the army sees could hit this turn, for the enemies whose
 * type threatens the acting unit's. Presence only, no damage values
 * (attack.md § 5). Each enemy's tiles are worked out once per decision.
 */

/** The class bits of the type table (+0x1D; AW1 +0x17). */
const AIR = 1;
const SHIP = 2;
const LAND = 4;
const SUB = 8;

/**
 * The classes each type threatens (type table +0x1C; AW1 +0x16), the same in both games. A table of its own, not the
 * damage table: an Infantry threatens nothing, an APC the ground without a weapon, no machine gun counts, and a
 * Battleship threatens air units it cannot fire on.
 */
const THREATENS: Partial<Record<UnitTypeId, number>> = {
  infantry: 0, mech: LAND, recon: LAND, tank: LAND, mdTank: LAND, neotank: LAND, apc: LAND,
  artillery: LAND | SHIP, rockets: LAND | SHIP, antiAir: LAND | AIR, missiles: AIR,
  fighter: AIR, bomber: LAND | SHIP, bCopter: LAND | SHIP, tCopter: 0,
  battleship: LAND | SHIP | AIR, cruiser: SUB, sub: SHIP | SUB, lander: 0,
};

function classBit(type: UnitTypeId, st: UnitStats): number {
  const cls = searchClass(st);
  if (cls === 'sea') return type === 'sub' ? SUB : SHIP;
  return cls === 'air' ? AIR : LAND;
}

/**
 * The move and max range the bitmap gives a unit: the base ones in AW1 (unit table +0x0C, +0x11), those of the **acting**
 * army's CO in AW2, for an enemy too (sub_08042D1C, sub_08042D50 called with the acting army, 0x030033EC).
 */
function figures(t: Turn, u: Unit): { move: number; maxRange: number } {
  if (t.game === 'aw1') return unitStats(t.rules, u.type);
  const ours = { ...u, owner: t.me };
  return { move: movePoints(t.s, t.rules, ours), maxRange: attackRange(t.s, t.rules, ours)[1] };
}

/**
 * The tiles one enemy can hit. A max range of exactly 1 (AW1 0x08068FC4, AW2 0x08062622): its reach (stopped by our
 * units, its fuel never read) and the ring around it. Any other: that range from where it stands, without the min
 * range, so an APC (range 0) holds its own tile only. AW1 (0x0806900C) floods it as a Fighter, which the army's
 * weather slows (half as far in snow); AW2 (0x0806267A) takes the whole disc.
 */
function hitTiles(t: Turn, e: Unit): Uint8Array {
  let out = t.enemyReach.get(e.id);
  if (out) return out;
  const { s } = t;
  out = new Uint8Array(s.width * s.height);
  const { move, maxRange } = figures(t, e);
  const direct = maxRange === 1;
  if (!direct && t.game === 'aw2') {
    for (let y = e.y - maxRange; y <= e.y + maxRange; y++) {
      for (let x = e.x - maxRange; x <= e.x + maxRange; x++) {
        if (Math.abs(x - e.x) + Math.abs(y - e.y) <= maxRange && inBounds(s, x, y)) out[tileIndex(s, x, y)] = 1;
      }
    }
  } else {
    const inside: number[] = [];
    const from = tileIndex(s, e.x, e.y);
    const flood = direct ? fillMoves(t, e, from, move, true) : fillMoves(t, { ...e, type: 'fighter' }, from, maxRange, false);
    flood.forEach((c, i) => {
      if (c >= 0) inside.push(i);
    });
    for (const i of inside) out[i] = 1;
    if (direct) for (const i of ringAround(t, inside)) out[i] = 1;
  }
  t.enemyReach.set(e.id, out);
  return out;
}

/**
 * The original's filter before an enemy is flooded (AW1 0x080690C8, AW2 sub_08062730): its plain distance to the
 * acting unit is at most that unit's limit plus its own limit and 1 (max range exactly 1) or plus its max range (any
 * other, an APC's 0 included), a limit being min(move, fuel) (AW1 0x0805F1F8, AW2 sub_08058224).
 */
function withinReach(a: Actor, e: Unit): boolean {
  const limit = (u: Unit) => Math.min(figures(a.t, u).move, u.fuel);
  const { maxRange } = figures(a.t, e);
  return Math.abs(a.u.x - e.x) + Math.abs(a.u.y - e.y) <= limit(a.u) + (maxRange === 1 ? limit(e) + 1 : maxRange);
}

/**
 * AW1's threat map asks IsCellVisibleToPlayer (0x08068F08) with the enemy's player number: the vision plane stays the
 * computer's, but in a wood or reef of it the CO's sight into hiding places is read from the enemy. What our own such
 * sight shows there counts only with a unit of the team beside it (the deciding one is off the unit map) or an air unit
 * on it.
 */
function hiddenFromThreats(a: Actor, e: Unit): boolean {
  const { s, rules } = a.t;
  const idx = tileIndex(s, e.x, e.y);
  if (a.t.game !== 'aw1' || !s.fog || !COVER.has(s.tiles[idx]!.terrain) || hasSkill(s, e.owner, 'piercingVision')) return false;
  const there = mapUnit(a, idx);
  if (there && searchClass(unitStats(rules, there.type)) === 'air') return false;
  return !sides(a, idx).some((n) => {
    const beside = mapUnit(a, n);
    return beside !== undefined && !isEnemy(a.t, beside.owner);
  });
}

/**
 * The acting unit's threat bitmap: tiles an enemy whose type threatens its
 * class (type table +0x1C & +0x1D; AW1 +0x16 & +0x17, 0x08068F64) and stands
 * near enough could hit; none at a fearless level (level-options.ts). The masks
 * go by type, so a dived Sub is as exposed as a surfaced one.
 *
 * AW2 skips a carried enemy (bit 0x08 of its flag byte, 0x080625C4). AW1 only
 * skips a byte equal to 8 (0x08068F6E), and a unit loaded in play reads 0x0B
 * for as long as it rides, so its phantom threatens from the boarding tile
 * (visibleEnemies) unless the game asks for its bugs fixed.
 */
export function threatOf(a: Actor): Uint8Array {
  if (a.threat) return a.threat;
  const out = new Uint8Array(a.t.s.width * a.t.s.height);
  a.threat = out;
  if (a.t.options.fearless) return out;
  const own = classBit(a.u.type, a.st);
  for (const e of visibleEnemies(a.t, countsPhantoms(a.t))) {
    if (readsCarried(a.t, e) || !((THREATENS[e.type] ?? 0) & own) || !withinReach(a, e) || hiddenFromThreats(a, e)) continue;
    const tiles = hitTiles(a.t, e);
    for (let i = 0; i < out.length; i++) if (tiles[i]) out[i] = 1;
  }
  return out;
}

export const threatened = (a: Actor, idx: number) => threatOf(a)[idx] === 1;
