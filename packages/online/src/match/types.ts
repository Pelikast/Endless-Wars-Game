import type { Action, GameEvent, GameId, GameState, Landscape, MapDef, Player, RulesetChoice, TileState, Unit } from '@awm/engine';
import type { GameSetup } from '../game.js';
import type { DeviceSource, DeviceTurn, MapFingerprint, MatchKind, SeatPlan } from './devices/types.js';

/**
 * Shapes of an online battle (docs/MATCHES.md § 4): what the server keeps
 * (`MatchRecord`), what each seat is given (`MatchView`, `MatchStep`) and the
 * requests a player sends (`MatchRequest`).
 */

/** An army of the battle: its index in `GameState.players` (every army is a person). */
export type Seat = number;

/** Turn time limits a battle may have, in hours (null: none). */
export const TURN_HOURS = [24, 72, 168, null] as const;
export type TurnHours = (typeof TURN_HOURS)[number];

/** What the creator chooses beside the map. */
export interface MatchSettings {
  fog: boolean;
  /** Starting funds of every army. */
  funds: number;
  turnHours: TurnHours;
}

/** A battle's game: the map snapshot with the settings applied, the seats' COs and the server's seed. */
export interface MatchSetup extends GameSetup {
  settings: MatchSettings;
}

/** How a battle ended (the engine's winner; null: nobody won). */
export interface MatchOutcome {
  winnerTeam: number | null;
}

/**
 * What the games show of every army whatever the fog (docs/research/README.md, "Fog: what an
 * opponent's view shows"): its live unit count, and its property count only with a property goal
 * or without fog. The view carries them because hidden units are removed from it.
 */
export interface MatchCounts {
  units: number[];
  properties: number[] | null;
}

/**
 * The map as every seat may know it (`publicMap`): its name, its rules (the client resolves them, and
 * shows them on "Rules of this map") and its battle backgrounds. Its units, events and scripts stay
 * on the server: the opening positions of a map under fog are part of what fog hides.
 */
export interface MatchMap {
  name: string;
  rules: RulesetChoice;
  landscape?: Landscape;
}

/** One seat's knowledge of the battle at `seq`: the redacted state (`viewFor`). */
export interface MatchView {
  seq: number;
  seat: Seat;
  state: GameState;
  counts: MatchCounts;
  ended: MatchOutcome | null;
  /** The battle's public map; absent from the views written before it was added (17/12/2026). */
  map?: MatchMap;
}

/** The top-level fields of a state, beside its units, tiles and players. */
export type StateFields = Omit<GameState, 'units' | 'tiles' | 'players'>;

/**
 * The change from a seat's view to its next one (`diffView`): units changed or appeared (whole, in
 * the new order), ids gone, the full id order when it is not "old order, then the new ones", tiles
 * and players changed (whole), top-level fields changed or dropped, and the public counts.
 */
export interface ViewDiff {
  seq: number;
  units?: Unit[];
  gone?: number[];
  order?: number[];
  tiles?: [number, TileState][];
  players?: Player[];
  fields?: Partial<StateFields>;
  dropped?: (keyof StateFields)[];
  counts?: MatchCounts;
  ended?: MatchOutcome;
}

/** Why a step happened when the seat's own order is not the cause. */
export type StepCause = 'undo' | 'timeout' | 'resign';

/**
 * What a seat is told of one change of the battle: the action as it saw it (null when it saw
 * nothing of it), the events it may know, and the diff of its view. `glimpse`: units the step
 * shows crossing its sight that neither view holds (a unit passing through), for presenting it.
 */
export interface MatchStep {
  seq: number;
  seat: Seat;
  action: Action | null;
  events: GameEvent[];
  diff: ViewDiff;
  glimpse?: Unit[];
  cause?: StepCause;
}

/** Stands for a unit the seat cannot see in a step's event (a hidden attacker). */
export const HIDDEN_UNIT = -1;

