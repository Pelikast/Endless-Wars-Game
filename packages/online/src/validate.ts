import { applyAction, mapIssues, MapFileError, parseMapFile, type Action, type GameState, type MapDef } from '@awm/engine';
import { AI_LEVELS, AI_REVISION, nextAiAction, type AiLevel } from '@awm/ai';
import { fogTrap, rulesFor, startGame, type GameSetup } from './game.js';
import type { MapMeta, RunScore, RunSubmission } from './types.js';

/**
 * Checks the server runs before accepting anything (the device runs them too,
 * to explain a refusal before sending). Every function is pure and returns a
 * reason code instead of throwing, so it can run in an edge function.
 */

/** Bounds on what a creator writes (the `maps` table checks the same). */
const MAX_DESCRIPTION = 500;
const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 20;
/** Bounds on a submitted game, so replaying it stays cheap. */
export const MAX_ACTIONS = 20000;
const MAX_DAYS = 99;

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string; detail?: string };

/** Cleans what a creator wrote: trimmed description, short lowercase tags without duplicates. */
export function cleanMeta(meta: Partial<MapMeta> | undefined): MapMeta {
  const description = typeof meta?.description === 'string' ? meta.description.trim().slice(0, MAX_DESCRIPTION) : '';
  const tags = Array.isArray(meta?.tags) ? meta!.tags : [];
  const clean = tags
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().toLowerCase().replace(/\s+/g, '-').slice(0, MAX_TAG_LENGTH))
    .filter((t) => t.length > 0);
  return { description, tags: [...new Set(clean)].slice(0, MAX_TAGS) };
}

/**
 * A map someone wants to publish: the file must read (`parseMapFile`, which
 * also validates custom rules), have a name, and have no blocking issue
 * (`mapIssues`: armies, teams, objectives, the engine accepts it).
 */
export function checkPublish(map: unknown): Checked<MapDef> {
  let parsed: MapDef;
  try {
    parsed = parseMapFile(typeof map === 'string' ? map : JSON.stringify(map));
  } catch (e) {
    return { ok: false, reason: e instanceof MapFileError ? `file.${e.message}` : 'file' };
  }
  if (!parsed.name.trim()) return { ok: false, reason: 'noName' };
  // Dialogue read from a player's ROM stays on their device.
  if (parsed.dialogues) {
    const own = parsed.dialogues.filter((d) => !d.rom);
    if (own.length) parsed.dialogues = own;
    else delete parsed.dialogues;
  }
  const { rules } = rulesFor(parsed, parsed.rules.base);
  const blocking = mapIssues(parsed, rules).filter((i) => i.blocking);
  if (blocking.length) return { ok: false, reason: `issue.${blocking[0]!.code}`, detail: blocking[0]!.detail };
  return { ok: true, value: parsed };
}

/**
 * The setup of a ranked game: player 1 (index 0) is the person, every other
 * army is the computer at the ticket's level and AI revision with the map's
 * CO; the map's own base game is used, and the seed comes from the server.
 */
export function rankedSetup(
  mapId: string,
  map: MapDef,
  seed: number,
  level: AiLevel,
  aiRevision: number,
  cos: (string | null)[],
  tagCos?: (string | null)[],
): GameSetup {
  return {
    mapId,
    map,
    base: map.rules.base,
    cos: map.players.map((p, i) => (i === 0 ? cos[0] ?? null : p.co ?? null)),
    tagCos: map.players.map((p, i) => (i === 0 ? tagCos?.[0] ?? null : p.tagCo ?? null)),
    ai: map.players.map((_, i) => i > 0),
    aiLevel: map.players.map(() => level),
    seed,
    aiRevision,
  };
}

const same = (a: Action, b: Action) => JSON.stringify(a) === JSON.stringify(b);

/** Where a replay stopped on its deadline: the next action's index and the game before it (plain JSON, kept by the server). */
export interface RunCheckpoint {
  index: number;
  state: GameState;
}

export type RunCheck = Checked<RunScore> | { ok: false; reason: 'timeout'; checkpoint: RunCheckpoint };

