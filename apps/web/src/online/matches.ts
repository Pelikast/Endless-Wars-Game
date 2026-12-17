import { LocalMatches, SupabaseMatches, SupabaseService, type LocalMatchData, type MatchService } from '@awm/online';
import type { GameId } from '@awm/engine';
import { localJson } from '../storage.js';
import { online } from './client.js';

/**
 * The online battles the app plays (docs/MATCHES.md § 4.6): the `match` function of the Supabase
 * project when the build has one, otherwise `LocalMatches` kept on this device, where any local
 * profile may take any seat (the e2e scenario, `?dev=norom`, a build without a server). Invitation
 * links point back at this page.
 */

const LOCAL_KEY = 'awm-match-local';
/** Battle id → its invitation link: the server keeps only the token's hash, so the creator's device keeps the link. */
const INVITES_KEY = 'awm-match-invites';

let service: MatchService | null = null;

export function matches(): MatchService {
  if (!service) {
    const inviteBase = `${location.origin}${location.pathname}`;
    const o = online();
    service = o instanceof SupabaseService ? new SupabaseMatches(o, { inviteBase }) : new LocalMatches(o, { storage: localJson<LocalMatchData>(LOCAL_KEY), inviteBase });
  }
  return service;
}

function invites(): Record<string, string> {
  const all = localJson<Record<string, string>>(INVITES_KEY).load();
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
}

/** The invitation link of a battle made on this device, if kept. */
export function inviteOf(match: string): string | null {
  const url = invites()[match];
  return typeof url === 'string' ? url : null;
}

/** Keeps a battle's invitation link (null: forgets it, the battle started or ended). */
export function keepInvite(match: string, url: string | null): void {
  const all = invites();
  if (url) all[match] = url;
  else delete all[match];
  localJson<Record<string, string>>(INVITES_KEY).save(all);
}

/**
 * The link the creator sends: the server's invitation, the battle's game (the joiner picks a CO of it
 * before the server answers) and, until version 0.2.0, this page's `dev` switches with `matches`
 * (it shows the battles at all; the installed app remembers it without carrying it in its address).
 */
export function shareableInvite(url: string, game: GameId): string {
  const u = new URL(url, location.href);
  u.searchParams.set('game', game);
  for (const d of new Set([...new URLSearchParams(location.search).getAll('dev'), 'matches'])) u.searchParams.append('dev', d);
  return u.href;
}
