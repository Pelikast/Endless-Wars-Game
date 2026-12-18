import { LocalMatches, SupabaseMatches, SupabaseService, type LocalMatchData, type MatchService } from '@awm/online';
import { localJson } from '../storage.js';
import { online } from './client.js';

/**
 * The online battles the app plays (docs/MATCHES.md § 4.6): the `match` function of the Supabase
 * project when the build has one, otherwise `LocalMatches` kept on this device, where any local
 * profile may take any seat (the e2e scenario, `?dev=norom`, a build without a server).
 */

const LOCAL_KEY = 'awm-match-local';

let service: MatchService | null = null;

export function matches(): MatchService {
  if (!service) {
    const o = online();
    service = o instanceof SupabaseService ? new SupabaseMatches(o) : new LocalMatches(o, { storage: localJson<LocalMatchData>(LOCAL_KEY) });
  }
  return service;
}
