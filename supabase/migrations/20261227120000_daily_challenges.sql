-- The challenge of the day (lot R, owner's request of 26/12/2026).
--
-- A challenge is a shared map with a day (`maps.daily_on`), so that marks, ranked games, leaderboards per
-- level and the server's replay are those of any shared map. It opens to everyone at once, at 4:00 in
-- Paris that day; the older ones stay playable. Challenges are inserted ahead of time (the service role,
-- `scripts/daily-stock.ts`), so nobody must see one before it opens: not through the table, a function,
-- a mark, a game or a report. It is out of the search and lists of shared maps, has no author, and
-- reports never hide it automatically.
--
-- Columns, functions and constraints are only added or replaced: no row is changed, and clients already
-- installed keep working (they never see a challenge).

-- 1. The day -------------------------------------------------------------------

alter table public.maps add column daily_on date;
-- One challenge a day; its index serves the list, newest first.
alter table public.maps add constraint maps_daily_on_key unique (daily_on);
-- A challenge is nobody's map (no author may delete it or publish a new version of it) and is played by one
-- person against one computer. A shared map keeps an owner null once its author deleted their account.
alter table public.maps add constraint maps_daily_check check (daily_on is null or (owner is null and players = 2));

-- The instant a day's challenge opens: 4:00 on the clocks of Paris, summer time included.
create function public.daily_opening(p_day date) returns timestamptz
language sql stable as $$
  select (p_day + time '04:00') at time zone 'Europe/Paris'
$$;

-- True for a shared map (no day) and for a challenge already open at `p_now` (a parameter for the tests).
-- No `set search_path`, so that the planner can inline it into the row level security rule below.
create function public.daily_open(p_day date, p_now timestamptz default now()) returns boolean
language sql stable as $$
  select p_day is null or public.daily_opening(p_day) <= p_now
$$;

grant execute on function public.daily_opening(date) to anon, authenticated, service_role;
grant execute on function public.daily_open(date, timestamptz) to anon, authenticated, service_role;

-- True for the id of a challenge not open yet. `security definer`: the rules on marks and reports must see
-- the very row that row level security hides from their author.
create function public.daily_unopened(p_map uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.maps m where m.id = p_map and not public.daily_open(m.daily_on))
$$;
revoke execute on function public.daily_unopened(uuid) from public;
grant execute on function public.daily_unopened(uuid) to anon, authenticated, service_role;

-- 2. Row level security ------------------------------------------------------------

drop policy "visible maps are public" on public.maps;
create policy "visible maps are public" on public.maps for select
  using ((not hidden or owner = auth.uid()) and public.daily_open(daily_on));

drop policy "rate other people's maps" on public.ratings;
create policy "rate other people's maps" on public.ratings for insert
  with check (user_id = auth.uid() and not public.daily_unopened(map_id)
    and not exists (select 1 from public.maps m where m.id = map_id and m.owner = auth.uid()));
drop policy "change your marks" on public.ratings;
create policy "change your marks" on public.ratings for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and not public.daily_unopened(map_id)
    and not exists (select 1 from public.maps m where m.id = map_id and m.owner = auth.uid()));

drop policy "report a map" on public.reports;
create policy "report a map" on public.reports for insert
  with check (user_id = auth.uid() and not public.daily_unopened(map_id));

-- A few throw-away accounts must not take the day's challenge away from everyone: its reports are kept for
-- the owner to judge (`moderate.sh`), who can still hide it.
create or replace function public.hide_reported_map() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports where map_id = new.map_id and handled_at is null) >= 5 then
    update public.maps set hidden = true where id = new.map_id and daily_on is null;
  end if;
  return null;
end $$;

-- 3. Search and leaderboard ----------------------------------------------------------

-- As before (20261028200000), without the challenges.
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
    and m.daily_on is null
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

