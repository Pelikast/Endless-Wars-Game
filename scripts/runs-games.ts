/**
 * The games runs-e2e.ts sends, built and judged on this machine before anything leaves it. Every one is a
 * DEFEAT of the person, so that no line can ever appear in a leaderboard; those sent on a community map are
 * also made impossible to verify, so that nothing of that map changes. Nothing here uses the network.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { playerAt, type Action, type GameState, type MapDef, type Ruleset } from '@awm/engine';
import { AI_REVISION, nextAiAction, type AiLevel } from '@awm/ai';
import {
  canonicalJson,
  defaultCos,
  MAX_ACTIONS,
  missionContentOf,
  missionSetup,
  playAction,
  rankedSetup,
  startGame,
  verifyMissionRun,
  verifyRun,
  type GameSetup,
  type MissionCheckpoint,
  type MissionContent,
  type MissionRunCheck,
  type ReplayOptions,
  type RunCheck,
  type RunCheckpoint,
} from '@awm/online';
import { readRom, type RomMission } from '@awm/rom';

/** The CPU one call of the edge functions gives a replay (`BUDGET_MS` of supabase/functions/_shared/runs.ts, which only Deno can import). */
export const BUDGET_MS = 1200;
/** Thinking time of the computer a long game aims at: several calls' worth, as the server's CPU differs from this one. */
const LONG_TARGET_MS = 3 * BUDGET_MS;
/** A game thinking less than this may replay in one call on a faster server. */
const LONG_MIN_MS = 2 * BUDGET_MS;
/** A call always plays one action whole: one this slow could overrun the function's own CPU limit (about 2 s). */
const MAX_ACTION_MS = 400;
/** The person gives up by this day whatever was reached: a replay past 99 days is refused. */
const LAST_DAY = 80;

/** A game ranked on a map or a mission: how it is set up and how the server's replay judges it. */
export interface Subject {
  name: string;
  setup(seed: number, level: AiLevel): GameSetup;
  verify(game: Game, opts?: ReplayOptions): RunCheck | MissionRunCheck;
}

export interface Game {
  seed: number;
  level: AiLevel;
  setup: GameSetup;
  actions: Action[];
  /** Indices of the computer's actions, the ones the server thinks again. */
  computer: number[];
  thinkMs: number;
  slowestMs: number;
  day: number;
  won: boolean;
}

/** How the person lasts while the computer plays: only ending turns, or playing as a computer of this level would. */
type Style = 'passive' | 'easy' | 'normal';

const submission = (game: Game) => ({ cos: game.setup.cos, ...(game.setup.tagCos ? { tagCos: game.setup.tagCos } : {}), actions: game.actions });

export const mapSubject = (mapId: string, map: MapDef): Subject => ({
  name: `map "${map.name}" (${map.width}x${map.height})`,
  setup: (seed, level) => rankedSetup(mapId, map, seed, level, AI_REVISION, [null]),
  verify: (game, opts) => verifyRun(mapId, map, game.seed, game.level, AI_REVISION, submission(game), opts),
});

export const missionSubject = (c: MissionContent): Subject => ({
  name: `mission ${c.id} (${c.group}, ${c.map.width}x${c.map.height})`,
  setup: (seed, level) => missionSetup(c, seed, level, AI_REVISION, defaultCos(c.map, c.game)),
  verify: (game, opts = {}) => {
    const from = opts.from as MissionCheckpoint | undefined;
    return verifyMissionRun(c, game.seed, game.level, AI_REVISION, submission(game), { ...opts, from });
  },
});

/** The person's next action; giving up, or anything that would win, is a resignation. */
function personMove(state: GameState, rules: Ruleset, style: Style, giveUp: boolean) {
  const resign = () => playAction(state, rules, { type: 'resign' });
  if (giveUp) return resign();
  const next = playAction(state, rules, style === 'passive' ? { type: 'endTurn' } : nextAiAction(state, rules, style));
  return next.state.winnerTeam === playerAt(state, 0).team ? resign() : next;
}

