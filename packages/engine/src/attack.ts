import { objectHpLost, resolveBattle, shownHp } from './combat.js';
import { fail } from './errors.js';
import { canSeeUnit, visibleTiles } from './fog.js';
import type { GameEvent } from './game.js';
import { defeat, routed } from './outcome.js';
import { addBattleCharge } from './powers.js';
import { activeBlock, attackRange, combatantFor, firepowerBonus, hasSkill, pickWeapon, sameTeam, unitStats } from './query.js';
import type { Ruleset } from './rules.js';
import { inBounds, tileAt, unitAt, type GameState, type Unit } from './state.js';
import { seamWeapon, structureAt, structureWeapon, type StructureState } from './structures.js';
import { removeUnit } from './units.js';

/** The Attack follow-up of a move: a unit, a map object or a pipe seam on (tx, ty). */
export function attack(s: GameState, rules: Ruleset, u: Unit, tx: number, ty: number, events: GameEvent[]): void {
  const dist = Math.abs(u.x - tx) + Math.abs(u.y - ty);
  const [minR, maxR] = attackRange(s, rules, u);
  if (dist < minR || dist > maxR) fail('target out of range');
  const target = unitAt(s, tx, ty);
  if (!target) {
    const st = structureAt(s, tx, ty);
    if (st) attackStructure(s, rules, u, st, events);
    else attackSeam(s, rules, u, tx, ty);
    return;
  }
  // The acting player's team must see the target (fog, dived Subs, hidden Stealths).
  const team = s.players[s.current]!.team;
  const vis = visibleTiles(s, rules, team);
  if (sameTeam(s, target.owner, u.owner) || !canSeeUnit(s, vis, team, target)) fail('no enemy there');
  const w = pickWeapon(rules, u, target, firepowerBonus(s, rules, u)) ?? fail('cannot attack that unit');
  const back = dist === 1 ? pickWeapon(rules, target, u, firepowerBonus(s, rules, target)) : null;
  const canCounter = !!back && unitStats(rules, target.type).minRange === 1;
  const atk = combatantFor(s, rules, u, w.chart, target.type);
  const def = combatantFor(s, rules, target, back?.chart ?? 0, u.type);
  // Counter Break (Sonja): the defender strikes first, the attacker answers.
  const first = hasSkill(s, target.owner, 'counterFirst');
  const { attackerHp, defenderHp, countered } = resolveBattle(rules.base, atk, def, canCounter, s.rng, first);
  if (w.weapon === 'primary') u.ammo--;
  if (countered && back?.weapon === 'primary') target.ammo--;
  const lostDef = shownHp(target.hp) - shownHp(defenderHp);
  const lostAtk = shownHp(u.hp) - shownHp(attackerHp);
  addBattleCharge(s, rules, u, lostAtk, target, lostDef);
  payWarBonds(s, rules, u, target, lostDef);
  payWarBonds(s, rules, target, u, lostAtk);
  s.stats.damageDealt[u.owner]! += lostDef;
  s.stats.damageDealt[target.owner]! += lostAtk;
  u.hp = attackerHp;
  target.hp = defenderHp;
  events.push({ type: 'battle', attacker: u.id, defender: target.id, attackerHp, defenderHp, countered });
  for (const dead of [target, u]) {
    if (dead.hp > 0) continue;
    const owner = dead.owner;
    removeUnit(s, dead, events, true);
    if (routed(s, owner)) defeat(s, rules, owner, dead === u ? target.owner : u.owner, events);
  }
}

/**
 * Sasha's War Bonds. DS Combat_RecordDamage runs DamageToFunds for both sides,
 * so a counter pays too: half the value of the shown HP `victim` lost, at its
 * owner's prices (Unit_GetValuePerHp: cost / 10 scaled by the CO's cost change).
 */
function payWarBonds(s: GameState, rules: Ruleset, earner: Unit, victim: Unit, shownLost: number): void {
  if (shownLost <= 0 || !hasSkill(s, earner.owner, 'damageToFunds')) return;
  const perHp = Math.floor(unitStats(rules, victim.type).cost / 10);
  const value = Math.floor((perHp * (100 + (activeBlock(s, victim.owner).costPercent ?? 0))) / 100);
  s.players[earner.owner]!.funds += Math.floor((value * shownLost * 50) / 100);
}

/** A pipe seam becomes a broken seam at 0 HP. Unlike a structure hit, this emits no event. */
function attackSeam(s: GameState, rules: Ruleset, u: Unit, x: number, y: number): void {
  const t = inBounds(s, x, y) ? tileAt(s, x, y) : fail('out of the map');
  if (t.terrain !== 'pipeSeam') fail('nothing to attack');
  const weapon = seamWeapon(rules, u) ?? fail('cannot attack the seam');
  const lost = objectHpLost(rules.base, combatantFor(s, rules, u, weapon.chart, u.type));
  if (weapon.weapon === 'primary') u.ammo--;
  t.hp = Math.max(0, t.hp - lost);
  if (t.hp === 0) t.terrain = 'brokenSeam';
}

function attackStructure(s: GameState, rules: Ruleset, u: Unit, st: StructureState, events: GameEvent[]): void {
  if (st.owner !== null && sameTeam(s, st.owner, u.owner)) fail('cannot attack an allied structure');
  const w = structureWeapon(rules, u, st) ?? fail('cannot attack that structure');
  const lost = objectHpLost(rules.base, combatantFor(s, rules, u, w.chart, u.type));
  if (w.weapon === 'primary') u.ammo--;
  st.hp = Math.max(0, st.hp - lost);
  events.push({ type: 'structureHit', structure: st.id, attacker: u.id, hp: st.hp });
  if (st.hp > 0) return;
  st.destroyed = true;
  // 1x1 objects leave plain ground (MapObject_DestroyMinicannon, ..._DestroyBlackCrystal); a Grand
  // Bolt weak point becomes Grand Bolt body; large ones stay as wreckage.
  if (st.width === 1 && st.height === 1 && st.type !== 'gboltWeakPoint') tileAt(s, st.x, st.y).terrain = 'plain';
  events.push({ type: 'structureDestroyed', structure: st.id });
  if (st.owner !== null && routed(s, st.owner)) defeat(s, rules, st.owner, u.owner, events);
}
