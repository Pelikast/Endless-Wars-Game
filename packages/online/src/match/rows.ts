import type { GameId, GameState } from '@awm/engine';
import { matchRules, matchStatus } from './lobby.js';
import type { MatchSummary } from './service.js';
import { matchView, publicMap } from './view.js';
import type { LastOrder, MatchRecord, MatchSettings, MatchSetup, MatchStatus, MatchStep, MatchUndo, MatchUpdate, MatchView, Seat } from './types.js';
import type { MapFingerprint, MatchKind } from './devices/types.js';

/**
 * A battle as the database keeps it (supabase/migrations/20261216120000_matches.sql): the rows of
 * `matches`, `match_seats`, `match_private` and `match_views`, made from a `MatchRecord` and back.
 * Pure and shared by the `match` edge function, `SupabaseMatches` and `LocalMatches`, so that what
 * a player reads is made the same way whatever the backend.
 */

/** Steps kept per seat for `view(match, sinceSeq)`; older ones are dropped (the head view stays). The SQL `match_write` keeps as many. */
export const KEPT_STEPS = 500;

/** The `matches` columns a participant may read (the invitation's hash is the server's alone). */
export interface MatchRow {
  id: string;
  map_id: string | null;
  map_name: string;
  base: GameId;
  /** Every seat's army, free seats included. */
  armies: string[];
  settings: MatchSettings;
  status: MatchStatus;
  current_seat: Seat | null;
  day: number;
  seq: number;
  winner_team: number | null;
  /** When the turn clock runs out (ISO time); null: no limit, or no turn running. */
  deadline_at: string | null;
  /** Absent from the rows of a server-refereed battle (the database's default is `'referee'`). */
  kind?: MatchKind;
  /** The ROM map a battle between devices is played on; absent or null for every other battle. */
  fingerprint?: MapFingerprint | null;
}

/** A taken seat (`user_id` null: the account was deleted). */
export interface MatchSeatRow {
  seat: Seat;
  user_id: string | null;
  team: number;
  co: string | null;
  tag_co: string | null;
  missed: number;
  resigned: boolean;
  result: 'won' | 'lost' | null;
}

/** What never leaves the server: the game, its seed and its log. */
export interface MatchPrivateRow {
  setup: MatchSetup;
  state: GameState | null;
  log: MatchRecord['log'];
  undo: MatchUndo;
  last: LastOrder | null;
}

/** One seat's head view and this change's steps for it. */
export interface MatchViewRow {
  seat: Seat;
  user_id: string | null;
  seq: number;
  view: MatchView;
  steps: MatchStep[];
  /** true: the steps replace the kept ones (the seat played: it knew everything before). */
  reset: boolean;
}

/** Everything one change writes, in one transaction (`match_create` / `match_commit`). */
export interface MatchCommit {
  match: Omit<MatchRow, 'id'>;
  seats: MatchSeatRow[];
  private: MatchPrivateRow;
  views: MatchViewRow[];
}

/** A seat as the Battles tab names it (`name` from the seat's profile). */
export interface MatchSeatNameRow {
  seat: Seat;
  user_id: string | null;
  co: string | null;
  name: string | null;
  /** Only a battle between devices has computer seats. */
  computer?: boolean;
}

const HOUR_MS = 3_600_000;

/** When a turn clock of `hours` started at `now` runs out (ISO time). */
export const turnDeadline = (now: number, hours: number): string => new Date(now + hours * HOUR_MS).toISOString();

const teamOf = (r: MatchRecord, seat: Seat) => r.setup.map.players[seat]?.team ?? seat;

/**
 * When the turn clock of `after` runs out: a new limit each time the turn changes hands (or the
 * battle starts), the old one otherwise (an undo, a resignation out of turn); none without a limit
 * or once the battle is over.
 */
export function matchDeadline(before: MatchRecord | null, after: MatchRecord, now: number, previous: string | null): string | null {
  const s = after.state;
  const hours = after.setup.settings.turnHours;
  if (!s || s.winnerTeam !== null || hours === null) return null;
  const b = before?.state;
  const handed = !b || b.current !== s.current || b.day !== s.day;
  return handed ? turnDeadline(now, hours) : previous;
}

export function matchRow(r: MatchRecord, deadline: string | null): MatchRow {
  const status = matchStatus(r);
  const s = r.state;
  return {
    id: r.id,
    map_id: r.mapId,
    map_name: r.setup.map.name,
    base: r.setup.base,
    armies: r.setup.map.players.map((p) => p.army),
    settings: r.setup.settings,
    status,
    current_seat: s && status === 'active' ? s.current : null,
    day: s?.day ?? 0,
    seq: r.seq,
    winner_team: s?.winnerTeam ?? null,
    deadline_at: deadline,
  };
}

