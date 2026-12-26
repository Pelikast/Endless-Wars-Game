import { createOnlineService, LocalService, type LocalData, type OnlineService, type RunTicket } from '@awm/online';
import { localJson } from '../storage.js';

/**
 * The online service the app uses: the Supabase project given at build time
 * (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY), otherwise everything stays on
 * this device (same checks and rankings, nothing is shared).
 */

const LOCAL_KEY = 'awm-online-local';
const SESSION_KEY = 'awm-online-session';
const PUBLISHED_KEY = 'awm-published';


let service: OnlineService | null = null;

export function online(): OnlineService {
  if (!service) {
    const env = import.meta.env as Record<string, string | undefined>;
    const session = localJson<string>(SESSION_KEY);
    service = createOnlineService(
      { url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY },
      () => new LocalService(localJson<LocalData>(LOCAL_KEY)),
      { get: () => session.load(), set: (v) => session.save(v) },
    );
  }
  return service;
}

/** Local map id → published id; anything else in storage (damaged) counts as empty. */
function publishedIds(): Record<string, string> {
  const all = localJson<Record<string, string>>(PUBLISHED_KEY).load();
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
}

/** Map saved on this device → its published id, so publishing again makes a new version. */
export function publishedId(localId: string): string | undefined {
  const id = publishedIds()[localId];
  return typeof id === 'string' ? id : undefined;
}

export function rememberPublished(localId: string, id: string | null): void {
  const all = publishedIds();
  if (id) all[localId] = id;
  else delete all[localId];
  localJson<Record<string, string>>(PUBLISHED_KEY).save(all);
}

/** A ranked game in progress: its ticket and when it started (for the time shown on the leaderboard). */
export interface RankedGame {
  ticket: RunTicket;
  startedAt: number;
  /** Player the game was started by (absent: nobody signed in, or an older save). */
  user?: string;
  /** The ticket is this device's own (signed out or offline): no run yet (`runId` is empty), registered when sent. */
  device?: true;
  /** A challenge of the day: its day, which names the game on screen ('YYYY-MM-DD'). */
  dailyOn?: string;
}
