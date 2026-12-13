import type { GameEvent } from './game.js';
import type { GameId } from './ids.js';
import type { GameState } from './state.js';

/**
 * The games' end-of-battle score (speed, power, technique → rank), computed
 * beside the rules from a game's events: the engine keeps no such counts and
 * its rules stay as they are. It lives here so that the server, which replays
 * ranked missions, scores them with the very code the device uses. Sources:
 * DS BattleScore_Speed / _Power / _Technique / _Total and Score_ToRank
 * (sturmds), AW2 sub_080263A4, sub_08026424, sub_080264BC, sub_08026368,
 * sub_08037D80 (aw2bhr), AW1 0x080248BC, 0x08024944, 0x08024A1C, 0x08024880,
 * 0x0803978C (see docs/research/README.md, "End-of-mission rank").
 */

/** The mission groups the games rank. */
const RANKED_GROUPS = ['campaign', 'training', 'warRoom'] as const;
export type RankedGroup = (typeof RANKED_GROUPS)[number];
export const isRankedGroup = (v: unknown): v is RankedGroup => RANKED_GROUPS.some((g) => g === v);

/** What the score needs from the mission (read from the ROM with the mission). */
export interface RankRule {
  /** Days at or under which speed scores 100 (it falls to 0 at four times as many). */
  par: number;
  /** AW1: power scores 100 whatever the battle (Special Intel, Advance Campaign). */
  fullPower?: boolean;
  /** AW1 Advance Campaign: technique scores 100. */
  fullTechnique?: boolean;
}

/** What the score counts per player, as the games count it. */
export interface BattleTally {
  /** Units each player had: deployed on the map at the start, built, deployed by events. */
  built: number[];
  /** Units destroyed (cargo included), as the engine counts them. */
  lost: number[];
  /** Most enemy units the player destroyed in battle since one of its turns began. */
  bestTurnKills: number[];
  /** Kills since the player's current turn began (what `bestTurnKills` keeps the best of). */
  turnKills: number[];
}

/** Rank letters; AW2 and DS only reach C at worst, AW1 goes down to E. */
export const RANKS = ['E', 'D', 'C', 'B', 'A', 'S'] as const;
export type Rank = (typeof RANKS)[number];

export interface MissionScore {
  speed: number;
  power: number;
  technique: number;
  /** AW2, DS: the sum; AW1: 5 × speed + 2 × power + 3 × technique. At most 999. */
  total: number;
  rank: Rank;
}

/** The tally of a game that starts: Player_CountUnitBuilt runs for the map's units too (Players_ApplyBattleSetup). */
export function startTally(state: GameState): BattleTally {
  const zero = () => state.players.map(() => 0);
  const built = zero();
  for (const u of state.units) built[u.owner] = (built[u.owner] ?? 0) + 1;
  return { built, lost: zero(), bestTurnKills: zero(), turnKills: zero() };
}

/** Each unit's owner, taken before an action: a unit destroyed by it is gone from the state after. */
export const unitOwners = (state: GameState): Map<number, number> => new Map(state.units.map((u) => [u.id, u.owner]));

/** Counts an action's events (`owners`: `unitOwners` before it, `state`: the game after it). */
export function tallyEvents(tally: BattleTally, owners: ReadonlyMap<number, number>, events: readonly GameEvent[], state: GameState): void {
  const add = (list: number[], player: number, n = 1) => (list[player] = (list[player] ?? 0) + n);
  const kill = (owner: number | undefined) => {
    if (owner === undefined) return;
    const n = add(tally.turnKills, owner);
    tally.bestTurnKills[owner] = Math.max(tally.bestTurnKills[owner] ?? 0, n);
  };
  for (const e of events) {
    if (e.type === 'built') {
      const u = state.units.find((x) => x.id === e.unit);
      if (u) add(tally.built, u.owner);
    } else if (e.type === 'deployed') add(tally.built, e.player, e.units.length);
    else if (e.type === 'turn') tally.turnKills[e.player] = 0;
    else if (e.type === 'battle') {
      // Combat_ApplyResult: a side at 0 HP is a kill for the other side's player.
      if (e.defenderHp <= 0) kill(owners.get(e.attacker));
      if (e.attackerHp <= 0) kill(owners.get(e.defender));
    }
  }
  tally.lost = [...state.stats.unitsLost];
}