-- As before (20261224120000), and nothing for a challenge not open yet (the function reads past row level security).
create or replace function public.leaderboard(p_map uuid, p_level text, p_limit integer default 50, p_fixed_bugs boolean default false, p_unverified boolean default false)
returns table (rank bigint, user_id uuid, name text, days smallint, units_lost integer, time_ms integer, at timestamptz, verified boolean)
language sql stable security definer set search_path = public as $$
  with board as (
    select m.id, m.version from public.maps m where m.id = p_map and public.daily_open(m.daily_on)
  ),
  games as (
    -- Two branches rather than an "or": each one matches its partial index.
    select r.user_id, true as verified, r.days, r.units_lost, r.time_ms, coalesce(r.played_at, r.finished_at) as at
    from public.runs r join board m on m.id = r.map_id and m.version = r.map_version
    where r.map_id = p_map and r.level = p_level and r.fixed_bugs = coalesce(p_fixed_bugs, false) and r.status = 'verified' and r.won
    union all
    select r.user_id, false, r.days, r.units_lost, r.time_ms, coalesce(r.played_at, r.finished_at)
    from public.runs r join board m on m.id = r.map_id and m.version = r.map_version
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

-- 4. Starting a game -----------------------------------------------------------------
-- As before (20261224120000): a challenge must be open, and is played in the original variant only, so that
-- it has one leaderboard per level.

create or replace function public.start_run(p_map uuid, p_level text, p_ai_revision smallint default 0, p_fixed_bugs boolean default false)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  day date;
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  select m.version, m.daily_on into v, day from public.maps m where m.id = p_map and not m.hidden and public.daily_open(m.daily_on);
  if v is null then raise exception 'notFound' using errcode = 'P0002'; end if;
  if day is not null and p_fixed_bugs then raise exception 'challengeVariant' using errcode = 'PT400'; end if;
  if (select count(*) from public.runs x where x.user_id = me and x.origin = 'server' and x.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'tooMany' using errcode = '54000';
  end if;
  insert into public.runs (map_id, map_version, user_id, level, seed, ai_revision, fixed_bugs)
    values (p_map, v, me, p_level, (floor(random() * 2147483647))::integer, coalesce(p_ai_revision, 0), coalesce(p_fixed_bugs, false))
    returning * into r;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level, r.ai_revision, r.fixed_bugs;
end $$;

create or replace function public.start_device_run(p_key uuid, p_map uuid, p_version integer, p_level text, p_ai_revision smallint, p_seed integer,
  p_fixed_bugs boolean default false, p_played_at timestamptz default null)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text, ai_revision smallint, fixed_bugs boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  v integer;
  day date;
  r public.runs;
begin
  if me is null then raise exception 'signedOut' using errcode = '28000'; end if;
  if p_key is null then raise exception 'key' using errcode = 'PT400'; end if;
  select * into r from public.runs x where x.user_id = me and x.device_key = p_key;
  if not found then
    select m.version, m.daily_on into v, day from public.maps m where m.id = p_map and not m.hidden and public.daily_open(m.daily_on);
    if v is null then raise exception 'notFound' using errcode = 'PT404'; end if;
    if p_version is distinct from v then raise exception 'version' using errcode = 'PT400'; end if;
    if day is not null and p_fixed_bugs then raise exception 'challengeVariant' using errcode = 'PT400'; end if;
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

-- 5. The list of challenges ----------------------------------------------------------

-- The open challenges, newest first (the first one is today's when the stock holds it), each with the levels
-- the caller has won it at. `security invoker`: row level security already shows each player only open
-- challenges and their own games.
create function public.daily_challenges(p_limit integer default 30, p_offset integer default 0)
returns table (id uuid, daily_on date, name text, description text, tags text[], base text, custom boolean, width smallint, height smallint,
  players smallint, version integer, created_at timestamptz, updated_at timestamptz, plays integer, ratings integer,
  avg_fun real, avg_balance real, avg_looks real, avg_difficulty real, won_levels text[])
language sql stable set search_path = public as $$
  select m.id, m.daily_on, m.name, m.description, m.tags, m.base, m.custom, m.width, m.height,
    m.players, m.version, m.created_at, m.updated_at, m.plays, m.ratings,
    m.avg_fun, m.avg_balance, m.avg_looks, m.avg_difficulty,
    array(
      select r.level from public.runs r
      where r.map_id = m.id and r.map_version = m.version and r.user_id = auth.uid() and r.status = 'verified' and r.won
      group by r.level
      order by array_position(array['easy', 'normal', 'hard', 'extreme', 'impossible'], r.level)
    )
  from public.maps m
  where m.daily_on is not null and not m.hidden and public.daily_open(m.daily_on)
  order by m.daily_on desc
  limit least(greatest(coalesce(p_limit, 30), 1), 60) offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke execute on function public.daily_challenges(integer, integer) from public;
grant execute on function public.daily_challenges(integer, integer) to anon, authenticated, service_role;
