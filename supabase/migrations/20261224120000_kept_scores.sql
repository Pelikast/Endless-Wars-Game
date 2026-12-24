-- No score is lost any more (lot O, 24/12/2026).
--
-- Three ways a win could vanish are closed:
--   * a game played signed out or offline: the device draws its own seed and registers the game later
--     (start_device_run, start_device_mission_run), then sends it like any other;
--   * a game the server can no longer replay because the rules changed since it was started: it is
--     kept with the status 'unverified' and what the device found (`claim`);
--   * a best result kept on a device from before 0.4.0, without its game: submit_old_records keeps it,
--     also 'unverified'.
-- Unverified lines are shown after every verified one, only when the caller asks for them
-- (`p_unverified`), so that clients already installed never show one without saying what it is.
--
-- The versus maps of the ROMs have no score nor rank: a verified mission run may now have neither.
--
-- Columns and constraints are only added or widened: no row is rewritten or removed.

-- 1. Columns -------------------------------------------------------------------

-- origin: who drew the seed ('server'), 'device', or a result with no game at all ('record').
-- device_key: drawn by the device, so sending the same game twice keeps one run.
-- played_at: when the device says it was played (server games keep the time the server saw them).
-- rules: RULES_REVISION the game was started with; claim: what the device found at its end.
alter table public.runs
  add column origin text not null default 'server' check (origin in ('server', 'device')),
  add column device_key uuid,
  add column played_at timestamptz,
  add column rules smallint check (rules >= 0),
  add column claim jsonb check (claim is null or (jsonb_typeof(claim) = 'object' and pg_column_size(claim) < 1024));
alter table public.mission_runs
  add column origin text not null default 'server' check (origin in ('server', 'device', 'record')),
  add column device_key uuid,
  add column played_at timestamptz,
  add column rules smallint check (rules >= 0),
  add column claim jsonb check (claim is null or (jsonb_typeof(claim) = 'object' and pg_column_size(claim) < 1024));

-- 2. Constraints ---------------------------------------------------------------

-- The names are the ones PostgreSQL gave the inline checks of the earlier migrations.
alter table public.runs drop constraint if exists runs_status_check;
alter table public.runs add constraint runs_status_check check (status in ('started', 'pending', 'verified', 'rejected', 'unverified'));
alter table public.runs add constraint runs_unverified_check
  check (status <> 'unverified' or (won is not null and days is not null and units_lost is not null));

alter table public.mission_runs drop constraint if exists mission_runs_status_check;
alter table public.mission_runs add constraint mission_runs_status_check check (status in ('started', 'pending', 'verified', 'rejected', 'unverified'));
-- mission_runs_check1 required a score and a grade of every verified run: the versus maps have none.
alter table public.mission_runs drop constraint if exists mission_runs_check1;
alter table public.mission_runs add constraint mission_runs_result_check
  check (status not in ('verified', 'unverified') or (won is not null and days is not null and units_lost is not null and (score is null) = (grade is null)));
-- An old record kept no level, and is nothing but its figures.
alter table public.mission_runs alter column level drop not null;
alter table public.mission_runs add constraint mission_runs_level_origin_check check (level is not null or origin = 'record');
alter table public.mission_runs add constraint mission_runs_record_check
  check (origin <> 'record' or (status = 'unverified' and score is not null and time_ms is not null));

-- 3. Indexes -------------------------------------------------------------------

create unique index runs_device_key on public.runs (user_id, device_key) where device_key is not null;
create unique index mission_runs_device_key on public.mission_runs (user_id, device_key) where device_key is not null;
create unique index mission_runs_record on public.mission_runs (user_id, mission_id) where origin = 'record';
-- The boards read the unverified lines apart from the verified ones, each with its partial index.
create index runs_board_unverified on public.runs (map_id, level, map_version, fixed_bugs) where status = 'unverified' and won;
create index mission_runs_board_unverified on public.mission_runs (mission_id, fixed_bugs, level) where status = 'unverified' and won;