/** Plays until the computer wins or the person resigns, once it has had a turn and thought `targetMs` in all. */
export function lostGame(subject: Subject, seed: number, level: AiLevel, style: Style = 'passive', targetMs = 0): Game {
  const setup = subject.setup(seed, level);
  const start = startGame(setup);
  const { rules } = start;
  let { state } = start;
  const game: Game = { seed, level, setup, actions: [], computer: [], thinkMs: 0, slowestMs: 0, day: 1, won: false };
  while (state.winnerTeam === null) {
    if (game.actions.length >= MAX_ACTIONS) throw new Error(`${subject.name}: the game does not end`);
    let next: ReturnType<typeof playAction>;
    if (playerAt(state, state.current).ai) {
      const t0 = performance.now();
      const action = nextAiAction(state, rules, level);
      const took = performance.now() - t0;
      game.thinkMs += took;
      game.slowestMs = Math.max(game.slowestMs, took);
      game.computer.push(game.actions.length);
      next = playAction(state, rules, action);
    } else {
      const enough = game.computer.length > 0 && game.thinkMs >= targetMs;
      next = personMove(state, rules, style, enough || state.day >= LAST_DAY);
    }
    state = next.state;
    game.actions.push(next.action);
  }
  return { ...game, day: state.day, won: state.winnerTeam === playerAt(state, 0).team };
}

/** The server's verdict foreseen on this machine. Throws unless it is a defeat: the one gate every sent game passes. */
export function assertLost(subject: Subject, game: Game) {
  const r = subject.verify(game);
  if (!r.ok || r.value.won !== false) throw new Error(`${subject.name}: not a verified defeat (${r.ok ? 'won' : r.reason}), nothing is sent`);
  return r.value;
}

/** The game with one of the computer's actions changed, proven refused here before it is sent. */
export function tampered(subject: Subject, game: Game): Game {
  const i = game.computer.find((k) => game.actions[k]!.type !== 'endTurn') ?? game.computer[0]!;
  const other: Action = game.actions[i]!.type === 'endTurn' ? { type: 'power', which: 'power' } : { type: 'endTurn' };
  const changed = { ...game, actions: game.actions.map((a, k) => (k === i ? other : a)) };
  const r = subject.verify(changed);
  if (r.ok || r.reason !== 'aiMismatch') throw new Error(`${subject.name}: the tampered game is not refused (${r.ok ? 'accepted' : r.reason})`);
  return changed;
}

/** An action no version of the rules takes (a build outside the map), and the reason a replay gives for it. */
const IMPOSSIBLE: Action = { type: 'build', x: -1, y: -1, unitType: 'infantry' };
export const IMPOSSIBLE_REASON = 'illegal';

/** The game cut at the person's last action, which becomes an impossible one: the replay runs to there, then refuses. */
export function spoiled(game: Game): Game {
  let last = game.actions.length - 1;
  while (game.computer.includes(last)) last--;
  return { ...game, actions: [...game.actions.slice(0, last), IMPOSSIBLE], computer: game.computer.filter((i) => i < last) };
}

/**
 * The only door to `submit-run`: a verified game there counts a play on someone's map (`count_play`), even
 * a lost one. Ending on the impossible action keeps a game refused whatever the server's rules or checks.
 */
export function assertNeverVerifiable(subject: Subject, game: Game): void {
  const last = game.actions[game.actions.length - 1];
  if (!last || canonicalJson(last) !== canonicalJson(IMPOSSIBLE) || subject.verify(game).ok) throw new Error(`${subject.name}: this game could be verified, nothing is sent`);
}

const refusedAtEnd = (r: RunCheck | MissionRunCheck, game: Game) => !r.ok && r.reason === IMPOSSIBLE_REASON && 'detail' in r && !!r.detail?.startsWith(`${game.actions.length - 1}:`);

/** Proves a spoiled game is refused at its very last action, in one call and as the server splits it; returns those calls. */
export function proveRefusedAtEnd(subject: Subject, game: Game): number {
  assertNeverVerifiable(subject, game);
  const { calls, result } = replayInCalls(subject, game);
  if (!refusedAtEnd(subject.verify(game), game) || !refusedAtEnd(result, game)) throw new Error(`${subject.name}: not refused at its last action (${result.ok ? 'accepted' : result.reason})`);
  return calls;
}