export function seatRows(r: MatchRecord): MatchSeatRow[] {
  const winner = r.state?.winnerTeam ?? null;
  return r.seats.flatMap((s, seat) => {
    if (!s) return [];
    const result = winner === null ? null : teamOf(r, seat) === winner ? 'won' : 'lost';
    return [{ seat, user_id: s.user, team: teamOf(r, seat), co: s.co, tag_co: s.tagCo, missed: s.missed, resigned: s.resigned, result }];
  });
}

/** The battle back from its rows (`inviteHash` from the server's own column). */
export function recordOf(m: Pick<MatchRow, 'id' | 'map_id' | 'seq'>, inviteHash: string, seats: MatchSeatRow[], p: MatchPrivateRow): MatchRecord {
  const taken = new Map(seats.map((s) => [s.seat, s]));
  return {
    id: m.id,
    mapId: m.map_id,
    setup: p.setup,
    seats: p.setup.map.players.map((_, i) => {
      const s = taken.get(i);
      return s ? { user: s.user_id, co: s.co, tagCo: s.tag_co, missed: s.missed, resigned: s.resigned } : null;
    }),
    inviteHash,
    seq: m.seq,
    state: p.state,
    log: p.log,
    undo: p.undo,
    last: p.last,
  };
}

/**
 * The rows a change writes. Every seat's head view is made afresh from the new state when the
 * change gave steps or started the battle; the seat whose order it was (`reply`) gets its steps
 * list replaced, the others append theirs.
 */
export function matchCommit(before: { record: MatchRecord; deadline: string | null } | null, u: Pick<MatchUpdate, 'record' | 'steps' | 'reply'>, now: number): MatchCommit {
  const r = u.record;
  const { id: _id, ...match } = matchRow(r, matchDeadline(before?.record ?? null, r, now, before?.deadline ?? null));
  const s = r.state;
  const started = !!s && !before?.record.state;
  const views: MatchViewRow[] = [];
  if (s && (u.steps.length || started)) {
    const rules = matchRules(r);
    r.seats.forEach((seat, i) =>
      views.push({ seat: i, user_id: seat?.user ?? null, seq: r.seq, view: matchView(s, rules, i, r.seq, publicMap(r.setup.map)), steps: u.steps.filter((st) => st.seat === i), reset: u.reply?.seat === i }),
    );
  }
  return { match, seats: seatRows(r), private: { setup: r.setup, state: r.state, log: r.log, undo: r.undo, last: r.last }, views };
}

/**
 * A battle as listed, from its rows (the player's seats are those whose `user_id` is theirs).
 * `creator`: who made it, when the caller knows (the list does, from the first seat taken: `firstSeatUser`).
 */
export function matchSummary(m: MatchRow, seats: MatchSeatNameRow[], user: string, creator?: string | null): MatchSummary {
  const taken = new Map(seats.map((s) => [s.seat, s]));
  const held = seats.filter((s) => s.user_id === user).map((s) => s.seat);
  return {
    id: m.id,
    mapName: m.map_name,
    base: m.base,
    settings: m.settings,
    status: m.status,
    seats: m.armies.map((army, seat) => {
      const s = taken.get(seat);
      return { seat, army, name: s?.user_id ? s.name : null, co: s?.co ?? null, you: held.includes(seat), ...(s?.computer ? { computer: true } : {}) };
    }),
    current: m.current_seat,
    day: m.day,
    seq: m.seq,
    yourTurn: m.status === 'active' && m.current_seat !== null && held.includes(m.current_seat),
    ended: m.status === 'ended' && m.winner_team !== null ? { winnerTeam: m.winner_team } : null,
    deadline: m.status === 'active' ? m.deadline_at : null,
    ...(m.kind === 'devices' ? { kind: m.kind } : {}),
    ...(creator === user ? { youCreated: true as const } : {}),
    // The server keeps no ROM text: the list names the mission from the device's own ROM.
    ...(m.fingerprint ? { mission: m.fingerprint.mission } : {}),
  };
}

/** The player of the seat taken first, by its `joined_at` (the creator takes a seat when they make the battle, so it is theirs): null when no seat has a player or a time. */
export function firstSeatUser(seats: { user_id: string | null; joined_at?: string }[]): string | null {
  const dated = seats.flatMap((s) => (s.joined_at ? [{ user: s.user_id, at: s.joined_at }] : []));
  // ISO times of one zone compare as text.
  const first = dated.reduce<(typeof dated)[number] | null>((a, b) => (a && a.at <= b.at ? a : b), null);
  return first?.user ?? null;
}

/** The kept steps after `sinceSeq`, or none when they no longer reach back to it (the head view then serves). */
export function stepsSince(kept: MatchStep[], sinceSeq: number | undefined): MatchStep[] {
  const first = kept[0];
  const complete = sinceSeq !== undefined && !!first && first.seq <= sinceSeq + 1;
  return complete ? kept.filter((s) => s.seq > sinceSeq) : [];
}
