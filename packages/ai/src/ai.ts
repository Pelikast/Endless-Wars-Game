import {
  applyAction,
  canUsePower,
  canUseTagPower,
  cloneData,
  isProperty,
  sameTeam,
  seedRng,
  tagPartnerCost,
  tileIndex,
  type Action,
  type GameState,
  type Ruleset,
} from '@awm/engine';
import { readyUnits } from './options.js';
import { GREEDY, LEVELS, type AiLevel, type Level } from './levels.js';
import { context, cost, danger, mapFireOf, PROPERTY_VALUE, threatsOf } from './context.js';
import { distanceField, goals } from './goals.js';
import { fogSafe, optionsFor, pick, type Choice } from './moves.js';
import { bestBuild } from './build.js';
import { dsNextAction } from './ds/turn.js';

/**
 * A heuristic AI in the spirit of the games' own: every unit weighs each
 * tile it can reach and each thing it can do there (fire, capture, wait),
 * in funds-like points, and the best move on the board is played first.
 * Factories then deploy what best counters the enemies it can see.
 *
 * It plays fair: it only knows what its team sees in fog. It is
 * deterministic: the lower levels' mistakes and the searches' luck are drawn
 * from generators seeded by the state, so the same state always gets the
 * same answer at a given level. Ranked games rely on this: the server
 * replays them and requires every computer move to be exactly this one
 * (packages/online/src/validate.ts), so any change to the scores, to the
 * order options are generated or compared in, or to the random draws
 * changes which games verify.
 *
 * Modules: levels.ts (difficulty), context.ts (what a decision knows),
 * goals.ts (where units head), moves.ts (scored options of a unit),
 * build.ts (deployments); this file plays turns: the searches and the
 * entry point. ds/ is the normal level, a port of Dual Strike's own AI.
 */

export { AI_LEVELS, LEVELS } from './levels.js';
export type { AiLevel } from './levels.js';

/** Funds-like value of a position for player `me`, as far as its team can see. */
function evaluate(s: GameState, rules: Ruleset, me: number): number {
  const team = s.players[me]!.team;
  if (s.winnerTeam !== null) return s.winnerTeam === team ? 1e12 : -1e12;
  const c = context(s, rules);
  let v = 0;
  for (const u of s.units) {
    const value = (cost(c, u) * u.hp) / 100;
    if (u.owner === me) v += value;
    else if (!sameTeam(s, u.owner, me) && (u.carriedBy !== null || c.enemies.includes(u))) v -= value * 1.1;
  }
  const maxCp = rules.general.capturePoints;
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (!isProperty(t.terrain)) continue;
    const value = (PROPERTY_VALUE[t.terrain] ?? 2000) * 0.6;
    const mine = t.owner !== null && sameTeam(s, t.owner, me);
    if (t.owner !== null) v += mine ? value : -value;
    // Captures under way, ours or theirs.
    if (t.capturePoints < maxCp) v += ((mine ? -1 : 1) * value * (maxCp - t.capturePoints)) / maxCp;
  }
  for (const u of s.units) {
    if (u.owner !== me || u.carriedBy !== null) continue;
    const idx = tileIndex(s, u.x, u.y);
    v -= danger(c, u, idx) * 0.5;
    const g = goals(c, u);
    if (g.length) {
      const d = distanceField(c, u, g)[idx]!;
      if (Number.isFinite(d)) v -= d * (20 + cost(c, u) / 200);
    }
  }
  return v;
}

/**
 * Plays `first`, the rest of the turn and the opponents' next turn with the
 * greedy player, and scores the result. The simulation only holds the enemy
 * units the AI can see, and draws its own luck: it knows nothing a player
 * at its seat would not.
 */
function rollout(s: GameState, rules: Ruleset, first: Action, salt: number): number {
  const me = s.current;
  const sim = cloneData(s);
  const known = new Set(context(s, rules).enemies.map((u) => u.id));
  const hidden = new Set(sim.units.filter((u) => !sameTeam(sim, u.owner, me) && !known.has(u.carriedBy ?? u.id)).map((u) => u.id));
  sim.units = sim.units.filter((u) => !hidden.has(u.id));
  sim.rng = seedRng((s.rng[1] ^ salt) >>> 0);
  try {
    applyAction(sim, rules, first);
    // The rest of this turn, then each opponent's turn, until it is ours again.
    let opponents = false;
    for (let n = 0; n < 8 && sim.winnerTeam === null; n++) {
      if (sim.current === me && opponents) break;
      if (sim.current !== me) opponents = true;
      quickTurn(sim, rules);
    }
  } catch {
    return -Infinity;
  }
  return evaluate(sim, rules, me);
}

/**
 * Plays the current player's turn to its end as the greedy player would, but
 * cheaply, for the searches: the units are ranked once, then each picks its
 * best option when its time comes (seeing the board as it is by then).
 */
