import { turnDeadline, type MatchRow, type MatchSeatRow } from '../rows.js';
import type { MatchOutcome, MatchStatus, Seat } from '../types.js';
import type { DeviceEntry, DeviceProgress, DeviceRecord, DeviceSetup, DeviceTurn, DeviceUpdate, ForcedAction, MapFingerprint } from './types.js';

/**
 * A battle between devices as the database keeps it (supabase/migrations/20261219120000_match_devices.sql,
 * docs/MATCHES.md § 13.5): the rows of `matches`, `match_seats`, `match_shared` and `match_turns`,
 * made from a `DeviceRecord` and back. Pure and shared by the `match` edge function, `SupabaseMatches`
 * and `LocalMatches`, as `rows.ts` is for server-refereed battles.
 */

/** The `matches` row of a battle between devices: the common columns, its kind and, for a ROM map, the fingerprint. */
export interface DeviceMatchRow extends MatchRow {
  kind: 'devices';
  /** null for a shared map: its own data identifies it. */
  fingerprint: MapFingerprint | null;
}

/** A seat row: a taken human seat, or a computer's (no player, `computer` true). */
export interface DeviceSeatRow extends MatchSeatRow {
  computer: boolean;
}

/** What `match_shared` holds: how the battle was set up, and where it stands (null until the last human seat is taken). */
export interface DeviceSharedRow {
  setup: DeviceSetup;
  progress: DeviceProgress | null;
}

/** One entry of the log as `match_turns` holds it: `body` is what `kind` needs beside the seat and `seq`. */
export type DeviceLogRow =
  | { seq: number; seat: Seat; kind: 'turn'; body: { turns: DeviceTurn[]; ended: MatchOutcome | null } }
  | { seq: number; seat: Seat; kind: 'resign'; body: Record<string, never> }
  | { seq: number; seat: Seat; kind: 'timeout'; body: { action: ForcedAction } };

/**
 * Everything one change writes, in one transaction (`match_device_create` / `match_device_commit`):
 * the setup goes only with the creation (it never changes), the log row only when the change made an entry.
 */
export interface DeviceCommit {
  match: Omit<DeviceMatchRow, 'id'>;
  seats: DeviceSeatRow[];
  shared: { setup: DeviceSetup | null; progress: DeviceProgress | null };
  log: DeviceLogRow | null;
}

/** Where a battle between devices stands: open until the last human seat is taken, then active until the progress says it ended. */
function statusOf(r: DeviceRecord): MatchStatus {
  if (!r.progress) return 'open';
  return r.progress.ended ? 'ended' : 'active';
}

/** The `matches` row of `r`; `deadline`: when the turn clock runs out (`devicesDeadline`). */
export function deviceMatchRow(r: DeviceRecord, deadline: string | null): DeviceMatchRow {
  const { source, settings, base, armies } = r.setup;
  const p = r.progress;
  const status = statusOf(r);
  return {
    id: r.id,
    map_id: r.mapId,
    map_name: 'map' in source ? source.map.name : '',
    base,
    armies,
    settings,
    status,
    current_seat: p && status === 'active' ? p.current : null,
    day: p?.day ?? 0,
    seq: r.seq,
    winner_team: p?.ended?.winnerTeam ?? null,
    deadline_at: deadline,
    kind: 'devices',
    fingerprint: 'rom' in source ? source.rom : null,
  };
}

/**
 * The seat rows: every taken human seat, and one for each computer seat (no player). Once the battle
 * ended, a seat `won` when its team did and `lost` otherwise, so that nobody won when nobody did.
 */
