/**
 * The computer's trials of a challenge, with a ranked game's rules: computer against computer, to
 * know whether the map is even enough and whether the person's seat can win at every level.
 */
import { AI_LEVELS, AI_REVISION, nextAiAction, type AiLevel } from '@awm/ai';
import { applyAction, type MapDef } from '@awm/engine';
import { fogTrap, rankedSetup, startGame } from '@awm/online';
import { generateChallenge } from './generate.js';
import { MAX_HANDICAP, type Challenge } from './types.js';

/** What one level's decisions cost, over the games it played. */
export interface Cost {
  actions: number;
  ms: number;
  maxMs: number;
}

export type Costs = Partial<Record<AiLevel, Cost>>;

export interface TrialGame {
  /** Army 1 (the person's seat) won, lost, or nobody by the last day. */
  result: 'won' | 'lost' | 'undecided';
  day: number;
  actions: number;
}

export interface TrialSettings {
  /** Normal against Normal games, each with its own luck. */
  seeds: number;
  /** Army 1's share of those games, both included. */
  share: [number, number];
  /** The median length of the decided ones, in days. */
  days: [number, number];
  /** A game still running then is a stalemate. */
  maxDay: number;
  /** How many of the Normal games may be stalemates. */
  maxUndecided: number;
  /** Who tries to beat each level from the person's seat, in order; the first win is enough. */
  challengers: AiLevel[];
}

export const TRIAL_SETTINGS: TrialSettings = {
  seeds: 6,
  share: [0.3, 0.85],
  days: [6, 32],
  maxDay: 40,
  maxUndecided: 1,
  challengers: ['hard', 'hard', 'extreme'],
};

export type Rejection = 'tooHard' | 'tooEasy' | 'stalemate' | 'tooShort' | 'tooLong' | `unbeaten.${AiLevel}`;

export interface TrialReport {
  accepted: boolean;
  rejection: Rejection | null;
  /** The Normal against Normal games. */
  normal: TrialGame[];
  /** Per level of the computer: the challenger's winning game, null when none won. */
  beaten: Partial<Record<AiLevel, (TrialGame & { by: AiLevel }) | null>>;
}

/** Past this many actions a game is called undecided, whatever its day. */
const MAX_ACTIONS = 8000;

/** One game of the map with army 1 at `levels[0]` and army 2 at `levels[1]`; `clock` (milliseconds) times each decision. */
export function playTrial(map: MapDef, levels: [AiLevel, AiLevel], seed: number, maxDay: number, costs?: Costs, clock?: () => number): TrialGame {
  const co = map.players[0]?.co ?? null;
  const setup = { ...rankedSetup('challenge', map, seed, levels[1], AI_REVISION, [co]), ai: [true, true], aiLevel: levels };
  const { state, rules } = startGame(setup);
  let actions = 0;
  while (state.winnerTeam === null && state.day <= maxDay && actions < MAX_ACTIONS) {
    const level = levels[state.current === 0 ? 0 : 1];
    const start = clock?.() ?? 0;
    const chosen = nextAiAction(state, rules, level);
    if (costs && clock) {
      const ms = clock() - start;
      const cost = (costs[level] ??= { actions: 0, ms: 0, maxMs: 0 });
      cost.actions++;
      cost.ms += ms;
      cost.maxMs = Math.max(cost.maxMs, ms);
    }
    applyAction(state, rules, fogTrap(state, rules, chosen).action);
    actions++;
  }
  const result = state.winnerTeam === null ? 'undecided' : state.winnerTeam === state.players[0]?.team ? 'won' : 'lost';
  return { result, day: state.day, actions };
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? 0;

/** What the Normal games say of the map's balance and pace. */
export function judgeNormal(games: readonly TrialGame[], settings: TrialSettings): Rejection | null {
  if (games.filter((g) => g.result === 'undecided').length > settings.maxUndecided) return 'stalemate';
  const share = games.filter((g) => g.result === 'won').length / games.length;
  if (share < settings.share[0]) return 'tooHard';
  if (share > settings.share[1]) return 'tooEasy';
  const days = median(games.filter((g) => g.result !== 'undecided').map((g) => g.day));
  return days < settings.days[0] ? 'tooShort' : days > settings.days[1] ? 'tooLong' : null;
}

/** The Normal games, stopping as soon as too many stalemates have decided the matter. */
function normalGames(map: MapDef, settings: TrialSettings, costs?: Costs, clock?: () => number): TrialGame[] {
  const games: TrialGame[] = [];
  for (let seed = 1; seed <= settings.seeds; seed++) {
    games.push(playTrial(map, ['normal', 'normal'], seed, settings.maxDay, costs, clock));
    if (games.filter((g) => g.result === 'undecided').length > settings.maxUndecided) break;
  }
  return games;
}

/** The whole trial, the cheapest refusals first: the balance, then the hardest level down to the easiest. */
export function trialChallenge(map: MapDef, settings: TrialSettings = TRIAL_SETTINGS, costs?: Costs, clock?: () => number): TrialReport {
  const normal = normalGames(map, settings, costs, clock);
  const report: TrialReport = { accepted: false, rejection: judgeNormal(normal, settings), normal, beaten: {} };
  if (report.rejection) return report;
  for (const level of [...AI_LEVELS].reverse()) {
    let win: (TrialGame & { by: AiLevel }) | null = null;
    for (const [i, by] of settings.challengers.entries()) {
      const game = playTrial(map, [by, level], settings.seeds + 1 + i, settings.maxDay, costs, clock);
      if (game.result !== 'won') continue;
      win = { ...game, by };
      break;
    }
    report.beaten[level] = win;
    if (!win) return { ...report, rejection: `unbeaten.${level}` };
  }
  return { ...report, accepted: true };
}

export interface BalancedTrial {
  challenge: Challenge;
  report: TrialReport;
}

/**
 * Which way a refusal asks to lean: towards army 1 (1), towards army 2 (-1), or nothing to try. A
 * stalemate is tried with a stronger army 1, which often breaks it.
 */
function lean(rejection: Rejection | null): number {
  if (rejection === 'tooEasy') return -1;
  return rejection === 'tooHard' || rejection === 'stalemate' || rejection?.startsWith('unbeaten.') ? 1 : 0;
}

/**
 * The seed's challenge, tried and evened out: a layout one army dominates is tried again with
 * reinforcements for the other, until it passes, can lean no further or would lean back.
 */
export function balancedTrial(seed: number, settings: TrialSettings = TRIAL_SETTINGS, costs?: Costs, clock?: () => number): BalancedTrial {
  let handicap = 0;
  let direction = 0;
  for (;;) {
    const challenge = generateChallenge(seed, { handicap });
    const report = trialChallenge(challenge.map, settings, costs, clock);
    const step = lean(report.rejection);
    if (!step || (direction && step !== direction) || Math.abs(handicap + step) > MAX_HANDICAP) return { challenge, report };
    direction = step;
    handicap += step;
  }
}
