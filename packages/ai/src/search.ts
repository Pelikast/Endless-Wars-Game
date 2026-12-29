import { actingVision, ActionError, applyAction, canSeeUnit, cloneData, playerAt, sameTeam, seedRng, withoutMemo, type Action, type GameState, type Ruleset } from '@awm/engine';
import type { AiBehaviour } from './ds/context.js';
import { gameSeed, mix } from './ds/random.js';
import { dsNextAction } from './ds/turn.js';
import { evaluate } from './evaluate.js';
import { objectiveMoves } from './objective-moves.js';

/**
 * The upper levels' look-ahead on top of a computer player (Dual Strike's or
 * the GBA one): its own move and a few others are each played out to the end
 * of the turn and through the opponents' next one, the opponents by the
 * Normal player, and the move that leaves the best position (evaluate.ts) is
 * kept.
 *
 * It plays fair and stays deterministic: the playouts only hold the enemy
 * units the team sees, and draw their luck from a generator seeded by the
 * state (never the game's own, which would tell the real luck to come); the
 * computer players inside keep the game's seed, so every unit keeps its
 * standing orders.
 */

/** A computer player: its next action, `game` being the seed it keeps in a playout's copy (the state's own when absent). */
export type Policy = (s: GameState, rules: Ruleset, game?: number) => Action;

export interface Search {
  /** Behaviours whose own move is a candidate besides the level's. */
  alternatives: AiBehaviour[];
  /** Units set aside one after the other, each time taking the level's move for the next unit as a candidate. */
  others: number;
}

/** Salt of the playouts' luck. */
const LUCK = 5;
/** Actions a playout may take before it is scored anyway (a turn rarely takes a hundred). */
const PLAYOUT_CAP = 400;

const searchable = (a: Action) => a.type === 'move' || a.type === 'power' || a.type === 'tagPower';

/**
 * The moves worth comparing: the level's own first, then what Dual Strike's
 * other behaviours would do, then the level's move for other units first
 * (which unit acts first matters as much as what it does), then a move
 * straight at each mission objective (the originals' moves never aim at
 * one). Purchases, swaps and the end of the turn are not searched.
 */
function candidates(s: GameState, rules: Ruleset, search: Search, own: Policy, game: number): Action[] {
  const first = own(s, rules, game);
  const out = [first];
  if (!searchable(first)) return out;
  // The same order with another memory (engine gbaai.ts) is the same candidate: the level's own, which keeps it, stands.
  const keyOf = (a: Action) => JSON.stringify(withoutMemo(a));
  const seen = new Set([keyOf(first)]);
  const add = (a: Action) => {
    const key = keyOf(a);
    if (!searchable(a) || seen.has(key)) return;
    seen.add(key);
    out.push(a);
  };
  for (const b of search.alternatives) add(dsNextAction(s, rules, b, { game }));
  const aside = cloneData(s);
  let a: Action = first;
  for (let k = 0; k < search.others && a.type === 'move'; k++) {
    const unit = a.unit;
    const u = aside.units.find((o) => o.id === unit);
    if (!u) break;
    u.done = true;
    a = own(aside, rules, game);
    // Its memory is the one of a turn where the units before it had acted: kept, they would never move.
    add(withoutMemo(a));
  }
  for (const m of objectiveMoves(s, rules)) add(m);
  return out;
}

/**
 * Plays `first`, the rest of the turn by the level's player and the
 * opponents' next turn by `opponents` (the Normal level), then scores the
 * board. A candidate the engine refuses on the way is never picked.
 */
function playout(s: GameState, rules: Ruleset, first: Action, own: Policy, opponents: Policy, game: number): number {
  const me = s.current;
  const team = playerAt(s, me).team;
  const vis = actingVision(s, rules, me);
  const known = new Set(s.units.filter((u) => sameTeam(s, u.owner, me) || canSeeUnit(s, vis, team, u)).map((u) => u.id));
  const sim = cloneData(s);
  sim.units = sim.units.filter((u) => known.has(u.carriedBy ?? u.id));
  // The same luck for every candidate of this decision, so they are compared on the same rolls.
  sim.rng = seedRng(mix(game, LUCK, ...s.rng));
  try {
    applyAction(sim, rules, first);
    let answered = false;
    for (let n = 0; n < PLAYOUT_CAP && sim.winnerTeam === null; n++) {
      if (sim.current === me && answered) break;
      if (sim.current !== me) answered = true;
      const player = sim.current === me ? own : opponents;
      applyAction(sim, rules, player(sim, rules, game));
    }
  } catch (e) {
    if (e instanceof ActionError) return -Infinity;
    throw e;
  }
  return evaluate(sim, rules, me);
}

/** The searched move of a level that plays `own` against `opponents`: the best scored candidate, the earlier on ties. */
export function searchAction(s: GameState, rules: Ruleset, search: Search, own: Policy, opponents: Policy): Action {
  const game = gameSeed(s);
  const moves = candidates(s, rules, search, own, game);
  if (moves.length < 2) return moves[0]!;
  let best = moves[0]!;
  let bestValue = -Infinity;
  for (const a of moves) {
    const v = playout(s, rules, a, own, opponents, game);
    if (v > bestValue) {
      best = a;
      bestValue = v;
    }
  }
  return best;
}
