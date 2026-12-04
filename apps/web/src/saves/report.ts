import { withoutRomDialogues, type Action, type GameId, type GameState, type MapDef } from '@awm/engine';
import { canonicalJson, isMissionId, playAction, romFreeMap, sha256Hex, startGame, type Checked, type GameSetup } from '@awm/online';
import type { ErrorRecord } from '../app/error-log.js';

/**
 * Problem reports ("Report a problem"): one JSON file with the device, the
 * settings, the errors of this visit and the game in progress as its setup
 * and action log, which is enough to play the game again exactly
 * (`replayReport`, `scripts/replay-report.ts`). Never any ROM data: a ROM's
 * mission is named by its id and the hash of its map, not by its content.
 */

export const REPORT_KIND = 'endless-wars-report';
/** Version of the report's fields (a field added later is optional). */
export const REPORT_FORMAT = 1;

export interface ReportDevice {
  userAgent: string;
  /** The screen and the page, in CSS pixels. */
  screen: { width: number; height: number };
  viewport: { width: number; height: number };
  pixelRatio: number;
  /** The browser's languages (the game's own is in the settings). */
  languages: string[];
  /** Opened from the home screen (installed). */
  standalone: boolean;
}

/** A ROM's mission, as the report names it. */
export interface ReportMission {
  /** `RomMission.id`: `aw1:130`, `aw2:147:hard`. */
  id: string;
  game: GameId;
  /** `reportMapHash` of the map the game was played on. */
  mapHash: string;
}

export interface ReportGame {
  /** The setup, without its map when the map is a ROM's mission (`mission`). */
  setup: Omit<GameSetup, 'map'> & { map?: MapDef };
  mission?: ReportMission;
  log: Action[];
  /** `reportStateHash` of the game on the device when the report was made (a replay of the log reaches it); `''` when unknown. */
  stateHash: string;
  day: number;
  ranked: boolean;
}

export interface ProblemReport {
  kind: typeof REPORT_KIND;
  version: number;
  app: string;
  createdAt: string;
  device: ReportDevice;
  settings: unknown;
  /** Where the player is: the open screen (`OpenScreens` key). */
  screen: string;
  errors: ErrorRecord[];
  game: ReportGame | null;
}

/** What the report says of the device and the app, gathered by the page. */
export type ReportContext = Pick<ProblemReport, 'app' | 'device' | 'settings' | 'screen' | 'errors'>;

/** The game in progress, as the device holds it (`state` null: its saved log no longer replays, which the report shows). */
export interface GameInProgress {
  setup: GameSetup;
  log: readonly Action[];
  state: GameState | null;
  ranked: boolean;
}

/** Fingerprint of a map without the text a ROM gives it (as a ranked mission's): the same mission gives the same hash. */
export const reportMapHash = (map: MapDef): Promise<string> => sha256Hex(canonicalJson(romFreeMap(map)));

/** Fingerprint of a game's state (the same in the browser and in Node). */
export const reportStateHash = (s: GameState): Promise<string> => sha256Hex(canonicalJson(s));

/** The game part of a report: a ROM's mission named by its id and hash, any other map whole without the ROM's scenes. */
export async function reportGame(g: GameInProgress): Promise<ReportGame> {
  const { map, ...setup } = g.setup;
  const id = g.setup.mapId;
  const head: Pick<ReportGame, 'setup' | 'mission'> = isMissionId(id)
    ? // isMissionId: the id begins with its game.
      { setup, mission: { id, game: id.slice(0, id.indexOf(':')) as GameId, mapHash: await reportMapHash(map) } }
    : { setup: { ...setup, map: withoutRomDialogues(map) } };
  const stateHash = g.state ? await reportStateHash(g.state) : '';
  return { ...head, log: [...g.log], stateHash, day: g.state?.day ?? 0, ranked: g.ranked };
}

/** The report of this page and of its game, as the server stores it and as its file holds it. */
export async function problemReport(ctx: ReportContext, game: GameInProgress | null, now: Date): Promise<ProblemReport> {
  return {
    kind: REPORT_KIND,
    version: REPORT_FORMAT,
    createdAt: now.toISOString(),
    ...ctx,
    game: game && (await reportGame(game)),
  };
}

/** The report's file text. */
export const reportFileText = (report: ProblemReport): string => JSON.stringify(report, null, 1);

/** `endless-wars-report-2026-12-03-1542.json`. */
export const reportFileName = (now: Date) => `${REPORT_KIND}-${now.toISOString().slice(0, 16).replace('T', '-').replace(':', '')}.json`;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The shape of a report (kind, version, the game's setup and log): the replay tool reads files we made, the engine refuses a bad action. */
function isReport(v: unknown): v is ProblemReport {
  if (!isObject(v) || v.kind !== REPORT_KIND || typeof v.version !== 'number' || v.version > REPORT_FORMAT) return false;
  const g = v.game;
  return g === null || (isObject(g) && isObject(g.setup) && Array.isArray(g.log) && typeof g.stateHash === 'string');
}

/** A report file read back (for the replay tool). */
export function readReport(text: string): Checked<ProblemReport> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'json' };
  }
  return isReport(raw) ? { ok: true, value: raw } : { ok: false, reason: 'kind' };
}

/** A report's game played again: the hash it reaches (and whether it is the device's), or the action refused. */
export type ReportReplay =
  | { ok: true; actions: number; stateHash: string; same: boolean; state: GameState }
  | { ok: false; reason: 'noGame' | 'noMission' | 'otherMap' | 'setup' }
  | { ok: false; reason: 'action'; index: number; action: Action; detail: string };

/** Plays a report's game again from its setup; `missionMap` finds a ROM's mission by id (null when no ROM has it). */
export async function replayReport(report: Pick<ProblemReport, 'game'>, missionMap: (id: string) => MapDef | null): Promise<ReportReplay> {
  const g = report.game;
  if (!g) return { ok: false, reason: 'noGame' };
  let map = g.setup.map;
  if (g.mission) {
    map = missionMap(g.mission.id) ?? undefined;
    if (!map) return { ok: false, reason: 'noMission' };
    if ((await reportMapHash(map)) !== g.mission.mapHash) return { ok: false, reason: 'otherMap' };
  }
  if (!map) return { ok: false, reason: 'setup' };
  let game: ReturnType<typeof startGame>;
  try {
    game = startGame({ ...g.setup, map });
  } catch {
    return { ok: false, reason: 'setup' };
  }
  let state = game.state;
  for (const [index, action] of g.log.entries()) {
    try {
      state = playAction(state, game.rules, action).state;
    } catch (e) {
      return { ok: false, reason: 'action', index, action, detail: e instanceof Error ? e.message : String(e) };
    }
  }
  const stateHash = await reportStateHash(state);
  return { ok: true, actions: g.log.length, stateHash, same: stateHash === g.stateHash, state };
}
