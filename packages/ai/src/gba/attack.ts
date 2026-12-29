import { attackRange, battleSides, fixesBug, inBounds, isProperty, playerAt, resolveBattleWith, rollingLuck, seamWeapon, shownHp, structureAt, structureWeapon, tileIndex, type Unit, type UnitTypeId } from '@awm/engine';
import { strayPick } from '../level-options.js';
import { movedTo } from '../options.js';
import type { Outcome, Plan } from '../ds/context.js';
import { ringAround } from '../ds/range.js';
import { aiClass, isEnemy, mapUnit, reachCost, seenAt, starValue, tileOf, type Actor } from './context.js';
import { threatened } from './threat.js';

/**
 * The attack choice (sub_0805E718; AW1 0x080652B0), docs/research/gba-ai/attack.md:
 * every enemy the unit could hit this turn and its army sees is scored with
 * a forecast that draws luck, and the best strictly positive score wins
 * (the first target in row-major order on ties). The first thing most
 * handlers try: a unit that finds a target attacks and does nothing else.
 */

/** Neighbours in the order sub_08058CE8 / sub_08058BB4 try them: left, right, up, down. */
const SIDES: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/** Capture multipliers of a soldier's tile (attack.md § 3): HQ 32, factories 8, other properties 1. */
const CAPTURE_FACTOR: Partial<Record<string, number>> = { hq: 32, base: 8, airport: 8, port: 8 };

/**
 * sub_08058BB4 (sub_08058C54 around terrain): the side of the target to
 * strike from, an empty tile (or the unit's own) reachable this turn, valued
 * `stars × 10` (air 0) + 100 when no enemy can hit it; `≥` keeps the later
 * side. -1 when none.
 */
export function standTile(a: Actor, target: number): number {
  const { s } = a.t;
  const x = target % s.width;
  const y = Math.floor(target / s.width);
  const own = tileOf(a);
  let best = -1;
  let tile = -1;
  for (const [dx, dy] of SIDES) {
    if (!inBounds(s, x + dx, y + dy)) continue;
    const n = tileIndex(s, x + dx, y + dy);
    if (reachCost(a, n) < 0 || (n !== own && mapUnit(a, n))) continue;
    const v = starValue(a, n) + (threatened(a, n) ? 0 : 100);
    if (v >= best) {
      best = v;
      tile = n;
    }
  }
  return tile;
}

/**
 * AW1's class of a unit type (type record byte +0x0F, table 0x08282FCC),
 * which its attack score weighs targets and losses by; AW2 has no such
 * weight. The types AW1 lacks take 4, the class of all its air, naval and
 * heavy land units.
 */
type Aw1Class = 1 | 2 | 3 | 4;
const AW1_CLASS: Partial<Record<UnitTypeId, Aw1Class>> = { infantry: 1, mech: 1, recon: 1, apc: 1, tank: 2, artillery: 2, antiAir: 2, missiles: 3 };

/** AW1's weight of one HP% the attacker would lose, by its class (0x0811A884, whose entries 0 and 5 no type uses); AW2 weighs 6 for every unit. */
const AW1_LOSS_WEIGHT: Record<Aw1Class, number> = { 1: 31, 2: 34, 3: 37, 4: 41 };

const aw1Class = (type: UnitTypeId): Aw1Class => AW1_CLASS[type] ?? 4;

/** The score multiplier of a target (attack.md § 3 step 2; AW1 0x0805F954-0x0805FA92). */
function multiplier(a: Actor, e: Unit): number {
  const { s, rules, game } = a.t;
  const tile = s.tiles[tileIndex(s, e.x, e.y)]!;
  const direct = attackRange(s, rules, e)[1] === 1;
  let m: number;
  if ((e.type === 'infantry' || e.type === 'mech') && isProperty(tile.terrain) && (tile.owner === null || playerAt(s, tile.owner).team !== playerAt(s, e.owner).team)) {
    m = (CAPTURE_FACTOR[tile.terrain] ?? 1) * (Math.trunc((e.capture + shownHp(e.hp)) / 5) + 1) * 100;
  } else if (game === 'aw1') {
    m = 10 * (aw1Class(e.type) + 9) * (direct ? 10 : 15);
  } else {
    m = direct ? 100 : 150;
  }
  // AI class 2 (APC, T-Copter): AW2 doubles one whose second cargo slot is used (never: both carry one unit) and takes an
  // eighth of an empty one; AW1 tests that slot the other way round (×2 when it is free), so it doubles every one of them.
  // Fixed (`transportTarget`), an AW1 one is doubled by its load: the empty one then falls to the eighth.
  if (aiClass(rules, e.type) === 'transport') {
    const byLoad = game === 'aw1' && fixesBug(s, 'transportTarget');
    const doubled = byLoad ? e.cargo.length > 0 : (e.cargo.length > 1) === (game === 'aw2');
    if (doubled) m <<= 1;
    else if (e.cargo.length === 0) m >>= 3;
  }
  return m;
}

