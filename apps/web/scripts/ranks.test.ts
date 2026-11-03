// The rank bench (docs/research/ranks.md): a strong computer player, the "robot", plays the human seat of
// every ranked mission of a ROM against the Normal AI, and the game's own score (game/mission-score.ts)
// tells which rank a good player reaches. Not part of `npm test`:
//   RANKS=1 GAME=awds GROUP=campaign SEEDS=2 PLAYER=hard npx vitest run scripts/ranks.test.ts
// GAME awds | aw2 | aw1; GROUP campaign | hard (the campaign's hard missions) | training | warRoom;
// MISSIONS=awds:3,awds:7 (ids, instead of the group); SEEDS (games per mission); PLAYER (the robot's AI
// level); DAYS (the day cap, in multiples of the mission's par: 4 = speed falls to 0); VERBOSE=1 (a line
// per day: units, properties, funds, the computer's actions); OUT=file (the table, written row by row, also printed); LOGS=folder
// (each won game's setup and actions, `<mission>-<robot>-<seed>.json`, to replay a proven rank); ALLIES=1 (the robot
// also commands the allied armies whose CO the player picks, `coChoice`; in Dual Strike's campaign the player
// commands every allied army already, `RomMission.humans`); OPPONENT (the computer's level, normal by default);
// AI_REVISION (the computer player's revision, latest by default: 0 measures Dual Strike's AI at Normal as before session 54);
// MINUTES (each game's time limit: past it the game stops undecided, 'time'). An enemy army the game hands to the person
// (AW1's first three trainings) only ends its turns.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import type { Action, GameId } from '@awm/engine';
import { nextAiAction, type AiLevel } from '@awm/ai';
import { readRom, type RomMission } from '@awm/rom';
import { computerArmies, draftFor, gameSetup } from '../src/game/setup-draft.js';
import { Session } from '../src/game/session.js';
import { missionScore, scoringPlayer, tallyBattle, type MissionScore } from '../src/game/mission-score.js';
import { rankRule } from '../src/game/rank-adjust.js';

const ROMS: Record<GameId, string> = { awds: 'AdvanceWars3.nds', aw2: 'AdvanceWars2.gba', aw1: 'AdvanceWars1.gba' };
const GAME = (process.env.GAME ?? 'awds') as GameId;
const GROUP = process.env.GROUP ?? 'campaign';
const SEEDS = Number(process.env.SEEDS ?? 2);
const PLAYER = (process.env.PLAYER ?? 'hard') as AiLevel;
const DAYS = Number(process.env.DAYS ?? 4);
const OPPONENT = (process.env.OPPONENT ?? 'normal') as AiLevel;
const TIME_LIMIT = Number(process.env.MINUTES ?? Infinity) * 60_000;
/** Actions per game at most: a stuck game ends undecided instead of running forever. */
const MAX_ACTIONS = 20_000;
const rom = fileURLToPath(new URL(`../../../roms/${ROMS[GAME]}`, import.meta.url));

/** One game of the bench. */
interface GameResult {
  seed: number;
  /** 'won', 'lost', 'cap' (no winner by the day cap), 'time' (past MINUTES), or the error a player threw. */
  outcome: string;
  day: number;
  /** Units the player's side lost (the team in Dual Strike, as its technique counts them). */
  lost: number;
  score: MissionScore | null;
  robotMs: number;
  robotActions: number;
  ms: number;
}

function picked(missions: RomMission[]): RomMission[] {
  const ids = process.env.MISSIONS?.split(',');
  if (ids) return ids.flatMap((id) => missions.filter((m) => m.id === id));
  const group = GROUP === 'hard' ? 'campaign' : GROUP;
  return missions.filter((m) => m.rank && m.game === GAME && m.group === group && m.hard === (GROUP === 'hard'));
}

/** A line per day for VERBOSE: each army's units, properties and funds, and what the computer did. */
function dayLine(session: Session, kinds: Map<string, number>): string {
  const s = session.state;
  const armies = s.players.map((p) => {
    const units = s.units.filter((u) => u.owner === p.index);
    const types = [...new Set(units.map((u) => u.type))].map((t) => `${t}:${units.filter((u) => u.type === t).length}`).join(' ');
    return `P${p.index}${p.ai ? '' : '*'} $${p.funds} props ${s.tiles.filter((t) => t.owner === p.index).length} [${types}]`;
  });
  return `  day ${s.day}: ${armies.join(' | ')} | computer: ${[...kinds].map(([k, v]) => `${k}:${v}`).join(' ')}`;
}

/** The armies the robot commands besides the first: the mission's other human slots, and with ALLIES its allies whose CO the player picks. */
function robotArmies(m: RomMission): number[] {
  const team = m.map.players[0]?.team;
  const allies = process.env.ALLIES ? m.coChoice.filter((i) => m.map.players[i]?.team === team) : [];
  return [...(m.humans ?? []), ...allies];
}