/** 100 up to par, then down to 0 at four times par (integer division, as the games). */
export function speedScore(day: number, par: number): number {
  if (day <= par) return 100;
  if (day >= par * 4) return 0;
  return 100 - Math.floor(((day - par) * 100) / (par * 3));
}

/** Best turn's kills × 1000 over the units the other teams had, at most 100; 0 when they had none. */
export function powerScore(bestKills: number, enemyBuilt: number): number {
  return enemyBuilt === 0 ? 0 : Math.min(100, Math.floor((bestKills * 1000) / enemyBuilt));
}

/** 100 plus a bonus (20 in the campaign, 10 elsewhere) minus the losses in percent of the units had, 0 to 100. */
export function techniqueScore(built: number, lost: number, bonus: number): number {
  if (built === 0 || built < lost) return 0;
  return Math.max(0, Math.min(100, bonus + 100 - Math.floor((lost * 100) / built)));
}

/**
 * The rank of a total: AW2 and DS 200 / 250 / 280; AW1 (its weighted total) 250, 450, 650, 850, 950. AW1's
 * 0x0803978C gives the S only outside game mode 0 (settings+1, set to 0 by Field Training's menu entry,
 * 0x08038900): its training tops out at A, whose gold icon asks for A on all fourteen maps.
 */
export function rankOf(game: GameId, total: number, group: RankedGroup): Rank {
  const steps = game === 'aw1' ? [250, 450, 650, 850, group === 'training' ? Infinity : 950] : [-Infinity, -Infinity, 200, 250, 280];
  return RANKS[steps.filter((s) => total >= s).length] ?? 'S';
}

/**
 * Whose score the end of a battle shows. Dual Strike (Player_GetCurrentOrFirstInGame): the player whose
 * turn it is when still in the game, else the first one in slot order; the campaign gives the player every
 * army but the last, so on a team of several the one who struck the last blow is scored. AW2 (sub_0807A908,
 * campaign): the first army in slot order still in the game, whose turn it is not mattering; the campaign
 * gives the player every army but Black Hole's. AW1: the person's first army. Only the person's armies (`ai`
 * false) on the winning side are candidates here.
 */
export function scoringPlayer(game: GameId, state: GameState): number {
  const first = state.players.findIndex((p) => !p.ai);
  if (game === 'aw1') return first;
  const inGame = (i: number) => {
    const p = state.players[i];
    return p !== undefined && !p.ai && !p.defeated && p.team === state.winnerTeam;
  };
  if (game === 'awds' && inGame(state.current)) return state.current;
  const other = state.players.findIndex((_, i) => inGame(i));
  return other >= 0 ? other : first;
}

/** Whether `player`'s side won the game (the games give no score to a defeat: Player1Team_HasPlayerInGame). */
export function wonBy(state: GameState, player: number): boolean {
  const me = state.players[player];
  return me !== undefined && !me.defeated && state.winnerTeam === me.team;
}

export interface ScoreInput {
  game: GameId;
  group: RankedGroup;
  rule: RankRule;
  state: GameState;
  tally: Pick<BattleTally, 'built' | 'lost' | 'bestTurnKills'>;
  /** The player whose score it is (the person playing). */
  player: number;
}

/** The end-of-battle score of `player`; all zero when its side lost. */
export function missionScore({ game, group, rule, state, tally, player }: ScoreInput): MissionScore {
  const me = state.players[player];
  const won = wonBy(state, player);
  const sum = (list: number[], keep: (i: number) => boolean) => list.reduce((n, v, i) => (keep(i) ? n + v : n), 0);
  const enemy = (i: number) => state.players[i]?.team !== me?.team;
  // DS counts the whole team's units; AW1 and AW2 the player's own.
  const mine = (i: number) => (game === 'awds' ? state.players[i]?.team === me?.team : i === player);
  const bonus = group === 'campaign' ? 20 : 10;
  const speed = won ? speedScore(state.day, rule.par) : 0;
  const power = !won ? 0 : rule.fullPower ? 100 : powerScore(tally.bestTurnKills[player] ?? 0, sum(tally.built, enemy));
  const technique = !won ? 0 : rule.fullTechnique ? 100 : techniqueScore(sum(tally.built, mine), sum(tally.lost, mine), bonus);
  const total = Math.min(999, game === 'aw1' ? speed * 5 + power * 2 + technique * 3 : speed + power + technique);
  return { speed, power, technique, total, rank: rankOf(game, total, group) };
}
