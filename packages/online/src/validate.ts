import {
  applyAction,
  bugFixesFit,
  mapIssues,
  MapFileError,
  normaliseBugFixes,
  parseMapFile,
  playerAt,
  setBugFixes,
  unitOwners,
  withoutRomDialogues,
  type Action,
  type BugFixId,
  type BugFixes,
  type GameEvent,
  type GameId,
  type GameState,
  type MapDef,
  type MapIssue,
  type Ruleset,
} from '@awm/engine';
import { AI_LEVELS, AI_REVISION, nextAiAction, type AiLevel } from '@awm/ai';
import { canonicalJson } from './canonical.js';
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
/** A battle past this many days is refused (a replay stays bounded). */
export const MAX_DAYS = 99;

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string; detail?: string };

/** A JSON object (not an array, not null): what every checked payload is made of. */
export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** An integer from `min` to `max`. */
export const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** What a refusal's `detail` says of an exception (the engine's ActionError and MapFileError carry their reason as the message). */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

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

/** Longest map file read, in characters of JSON: checked before parsing, so a huge one costs nothing (the `maps.data` column holds 1 MiB). */
export const MAX_MAP_CHARS = 1_000_000;

/**
 * Bounds on a published map's lists, far above what the editor makes and the
 * games' largest missions hold (112 units, 28 events and 59 units in them, 14
 * structures, 2 objectives, 17 dialogue scenes), so checking and replaying one
 * stays cheap. Units: one per tile at most, as the editor places them.
 */
export const PUBLISH_LIMITS = { events: 100, eventUnits: 2500, structures: 64, objectives: 16, scenes: 100 } as const;

/** True when a parsed map's lists are within `PUBLISH_LIMITS`. */
function withinLimits(m: MapDef): boolean {
  const eventUnits = (m.events ?? []).reduce((n, e) => n + (e.units?.length ?? 0), 0);
  return (
    m.units.length <= m.width * m.height &&
    (m.events?.length ?? 0) <= PUBLISH_LIMITS.events &&
    eventUnits <= PUBLISH_LIMITS.eventUnits &&
    (m.structures?.length ?? 0) <= PUBLISH_LIMITS.structures &&
    (m.objectives?.length ?? 0) <= PUBLISH_LIMITS.objectives &&
    (m.dialogues?.length ?? 0) <= PUBLISH_LIMITS.scenes
  );
}

/** `parseMapFile` as a check: a refused file gives `<prefix>.<MapFileError reason>`, any other failure `<prefix>`. */
export function checkMapFile(text: string, prefix: string): Checked<MapDef> {
  try {
    return { ok: true, value: parseMapFile(text) };
  } catch (e) {
    return { ok: false, reason: e instanceof MapFileError ? `${prefix}.${e.message}` : prefix };
  }
}

/** The first issue that stops a map from being played with `base`'s rules (`mapIssues`), if any. */
export function blockingIssue(map: MapDef, base: GameId): MapIssue | undefined {
  return mapIssues(map, rulesFor(map, base).rules).find((i) => i.blocking);
}

/**
 * A map someone wants to publish: the file must be of a bounded size (reason
 * `size`), read (`parseMapFile`, which also validates custom rules), have a
 * name, and have no blocking issue (`mapIssues`: armies, teams, objectives,
 * the engine accepts it).
 */
export function checkPublish(map: unknown): Checked<MapDef> {
  const text = typeof map === 'string' ? map : JSON.stringify(map) ?? '';
  if (text.length > MAX_MAP_CHARS) return { ok: false, reason: 'size' };
  const read = checkMapFile(text, 'file');
  if (!read.ok) return read;
  if (!read.value.name.trim()) return { ok: false, reason: 'noName' };
  const parsed = withoutRomDialogues(read.value);
  if (!withinLimits(parsed)) return { ok: false, reason: 'size' };
  const blocking = blockingIssue(parsed, parsed.rules.base);
  if (blocking) return { ok: false, reason: `issue.${blocking.code}`, detail: blocking.detail };
  return { ok: true, value: parsed };
}

/** The row of the `maps` table a checked map and what its creator wrote give (publication, challenge stock). */
export function mapColumns(map: MapDef, meta: MapMeta) {
  return {
    name: map.name,
    description: meta.description,
    tags: meta.tags,
    base: map.rules.base,
    custom: !!map.rules.custom,
    width: map.width,
    height: map.height,
    players: map.players.length,
    data: map,
  };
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
  fixBugs?: BugFixes,
): GameSetup {
  const fixes = normaliseBugFixes(fixBugs, map.rules.base);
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
    ...(fixes ? { fixBugs: fixes } : {}),
  };
}

