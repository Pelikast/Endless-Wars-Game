// Publishes a map or a new version of one: the engine's checks run here, then the row is written with the service role.
import { admin, caller, fail, json, serve } from '../_shared/http.ts';
import { checkPublish, cleanMeta } from '../_shared/awm.js';

const PER_DAY = 30;

serve(async (body, req) => {
  const db = admin();
  const me = await caller(req, db);
  if (!me) return fail('signedOut', undefined, 401);
  const checked = checkPublish(body.map);
  if (!checked.ok) return fail('invalid', checked.reason);
  const map = checked.value;
  const meta = cleanMeta(body.meta as never);
  const since = new Date(Date.now() - 86400e3).toISOString();
  const { count } = await db.from('maps').select('id', { count: 'exact', head: true }).eq('owner', me).gte('updated_at', since);
  if ((count ?? 0) >= PER_DAY) return fail('invalid', 'tooMany', 429);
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
  const id = typeof body.id === 'string' ? body.id : null;
  if (id) {
    const { data: old } = await db.from('maps').select('owner, version').eq('id', id).maybeSingle();
    if (!old) return fail('notFound', undefined, 404);
    if (old.owner !== me) return fail('notOwner', undefined, 403);
    const { data, error } = await db.from('maps').update({ ...row, version: old.version + 1 }).eq('id', id).select('id').single();
    if (error) throw error;
    return json({ id: data.id });
  }
  const { data, error } = await db.from('maps').insert({ ...row, owner: me }).select('id').single();
  if (error) throw error;
  return json({ id: data.id });
});
