// Helpers shared by the edge functions (Deno).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

/** Error answer understood by the client (`OnlineError` code and reason). */
export const fail = (code: string, reason?: string, status = 400) => json({ error: code, reason }, status);

/** Service-role client (bypasses row level security: every write is checked here first). */
export function admin(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
}

/** The signed-in person who sent the request, or null. */
export async function caller(req: Request, db: SupabaseClient): Promise<string | null> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  return data.user?.id ?? null;
}

/** Runs a handler with CORS, POST-only and JSON body parsing. */
export function serve(handler: (body: Record<string, unknown>, req: Request) => Promise<Response>): void {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return fail('invalid', 'method', 405);
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return fail('invalid', 'json');
    }
    try {
      return await handler(body, req);
    } catch (e) {
      console.error(e);
      return fail('server', undefined, 500);
    }
  });
}
