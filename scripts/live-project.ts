/**
 * What the live checks of the Supabase project (match-e2e.ts, runs-e2e.ts) share: the public settings the
 * client is built with, throw-away accounts made with the auth server's admin API, and the check lines.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OnlineError, SupabaseService } from '@awm/online';

let failures = 0;
export function check(ok: boolean, what: string) {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
}

/** Prints the verdict and ends the process, non-zero when a check failed. */
export function exitWithVerdict(): never {
  console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
  process.exit(failures ? 1 : 0);
}

export const reasonOf = (e: unknown) => (e instanceof OnlineError ? `${e.code}:${e.reason ?? ''}` : String(e));
/** How a call that should be refused ended. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'accepted';
  } catch (e) {
    return reasonOf(e);
  }
}

export const ms = (t0: number) => Math.round(performance.now() - t0);

async function jsonOf(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** The project the client is built for, with the service role key of the environment (never printed). */
export function liveProject() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const env = Object.fromEntries(
    readFileSync(`${root}apps/web/.env.production`, 'utf8')
      .split('\n')
      .flatMap((l) => (/^[A-Z_]+=/.test(l) ? [l.split('=', 2) as [string, string]] : [])),
  );
  const url = env.VITE_SUPABASE_URL;
  const anonKey = env.VITE_SUPABASE_ANON_KEY;
  const admin = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !admin) throw new Error('Needs apps/web/.env.production and SUPABASE_SERVICE_ROLE_KEY.');
  const adminHeaders = { apikey: admin, Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };

  /** One request with the service role. */
  const asAdmin = async (method: string, path: string, body?: unknown) =>
    jsonOf(await fetch(`${url}${path}`, { method, headers: adminHeaders, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }));

  /**
   * A confirmed account named `E2E <label>` and a signed-in client for it (its sign-in code made by the auth
   * server's admin API). `script` marks its e-mail address; `http` lets the caller time the client's calls.
   */
  async function player(script: string, label: string, http?: typeof fetch) {
    const email = `ew-${script}-${label}-${Date.now().toString(36)}@example.com`;
    const created = (await asAdmin('POST', '/auth/v1/admin/users', { email, email_confirm: true })) as { id: string };
    try {
      const link = (await asAdmin('POST', '/auth/v1/admin/generate_link', { type: 'magiclink', email })) as { email_otp?: string; properties?: { email_otp?: string } };
      const code = link.email_otp ?? link.properties?.email_otp;
      if (!code) throw new Error('no sign-in code');
      const online = new SupabaseService({ url: url!, anonKey: anonKey! }, undefined, http);
      await online.verifyCode(email, code);
      await online.rename(`E2E ${label}`);
      return { online, id: created.id };
    } catch (e) {
      // Nobody else knows of this account yet: it must not stay behind a half-made sign-in.
      await asAdmin('DELETE', `/auth/v1/admin/users/${encodeURIComponent(created.id)}`).catch(() => console.log(`Throwaway account left behind: ${created.id}`));
      throw e;
    }
  }

  return { url, anonKey, asAdmin, player };
}
