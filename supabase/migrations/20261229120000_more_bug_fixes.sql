-- The fixes added to the engine's `BUG_FIXES` since 20261228120000 (thirteen more of AW1's): the server refused
-- a run that asked for one. The nineteen ids in the engine's order, the first six as before, none removed.

create or replace function public.known_bug_fixes(p_fixes text[]) returns text[]
language sql immutable as $$
  select coalesce(array_agg(k.id order by k.n), '{}')
  from unnest(array['soldierFire', 'scoreWrap', 'phantomCargo', 'landerCount', 'joinGuard', 'neutralCap', 'sectorGrid', 'hqLimit',
    'loadedByMap', 'transportTarget', 'threatEdge', 'deadRiders', 'servedRider', 'dropClaim', 'ferriedTypes', 'dropColumn',
    'supplyAmmo', 'travelLimit', 'ownPort']) with ordinality as k(id, n)
  where k.id = any (p_fixes)
$$;
