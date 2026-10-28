import { objectTarget, resolveBattle, shownHp } from './combat.js';
import { fail } from './errors.js';
import { canSeeUnit, visibleTiles } from './fog.js';
import type { GameEvent } from './game.js';
import { defeat, routed } from './outcome.js';
import { addBattleCharge } from './powers.js';
import { attackRange, combatantFor, firepowerBonus, hasSkill, pickWeapon, sameTeam, unitStats } from './query.js';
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
  const first = canCounter && hasSkill(s, target.owner, 'counterFirst');
  const atk = combatantFor(s, rules, u, w.chart, target.type);
  const def = combatantFor(s, rules, target, back?.chart ?? 0, u.type);
  // Counter Break (Sonja): the defender strikes first, the attacker answers.
  const r = first ? resolveBattle(rules.base, def, atk, true, s.rng) : resolveBattle(rules.base, atk, def, canCounter, s.rng);
  const attackerHp = first ? r.defenderHp : r.attackerHp;
  const defenderHp = first ? r.attackerHp : r.defenderHp;
  const countered = first || r.countered;
  if (w.weapon === 'primary') u.ammo--;
  if (countered && back?.weapon === 'primary') target.ammo--;
  const lostDef = shownHp(target.hp) - shownHp(defenderHp);
  const lostAtk = shownHp(u.hp) - shownHp(attackerHp);
  addBattleCharge(s, rules, u, lostAtk, target, lostDef);
  if (hasSkill(s, u.owner, 'damageToFunds')) {
    s.players[u.owner]!.funds += Math.floor((lostDef * unitStats(rules, target.type).cost) / 10 / 2);
  }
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

/** A pipe seam becomes a broken seam at 0 HP. Unlike a structure hit, this emits no event. */
function attackSeam(s: GameState, rules: Ruleset, u: Unit, x: number, y: number): void {
  const t = inBounds(s, x, y) ? tileAt(s, x, y) : fail('out of the map');
  if (t.terrain !== 'pipeSeam') fail('nothing to attack');
  const weapon = seamWeapon(rules, u) ?? fail('cannot attack the seam');
  const atk = combatantFor(s, rules, u, weapon.chart, u.type);
  const r = resolveBattle(rules.base, atk, objectTarget(atk, t.hp), false, s.rng);
  if (weapon.weapon === 'primary') u.ammo--;
  t.hp = r.defenderHp;
  if (t.hp <= 0) {
    t.terrain = 'brokenSeam';
    t.hp = 0;
  }
}

function attackStructure(s: GameState, rules: Ruleset, u: Unit, st: StructureState, events: GameEvent[]): void {
  if (st.owner !== null && sameTeam(s, st.owner, u.owner)) fail('cannot attack an allied structure');
  const w = structureWeapon(rules, u, st) ?? fail('cannot attack that structure');
  const atk = combatantFor(s, rules, u, w.chart, u.type);
  const r = resolveBattle(rules.base, atk, objectTarget(atk, st.hp), false, s.rng);
  if (w.weapon === 'primary') u.ammo--;
  st.hp = Math.max(0, r.defenderHp);
  events.push({ type: 'structureHit', structure: st.id, attacker: u.id, hp: st.hp });
  if (st.hp > 0) return;
  st.destroyed = true;
  // 1x1 objects leave plain ground (MapObject_DestroyMinicannon, ..._DestroyBlackCrystal); a Grand
  // Bolt weak point becomes Grand Bolt body; large ones stay as wreckage.
  if (st.width === 1 && st.height === 1 && st.type !== 'gboltWeakPoint') tileAt(s, st.x, st.y).terrain = 'plain';
  events.push({ type: 'structureDestroyed', structure: st.id });
  if (st.owner !== null && routed(s, st.owner)) defeat(s, rules, st.owner, u.owner, events);
}
