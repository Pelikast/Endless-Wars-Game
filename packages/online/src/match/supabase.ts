import type { Action } from '@awm/engine';
import { OnlineError, signedIn, validOrThrow } from '../service.js';
import type { SupabaseService } from '../supabase.js';
import { matchSummary, stepsSince, type MatchRow, type MatchSeatNameRow } from './rows.js';
import { sortMatches, type MatchService, type MatchSummary, type NewMatchRequest } from './service.js';
import { checkMatchRequest } from './setup.js';
import type { MatchPreview, MatchStep, MatchView } from './types.js';

/**
 * Online battles on the Supabase project (docs/MATCHES.md § 4.6): every write through the `match`
 * edge function, reads through PostgREST, which shows a player their battles, their seats and their
 * own view only (row level security, supabase/migrations/20261216120000_matches.sql).
 */

/** The `matches` columns a participant may read (`MatchRow`), with each seat's player embedded. */
const LIST =
  'id,map_id,map_name,base,armies,settings,status,current_seat,day,seq,winner_team,deadline_at,match_seats(seat,user_id,co,profile:profiles(name))';

/** Battles listed at most (the server keeps at most 30 unfinished per player; the rest are finished ones). */
const LISTED = 100;

type ListRow = MatchRow & { match_seats: (Omit<MatchSeatNameRow, 'name'> & { profile: { name: string } | null })[] };

/** What `create` and `rematch` answer: the battle, and the invitation's code (only the creator ever gets it). */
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

  join(code: string, co: string | null, tagCo?: string | null): Promise<MatchSummary> {
    return this.send({ op: 'join', code, co, ...(tagCo !== undefined ? { tagCo } : {}) });
  }

  async list(): Promise<MatchSummary[]> {
    const me = signedIn(this.online);
    const rows = await this.online.request<ListRow[]>('GET', `/rest/v1/matches?select=${LIST}&order=updated_at.desc&limit=${LISTED}`);
    return sortMatches(rows.map(({ match_seats, ...m }) => matchSummary(m, match_seats.map(({ profile, ...s }) => ({ ...s, name: profile?.name ?? null })), me.id)));
  }

  async view(match: string, sinceSeq?: number): Promise<{ view: MatchView; steps: MatchStep[] }> {
    const rows = await this.online.request<{ view: MatchView; steps: MatchStep[] }[]>('GET', `/rest/v1/match_views?match_id=eq.${encodeURIComponent(match)}&select=view,steps`);
    const row = rows[0];
    // No view: not a player of this battle, or the battle has not started.
    if (!row) throw new OnlineError('notFound');
    return { view: row.view, steps: stepsSince(row.steps, sinceSeq) };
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

  rematch(match: string): Promise<Created> {
    return this.send({ op: 'rematch', match });
  }
}