/**
 * Replays a submitted ranked game with the engine. Each of the person's
 * actions must be legal, and each computer action must be exactly what the
 * computer plays in that position (the AI is deterministic, at the revision
 * recorded when the run started), so a modified device cannot weaken its
 * opponent. `deadline` (a `Date.now()` value) stops
 * long replays with the reason "timeout" and a checkpoint; passing it back as
 * `from` carries on from there (each call plays at least 16 actions).
 */
export function verifyRun(
  mapId: string,
  map: MapDef,
  seed: number,
  level: AiLevel,
  aiRevision: number,
  sub: Pick<RunSubmission, 'cos' | 'tagCos' | 'actions'>,
  opts: { deadline?: number; now?: () => number; from?: RunCheckpoint } = {},
): RunCheck {
  if (!AI_LEVELS.includes(level)) return { ok: false, reason: 'level' };
  if (!Number.isInteger(aiRevision) || aiRevision < 0 || aiRevision > AI_REVISION) return { ok: false, reason: 'aiRevision' };
  if (!Array.isArray(sub.actions) || sub.actions.length > MAX_ACTIONS) return { ok: false, reason: 'actions' };
  if (!Array.isArray(sub.cos)) return { ok: false, reason: 'co' };
  const setup = rankedSetup(mapId, map, seed, level, aiRevision, sub.cos, sub.tagCos);
  const humanCo = setup.cos[0];
  const humanTag = setup.tagCos?.[0];
  const cos = rulesFor(map, map.rules.base).rules.cos;
  // Own keys only: "constructor" or "__proto__" must not pass for a CO.
  const known = (co: unknown) => typeof co === 'string' && Object.hasOwn(cos, co);
  if ((humanCo !== null && !known(humanCo)) || (humanTag && !known(humanTag))) return { ok: false, reason: 'co' };
  let game: ReturnType<typeof startGame>;
  try {
    game = startGame(setup);
  } catch (e) {
    return { ok: false, reason: 'setup', detail: e instanceof Error ? e.message : String(e) };
  }
  const { rules } = game;
  const start = opts.from?.index ?? 0;
  const state = opts.from?.state ?? game.state;
  // A checkpoint written before revisions existed carries none: the run's own revision decides.
  state.aiRevision = aiRevision;
  const now = opts.now ?? Date.now;
  for (let i = start; i < sub.actions.length; i++) {
    if (state.winnerTeam !== null) return { ok: false, reason: 'afterEnd' };
    if (state.day > MAX_DAYS) return { ok: false, reason: 'days' };
    if (opts.deadline !== undefined && i > start && i % 16 === 0 && now() > opts.deadline) return { ok: false, reason: 'timeout', checkpoint: { index: i, state } };
    const a = sub.actions[i]!;
    if (!a || typeof a !== 'object') return { ok: false, reason: 'action', detail: String(i) };
    if (state.players[state.current]!.ai) {
      let expected: Action;
      try {
        expected = fogTrap(state, rules, nextAiAction(state, rules, level)).action;
      } catch {
        return { ok: false, reason: 'ai', detail: String(i) };
      }
      if (!same(expected, a)) return { ok: false, reason: 'aiMismatch', detail: String(i) };
    } else {
      let trapped: boolean;
      try {
        trapped = fogTrap(state, rules, a).trapped;
      } catch (e) {
        // A malformed action (a move without a path or a follow-up) is refused, never thrown.
        return { ok: false, reason: 'illegal', detail: `${i}: ${e instanceof Error ? e.message : String(e)}` };
      }
      // The device records the Wait a trapped move turns into: anything else saw through the fog.
      if (trapped) return { ok: false, reason: 'fog', detail: String(i) };
    }
    try {
      applyAction(state, rules, a); // in place: a refused game is dropped anyway
    } catch (e) {
      return { ok: false, reason: 'illegal', detail: `${i}: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  if (state.winnerTeam === null) return { ok: false, reason: 'unfinished' };
  return {
    ok: true,
    value: {
      won: state.winnerTeam === state.players[0]!.team,
      days: state.day,
      unitsLost: state.stats.unitsLost[0] ?? 0,
      unitsBuilt: state.stats.unitsBuilt[0] ?? 0,
      damageDealt: state.stats.damageDealt[0] ?? 0,
    },
  };
}
