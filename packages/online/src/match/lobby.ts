import type { MapDef } from '@awm/engine';
import { rulesFor, startGame } from '../game.js';
import type { Checked } from '../validate.js';
import { applyTeams, checkSeatCos, hasTwoTeams } from './maps.js';
import { matchSetup } from './setup.js';
import type { MatchNotice, MatchPreview, MatchRecord, MatchSeat, MatchSettings, MatchStatus, MatchUpdate, Seat } from './types.js';

/**
 * A battle before it starts: made by its creator (seat 0), filled seat by seat through the
 * invitation, started when the last seat is taken (docs/MATCHES.md § 1). Pure: the server draws
 * the id, the seed and the invitation code.
 */

/** Where a battle stands. */
export function matchStatus(r: MatchRecord): MatchStatus {
  if (!r.state) return 'open';
  return r.state.winnerTeam === null ? 'active' : 'ended';
}

/** The seats a player holds (one on the server; `LocalMatches` lets one device hold them all). */
export function seatsOf(r: Pick<MatchRecord, 'seats'>, user: string): Seat[] {
  return r.seats.flatMap((s, i) => (s?.user === user ? [i] : []));
}

/** The rules a battle plays with (resolved on each request: they are not stored). */
export const matchRules = (r: MatchRecord) => rulesFor(r.setup.map, r.setup.base).rules;

export const newSeat = (user: string, co: string | null, tagCo: string | null): MatchSeat => ({ user, co, tagCo, missed: 0, resigned: false });

/** What the server draws for a new battle. */
export interface MatchDraw {
  id: string;
  seed: number;
  inviteHash: string;
}

/**
 * A new battle on a map already checked by `checkMatchMap`, its creator in seat 0. `teams` (the
 * host's, one per army: reason `teams` when they do not fit the map or leave one team) are put on
 * the map's snapshot here, before the view, the steps, the end and a rematch read it.
 */
export function createMatch(
  draw: MatchDraw,
  user: string,
  source: { mapId: string | null; map: MapDef },
  settings: MatchSettings,
  co: string | null,
  tagCo: string | null,
  teams?: readonly number[],
): Checked<MatchRecord> {
  const bad = checkSeatCos(source.map, co, tagCo);
  if (bad) return { ok: false, reason: bad };
  if (teams && (teams.length !== source.map.players.length || !hasTwoTeams(teams))) return { ok: false, reason: 'teams' };
  const map = teams ? applyTeams(source.map, teams) : source.map;
  const free = map.players.map(() => ({ co: null, tagCo: null }));
  return {
    ok: true,
    value: {
      id: draw.id,
      mapId: source.mapId,
      setup: matchSetup(source.mapId, map, settings, free, draw.seed),
      seats: map.players.map((_, i) => (i === 0 ? newSeat(user, co, tagCo) : null)),
      inviteHash: draw.inviteHash,
      seq: 0,
      state: null,
      log: [],
      undo: { block: 'none' },
      last: null,
    },
  };
}

/** Why a player cannot take a seat of the battle now: it `started` (or every seat is taken), or they are `joined` already. */
export function joinRefusal(r: MatchRecord, user: string, opts: { multiSeat?: boolean } = {}): 'started' | 'joined' | null {
  if (r.state || !r.seats.includes(null)) return 'started';
  return !opts.multiSeat && seatsOf(r, user).length ? 'joined' : null;
}

/** What an invitation shows of an open battle (the creator's name comes from the caller: only it knows the profiles). */
export function matchPreview(r: MatchRecord, creator: string | null): MatchPreview {
  return { mapName: r.setup.map.name, base: r.setup.base, creator, taken: r.seats.filter((s) => s !== null).length, seats: r.seats.length };
}

/**
 * A player takes the first free seat of an open battle (reasons: `started`, `joined` when they
 * already hold one, `co`). The battle starts when the last seat is taken: its game is set up
 * with every seat's CO, and the army whose turn it is gets told.
 */
export function joinMatch(r: MatchRecord, user: string, co: string | null, tagCo: string | null, opts: { multiSeat?: boolean } = {}): Checked<MatchUpdate> {
  const refused = joinRefusal(r, user, opts);
  if (refused) return { ok: false, reason: refused };
  const bad = checkSeatCos(r.setup.map, co, tagCo);
  if (bad) return { ok: false, reason: bad };
  const free = r.seats.indexOf(null);
  const seats = r.seats.map((s, i) => (i === free ? newSeat(user, co, tagCo) : s));
  const others = (seat: Seat) => seats[seat]?.user !== user;
  const notify: MatchNotice[] = seats.flatMap((s, seat) => (s && others(seat) ? [{ seat, kind: 'joined' as const }] : []));
  if (seats.includes(null)) return { ok: true, value: { record: { ...r, seats }, steps: [], reply: null, notify } };
  const setup = { ...r.setup, cos: seats.map((s) => s?.co ?? null), tagCos: seats.map((s) => s?.tagCo ?? null) };
  const { state } = startGame(setup);
  if (others(state.current)) notify.push({ seat: state.current, kind: 'turn' });
  return { ok: true, value: { record: { ...r, setup, seats, state }, steps: [], reply: null, notify } };
}
