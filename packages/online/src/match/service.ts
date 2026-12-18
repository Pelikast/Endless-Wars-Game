import type { Action, GameId, MapDef } from '@awm/engine';
import type { MatchKind } from './devices/types.js';
import type { MatchOutcome, MatchPreview, MatchSettings, MatchStatus, MatchStep, MatchView, Seat } from './types.js';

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
}

/** What the creator sends: a published map (`mapId`) or their own (`map`). */
export interface NewMatchRequest {
  mapId?: string;
  map?: MapDef;
  settings: MatchSettings;
  co: string | null;
  tagCo?: string | null;
}

export interface MatchService {
  /** Makes a battle with the player in its first seat; `code` (bare, as `formatCode` shows it) invites the others. */
  create(req: NewMatchRequest): Promise<{ match: MatchSummary; code: string }>;
  /** What an invitation shows before it is taken (a typed code is read as `inviteKey` reads it). */
  peek(code: string): Promise<MatchPreview>;
  join(code: string, co: string | null, tagCo?: string | null): Promise<MatchSummary>;
  /** The player's battles: their turn first, then waiting, then finished. */
  list(): Promise<MatchSummary[]>;
  /** The player's head view, and its steps after `sinceSeq` (none when they are no longer kept: use the view). */
  view(match: string, sinceSeq?: number): Promise<{ view: MatchView; steps: MatchStep[] }>;
  act(match: string, seq: number, action: Action): Promise<MatchStep>;
  undo(match: string, seq: number): Promise<MatchStep>;
  resign(match: string): Promise<void>;
  /** The same map and settings again, the player in the first seat, the others invited anew. */
  rematch(match: string): Promise<{ match: MatchSummary; code: string }>;
}

/** Battles in the order the Battles tab shows them: the player's turn, then waiting (open or active), then finished. */
export function sortMatches(list: MatchSummary[]): MatchSummary[] {
  const rank = (m: MatchSummary) => (m.yourTurn ? 0 : m.status === 'ended' ? 2 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b));
}
