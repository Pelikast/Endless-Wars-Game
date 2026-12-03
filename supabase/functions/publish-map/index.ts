// Publishes a map or a new version of one: the engine's checks run here, then the row is written with the service role.
import { admin, caller, CHECK_VIOLATION, fail, isUuid, json, serve, TOO_MANY } from '../_shared/http.ts';
import { checkPublish, cleanMeta } from '../_shared/awm.js';

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  // Absent: a new map; otherwise the id of one of the caller's maps.
  const id = body.id || null;
  if (id !== null && !isUuid(id)) return fail('notFound', undefined, 404);
  // The limits (`publish_refusal`, migration 20261203130000) are asked before the engine's checks,
  // which cost far more; the database applies them again on the write itself.
  const { data: refusal, error: limitError } = await db.rpc('publish_refusal', { p_owner: me, p_new: id === null });
  if (limitError) throw limitError;
  if (typeof refusal === 'string') return fail('invalid', refusal, 429);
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
  const written = async (q: PromiseLike<{ data: { id: string } | null; error: { code?: string; message: string } | null }>) => {
    const { data, error } = await q;
    if (error?.code === CHECK_VIOLATION) return fail('invalid', 'size');
    // Another publication of the same player went through since the limits were asked.
    if (error?.code === TOO_MANY) return fail('invalid', error.message, 429);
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