function play(m: RomMission, seed: number): GameResult {
  const draft = draftFor(m.id, m.map, computerArmies(m.map, robotArmies(m)), m.game, m.map.players.map(() => OPPONENT));
  const revision = process.env.AI_REVISION;
  const session = new Session({ ...gameSetup(draft, seed), ...(revision ? { aiRevision: Number(revision) } : {}) });
  const s = () => session.state;
  const par = m.rank?.par ?? 1;
  const team0 = s().players[0]?.team;
  const kinds = new Map<string, number>();
  const start = performance.now();
  let robotMs = 0;
  let robotActions = 0;
  let outcome = '';
  let day = 0;
  for (let n = 0; s().winnerTeam === null && s().day <= par * DAYS && n < MAX_ACTIONS && !outcome; n++) {
    if (performance.now() - start > TIME_LIMIT) {
      outcome = 'time';
      break;
    }
    if (process.env.VERBOSE && s().day !== day) {
      day = s().day;
      console.log(dayLine(session, kinds));
      kinds.clear();
    }
    const robot = !session.isAi();
    const t = performance.now();
    let a: Action;
    try {
      // An enemy army the game hands to the person (AW1's first trainings set Olaf's controller to 1): the
      // robot only ends its turns, as a player chasing the rank would at least do, instead of fighting itself.
      a = robot && s().players[s().current]?.team !== team0 ? { type: 'endTurn' } : nextAiAction(s(), session.rules, robot ? PLAYER : session.aiLevel());
      session.apply(a);
    } catch (e) {
      outcome = `error (${robot ? 'robot' : 'computer'}, day ${s().day}): ${e instanceof Error ? e.message : String(e)}`;
      break;
    }
    if (robot) {
      robotMs += performance.now() - t;
      robotActions++;
    } else {
      const k = a.type === 'move' ? a.then.type : a.type;
      kinds.set(k, (kinds.get(k) ?? 0) + 1);
    }
  }
  const state = s();
  const player = state.players.findIndex((p) => !p.ai);
  const me = state.players[player];
  if (!outcome) outcome = state.winnerTeam === null ? 'cap' : state.winnerTeam === me?.team ? 'won' : 'lost';
  const tally = tallyBattle(session.setup, session.log);
  const team = (i: number) => state.players[i]?.team === me?.team;
  const lost = tally.lost.reduce((n, v, i) => (team(i) && (m.game === 'awds' || i === player) ? n + v : n), 0);
  // Scored with the par the client uses: the game's, or the relaxed one (game/rank-adjust.ts).
  const rule = rankRule(m);
  const score = outcome === 'won' && rule ? missionScore({ game: m.game, group: m.group, rule, state, tally, player: scoringPlayer(m.game, state) }) : null;
  if (score && process.env.LOGS) writeFileSync(join(process.env.LOGS, `${m.id.replace(/:/g, '-')}-${PLAYER}-${seed}.json`), JSON.stringify({ setup: session.setup, log: session.log }));
  return { seed, outcome, day: state.day, lost, score, robotMs, robotActions, ms: performance.now() - start };
}

const cell = (g: GameResult) => (g.score ? `${g.score.rank} ${g.score.total} (J${g.day}, ${g.score.speed}/${g.score.power}/${g.score.technique})` : `${g.outcome} J${g.day}`);

/** The table row of a mission: its best game (highest total, then earliest day) and every seed. */
function row(m: RomMission, games: GameResult[]): string {
  const wins = games.filter((g): g is GameResult & { score: MissionScore } => g.score !== null);
  const best = wins.sort((a, b) => b.score.total - a.score.total || a.day - b.day)[0];
  const bestDay = wins.length ? Math.min(...wins.map((g) => g.day)) : '—';
  const sec = games.reduce((n, g) => n + g.ms, 0) / 1000;
  const perMove = games.reduce((n, g) => n + g.robotMs, 0) / Math.max(1, games.reduce((n, g) => n + g.robotActions, 0));
  return `| ${m.id} | ${m.name} | ${m.rank?.par ?? '—'} | ${bestDay} | ${best?.lost ?? '—'} | ${best?.score?.rank ?? '—'} | ${games.map(cell).join(' ; ')} | ${sec.toFixed(0)} s (${perMove.toFixed(0)} ms) |`;
}

it.skipIf(!existsSync(rom) || !process.env.RANKS)('ranks', () => {
  const missions = picked(readRom(new Uint8Array(readFileSync(rom))).missions).sort((a, b) => a.index - b.index);
  const lines = [
    `${GAME} ${process.env.MISSIONS ?? GROUP}, robot ${PLAYER} against ${OPPONENT}${process.env.ALLIES ? ' (and the allies)' : ''}, ${SEEDS} seed(s), cap ${DAYS} × par`,
    '',
    '| Mission | Nom | Par | Meilleur jour | Pertes | Meilleur rang | Rang par graine (total, jour, vitesse/puissance/technique) | Temps (robot par coup) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  // Row by row, so a long run that is stopped keeps what it measured.
  const out = (line: string) => process.env.OUT && appendFileSync(process.env.OUT, line + '\n');
  if (process.env.OUT) writeFileSync(process.env.OUT, lines.join('\n') + '\n');
  for (const m of missions) {
    if (!m.playable) {
      const line = `| ${m.id} | ${m.name} | ${m.rank?.par} | — | — | — | not playable yet | — |`;
      lines.push(line);
      out(line);
      continue;
    }
    const games: GameResult[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      if (process.env.VERBOSE) console.log(`${m.id} ${m.name} seed ${seed}`);
      games.push(play(m, seed));
    }
    const line = row(m, games);
    lines.push(line);
    out(line);
  }
  console.log(lines.join('\n'));
}, 36_000_000);
