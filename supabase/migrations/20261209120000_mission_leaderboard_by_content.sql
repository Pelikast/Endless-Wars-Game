-- A mission's leaderboard for one content of the mission.
--
-- A few missions do not have the same map in every version of a game (two War Room maps of Dual
-- Strike are wider in the European ROM). Their runs were already kept apart by `map_hash`, but the
-- leaderboard only ever showed the content most players have, so the others' games stayed out of
-- sight. The caller can now name the content of its own ROM (`p_map_hash`, the hash the server
-- recorded with each verified run) and gets that content's leaderboard; without it (earlier
-- clients) the answer is unchanged: the content most players have.
--
-- The argument list changes, so the function is created again rather than replaced; no table and no
-- row is touched.

drop function public.mission_leaderboard(text, text, smallint, integer);

create function public.mission_leaderboard(p_mission text, p_level text, p_ai_revision smallint, p_limit integer default 20, p_map_hash text default null)
returns table (place bigint, user_id uuid, name text, score smallint, grade text, days smallint, units_lost integer, time_ms integer, at timestamptz)
language sql stable security definer set search_path = public as $$
  with content as (
    -- The caller's own content, else the mission as most players' ROMs give it: players per hash,
    -- then the content verified first.
    select coalesce(p_map_hash, (
      select r.map_hash from public.mission_runs r
      where r.mission_id = p_mission and r.status = 'verified'
      group by r.map_hash
      order by count(distinct r.user_id) desc, min(r.finished_at), r.map_hash
      limit 1
    )) as map_hash
  ),
  best as (
    select distinct on (r.user_id) r.user_id, r.score, r.grade, r.days, r.units_lost, r.time_ms, r.finished_at
    from public.mission_runs r join content c on c.map_hash = r.map_hash
    where r.mission_id = p_mission and r.level = p_level and r.ai_revision = p_ai_revision and r.status = 'verified' and r.won
    order by r.user_id, r.score desc, r.days, r.units_lost, r.time_ms, r.finished_at
  ),
  placed as (
    select row_number() over (order by b.score desc, b.days, b.units_lost, b.time_ms, b.finished_at) as place, b.*
    from best b
  )
  select k.place, k.user_id, p.name, k.score, k.grade, k.days, k.units_lost, k.time_ms, k.finished_at
  from placed k join public.profiles p on p.id = k.user_id
  where k.place <= least(greatest(p_limit, 1), 100) or k.user_id = auth.uid()
  order by k.place;
$$;

revoke execute on function public.mission_leaderboard(text, text, smallint, integer, text) from public;
grant execute on function public.mission_leaderboard(text, text, smallint, integer, text) to anon, authenticated, service_role;
