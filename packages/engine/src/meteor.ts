import { fixesBug } from './bug-fixes.js';
import { actingVision } from './fog.js';
import type { PlayerIndex } from './ids.js';
import { sameTeam, unitCost, unitStats } from './query.js';
import { rollMod } from './rng.js';
import type { Ruleset } from './rules.js';
import { inBounds, tileIndex, type GameState, type Unit } from './state.js';

/** Where the GBA games aim Sturm's meteor; AW2 aims its missile silos with the same routine. */

/**
 * The centres both games try: the enemies' slots, army by army. A carried unit is one, on its boarding tile,
 * unless the game has this bug fixed (`phantomCargo`).
 */
function meteorCentres(s: GameState, owner: PlayerIndex): Unit[] {
  const phantoms = !fixesBug(s, 'phantomCargo');
  return s.units.filter((u) => (phantoms || u.carriedBy === null) && !sameTeam(s, u.owner, owner)).sort((x, y) => x.owner - y.owner);
}

/**
 * AW1's meteor (0x08063308): one of three aims drawn at random, the strike
 * centred on an enemy unit, units at 1 HP or less left out, own units
 * subtracted once. 0: funds (cost / 10 x HP), 1: HP, 2: funds with
 * indirect-fire units counted twice (PickMeteorTargetByValue 0x0806334C and
 * its two variants). The sums read the drawn units, which hold none on board.
 */
export function aw1MeteorSite(s: GameState, rules: Ruleset, owner: PlayerIndex): [number, number] | null {
  const mode = rollMod(s.rng, 3);
  let best: [number, number] | null = null;
  let bestScore = 0;
  for (const c of meteorCentres(s, owner)) {
    let score = 0;
    for (const u of s.units) {
      if (u.carriedBy !== null || u.hp <= 10 || Math.abs(u.x - c.x) + Math.abs(u.y - c.y) > 2) continue;
      const st = unitStats(rules, u.type);
      const value = mode === 1 ? u.hp : Math.floor(st.cost / 10) * u.hp * (mode === 2 && st.minRange > 1 ? 2 : 1);
      score += sameTeam(s, u.owner, owner) ? -value : value;
    }
    if (score > bestScore) {
      bestScore = score;
      best = [c.x, c.y];
    }
  }
  return best;
}

/**
 * The centre AW2 picks among `centres` for the army of `owner`, whose sight is `vis` (sub_0805C290). `aim` is
 * the routine drawn: 0 HP x price / 100 (sub_0805C2DC), 1 HP (sub_0805C514), 2 HP x price / 100 with
 * indirect units twice (sub_0805C720). The radius-2 diamond (sub_0801F9C0) counts the units the army sees,
 * over 10 HP and not dived Subs: enemies add their value, the team's own take it away. The price is the one
 * the acting army's CO pays, whoever owns the unit (sub_08042C9C). The highest sum above 0 wins, the first
 * centre on a tie.
 */
export function aw2BlastTarget(s: GameState, rules: Ruleset, owner: PlayerIndex, aim: number, centres: readonly Unit[], vis: Uint8Array): Unit | null {
  const value = (u: Unit): number => {
    if (aim === 1) return u.hp;
    const twice = aim === 2 && unitStats(rules, u.type).minRange > 1 ? 2 : 1;
    return u.hp * Math.trunc(unitCost(s, rules, owner, u.type) / 100) * twice;
  };
  const counted = s.units.filter(
    (u) => u.carriedBy === null && u.hp > 10 && !(u.type === 'sub' && u.dived) && inBounds(s, u.x, u.y) && vis[tileIndex(s, u.x, u.y)] === 1,
  );
  let best: Unit | null = null;
  let bestScore = 0;
  for (const c of centres) {
    let score = 0;
    for (const u of counted) {
      if (Math.abs(u.x - c.x) + Math.abs(u.y - c.y) <= 2) score += sameTeam(s, u.owner, owner) ? -value(u) : value(u);
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** AW2's meteor (called at 0x080448EE with the visibility test on): the silos' routine, its aim drawn first. */
export function aw2MeteorSite(s: GameState, rules: Ruleset, owner: PlayerIndex): [number, number] | null {
  const aim = rollMod(s.rng, 3);
  const target = aw2BlastTarget(s, rules, owner, aim, meteorCentres(s, owner), actingVision(s, rules, owner));
  return target ? [target.x, target.y] : null;
}