/** A defeat long enough for several calls, else the longest found (null: none usable). */
function longLostGame(subject: Subject): Game | null {
  let best: Game | null = null;
  for (const level of ['normal', 'hard'] as const) {
    for (const style of ['passive', 'normal', 'easy'] as const) {
      for (const seed of [1, 2]) {
        const game = lostGame(subject, seed, level, style, LONG_TARGET_MS);
        if (game.won || game.slowestMs > MAX_ACTION_MS) continue;
        if (!best || game.thinkMs > best.thinkMs) best = game;
        if (game.thinkMs >= LONG_MIN_MS) return game;
      }
    }
  }
  return best;
}

/** The first subject (they come smallest first) with a long enough defeat, else the one whose defeat is longest. */
export function pickLong<T extends Subject>(subjects: readonly T[]): { subject: T; game: Game } | null {
  let best: { subject: T; game: Game } | null = null;
  for (const subject of subjects) {
    const game = longLostGame(subject);
    if (!game) continue;
    if (!best || game.thinkMs > best.game.thinkMs) best = { subject, game };
    if (game.thinkMs >= LONG_MIN_MS) break;
  }
  if (best) console.log(`long game on ${best.subject.name}: ${best.game.actions.length} actions, ${best.game.computer.length} of the computer at ${best.game.level}, ${Math.round(best.game.thinkMs)} ms of thinking here, day ${best.game.day}`);
  return best;
}

/** What `jsonb` does to a stored value: the same content with its keys in another order. */
const asStored = <T>(v: T): T => JSON.parse(canonicalJson(v)) as T;

/** The calls the server would make of a game: each with `BUDGET_MS`, carrying on from the checkpoint as stored. */
export function replayInCalls(subject: Subject, game: Game): { calls: number; result: RunCheck | MissionRunCheck } {
  const stored = { ...game, actions: asStored(game.actions) };
  let from: RunCheckpoint | undefined;
  for (let calls = 1; ; calls++) {
    const result = subject.verify(stored, { deadline: Date.now() + BUDGET_MS, ...(from ? { from } : {}) });
    if (result.ok || !('checkpoint' in result)) return { calls, result };
    from = asStored(result.checkpoint);
  }
}

/** Two armies facing each other and no objective: nothing then makes the person win by ending turns. */
export const isPlainDuel = (map: MapDef): boolean =>
  map.players.length === 2 && (map.players[0]!.team ?? 0) !== (map.players[1]!.team ?? 1) && !map.objectives?.length;

const area = (c: MissionContent) => c.map.width * c.map.height;

/** The missions of one ROM in roms/ that fit the check: ranked ones (War Room first) and versus maps, smallest first. */
export function romMissions(): { ranked: MissionContent[]; versus: MissionContent[] } | null {
  const dir = fileURLToPath(new URL('../roms/', import.meta.url));
  if (!existsSync(dir)) return null;
  // The smallest cartridge that has both kinds reads fastest.
  const files = readdirSync(dir).sort((a, b) => Number(b === 'AdvanceWars2.gba') - Number(a === 'AdvanceWars2.gba') || a.localeCompare(b));
  for (const file of files) {
    let missions: RomMission[];
    try {
      missions = readRom(new Uint8Array(readFileSync(`${dir}${file}`))).missions;
    } catch {
      continue; // not a ROM the reader takes: the next file
    }
    const usable = missions
      .map(missionContentOf)
      .filter((c) => c !== null)
      .filter((c) => isPlainDuel(c.map) && !c.humans?.length)
      .sort((a, b) => Number(b.group === 'warRoom') - Number(a.group === 'warRoom') || area(a) - area(b));
    const ranked = usable.filter((c) => c.group !== 'versus');
    // Versus maps with units already placed: the computer has something to do in its first turn.
    const versus = usable.filter((c) => c.group === 'versus' && c.map.units.length > 0);
    if (ranked.length && versus.length) return { ranked, versus };
  }
  return null;
}
