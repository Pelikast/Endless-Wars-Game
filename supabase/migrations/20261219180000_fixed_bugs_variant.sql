-- The variant "fix the original game's bugs", with leaderboards of its own.
--
-- On Advance Wars 1 and 2 rules the computer plays the original GBA AI with its bugs. A game can now
-- ask for the bugs fixed (`GameState.fixBugs` in packages/engine); such a game is checked by the server
-- with the variant on, and ranked apart from the original's games. The column says which variant a run
-- was started in: runs started before it existed, and those of clients that know nothing of it, are
-- the original's (the default).
--
-- The functions gain a trailing parameter with a default, so their signature changes and the old ones
-- are replaced (two overloads would make a call by name ambiguous); a call with the old arguments
-- still resolves to the new function. No row is touched.
alter table public.runs add column if not exists fixed_bugs boolean not null default false;
alter table public.mission_runs add column if not exists fixed_bugs boolean not null default false;

-- The boards filter on the variant: the indexes lead with the same columns as before and end with it.
drop index public.runs_board;
create index runs_board on public.runs (map_id, level, map_version, fixed_bugs) where status = 'verified' and won;
drop index public.mission_runs_board;
create index mission_runs_board on public.mission_runs (mission_id, level, ai_revision, fixed_bugs) where status = 'verified' and won;

-- start_run: the variant is stored and handed back with the ticket.
drop function public.start_run(uuid, text, smallint);
create function public.start_run(p_map uuid, p_level text, p_ai_revision smallint default 0, p_fixed_bugs boolean default false)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  select m.version into v from public.maps m where m.id = p_map and not m.hidden;
  if v is null then raise exception 'notFound' using errcode = 'P0002'; end if;
  if (select count(*) from public.runs x where x.user_id = me and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = '54000';
  end if;
  insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision, fixed_bugs)
    values (p_map, v, me, p_level, (floor(random() * 2147483647))::integer, coalesce(p_ai_revision, 0), coalesce(p_fixed_bugs, false))
    returning * into r;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

revoke execute on function public.start_run(uuid, text, smallint, boolean) from anon, public;
grant execute on function public.start_run(uuid, text, smallint, boolean) to authenticated;

-- Best verified win of each player on the current version of a map, at one level, in one variant.
drop function public.leaderboard(uuid, text, integer);
create function public.leaderboard(p_map uuid, p_level text, p_limit integer default 50, p_fixed_bugs boolean default false)
returns table (rank bigint, user_id uuid, name text, days smallint, units_lost integer, time_ms integer, at timestamptz)
language sql stable security definer set search_path = public as $$
  with best as (
    select distinct on (r.user_id) r.user_id, r.days, r.units_lost, r.time_ms, r.finished_at
    from public.runs r join public.maps m on m.id = r.map_id and m.version = r.map_version
    where r.map_id = p_map and r.level = p_level and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'verified' and r.won
    order by r.user_id, r.days, r.units_lost, r.time_ms
  )
  select row_number() over (order by b.days, b.units_lost, b.time_ms), b.user_id, p.name, b.days, b.units_lost, b.time_ms, b.finished_at
  from best b join public.profiles p on p.id = b.user_id
  order by b.days, b.units_lost, b.time_ms
  limit least(greatest(p_limit, 1), 200);
$$;

grant execute on function public.leaderboard(uuid, text, integer, boolean) to anon, authenticated;

-- start_mission_run: as start_run.
drop function public.start_mission_run(text, text, smallint);
create function public.start_mission_run(p_mission text, p_level text, p_ai_revision smallint, p_fixed_bugs boolean default false)
returns table (run_id uuid, mission_id text, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.mission_runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  -- PostgREST answers a PT429 code with HTTP 429 (the client's "tooMany").
  if (select count(*) from public.mission_runs x where x.user_id = me and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = 'PT429';
  end if;
  -- The table's checks refuse an unknown mission id format, level or revision.
  insert into public.mission_runs (user_id, mission_id, level, ai_revision, seed, fixed_bugs)
    values (me, p_mission, p_level, p_ai_revision, (floor(random() * 2147483647))::integer, coalesce(p_fixed_bugs, false))
    returning * into r;
  return query select r.id, r.mission_id, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

revoke execute on function public.start_mission_run(text, text, smallint, boolean) from anon, public;
grant execute on function public.start_mission_run(text, text, smallint, boolean) to authenticated;

-- mission_leaderboard: one variant's board. Which content is "the one most players have" is still
-- counted over every game of the mission, so both variants show the same content.
drop function public.mission_leaderboard(text, text, smallint, integer, text);
create function public.mission_leaderboard(p_mission text, p_level text, p_ai_revision smallint, p_limit integer default 20, p_map_hash text default null, p_fixed_bugs boolean default false)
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
    where r.mission_id = p_mission and r.level = p_level and r.ai_revision = p_ai_revision and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'verified' and r.won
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

revoke execute on function public.mission_leaderboard(text, text, smallint, integer, text, boolean) from public;
grant execute on function public.mission_leaderboard(text, text, smallint, integer, text, boolean) to anon, authenticated, service_role;
