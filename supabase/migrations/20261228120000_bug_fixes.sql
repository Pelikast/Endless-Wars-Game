-- The original games' bugs fixed one by one (lot S, owner's request of 24/12/2026).
--
-- `fixed_bugs` switched five fixes on as one. A run now keeps in `bug_fixes` which fixes it was started
-- with (the ids of `BugFixId`, packages/engine bug-fixes.ts), so that the server replays it with exactly
-- those, and there are six of them. The leaderboards stay the two of `fixed_bugs`: none, or one or more.
--
-- A run without a list (before this migration, or a client that sends none) keeps meaning what it meant:
-- with `fixed_bugs`, the five fixes of the earlier versions. No row is rewritten or removed; the start
-- functions gain a trailing parameter with a default and a returned column, so they are created again
-- (two overloads would make a call by name ambiguous) and calls with the old arguments resolve to them.

-- 1. The fixes -----------------------------------------------------------------

-- The known ids among those given, each once, in the table's order (the form a run keeps). The list is the
-- engine's `BUG_FIXES`: a new fix is added at its end by a new migration.
create function public.known_bug_fixes(p_fixes text[]) returns text[]
language sql immutable as $$
  select coalesce(array_agg(k.id order by k.n), '{}')
  from unnest(array['soldierFire', 'scoreWrap', 'phantomCargo', 'landerCount', 'joinGuard', 'neutralCap']) with ordinality as k(id, n)
  where k.id = any (p_fixes)
$$;
-- The tables' checks call it for whoever writes a run: the edge functions (service role) and the start functions.
revoke execute on function public.known_bug_fixes(text[]) from public, anon, authenticated;
grant execute on function public.known_bug_fixes(text[]) to service_role;

-- The list a new run keeps, from what a start call sends: null without one (no fix, or a client from before
-- the column, for which `p_fixed_bugs` says it all). Refused: an unknown id, or a list that says otherwise
-- than `p_fixed_bugs`, which picks the leaderboard.
create function public.run_bug_fixes(p_fixed_bugs boolean, p_fixes text[]) returns text[]
language plpgsql immutable as $$
declare
  kept text[] := public.known_bug_fixes(p_fixes);
begin
  if p_fixes is null then return null; end if;
  if not p_fixes <@ kept or coalesce(p_fixed_bugs, false) <> (cardinality(kept) > 0) then
    raise exception 'bugFixes' using errcode = 'PT400';
  end if;
  return nullif(kept, '{}');
end $$;
revoke execute on function public.run_bug_fixes(boolean, text[]) from public, anon, authenticated;

-- 2. Columns -------------------------------------------------------------------

alter table public.runs add column bug_fixes text[];
alter table public.runs add constraint runs_bug_fixes_check
  check (bug_fixes is null or (fixed_bugs and cardinality(bug_fixes) > 0 and bug_fixes = public.known_bug_fixes(bug_fixes)));
alter table public.mission_runs add column bug_fixes text[];
alter table public.mission_runs add constraint mission_runs_bug_fixes_check
  check (bug_fixes is null or (fixed_bugs and cardinality(bug_fixes) > 0 and bug_fixes = public.known_bug_fixes(bug_fixes)));

-- 3. Starting a game -----------------------------------------------------------

-- As before (20261227120000), with the list.
drop function public.start_run(uuid, text, smallint, boolean);
create function public.start_run(p_map uuid, p_level text, p_ai_revision smallint default 0, p_fixed_bugs boolean default false,
  p_bug_fixes text[] default null)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint, fixed_bugs boolean, bug_fixes text[])
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  day date;
  fixes text[];
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  fixes := public.run_bug_fixes(p_fixed_bugs, p_bug_fixes);
  select m.version, m.daily_on into v, day from public.maps m where m.id = p_map and not m.hidden and public.daily_open(m.daily_on);
  if v is null then raise exception 'notFound' using errcode = 'P0002'; end if;
  if day is not null and p_fixed_bugs then raise exception 'challengeVariant' using errcode = 'PT400'; end if;
  if (select count(*) from public.runs x where x.user_id = me and x.origin = 'server' and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = '54000';
  end if;
  insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision, fixed_bugs, bug_fixes)
    values (p_map, v, me, p_level, (floor(random() * 2147483647))::integer, coalesce(p_ai_revision, 0), coalesce(p_fixed_bugs, false), fixes)
    returning * into r;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision, r.fixed_bugs, r.bug_fixes;
end $$;

revoke execute on function public.start_run(uuid, text, smallint, boolean, text[]) from anon, public;
grant execute on function public.start_run(uuid, text, smallint, boolean, text[]) to authenticated;