-- 4. Starting a game -----------------------------------------------------------

-- A date a device gives: never in the future, never "infinity" (the clients could not read it), now when absent.
create function public.device_date(p_at timestamptz) returns timestamptz
language sql stable as $$
  select case when p_at is null or not isfinite(p_at) or p_at > now() then now() else p_at end
$$;
revoke execute on function public.device_date(timestamptz) from public, anon, authenticated;

-- The hourly limits of the server's games no longer count device games or records: a player coming back
-- online sends several at once, and those have a daily limit of their own. Otherwise unchanged.
create or replace function public.start_run(p_map uuid, p_level text, p_ai_revision smallint default 0, p_fixed_bugs boolean default false)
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
  if (select count(*) from public.runs x where x.user_id = me and x.origin = 'server' and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = '54000';
  end if;
  insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision, fixed_bugs)
    values (p_map, v, me, p_level, (floor(random() * 2147483647))::integer, coalesce(p_ai_revision, 0), coalesce(p_fixed_bugs, false))
    returning * into r;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

create or replace function public.start_mission_run(p_mission text, p_level text, p_ai_revision smallint, p_fixed_bugs boolean default false)
returns table (run_id uuid, mission_id text, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.mission_runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  -- PostgREST answers a PT429 code with HTTP 429 (the client's "tooMany").
  if (select count(*) from public.mission_runs x where x.user_id = me and x.origin = 'server' and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = 'PT429';
  end if;
  -- The table's checks refuse an unknown mission id format, level or revision.
  insert into public.mission_runs (user_id, mission_id, level, ai_revision, seed, fixed_bugs)
    values (me, p_mission, p_level, p_ai_revision, (floor(random() * 2147483647))::integer, coalesce(p_fixed_bugs, false))
    returning * into r;
  return query select r.id, r.mission_id, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

-- A game already played on the device, registered before it is sent. The device chose the seed, which
-- the leaderboard accepts from now on (owner's choice: a score played offline is not lost); the replay
-- checks every move as for any other game. The same key gives the same run back, whatever else is sent:
-- the device retries until it has an answer.
create function public.start_device_run(p_key uuid, p_map uuid, p_version integer, p_level text, p_ai_revision smallint, p_seed integer,
  p_fixed_bugs boolean default false, p_played_at timestamptz default null)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  if p_key is null then raise exception 'key' using errcode = 'PT400'; end if;
  select * into r from public.runs x where x.user_id = me and x.device_key = p_key;
  if not found then
    select m.version into v from public.maps m where m.id = p_map and not m.hidden;
    if v is null then raise exception 'notFound' using errcode = 'PT404'; end if;
    if p_version is distinct from v then raise exception 'version' using errcode = 'PT400'; end if;
    if (select count(*) from public.runs x where x.user_id = me and x.origin = 'device' and x.created_at > now() - interval '1 day') >= 100 then
      raise exception 'tooMany' using errcode = 'PT429';
    end if;
    -- Two calls at once with the same key: the second one inserts nothing and reads the first one's run.
    insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision, fixed_bugs, origin, device_key, played_at)
      values (p_map, v, me, p_level, p_seed, coalesce(p_ai_revision, 0), coalesce(p_fixed_bugs, false), 'device', p_key, public.device_date(p_played_at))
      on conflict (user_id, device_key) where device_key is not null do nothing;
    select * into r from public.runs x where x.user_id = me and x.device_key = p_key;
  end if;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

revoke execute on function public.start_device_run(uuid, uuid, integer, text, smallint, integer, boolean, timestamptz) from anon, public;
grant execute on function public.start_device_run(uuid, uuid, integer, text, smallint, integer, boolean, timestamptz) to authenticated;

create function public.start_device_mission_run(p_key uuid, p_mission text, p_level text, p_ai_revision smallint, p_seed integer,
  p_fixed_bugs boolean default false, p_played_at timestamptz default null)
returns table (run_id uuid, mission_id text, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.mission_runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  if p_key is null then raise exception 'key' using errcode = 'PT400'; end if;
  select * into r from public.mission_runs x where x.user_id = me and x.device_key = p_key;
  if not found then
    if (select count(*) from public.mission_runs x where x.user_id = me and x.origin = 'device' and x.created_at > now() - interval '1 day') >= 100 then
      raise exception 'tooMany' using errcode = 'PT429';
    end if;
    insert into public.mission_runs (user_id, mission_id, level, ai_revision, seed, fixed_bugs, origin, device_key, played_at)
      values (me, p_mission, p_level, p_ai_revision, p_seed, coalesce(p_fixed_bugs, false), 'device', p_key, public.device_date(p_played_at))
      on conflict (user_id, device_key) where device_key is not null do nothing;
    select * into r from public.mission_runs x where x.user_id = me and x.device_key = p_key;
  end if;
  return query select r.id, r.mission_id, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

revoke execute on function public.start_device_mission_run(uuid, text, text, smallint, integer, boolean, timestamptz) from anon, public;
grant execute on function public.start_device_mission_run(uuid, text, text, smallint, integer, boolean, timestamptz) to authenticated;

-- 5. Old records ---------------------------------------------------------------

-- The best results a device kept before 0.4.0: figures only, with no game, setup nor level. One line per
-- player and mission, replaced only by a better one. An invalid entry is refused by the casts or the
-- table's checks and skipped, so one bad line never loses the others. Returns how many lines were written.
create function public.submit_old_records(p_records jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  e jsonb;
  written integer;
  kept integer := 0;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  if p_records is null or jsonb_typeof(p_records) <> 'array' then raise exception 'records' using errcode = 'PT400'; end if;
  if jsonb_array_length(p_records) > 1000 then raise exception 'size' using errcode = 'PT400'; end if;
  -- Any well-formed mission id is accepted (the server knows no list of them): a bound on what one player can fill.
  if (select count(*) from public.mission_runs x where x.user_id = me and x.origin = 'record') >= 1000 then
    raise exception 'tooMany' using errcode = 'PT429';
  end if;
  for e in select jsonb_array_elements(p_records) loop
    begin
      insert into public.mission_runs as m (user_id, mission_id, origin, status, won, ai_revision, seed, score, grade, days, units_lost, time_ms, played_at, finished_at)
        values (me, e ->> 'mission_id', 'record', 'unverified', true, 0, 0, (e ->> 'score')::smallint, e ->> 'grade',
          (e ->> 'days')::smallint, (e ->> 'units_lost')::integer, (e ->> 'time_ms')::integer, public.device_date((e ->> 'at')::timestamptz), now())
        on conflict (user_id, mission_id) where origin = 'record' do update
          set score = excluded.score, grade = excluded.grade, days = excluded.days, units_lost = excluded.units_lost,
            time_ms = excluded.time_ms, played_at = excluded.played_at, finished_at = excluded.finished_at
          where (excluded.score, -excluded.days, -excluded.units_lost, -excluded.time_ms) > (m.score, -m.days, -m.units_lost, -m.time_ms);
      get diagnostics written = row_count;
      kept := kept + written;
    exception when data_exception or integrity_constraint_violation then
      null; -- this entry only
    end;
  end loop;
  return kept;
end $$;

revoke execute on function public.submit_old_records(jsonb) from anon, public;
grant execute on function public.submit_old_records(jsonb) to authenticated;

-- 6. Leaderboards --------------------------------------------------------------

-- Both functions gain `p_unverified` and the `verified` column, so they are created again. Calls with the
-- old arguments (installed clients, edge functions not redeployed yet) resolve to them and answer the
-- same lines as before. A player's verified line hides their unverified ones: `distinct on` takes it first.
drop function public.leaderboard(uuid, text, integer, boolean);
create function public.leaderboard(p_map uuid, p_level text, p_limit integer default 50, p_fixed_bugs boolean default false, p_unverified boolean default false)
returns table (rank bigint, user_id uuid, name text, days smallint, units_lost integer, time_ms integer, at timestamptz, verified boolean)
language sql stable security definer set search_path = public as $$
  with games as (
    -- Two branches rather than an "or": each one matches its partial index.
    select r.user_id, true as verified, r.days, r.units_lost, r.time_ms, coalesce(r.played_at, r.finished_at) as at
    from public.runs r join public.maps m on m.id = r.map_id and m.version = r.map_version
    where r.map_id = p_map and r.level = p_level and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'verified' and r.won
    union all
    select r.user_id, false, r.days, r.units_lost, r.time_ms, coalesce(r.played_at, r.finished_at)
    from public.runs r join public.maps m on m.id = r.map_id and m.version = r.map_version
    where p_unverified and r.map_id = p_map and r.level = p_level and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'unverified' and r.won
  ),
  best as (
    select distinct on (g.user_id) g.*
    from games g
    order by g.user_id, g.verified desc, g.days, g.units_lost, g.time_ms
  )
  select row_number() over (order by b.verified desc, b.days, b.units_lost, b.time_ms), b.user_id, p.name, b.days, b.units_lost, b.time_ms, b.at, b.verified
  from best b join public.profiles p on p.id = b.user_id
  order by b.verified desc, b.days, b.units_lost, b.time_ms
  limit least(greatest(p_limit, 1), 200);
$$;

revoke execute on function public.leaderboard(uuid, text, integer, boolean, boolean) from public;
grant execute on function public.leaderboard(uuid, text, integer, boolean, boolean) to anon, authenticated, service_role;

-- A versus map has no score (null counts as 0): its board goes by days, units lost, then time. An
-- unverified line has no content hash nor a trustworthy AI revision, so it is shown whatever they are;
-- a record without a level shows on the Normal board of the original variant (records are never of the
-- other one).
drop function public.mission_leaderboard(text, text, smallint, integer, text, boolean);
create function public.mission_leaderboard(p_mission text, p_level text, p_ai_revision smallint, p_limit integer default 20, p_map_hash text default null,
  p_fixed_bugs boolean default false, p_unverified boolean default false)
returns table (place bigint, user_id uuid, name text, score smallint, grade text, days smallint, units_lost integer, time_ms integer, at timestamptz, verified boolean)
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
  games as (
    select r.user_id, true as verified, r.score, r.grade, r.days, r.units_lost, r.time_ms, r.finished_at, r.played_at
    from public.mission_runs r join content c on c.map_hash = r.map_hash
    where r.mission_id = p_mission and r.level = p_level and r.ai_revision = p_ai_revision and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'verified' and r.won
    union all
    select r.user_id, false, r.score, r.grade, r.days, r.units_lost, r.time_ms, r.finished_at, r.played_at
    from public.mission_runs r
    where p_unverified and r.mission_id = p_mission and (r.level = p_level or (r.level is null and p_level = 'normal'))
      and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'unverified' and r.won
  ),
  best as (
    select distinct on (g.user_id) g.*
    from games g
    order by g.user_id, g.verified desc, coalesce(g.score, 0) desc, g.days, g.units_lost, g.time_ms, g.finished_at
  ),
  placed as (
    select row_number() over (order by b.verified desc, coalesce(b.score, 0) desc, b.days, b.units_lost, b.time_ms, b.finished_at) as place, b.*
    from best b
  )
  select k.place, k.user_id, p.name, k.score, k.grade, k.days, k.units_lost, k.time_ms, coalesce(k.played_at, k.finished_at), k.verified
  from placed k join public.profiles p on p.id = k.user_id
  where k.place <= least(greatest(p_limit, 1), 100) or k.user_id = auth.uid()
  order by k.place;
$$;

revoke execute on function public.mission_leaderboard(text, text, smallint, integer, text, boolean, boolean) from public;
grant execute on function public.mission_leaderboard(text, text, smallint, integer, text, boolean, boolean) to anon, authenticated, service_role;
