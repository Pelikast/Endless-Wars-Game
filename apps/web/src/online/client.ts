import { createOnlineService, LocalService, type LocalData, type OnlineService, type RunTicket } from '@awm/online';

/**
 * The online service the app uses: the Supabase project given at build time
 * (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY), otherwise everything stays on
 * this device (same checks and rankings, nothing is shared).
 */

const LOCAL_KEY = 'awm-online-local';
const SESSION_KEY = 'awm-online-session';
const PUBLISHED_KEY = 'awm-published';

function storage<T>(key: string) {
  return {
    load: (): T | null => {
      try {
        const v = localStorage.getItem(key);
        return v ? (JSON.parse(v) as T) : null;
      } catch {
        return null;
      }
    },
    save: (v: T | null) => {
      try {
        if (v === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(v));
      } catch {
        // Private mode or full storage: online features still work for this visit.
      }
    },
  };
}

let service: OnlineService | null = null;

export function online(): OnlineService {
  if (!service) {
    const env = import.meta.env as Record<string, string | undefined>;
    const session = storage<string>(SESSION_KEY);
    service = createOnlineService(
      { url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY },
      () => new LocalService(storage<LocalData>(LOCAL_KEY)),
      { get: () => session.load(), set: (v) => session.save(v) },
    );
  }
  return service;
}

/** Map saved on this device → its published id, so publishing again makes a new version. */
export function publishedId(localId: string): string | undefined {
  return storage<Record<string, string>>(PUBLISHED_KEY).load()?.[localId];
}

export function rememberPublished(localId: string, id: string | null): void {
  const s = storage<Record<string, string>>(PUBLISHED_KEY);
  const all = s.load() ?? {};
  if (id) all[localId] = id;
  else delete all[localId];
  s.save(all);
}

/** A ranked game in progress: its ticket and when it started (for the time shown on the leaderboard). */
export interface RankedGame {
  ticket: RunTicket;
  startedAt: number;
}
