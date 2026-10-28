// Publishes a map or a new version of one: the engine's checks run here, then the row is written with the service role.
import { admin, caller, CHECK_VIOLATION, fail, isUuid, json, serve } from '../_shared/http.ts';
import { checkPublish, cleanMeta } from '../_shared/awm.js';

/** Maps a person may create or update in 24 hours. */
const PER_DAY = 30;

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  // Absent: a new map; otherwise the id of one of the caller's maps.
  const id = body.id || null;
  if (id !== null && !isUuid(id)) return fail('notFound', undefined, 404);
  // Counted before the engine's checks, which cost far more.
  const since = new Date(Date.now() - 86400e3).toISOString();
  const { count, error: countError } = await db.from('maps').select('id', { count: 'exact', head: true }).eq('owner', me).gte('updated_at', since);
  if (countError) throw countError;
  if ((count ?? 0) >= PER_DAY) return fail('invalid', 'tooMany', 429);
  const checked = checkPublish(body.map);
  if (!checked.ok) return fail('invalid', checked.reason);
  const map = checked.value;
  const meta = cleanMeta(body.meta as Parameters<typeof cleanMeta>[0]);
  const row = {
    name: map.name,
    description: meta.description,
    tags: meta.tags,
    base: map.rules.base,
    custom: !!map.rules.custom,
    width: map.width,
    height: map.height,
    players: map.players.length,
    data: map,
    updated_at: new Date().toISOString(),
  };
  const written = async (q: PromiseLike<{ data: { id: string } | null; error: { code?: string } | null }>) => {
    const { data, error } = await q;
    if (error?.code === CHECK_VIOLATION) return fail('invalid', 'size');
    if (error || !data) throw error ?? new Error('no row written');
    return json({ id: data.id });
  };
  if (id) {
    const { data: old, error } = await db.from('maps').select('owner, version').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!old) return fail('notFound', undefined, 404);
    if (old.owner !== me) return fail('notOwner', undefined, 403);
    return written(db.from('maps').update({ ...row, version: old.version + 1 }).eq('id', id).select('id').single());
  }
  return written(db.from('maps').insert({ ...row, owner: me }).select('id').single());
});
