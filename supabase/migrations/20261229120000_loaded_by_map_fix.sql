-- The fixes added to the engine's `BUG_FIXES` since 20261228120000 (AW1's sector grid, enemy HQ search and
-- map-loaded transports): the server refused a run that asked for one. Same ids, same order, none removed.

create or replace function public.known_bug_fixes(p_fixes text[]) returns text[]
language sql immutable as $$
  select coalesce(array_agg(k.id order by k.n), '{}')
  from unnest(array['soldierFire', 'scoreWrap', 'phantomCargo', 'landerCount', 'joinGuard', 'neutralCap', 'sectorGrid', 'hqLimit',
    'loadedByMap']) with ordinality as k(id, n)
  where k.id = any (p_fixes)
$$;
