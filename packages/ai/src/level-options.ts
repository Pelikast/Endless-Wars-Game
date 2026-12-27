import type { DsRng } from './ds/random.js';

/**
 * What a difficulty level changes in a computer player (levels.ts), read by
 * both engines: Dual Strike's (ds/) and the GBA one (gba/). Easy's handicaps
 * make it easier and quicker to beat, never more careful; Hard's options take
 * away the original's weaknesses. A field an engine has no such step for is
 * ignored by it (noted on the field).
 */
export interface LevelOptions {
  /** The game's seed, for a copy whose generator is not the game's own (a search's playout draws its own luck, search.ts). */
  game?: number;
  /** No power checks (DS AiPlayer_TryUsePower, GBA sub_0805DB70 never run). */
  noPowers?: boolean;
  /** Plain purchases: DS only its infantry step and general pick (AiTurn_RunEndActions steps 6 and 9); GBA only the soldier and composition steps. */
  plainBuys?: boolean;
  /** Dearest unit the general pick (DS) or the composition (GBA) may buy, in funds. */
  maxBuyCost?: number;
  /** No caution: neither engine draws its danger maps (DS as for a Strike army, GBA its threat bitmap), so no tile is avoided. */
  fearless?: boolean;
  /** Any trade: DS drops its refusal flags and the loss test, GBA its risk cut-off (row[0]) and the HP it would lose; GBA still counts the raw HP dealt. */
  anyTrade?: boolean;
  /** Chance in % that a unit strikes another target worth attacking than the best (drawn from the unit's stream). */
  stray?: number;
  /** GBA: the careful chance of every unit type is at least this (row[1]). */
  careful?: number;
  /** GBA: indirect units and soldiers always fire when they can (the original rolls row[0] for it). */
  steadyFire?: boolean;
  /** GBA: a unit in mode 0 hunts the enemies within this many turns of it instead of waiting for them to come in range. */
  wake?: number;
  /** GBA: the same for a soldier with nothing to capture. */
  soldierWake?: number;
  /** Plans amphibious operations where the enemy is out of reach by land (crossing/, read by ai.ts, not by the engines). No level sets it yet (docs/research/crossing.md). */
  crossing?: boolean;
}

/**
 * Easy's stray target: with `options.stray` % (a draw from the unit's
 * stream, only when the option is set and there is a choice), one of the
 * targets worth attacking at random instead of the best.
 */
export function strayPick<T>(options: LevelOptions, rng: DsRng, worth: T[], best: T): T {
  if (!options.stray || worth.length < 2 || rng.below(100) >= options.stray) return best;
  return worth[rng.below(worth.length)]!;
}