function quickTurn(s: GameState, rules: Ruleset): void {
  const me = s.current;
  // Powers first, as decide plays them.
  for (let n = 0; n < 3; n++) {
    const a = decide(s, rules, GREEDY, true);
    if (!a || s.winnerTeam !== null) break;
    applyAction(s, rules, a);
  }
  const c = context(s, rules, GREEDY);
  // Enemy fire as it stands before this turn's moves, like every other part of the context.
  threatsOf(c);
  mapFireOf(c);
  const order = readyUnits(s)
    .map((u) => ({ u, best: optionsFor(c, u).reduce((m, o) => Math.max(m, o.score), -Infinity) }))
    .sort((a, b) => b.best - a.best);
  for (const { u } of order) {
    if (s.winnerTeam !== null || s.current !== me) return;
    if (u.done || u.carriedBy !== null || !s.units.includes(u)) continue;
    const choice = pick(c, optionsFor(c, u));
    applyAction(s, rules, fogSafe(s, rules, choice?.action ?? { type: 'move', unit: u.id, path: [], then: { type: 'wait' } }));
  }
  // Units freed meanwhile (unloaded cargo does not act), deployments, then End turn.
  for (let n = 0; n < 200 && s.winnerTeam === null && s.current === me; n++) applyAction(s, rules, decide(s, rules, GREEDY));
}

/**
 * The next action for the player whose turn it is: a power, a unit's move,
 * a deployment, and finally End turn. Call it again after applying each one.
 * The normal level is Dual Strike's own computer player (ds/turn.ts); the
 * others are this file's heuristic.
 */
export function nextAiAction(s: GameState, rules: Ruleset, level: AiLevel = 'hard'): Action {
  if (level === 'normal') return dsNextAction(s, rules);
  return decide(s, rules, LEVELS[level]);
}

function decide(s: GameState, rules: Ruleset, level: Level): Action;
function decide(s: GameState, rules: Ruleset, level: Level, powersOnly: true): Action | null;
function decide(s: GameState, rules: Ruleset, level: Level, powersOnly = false): Action | null {
  const me = s.current;
  const p = s.players[me]!;
  const ready = readyUnits(s);
  const turnStart = ready.length === s.units.filter((u) => u.owner === me && u.carriedBy === null).length;
  const powers: Action[] = [];
  if (p.co && turnStart && level.powers !== 'never') {
    // Dual Strike tag pair: both Supers and a second turn beat any single power.
    if (canUseTagPower(s, rules, me)) return { type: 'tagPower' };
    const savingForTag = !!p.tag && p.tag.charge * 2 >= tagPartnerCost(s, rules, me);
    if (canUsePower(s, rules, me, 'superPower') && !savingForTag) powers.push({ type: 'power', which: 'superPower' });
    if (canUsePower(s, rules, me, 'power')) powers.push({ type: 'power', which: 'power' });
    // Without a search: the Super Power when ready, the CO Power only for COs that have no Super.
    if (level.powers === 'super') {
      if (powers[0]?.type === 'power' && powers[0].which === 'superPower') return powers[0];
      if (!p.co.superStars && powers[0]) return powers[0];
    }
  }
  if (powersOnly) return null;
  const c = context(s, rules, level);
  const perUnit = ready.map((u) => ({ u, options: optionsFor(c, u).sort((a, b) => b.score - a.score) }));
  if (level.search && ready.length) {
    // Candidates: the best option of each of the most promising units (which
    // unit acts first matters as much as what it does), plus the runner-up of
    // the best one, and the powers; each is played out to the opponent's turn.
    const ranked = perUnit.filter((x) => x.options.length).sort((a, b) => b.options[0]!.score - a.options[0]!.score);
    const candidates = ranked.slice(0, level.search).map((x) => x.options[0]!.action);
    if (ranked[0]?.options[1]) candidates.push(ranked[0].options[1].action);
    if (level.powers === 'search') candidates.push(...powers);
    const results = candidates
      .map((action, i) => {
        let value = 0;
        for (let k = 0; k < level.samples; k++) value += rollout(s, rules, fogSafe(s, rules, action), i * 7919 + k * 104729 + 1);
        return { action, value: value / level.samples };
      })
      .sort((a, b) => b.value - a.value);
    if (results.length) {
      const slip = results.length > 1 && c.rand() < level.slip;
      return fogSafe(s, rules, results[slip ? 1 : 0]!.action);
    }
  }
  let best: Choice | null = null;
  for (const x of perUnit) {
    const choice = pick(c, x.options);
    if (choice && (!best || choice.score > best.score)) best = choice;
  }
  if (!best && ready[0]) best = { score: 0, action: { type: 'move', unit: ready[0].id, path: [], then: { type: 'wait' } } };
  if (best) return fogSafe(s, rules, best.action);
  for (let i = 0; i < s.tiles.length; i++) {
    const t = s.tiles[i]!;
    if (t.owner !== me) continue;
    const build = bestBuild(c, i % s.width, Math.floor(i / s.width));
    if (build) return build;
  }
  // Front half of a tag power done: the partner takes over with every unit ready.
  if (p.tagHalf === 'front') return { type: 'swap' };
  return { type: 'endTurn' };
}