/**
 * sub_08058A2C (AW1 0x0805F914) after the forecast sub_08024F20 (luck
 * forced: attacker good and bad, then the defender's, from the unit's
 * stream): `dealt × (m >> 4) − w × lost`, w = 6 in AW2 and the attacker's
 * class weight in AW1; 0 when refused; null when the hit deals nothing (no
 * candidate). `dealt` and `lost` are the forecast's raw damage (struct field
 * +0x12, not capped to the HP left), with 50 as the floor of a kill and
 * added to a loss that destroys the attacker. The scan stores the result
 * with `strh` (AW1 0x0805F8C6, AW2 0x080589E2) after turning a negative one
 * into 0, and the pick reads it back with `ldrh`: it wraps modulo 65536.
 * A level that takes any trade (level-options.ts) is ours, not the ROM's: it
 * counts only the same raw damage dealt (so a hurt target keeps its
 * priority), with no cut-off, no loss and no wrap. A game that has the
 * wrap fixed (`scoreWrap`) keeps the whole score too.
 */
export function scoreAttack(a: Actor, stand: number, e: Unit): number | null {
  const { s, rules } = a.t;
  const at = movedTo(a.u, stand % s.width, Math.floor(stand / s.width));
  const sides = battleSides(s, rules, at, e);
  if (!sides) return null;
  // The mission's luck lock (engine luck.ts): AW1's estimate (0x0805F89D) calls the same strike routine as a real attack, so it
  // takes the locked damage and draws nothing; AW2's forecast (argument 1) is not affected by its flag and rolls as ever
  // (only games and maps from before 0.3.6 carry an AW2 lock).
  const [attacker, defender] = a.t.game === 'aw2' ? [rollingLuck(sides.attacker), rollingLuck(sides.defender)] : [sides.attacker, sides.defender];
  const r = resolveBattleWith(rules.base, attacker, defender, sides.canCounter, (range) => a.rng.below(range), sides.defenderFirst);
  if (r.defenderHpLost === 0) return null;
  const factor = multiplier(a, e) >> 4;
  const dealt = r.defenderHp === 0 ? Math.max(50, r.defenderHpLost) : r.defenderHpLost;
  if (a.t.options.anyTrade) return dealt * factor;
  const lost = r.attackerHpLost + (r.attackerHp === 0 ? 50 : 0);
  if (lost >= a.row.risk) return 0;
  const weight = a.t.game === 'aw1' ? AW1_LOSS_WEIGHT[aw1Class(a.u.type)] : 6;
  const score = Math.max(0, dealt * factor - weight * lost);
  return fixesBug(s, 'scoreWrap') ? score : score & 0xffff;
}

/** sub_08058744: tiles a direct unit can hit after moving (reach and one ring), or an indirect one's fire range from where it stands. */
function strikeArea(a: Actor): number[] {
  const { s, rules } = a.t;
  const [minR, maxR] = attackRange(s, rules, a.u);
  if (maxR === 0) return [];
  if (maxR === 1) {
    const reach = [...a.moves.reach.keys()];
    return [...reach, ...ringAround(a.t, reach)].sort((x, y) => x - y);
  }
  const out: number[] = [];
  for (let y = a.u.y - maxR; y <= a.u.y + maxR; y++) {
    for (let x = a.u.x - maxR; x <= a.u.x + maxR; x++) {
      const d = Math.abs(x - a.u.x) + Math.abs(y - a.u.y);
      if (d >= minR && d <= maxR && inBounds(s, x, y)) out.push(tileIndex(s, x, y));
    }
  }
  return out;
}

/**
 * AW2's terrain targets (pipe seams, Black Hole structures), score 1: struck
 * only when no unit scores more. AW1 has no such branch; a map that spares
 * them (MapDef.aiSparesSeams, the mission flag sub_08035000(player)[0x28])
 * skips them. The engine's terrain hits have no luck, so nothing is drawn.
 */
function terrainTarget(a: Actor, idx: number): boolean {
  const { s } = a.t;
  if (a.t.game !== 'aw2' || s.aiSparesSeams) return false;
  const tile = s.tiles[idx]!;
  return (tile.terrain === 'pipeSeam' && tile.hp > 0) || !!structureAt(s, idx % s.width, Math.floor(idx / s.width));
}

/** The score of a terrain target from `stand`: 1 when the unit has a weapon for it. */
function terrainScore(a: Actor, idx: number, stand: number): number {
  const { s, rules } = a.t;
  const at = movedTo(a.u, stand % s.width, Math.floor(stand / s.width));
  const st = structureAt(s, idx % s.width, Math.floor(idx / s.width));
  if (st) return (st.owner === null || isEnemy(a.t, st.owner)) && structureWeapon(rules, at, st) ? 1 : 0;
  return seamWeapon(rules, at) ? 1 : 0;
}

/** sub_080587FC + sub_0805878C: the best attack (or Easy's stray one, level-options.ts), or null. */
export function pickAttack(a: Actor): Outcome {
  const direct = attackRange(a.t.s, a.t.rules, a.u)[1] === 1;
  const own = tileOf(a);
  const stray = !!a.t.options.stray;
  let best = 0;
  let plan: Plan | null = null;
  const worth: Plan[] = [];
  for (const idx of strikeArea(a)) {
    const e = seenAt(a, idx);
    if (e ? !isEnemy(a.t, e.owner) : !terrainTarget(a, idx)) continue;
    const stand = direct ? standTile(a, idx) : own;
    if (stand < 0) continue;
    const v = e ? scoreAttack(a, stand, e) ?? 0 : terrainScore(a, idx, stand);
    if (v <= 0 || (v <= best && !stray)) continue;
    const p: Plan = { dest: stand, then: { type: 'attack', x: idx % a.t.s.width, y: Math.floor(idx / a.t.s.width) } };
    if (stray) worth.push(p);
    if (v > best) {
      best = v;
      plan = p;
    }
  }
  return plan && strayPick(a.t.options, a.rng, worth, plan);
}
