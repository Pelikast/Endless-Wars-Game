import type { Action } from '@awm/engine';
import { OnlineError, signedIn, validOrThrow } from '../service.js';
import type { SupabaseService } from '../supabase.js';
import { deviceEntryOf, deviceRecordOf, type DeviceLogRow, type DeviceSharedRow } from './devices/rows.js';
import type { DeviceReply, DeviceTurn, MapFingerprint } from './devices/types.js';
import { firstSeatUser, matchSummary, stepsSince, type MatchRow, type MatchSeatNameRow, type MatchSeatRow } from './rows.js';
import { sortMatches, type DevicesLog, type MatchService, type MatchSummary, type NewDevicesMatchRequest, type NewMatchRequest } from './service.js';
import { checkMatchRequest } from './setup.js';
import type { MatchOutcome, MatchPreview, MatchStep, MatchView } from './types.js';

/**
 * Online battles on the Supabase project (docs/MATCHES.md § 4.6): every write through the `match`
 * edge function, reads through PostgREST, which shows a player their battles, their seats and their
 * own view only (row level security, supabase/migrations/20261216120000_matches.sql).
 */

/** The `matches` columns a participant may read (`MatchRow`), with each seat's player embedded. */
const LIST =
  'id,map_id,map_name,base,armies,settings,status,current_seat,day,seq,winner_team,deadline_at,kind,fingerprint,match_seats(seat,user_id,co,computer,joined_at,profile:profiles(name))';

/** Battles listed at most (the server keeps at most 30 unfinished per player; the rest are finished ones). */
const LISTED = 100;

/** What a device replays a battle between devices from, in one read (a consistent snapshot): the battle's `seq`, its setup and progress, its seats. */
const DEVICES_LOG = 'id,map_id,seq,match_shared(setup,progress),match_seats(seat,user_id,team,co,tag_co,missed,resigned,result,computer)';

/** Log entries read per request (the project caps the rows an answer holds, and a long battle's log may pass it). */
const LOG_PAGE = 500;

type ListRow = MatchRow & { match_seats: (Omit<MatchSeatNameRow, 'name'> & { joined_at: string; profile: { name: string } | null })[] };

/** A battle's `seq`, setup, progress and seats as `DEVICES_LOG` reads them (PostgREST embeds a relation keyed by the other table's primary key as one object, and tolerated here as a list of one). */
interface DevicesLogRow {
  id: string;
  map_id: string | null;
  seq: number;
  match_shared: DeviceSharedRow | DeviceSharedRow[] | null;
  match_seats: (MatchSeatRow & { computer: boolean })[];
}

/** What `create`, `createDevices` and `rematch` answer: the battle, and the invitation's code (only the creator ever gets it). */
interface Created {
  match: MatchSummary;
  code: string;
}

export class SupabaseMatches implements MatchService {
  constructor(private online: Pick<SupabaseService, 'request' | 'user'>) {}

  /** A request to the `match` function, checked as the server checks it (to explain a refusal without a round trip); what is sent is what passed. */
  private async send<T>(body: Record<string, unknown>): Promise<T> {
    return this.online.request<T>('POST', '/functions/v1/match', validOrThrow(checkMatchRequest(body)));
  }

  create(req: NewMatchRequest): Promise<Created> {
    return this.send({ op: 'create', ...req });
  }

  peek(code: string): Promise<MatchPreview> {
    return this.send({ op: 'peek', code });
  }

  join(code: string, co: string | null, tagCo?: string | null, fingerprint?: MapFingerprint): Promise<MatchSummary> {
    return this.send({ op: 'join', code, co, ...(tagCo !== undefined ? { tagCo } : {}), ...(fingerprint ? { fingerprint } : {}) });
  }

  createDevices(req: NewDevicesMatchRequest): Promise<Created> {
    return this.send({ op: 'createDevices', ...req });
  }

  async list(): Promise<MatchSummary[]> {
    const me = signedIn(this.online);
    const rows = await this.online.request<ListRow[]>('GET', `/rest/v1/matches?select=${LIST}&order=updated_at.desc&limit=${LISTED}`);
    return sortMatches(rows.map(({ match_seats, ...m }) => matchSummary(m, match_seats.map(({ profile, ...s }) => ({ ...s, name: profile?.name ?? null })), me.id, firstSeatUser(match_seats))));
  }

  async view(match: string, sinceSeq?: number): Promise<{ view: MatchView; steps: MatchStep[] }> {
    const rows = await this.online.request<{ view: MatchView; steps: MatchStep[] }[]>('GET', `/rest/v1/match_views?match_id=eq.${encodeURIComponent(match)}&select=view,steps`);
    const row = rows[0];
    // No view: not a player of this battle, or the battle has not started.
    if (!row) throw new OnlineError('notFound');
    return { view: row.view, steps: stepsSince(row.steps, sinceSeq) };
  }

  /**
   * The battle's snapshot first, then the log's entries after `sinceSeq` up to its `seq` (a chunk
   * written in between is left for the next read, so the entries always end where the snapshot does).
   */
  async devicesLog(match: string, sinceSeq?: number): Promise<DevicesLog> {
    const id = encodeURIComponent(match);
    const [row] = await this.online.request<DevicesLogRow[]>('GET', `/rest/v1/matches?id=eq.${id}&select=${DEVICES_LOG}`);
    const shared = Array.isArray(row?.match_shared) ? row.match_shared[0] : row?.match_shared;
    // No row: not a player of this battle, or not a battle between devices.
    if (!row || !shared) throw new OnlineError('notFound');
    const record = deviceRecordOf(row, '', row.match_seats, shared, null);
    const entries = [];
    let after = Math.max(0, Math.trunc(sinceSeq ?? 0) || 0);
    while (after < row.seq) {
      const path = `/rest/v1/match_turns?match_id=eq.${id}&seq=gt.${after}&seq=lte.${row.seq}&order=seq&limit=${LOG_PAGE}&select=seq,seat,kind,body`;
      const page = await this.online.request<DeviceLogRow[]>('GET', path);
      entries.push(...page.map(deviceEntryOf));
      after = page.at(-1)?.seq ?? row.seq;
      if (page.length < LOG_PAGE) break;
    }
    const { setup, seats, progress, seq } = record;
    return { setup, seats, progress, seq, entries };
  }

  sendTurn(match: string, seq: number, turns: DeviceTurn[], ended: MatchOutcome | null): Promise<DeviceReply> {
    return this.send({ op: 'turn', match, seq, turns, ended });
  }

  act(match: string, seq: number, action: Action): Promise<MatchStep> {
    return this.send({ op: 'act', match, seq, action });
  }

  undo(match: string, seq: number): Promise<MatchStep> {
    return this.send({ op: 'undo', match, seq });
  }

  async resign(match: string): Promise<void> {
    await this.send({ op: 'resign', match });
  }

  async cancel(match: string): Promise<void> {
    await this.send({ op: 'cancel', match });
  }

  async leave(match: string): Promise<void> {
    await this.send({ op: 'leave', match });
  }

  rematch(match: string): Promise<Created> {
    return this.send({ op: 'rematch', match });
  }
}