/**
 * Whether two actions are the same (the computer's expected action against the one recorded), in any
 * key order: the server reads a long replay's actions back from a `jsonb` column, which reorders them.
 * The plain texts are compared first, as they usually match and a replay asks once per computer action.
 */
export const sameAction = (a: Action, b: Action): boolean => JSON.stringify(a) === JSON.stringify(b) || canonicalJson(a) === canonicalJson(b);

/** Where a replay stopped on its deadline: the next action's index and the game before it (plain JSON, kept by the server). */
export interface RunCheckpoint {
  index: number;
  state: GameState;
}

export type RunCheck = Checked<RunScore> | { ok: false; reason: 'timeout'; checkpoint: RunCheckpoint };

/** How a replay goes: its deadline (a `Date.now()` value), clock, and where it carries on from. */
export interface ReplayOptions {
  deadline?: number;
  now?: () => number;
  from?: RunCheckpoint;
}

/** The variant a ranked game is played in, as its ticket records it: the original games' bugs it has fixed (`GameState.fixBugs`). */
export interface RunVariant {
  fixBugs?: BugFixes;
}

/**
 * The fixes of a stored run: its list (`bug_fixes`), else what `fixed_bugs` alone stood for before that
 * column (and still does for a client that sends no list). Never the request's: only the server's row counts.
 */
export function rowBugFixes(row: { fixed_bugs?: boolean | null; bug_fixes?: readonly BugFixId[] | null }): BugFixes | undefined {
  if (row.bug_fixes?.length) return row.bug_fixes;
  return row.fixed_bugs ? true : undefined;
}

/** Sees each action the replay plays: unit owners before it, its events, the game after it. */
export type ReplayObserver = (owners: ReadonlyMap<number, number>, events: readonly GameEvent[], state: GameState) => void;

/** A replay that went to the end of the game, or why it stopped. */
export type Replayed = Checked<GameState> | { ok: false; reason: 'timeout'; checkpoint: RunCheckpoint };

/**
 * Replays a ranked game's actions from its setup (or a checkpoint). Each of
 * the person's actions must be legal, and each computer action must be exactly
 * what the computer plays in that position (the AI is deterministic, at the
 * revision recorded when the run started), so a modified device cannot weaken
 * its opponent. `deadline` stops long replays with the reason "timeout" and a
 * checkpoint; passing it back as `from` carries on from there (each call plays
 * at least one action).
 */
export function replayRanked(setup: GameSetup, level: AiLevel, aiRevision: number, actions: readonly Action[], opts: ReplayOptions = {}, observe?: ReplayObserver): Replayed {
  let game: ReturnType<typeof startGame>;
  try {
    game = startGame(setup);
  } catch (e) {
    return { ok: false, reason: 'setup', detail: errorText(e) };
  }
  const { rules } = game;
  const start = opts.from?.index ?? 0;
  const state = opts.from?.state ?? game.state;
  // A checkpoint written before revisions existed carries none: the run's own revision decides, as its variant does.
  state.aiRevision = aiRevision;
  setBugFixes(state, setup.fixBugs, setup.base);
  // A ranked game always plays with the mission's luck lock, whatever the setup or the checkpoint says.
  delete state.luckLockOff;
  const now = opts.now ?? Date.now;
  for (let i = start; i < actions.length; i++) {
    if (state.winnerTeam !== null) return { ok: false, reason: 'afterEnd' };
    if (state.day > MAX_DAYS) return { ok: false, reason: 'days' };
    // Every action: on a large map, a few actions of a searching level can spend the server's whole CPU budget.
    if (opts.deadline !== undefined && i > start && now() > opts.deadline) return { ok: false, reason: 'timeout', checkpoint: { index: i, state } };
    const a = actions[i]!;
    if (!a || typeof a !== 'object') return { ok: false, reason: 'action', detail: String(i) };
    if (playerAt(state, state.current).ai) {
      let expected: Action;
      try {
        expected = fogTrap(state, rules, nextAiAction(state, rules, level)).action;
      } catch {
        return { ok: false, reason: 'ai', detail: String(i) };
      }
      if (!sameAction(expected, a)) return { ok: false, reason: 'aiMismatch', detail: String(i) };
    } else {
      let trapped: boolean;
      try {
        trapped = fogTrap(state, rules, a).trapped;
      } catch (e) {
        // A malformed action (a move without a path or a follow-up) is refused, never thrown.
        return { ok: false, reason: 'illegal', detail: `${i}: ${errorText(e)}` };
      }
      // The device records the Wait a trapped move turns into: anything else saw through the fog.
      if (trapped) return { ok: false, reason: 'fog', detail: String(i) };
    }
    const owners = observe ? unitOwners(state) : null;
    let events: GameEvent[];
    try {
      events = applyAction(state, rules, a); // in place: a refused game is dropped anyway
    } catch (e) {
      return { ok: false, reason: 'illegal', detail: `${i}: ${errorText(e)}` };
    }
    if (observe && owners) observe(owners, events, state);
  }
  if (state.winnerTeam === null) return { ok: false, reason: 'unfinished' };
  return { ok: true, value: state };
}