drop function public.start_device_run(uuid, uuid, integer, text, smallint, integer, boolean, timestamptz);
create function public.start_device_run(p_key uuid, p_map uuid, p_version integer, p_level text, p_ai_revision smallint, p_seed integer,
  p_fixed_bugs boolean default false, p_played_at timestamptz default null, p_bug_fixes text[] default null)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint, fixed_bugs boolean, bug_fixes text[])
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  day date;
  fixes text[];
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  if p_key is null then raise exception 'key' using errcode = 'PT400'; end if;
  select * into r from public.runs x where x.user_id = me and x.device_key = p_key;
  if not found then
    fixes := public.run_bug_fixes(p_fixed_bugs, p_bug_fixes);
    select m.version, m.daily_on into v, day from public.maps m where m.id = p_map and not m.hidden and public.daily_open(m.daily_on);
    if v is null then raise exception 'notFound' using errcode = 'PT404'; end if;
    if p_version is distinct from v then raise exception 'version' using errcode = 'PT400'; end if;
    if day is not null and p_fixed_bugs then raise exception 'challengeVariant' using errcode = 'PT400'; end if;
    if (select count(*) from public.runs x where x.user_id = me and x.origin = 'device' and x.created_at > now() - interval '1 day') >= 100 then
      raise exception 'tooMany' using errcode = 'PT429';
    end if;
    -- Two calls at once with the same key: the second one inserts nothing and reads the first one's run.
    insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision, fixed_bugs, bug_fixes, origin, device_key, played_at)
      values (p_map, v, me, p_level, p_seed, coalesce(p_ai_revision, 0), coalesce(p_fixed_bugs, false), fixes, 'device', p_key, public.device_date(p_played_at))
      on conflict (user_id, device_key) where device_key is not null do nothing;
    select * into r from public.runs x where x.user_id = me and x.device_key = p_key;
  end if;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision, r.fixed_bugs, r.bug_fixes;
end $$;

revoke execute on function public.start_device_run(uuid, uuid, integer, text, smallint, integer, boolean, timestamptz, text[]) from anon, public;
grant execute on function public.start_device_run(uuid, uuid, integer, text, smallint, integer, boolean, timestamptz, text[]) to authenticated;

-- The mission ones, as before (20261224120000), with the list.
drop function public.start_mission_run(text, text, smallint, boolean);
create function public.start_mission_run(p_mission text, p_level text, p_ai_revision smallint, p_fixed_bugs boolean default false,
  p_bug_fixes text[] default null)
returns table (run_id uuid, mission_id text, seed integer, level text, ai_revision smallint, fixed_bugs boolean, bug_fixes text[])
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  fixes text[];
  r public.mission_runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  fixes := public.run_bug_fixes(p_fixed_bugs, p_bug_fixes);
  -- PostgREST answers a PT429 code with HTTP 429 (the client's "tooMany").
  if (select count(*) from public.mission_runs x where x.user_id = me and x.origin = 'server' and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = 'PT429';
  end if;
  -- The table's checks refuse an unknown mission id format, level or revision.
  insert into public.mission_runs (user_id, mission_id, level, ai_revision, seed, fixed_bugs, bug_fixes)
    values (me, p_mission, p_level, p_ai_revision, (floor(random() * 2147483647))::integer, coalesce(p_fixed_bugs, false), fixes)
    returning * into r;
  return query select r.id, r.mission_id, r.seed, r.level, r.ai_revision, r.fixed_bugs, r.bug_fixes;
end $$;

revoke execute on function public.start_mission_run(text, text, smallint, boolean, text[]) from anon, public;
grant execute on function public.start_mission_run(text, text, smallint, boolean, text[]) to authenticated;

drop function public.start_device_mission_run(uuid, text, text, smallint, integer, boolean, timestamptz);
create function public.start_device_mission_run(p_key uuid, p_mission text, p_level text, p_ai_revision smallint, p_seed integer,
  p_fixed_bugs boolean default false, p_played_at timestamptz default null, p_bug_fixes text[] default null)
returns table (run_id uuid, mission_id text, seed integer, level text, ai_revision smallint, fixed_bugs boolean, bug_fixes text[])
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
    insert into public.mission_runs (user_id, mission_id, level, ai_revision, seed, fixed_bugs, bug_fixes, origin, device_key, played_at)
      values (me, p_mission, p_level, p_ai_revision, p_seed, coalesce(p_fixed_bugs, false), public.run_bug_fixes(p_fixed_bugs, p_bug_fixes), 'device', p_key,
        public.device_date(p_played_at))
      on conflict (user_id, device_key) where device_key is not null do nothing;
    select * into r from public.mission_runs x where x.user_id = me and x.device_key = p_key;
  end if;
  return query select r.id, r.mission_id, r.seed, r.level, r.ai_revision, r.fixed_bugs, r.bug_fixes;
end $$;

revoke execute on function public.start_device_mission_run(uuid, text, text, smallint, integer, boolean, timestamptz, text[]) from anon, public;
grant execute on function public.start_device_mission_run(uuid, text, text, smallint, integer, boolean, timestamptz, text[]) to authenticated;
