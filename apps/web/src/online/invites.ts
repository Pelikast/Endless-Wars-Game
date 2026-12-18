import { localJson } from '../storage.js';

/**
 * The invitations of the battles this device made: the server keeps only the hash of a battle's
 * invitation code, so the creator's device keeps the code to show it again (until the battle starts).
 */

const KEY = 'awm-match-invites';

/**
 * What an entry holds: the code; or, in entries kept while invitations were links, the whole link,
 * whose token is the invitation (the server still takes it).
 */
export function storedInvite(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (!value.includes('join=')) return value;
  try {
    return new URL(value, 'https://endless-wars.invalid/').searchParams.get('join') ?? value;
  } catch {
    return null;
  }
}

/** Battle id → what was kept (read as a plain object whatever was stored). */
function entries(): Record<string, unknown> {
  const all = localJson<Record<string, unknown>>(KEY).load();
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
}

/** The invitation of a battle made on this device, if kept. */
export function inviteOf(match: string): string | null {
  return storedInvite(entries()[match]);
}

/** Keeps a battle's invitation code (null: forgets it, the battle started or ended). */
export function keepInvite(match: string, code: string | null): void {
  const all = entries();
  if (code) all[match] = code;
  else delete all[match];
  localJson<Record<string, unknown>>(KEY).save(all);
}