/** Longest CO list a submitted game carries (one entry per army; a map has at most 5) and longest CO id. */
const MAX_COS = 16;
const MAX_CO_ID = 64;

/**
 * True for the CO list (or tag partners) of a submitted game. The edge functions store the list
 * before the replay checks it, so it must be bounded first: a list of huge values would be kept.
 */
export const isCoList = (v: unknown): v is (string | null)[] =>
  Array.isArray(v) && v.length <= MAX_COS && v.every((c) => c === null || (typeof c === 'string' && c.length <= MAX_CO_ID));

/** Own keys only: "constructor" or "__proto__" must not pass for a CO. */
export const isKnownCo = (cos: Ruleset['cos'], co: unknown): co is string => typeof co === 'string' && Object.hasOwn(cos, co);

/** What any ranked game's replay checks first (the level, revision, action list and CO list); null when they hold. */
export function checkRunInputs(level: AiLevel, aiRevision: number, sub: Pick<RunSubmission, 'cos' | 'actions'>): string | null {
  if (!AI_LEVELS.includes(level)) return 'level';
  if (!Number.isInteger(aiRevision) || aiRevision < 0 || aiRevision > AI_REVISION) return 'aiRevision';
  if (!Array.isArray(sub.actions) || sub.actions.length > MAX_ACTIONS) return 'actions';
  if (!Array.isArray(sub.cos)) return 'co';
  return null;
}

/**
 * Why a ranked game on a challenge of the day is refused, or null. The map fixes the person's CO and tag
 * partner (the computer's are always the map's), and only the original variant counts, so that a challenge
 * has one leaderboard per level.
 */
function challengeRefusal(map: MapDef, sub: Pick<RunSubmission, 'cos' | 'tagCos'>, fixBugs?: BugFixes): 'challengeVariant' | 'challengeCo' | null {
  if (normaliseBugFixes(fixBugs)) return 'challengeVariant';
  const own = map.players[0];
  const same = (sub.cos[0] ?? null) === (own?.co ?? null) && (sub.tagCos?.[0] ?? null) === (own?.tagCo ?? null);
  return same ? null : 'challengeCo';
}

/** Replays a submitted ranked game on a shared map (`replayRanked`) and scores it; `challenge`: the map is a challenge of the day. */
export function verifyRun(
  mapId: string,
  map: MapDef,
  seed: number,
  level: AiLevel,
  aiRevision: number,
  sub: Pick<RunSubmission, 'cos' | 'tagCos' | 'actions'>,
  opts: ReplayOptions & RunVariant & { challenge?: boolean } = {},
): RunCheck {
  const bad = checkRunInputs(level, aiRevision, sub) ?? (opts.challenge ? challengeRefusal(map, sub, opts.fixBugs) : null);
  if (bad) return { ok: false, reason: bad };
  // The server's start functions know the fixes, not the map's rules: a fix of another game is refused here.
  if (!bugFixesFit(opts.fixBugs, map.rules.base)) return { ok: false, reason: 'bugFixes' };
  const setup = rankedSetup(mapId, map, seed, level, aiRevision, sub.cos, sub.tagCos, opts.fixBugs);
  const humanCo = setup.cos[0];
  const humanTag = setup.tagCos?.[0];
  const cos = rulesFor(map, map.rules.base).rules.cos;
  if ((humanCo !== null && !isKnownCo(cos, humanCo)) || (humanTag && !isKnownCo(cos, humanTag))) return { ok: false, reason: 'co' };
  const r = replayRanked(setup, level, aiRevision, sub.actions, opts);
  if (!r.ok) return r;
  const state = r.value;
  return {
    ok: true,
    value: {
      won: state.winnerTeam === playerAt(state, 0).team,
      days: state.day,
      unitsLost: state.stats.unitsLost[0] ?? 0,
      unitsBuilt: state.stats.unitsBuilt[0] ?? 0,
      damageDealt: state.stats.damageDealt[0] ?? 0,
    },
  };
}
