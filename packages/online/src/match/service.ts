import type { Action, GameId, MapDef } from '@awm/engine';
import type { DeviceEntry, DeviceProgress, DeviceReply, DeviceSetup, DeviceSource, DeviceTurn, MapFingerprint, MatchKind, SeatPlan } from './devices/types.js';
import type { MatchOutcome, MatchPreview, MatchSeat, MatchSettings, MatchStatus, MatchStep, MatchView, Seat } from './types.js';

/**
 * Online battles as the client sees them, whatever the backend (docs/MATCHES.md § 4.6): the
 * server's `match` function (lot 2) or `LocalMatches` (tests, e2e, offline development). Both
 * play through the same `playMatch`. Refusals throw `OnlineError` with the reason code.
 */

/** One army of a battle as listed. `name` null: a free seat, or a deleted account. */
export interface MatchSeatSummary {
  seat: Seat;
  army: string;
  name: string | null;
  co: string | null;
  you: boolean;
  /** A computer army of a battle between devices (no player, never free). */
  computer?: boolean;
}

/** A battle as the Battles tab lists it. */
export interface MatchSummary {
  id: string;
  mapName: string;
  base: GameId;
  settings: MatchSettings;
  status: MatchStatus;
  seats: MatchSeatSummary[];
  /** Whose turn it is (null while open). */
  current: Seat | null;
  day: number;
  seq: number;
  yourTurn: boolean;
  ended: MatchOutcome | null;
  /** When the current turn's clock runs out (ISO time; null without a limit or once over). */
  deadline: string | null;
  /** Set to `'devices'` for a battle between devices only (absent: server-refereed). */
  kind?: MatchKind;
  /** Set (to true) when the player made the battle: the one who may cancel it while it waits for players (absent otherwise). */
  youCreated?: true;
  /** The ROM mission id (`isMissionId`) of a battle between devices played on a ROM map; absent for every other battle (and from a server that predates it). */
  mission?: string;
}

/** What the creator sends: a published map (`mapId`) or their own (`map`). */
export interface NewMatchRequest {
  mapId?: string;
  map?: MapDef;
  settings: MatchSettings;
  co: string | null;
  tagCo?: string | null;
  /** One team (0 to 3) per army, overriding the map's (absent: the map's own). */
  teams?: number[];
}

/** What the creator of a battle between devices sends (docs/MATCHES.md § 13.3): `armies` only with a ROM source, one `ARMIES` id per seat. */
export interface NewDevicesMatchRequest {
  source: DeviceSource;
  plan: SeatPlan;
  /** The human seat the creator takes. */
  seat: Seat;
  settings: MatchSettings;
  base: GameId;
  armies?: string[];
  co: string | null;
  tagCo?: string | null;
}

/** A battle between devices as a device needs it to replay it: how it was set up, who holds the seats, where it stands and the log's entries it lacks. */
export interface DevicesLog {
  setup: DeviceSetup;
  /** One per army: a taken human seat; null while it is free and for a computer seat. */
  seats: (MatchSeat | null)[];
  /** null until the last human seat is taken. */
  progress: DeviceProgress | null;
  /** The battle's `seq`: the last entry's, however many entries are returned. */
  seq: number;
  /** The entries after `sinceSeq`, in `seq` order. */
  entries: DeviceEntry[];
}

export interface MatchService {
  /** Makes a battle with the player in its first seat; `code` (bare, as `formatCode` shows it) invites the others. */
  create(req: NewMatchRequest): Promise<{ match: MatchSummary; code: string }>;
  /** What an invitation shows before it is taken (a typed code is read as `inviteKey` reads it). */
  peek(code: string): Promise<MatchPreview>;
  /** Takes the first free seat; `fingerprint`: the device's own copy of a ROM map of a battle between devices (refused with `fingerprint` unless it is the battle's). */
  join(code: string, co: string | null, tagCo?: string | null, fingerprint?: MapFingerprint): Promise<MatchSummary>;
  /** Makes a battle between devices (a ROM's map or computer armies) with the player in the human seat they chose; `code` as for `create`. */
  createDevices(req: NewDevicesMatchRequest): Promise<{ match: MatchSummary; code: string }>;
  /** The player's battles: their turn first, then waiting, then finished. */
  list(): Promise<MatchSummary[]>;
  /** The player's head view, and its steps after `sinceSeq` (none when they are no longer kept: use the view). */
  view(match: string, sinceSeq?: number): Promise<{ view: MatchView; steps: MatchStep[] }>;
  /** Refused with `kind` on a battle between devices. */
  act(match: string, seq: number, action: Action): Promise<MatchStep>;
  /** Refused with `kind` on a battle between devices. */
  undo(match: string, seq: number): Promise<MatchStep>;
  /** A battle between devices as a device replays it, with only the log's entries after `sinceSeq` (`notFound` when the player cannot read it). */
  devicesLog(match: string, sinceSeq?: number): Promise<DevicesLog>;
  /** Sends the chunk of army turns the device whose turn it is built at the battle's `seq`; refused with `kind` on a server-refereed battle. */
  sendTurn(match: string, seq: number, turns: DeviceTurn[], ended: MatchOutcome | null): Promise<DeviceReply>;
  /** Leaves the battle, of either kind. */
  resign(match: string): Promise<void>;
  /** The battle's creator cancels it before it starts: it goes from every list and its invitation stops working (refused with `started`, `notCreator`, `notParticipant`; a retry is answered as the first time). */
  cancel(match: string): Promise<void>;
  /** A player who joined a battle that has not started takes their seat back, for someone else (refused with `started`, `creator`, `notParticipant`); the battle goes from their list. */
  leave(match: string): Promise<void>;
  /** The same map and settings again (a battle between devices: its plan too, the player in the seat they held), the others invited anew. */
  rematch(match: string): Promise<{ match: MatchSummary; code: string }>;
}

/** Battles in the order the Battles tab shows them: the player's turn, then waiting (open or active), then finished. */
export function sortMatches(list: MatchSummary[]): MatchSummary[] {
  const rank = (m: MatchSummary) => (m.yourTurn ? 0 : m.status === 'ended' ? 2 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b));
}
