-- Fixes from the code review of 28/10/2026 (no data is changed or removed).

-- 1. Marks on one's own map. The insert check refuses them, but the update
--    check only looked at user_id: changing the map_id of an existing mark
--    moved it onto the rater's own map. The update check now refuses that too.
drop policy "change your marks" on public.ratings;
create policy "change your marks" on public.ratings for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and not exists (select 1 from public.maps m where m.id = map_id and m.owner = auth.uid()));

-- 2. A mark moved from one map to another left the first map's averages
--    stale: both maps are refreshed now.
create or replace function public.refresh_map_ratings() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target uuid;
begin
  for target in select distinct t from unnest(array[new.map_id, old.map_id]) as t where t is not null loop
    update public.maps m set
      ratings = s.n,
      avg_fun = s.fun,
      avg_balance = s.balance,
      avg_looks = s.looks,
      avg_difficulty = s.difficulty,
      score = case when s.mean is null then 3 else (s.mean * s.n + 3 * 5) / (s.n + 5) end
    from (
      select count(*) as n, avg(fun) as fun, avg(balance) as balance, avg(looks) as looks, avg(difficulty) as difficulty,
        (select avg(v) from (select avg(fun) as v union all select avg(balance) union all select avg(looks)) x where v is not null) as mean
      from public.ratings where map_id = target
    ) s
    where m.id = target;
  end loop;
  return null;
end $$;

-- 3. Search: the text is looked for literally in names (a "%" or "_" typed by
--    someone no longer acts as a wildcard, as on the device), and only its
--    first 200 characters are used, so a huge text cannot make every search slow.
create or replace function public.search_maps(
  p_text text default null,
  p_base text default null,
  p_players integer default null,
  p_custom boolean default null,
  p_owner uuid default null,
  p_sort text default 'top',
  p_limit integer default 20,
  p_offset integer default 0
) returns setof public.maps
language sql stable set search_path = public as $$
  with q as (
    select left(p_text, 200) as words,
      '%' || replace(replace(replace(left(p_text, 200), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern
  )
  select m.* from public.maps m
  cross join q
  left join public.profiles p on p.id = m.owner
  where (not m.hidden or m.owner = auth.uid())
    and (p_base is null or m.base = p_base)
    and (p_players is null or m.players = p_players)
    and (p_custom is null or m.custom = p_custom)
    and (p_owner is null or m.owner = p_owner)
    and (coalesce(trim(q.words), '') = ''
      or m.search @@ plainto_tsquery('simple', q.words)
      or m.name ilike q.pattern
      or p.name ilike q.pattern)
  order by
    case when p_sort = 'new' then extract(epoch from m.created_at) end desc nulls last,
    case when p_sort = 'plays' then m.plays end desc nulls last,
    case when p_sort not in ('new', 'plays') then m.score end desc nulls last,
    m.created_at desc
  limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0);
$$;

-- 4. Reporting a map twice answered with a raw "duplicate key" error. The
--    client now sends an insert that ignores duplicates, which Postgres only
--    allows when people may read the rows it compares: each person reads
--    their own reports (nobody reads anyone else's).
create policy "read your reports" on public.reports for select using (user_id = auth.uid());
