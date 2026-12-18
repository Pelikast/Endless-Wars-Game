import type { Action, GameId, MapDef } from '@awm/engine';
import type { MatchNotice, MatchOutcome, MatchSeat, MatchSettings, Seat } from '../types.js';

/**
 * Shapes of a battle between devices (docs/MATCHES.md § 13): what the server keeps of it (the
 * fingerprint or the shared map, the seat plan, the seed, the progress and the log's tail) and
 * what the devices send. The server never holds a ROM's map and never runs the engine for it.
 */

/** `'referee'`: the server runs the engine (§§ 4 to 6); `'devices'`: every device does, the server relays. Old rows are `'referee'`. */
export type MatchKind = 'referee' | 'devices';

/** What identifies a map extracted from a ROM, without holding it: two fingerprints are the same only when all four fields are. */
export interface MapFingerprint {
  game: GameId;
  /** The ROM mission's id (`isMissionId`: `aw2:147:hard`). */
  mission: string;
  /** `ROM_READER_VERSION` of the reader that extracted it. */
  reader: number;
  /** SHA-256 of the canonical JSON of the map as extracted, without its dialogues and name. */
  hash: string;
}

/** Where a battle's map comes from, as a request says it: each device's own ROM, a published map, or the creator's own map. */
export type DeviceSource = { rom: MapFingerprint } | { mapId: string } | { map: MapDef };

/** The same as the server keeps it: a shared map with the id it was published under (null: the creator's own), or a ROM's fingerprint. */
export type DeviceRecordSource = { mapId: string | null; map: MapDef } | { rom: MapFingerprint };

/** One army of the map: who plays it, its team (0 to 3, overriding the map's) and, for a computer seat, its CO and tag partner (null: none). */
export interface PlannedSeat {
  by: 'human' | 'computer';
  team: number;
  co?: string | null;
  tagCo?: string | null;
}

/** One planned seat per army of the map. */
export type SeatPlan = PlannedSeat[];

/** One army's turn: every action it played (the last an `endTurn` unless the battle ended) and the armies it defeated, of any kind. */
export interface DeviceTurn {
  seat: Seat;
  actions: Action[];
  out: Seat[];
}

/** What a human army owes the log when its player did not play its turn: an `endTurn` after a timeout, a `resign`. */
export type ForcedAction = 'endTurn' | 'resign';

/** Where a battle between devices stands, as the server follows it without the engine (§ 13.2). */
export interface DeviceProgress {
  /** The next army to play in the log. */
  army: Seat;
  day: number;
  /** The human seat whose device must send the next chunk; null once the battle ended. */
  current: Seat | null;
  /** Armies out of the battle. */
  out: Seat[];
  /** Per seat, the forced actions not yet in the log, oldest first. */
  forced: ForcedAction[][];
  /** Actions in the log so far (bounded by `MAX_ACTIONS`). */
  actions: number;
  ended: MatchOutcome | null;
}

/** What a battle is set up with: the map's source, the plan, the settings, the game it plays by, the armies, the seed and the computer's revision. */
export interface DeviceSetup {
  source: DeviceRecordSource;
  plan: SeatPlan;
  settings: MatchSettings;
  /** The rules the battle plays by (a ROM source: its fingerprint's game). */
  base: GameId;
  /** Every seat's army id (`ARMIES`). */
  armies: string[];
  seed: number;
  /** `AI_REVISION` of the computer's play at creation. */
  aiRevision: number;
}

/** One change of the battle's log; `seq` is the battle's `seq` once it is made. */
export type DeviceEntry =
  | { seq: number; seat: Seat; kind: 'turn'; turns: DeviceTurn[]; ended: MatchOutcome | null }
  | { seq: number; seat: Seat; kind: 'resign' }
  | { seq: number; seat: Seat; kind: 'timeout'; action: ForcedAction };

/** Everything the server keeps of a battle between devices (the log itself is written row by row). */
export interface DeviceRecord {
  id: string;
  /** Published map it was made from (null: the creator's own map, or a ROM's). */
  mapId: string | null;
  setup: DeviceSetup;
  /** One per army: a taken human seat; null while it is free and for a computer seat. */
  seats: (MatchSeat | null)[];
  /** SHA-256 of the invitation code (the code itself is never kept). */
  inviteHash: string;
  /** Number of changes so far: every chunk, resignation and timeout adds one. */
  seq: number;
  /** null until the last human seat is taken. */
  progress: DeviceProgress | null;
  /** The log's last entry, kept so that a retry after a lost answer gets the same answer. */
  last: DeviceEntry | null;
}

/** What a participant is answered after a change: the battle's `seq` and where it stands. */
export interface DeviceReply {
  seq: number;
  progress: DeviceProgress;
}

/** A change of a battle between devices: the new record, the log entry to write, who to tell, and the caller's answer. */
export interface DeviceUpdate {
  record: DeviceRecord;
  /** null when nothing was written (a join, a retry). */
  entry: DeviceEntry | null;
  notify: MatchNotice[];
  reply: DeviceReply | null;
}