/** A player's place in a battle. `user` null: the account was deleted. */
export interface MatchSeat {
  user: string | null;
  co: string | null;
  tagCo: string | null;
  /** Turns ended by the clock in a row. */
  missed: number;
  /** Resigned out of turn: the army resigns as soon as its turn comes. */
  resigned: boolean;
}

/** Why the last action cannot be taken back: none of this turn, already undone once, it showed something, or it drew luck. */
export type MatchUndoBlock = 'none' | 'once' | 'revealed' | 'luck';

/** The state before the last action while it may still be taken back, else why not. */
export type MatchUndo = { state: GameState } | { block: MatchUndoBlock };

/** The last order played, kept so that a retry after a lost answer gets the same answer. */
export interface LastOrder {
  seat: Seat;
  /** The battle's `seq` the order was sent at. */
  seq: number;
  action: Action;
  reply: MatchStep;
}

/** Everything the server keeps of a battle (the full state, seed and log never leave it). */
export interface MatchRecord {
  id: string;
  /** Published map it was made from (null: the creator's own map). */
  mapId: string | null;
  setup: MatchSetup;
  /** One per army; null while the seat is free. */
  seats: (MatchSeat | null)[];
  /** SHA-256 of the invitation code (the code itself is never kept). */
  inviteHash: string;
  /** Number of changes so far: every action, undo or timeout adds one. */
  seq: number;
  /** null until the last seat is taken. */
  state: GameState | null;
  log: { seat: Seat; action: Action }[];
  undo: MatchUndo;
  last: LastOrder | null;
}

export type MatchStatus = 'open' | 'active' | 'ended';

/** Who to tell, and why, after a change (decided here, sent by the server). */
export interface MatchNotice {
  seat: Seat;
  kind: 'turn' | 'ended' | 'joined';
}

/** A change of a battle: the new record, every seat's steps, the caller's own step, and who to tell. */
export interface MatchUpdate {
  record: MatchRecord;
  steps: MatchStep[];
  reply: MatchStep | null;
  notify: MatchNotice[];
}

/** What an invitation shows before it is taken (`peek`): the battle's map and game, who made it, how many seats are taken (a battle between devices: how many human seats). */
export interface MatchPreview {
  mapName: string;
  base: GameId;
  /** The creator's name (null: their account was deleted). */
  creator: string | null;
  taken: number;
  seats: number;
  /** Only a battle between devices sets the three below (absent: server-refereed). */
  kind?: MatchKind;
  /** The ROM map's fingerprint a joiner's device must match (absent: a shared map). */
  fingerprint?: MapFingerprint;
  plan?: SeatPlan;
}

/** What a player asks of the server. */
export type MatchRequest =
  /** `teams`: the host's teams (0 to 3), one per army, which override the map's (absent: the map's own; docs/MATCHES.md § 4.2). */
  | { op: 'create'; mapId?: string; map?: MapDef; settings: MatchSettings; co: string | null; tagCo?: string | null; teams?: number[] }
  /** `code`: an invitation code as `inviteKey` reads it (a legacy token stays as it is). */
  | { op: 'peek'; code: string }
  | { op: 'join'; code: string; co: string | null; tagCo?: string | null; fingerprint?: MapFingerprint }
  /** A battle between devices (docs/MATCHES.md § 13.3): `armies` only with a ROM source, one `ARMIES` id per seat. */
  | { op: 'createDevices'; source: DeviceSource; plan: SeatPlan; seat: Seat; settings: MatchSettings; base: GameId; armies?: string[]; co: string | null; tagCo?: string | null }
  | { op: 'turn'; match: string; seq: number; turns: DeviceTurn[]; ended: MatchOutcome | null }
  | { op: 'act'; match: string; seq: number; action: Action }
  | { op: 'undo'; match: string; seq: number }
  | { op: 'resign'; match: string }
  /** Before the battle starts: its creator cancels it for everyone (`cancel`), a player who joined takes their seat back (`leave`); docs/MATCHES.md § 13.7. */
  | { op: 'cancel'; match: string }
  | { op: 'leave'; match: string }
  | { op: 'rematch'; match: string };
