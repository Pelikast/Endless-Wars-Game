// Helpers shared by the edge functions (Deno).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

/**
 * Any origin may call: requests carry a bearer token, never cookies, so a
 * foreign page gains nothing it could not do with the token itself.
 */
export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/**
 * Largest request body read. Far above any real request (the database caps a
 * map at 1 MiB and a game's actions at 4 MiB, both compressed), it only stops
 * a client from making a function parse a huge body.
 */
const MAX_BODY = 16 * 1024 * 1024;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

/** Error answer understood by the client (`OnlineError` code and reason). */
export const fail = (code: string, reason?: string, status = 400) => json({ error: code, reason }, status);

/** True for a row id (Postgres refuses anything else in a uuid column with an error, not an empty result). */
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Postgres error code of a failed check constraint (size limits on `maps.data` and `runs.actions`). */
export const CHECK_VIOLATION = '23514';

/** Postgres error code of a failed unique constraint (a drawn invitation code already in use). */
export const UNIQUE_VIOLATION = '23505';

/** Postgres error code the database raises past a rate limit (its message is the reason the client shows). */
export const TOO_MANY = 'PT429';

/** Service-role client (bypasses row level security: every write is checked here first). */
export function admin(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
}

/** The signed-in person who sent the request, or null (an expired or forged token is refused by the auth server). */
export async function caller(req: Request, db: SupabaseClient): Promise<string | null> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  return data.user?.id ?? null;
}

/** Runs a handler with CORS, POST-only and JSON object body parsing; unexpected errors are logged, never returned. */
export function serve(handler: (body: Record<string, unknown>, req: Request) => Promise<Response>): void {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return fail('invalid', 'method', 405);
    if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY) return fail('invalid', 'size', 413);
    let body: unknown;
    try {
      const text = await req.text();
      if (text.length > MAX_BODY) return fail('invalid', 'size', 413);
      body = JSON.parse(text);
    } catch {
      return fail('invalid', 'json');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('invalid', 'json');
    try {
      return await handler(body as Record<string, unknown>, req);
    } catch (e) {
      console.error(e);
      return fail('server', undefined, 500);
    }
  });
}