export function deviceSeatRows(r: DeviceRecord): DeviceSeatRow[] {
  const ended = r.progress?.ended ?? null;
  return r.setup.plan.flatMap<DeviceSeatRow>((planned, seat) => {
    const result = !ended ? null : planned.team === ended.winnerTeam ? 'won' : 'lost';
    if (planned.by === 'computer') {
      return [{ seat, user_id: null, team: planned.team, co: planned.co ?? null, tag_co: planned.tagCo ?? null, missed: 0, resigned: false, result, computer: true }];
    }
    const s = r.seats[seat];
    return s ? [{ seat, user_id: s.user, team: planned.team, co: s.co, tag_co: s.tagCo, missed: s.missed, resigned: s.resigned, result, computer: false }] : [];
  });
}

/** The log row of an entry. */
export function deviceLogRow(e: DeviceEntry): DeviceLogRow {
  switch (e.kind) {
    case 'turn':
      return { seq: e.seq, seat: e.seat, kind: 'turn', body: { turns: e.turns, ended: e.ended } };
    case 'resign':
      return { seq: e.seq, seat: e.seat, kind: 'resign', body: {} };
    case 'timeout':
      return { seq: e.seq, seat: e.seat, kind: 'timeout', body: { action: e.action } };
  }
}

/** The entry of a log row (the log's last, read back for `DeviceRecord.last`). */
export function deviceEntryOf(row: DeviceLogRow): DeviceEntry {
  switch (row.kind) {
    case 'turn':
      return { seq: row.seq, seat: row.seat, kind: 'turn', turns: row.body.turns, ended: row.body.ended };
    case 'resign':
      return { seq: row.seq, seat: row.seat, kind: 'resign' };
    case 'timeout':
      return { seq: row.seq, seat: row.seat, kind: 'timeout', action: row.body.action };
  }
}

/**
 * When the turn clock of `after` runs out: a new limit whenever a chunk or a timeout is written,
 * the battle starts, or the turn changes hands (`current`) or the day changes; the old one
 * otherwise (a resignation out of turn); none without a limit or once the battle is over.
 */
export function devicesDeadline(before: DeviceRecord | null, after: DeviceRecord, entry: DeviceEntry | null, now: number, previous: string | null): string | null {
  const p = after.progress;
  const hours = after.setup.settings.turnHours;
  if (!p || p.ended || p.current === null || hours === null) return null;
  const b = before?.progress;
  const handed = !b || entry?.kind === 'turn' || entry?.kind === 'timeout' || b.current !== p.current || b.day !== p.day;
  return handed ? turnDeadline(now, hours) : previous;
}

/** The rows a change writes (`before`: the record and deadline as read, null for a new battle). */
export function devicesCommit(before: { record: DeviceRecord; deadline: string | null } | null, u: Pick<DeviceUpdate, 'record' | 'entry'>, now: number): DeviceCommit {
  const r = u.record;
  const { id: _id, ...match } = deviceMatchRow(r, devicesDeadline(before?.record ?? null, r, u.entry, now, before?.deadline ?? null));
  return { match, seats: deviceSeatRows(r), shared: { setup: before ? null : r.setup, progress: r.progress }, log: u.entry ? deviceLogRow(u.entry) : null };
}

/**
 * The battle back from its rows (`inviteHash` from the server's own column; `last`: the log's last
 * row, null before any entry). A seat is taken when it has a row that is not a computer's.
 */
export function deviceRecordOf(m: Pick<MatchRow, 'id' | 'map_id' | 'seq'>, inviteHash: string, seats: (MatchSeatRow & { computer?: boolean })[], shared: DeviceSharedRow, last: DeviceLogRow | null): DeviceRecord {
  const taken = new Map(seats.filter((s) => !s.computer).map((s) => [s.seat, s]));
  return {
    id: m.id,
    mapId: m.map_id,
    setup: shared.setup,
    seats: shared.setup.plan.map((_, i) => {
      const s = taken.get(i);
      return s ? { user: s.user_id, co: s.co, tagCo: s.tag_co, missed: s.missed, resigned: s.resigned } : null;
    }),
    inviteHash,
    seq: m.seq,
    progress: shared.progress,
    last: last ? deviceEntryOf(last) : null,
  };
}
