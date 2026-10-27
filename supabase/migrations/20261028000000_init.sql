-- AWM online: accounts, published maps, marks, ranked games, reports.
--
-- Who may write what (row level security):
--   * profiles: everyone reads; each person renames themself.
--   * maps: everyone reads the visible ones; only the `publish-map` edge
--     function writes them (it runs the engine's checks first, with the
--     service role); creators may delete their own.
--   * ratings: each person writes their own marks (not on their own maps);
--     the averages on `maps` are kept up to date by a trigger.
--   * runs: created by `start_run` (the seed is chosen here) and finished by
--     the `submit-run` edge function, which replays the game with the engine;
--     each person reads their own.
--   * reports: each person reports a map once; 5 reports hide it until a
--     moderator looks at it.

create extension if not exists pgcrypto;

-- Profiles ------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 24),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
create policy "profiles are public" on public.profiles for select using (true);
create policy "rename yourself" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
revoke update on public.profiles from anon, authenticated;
grant update (name) on public.profiles to authenticated;

-- A profile for each new account, named after the e-mail address.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  base text := left(coalesce(nullif(split_part(new.email, '@', 1), ''), 'Player'), 24);
begin
  if char_length(base) < 2 then base := 'Player'; end if;
  insert into public.profiles (id, name) values (new.id, base);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Maps ----------------------------------------------------------------------

-- Words a search looks at (declared immutable so it can fill a generated column).
create function public.map_search(name text, description text, tags text[]) returns tsvector
language sql immutable as $$
  select to_tsvector('simple'::regconfig, coalesce(name, '') || ' ' || coalesce(description, '') || ' ' || coalesce(array_to_string(tags, ' '), ''))
$$;

create table public.maps (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 500),
  tags text[] not null default '{}' check (cardinality(tags) <= 5),
  base text not null check (base in ('aw1', 'aw2', 'awds')),
  custom boolean not null default false,
  width smallint not null check (width between 5 and 50),
  height smallint not null check (height between 5 and 50),
  players smallint not null check (players between 2 and 4),
  -- The MapDef, as checked by the engine (parseMapFile + mapIssues).
  data jsonb not null check (pg_column_size(data) < 1048576),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  plays integer not null default 0,
  ratings integer not null default 0,
  avg_fun real,
  avg_balance real,
  avg_looks real,
  avg_difficulty real,
  -- "Best rated" order: mean of fun, balance and looks pulled towards 3 while few people rated.
  score real not null default 3,
  hidden boolean not null default false,
  search tsvector generated always as (public.map_search(name, description, tags)) stored
);

create index maps_search on public.maps using gin (search);
create index maps_score on public.maps (score desc, created_at desc) where not hidden;
create index maps_new on public.maps (created_at desc) where not hidden;
create index maps_plays on public.maps (plays desc) where not hidden;
create index maps_owner on public.maps (owner);

alter table public.maps enable row level security;
create policy "visible maps are public" on public.maps for select using (not hidden or owner = auth.uid());
create policy "delete your maps" on public.maps for delete using (owner = auth.uid());
-- No insert or update policy: only the publish-map edge function (service role) writes maps.

-- Ratings -------------------------------------------------------------------

create table public.ratings (
  map_id uuid not null references public.maps (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  fun smallint check (fun between 1 and 5),
  balance smallint check (balance between 1 and 5),
  looks smallint check (looks between 1 and 5),
  difficulty smallint check (difficulty between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (map_id, user_id),
  check (coalesce(fun, balance, looks, difficulty) is not null)
);

alter table public.ratings enable row level security;
create policy "read your marks" on public.ratings for select using (user_id = auth.uid());
create policy "rate other people's maps" on public.ratings for insert
  with check (user_id = auth.uid() and not exists (select 1 from public.maps m where m.id = map_id and m.owner = auth.uid()));
create policy "change your marks" on public.ratings for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "remove your marks" on public.ratings for delete using (user_id = auth.uid());

create function public.refresh_map_ratings() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target uuid := coalesce(new.map_id, old.map_id);
begin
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
  return null;
end $$;

create trigger ratings_changed after insert or update or delete on public.ratings
  for each row execute function public.refresh_map_ratings();

-- Ranked games ----------------------------------------------------------------

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  map_id uuid not null references public.maps (id) on delete cascade,
  map_version integer not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  level text not null check (level in ('easy', 'normal', 'hard', 'extreme', 'impossible')),
  seed integer not null,
  -- started: seed handed out; pending: sent, replay to finish off-line; verified / rejected: replayed.
  status text not null default 'started' check (status in ('started', 'pending', 'verified', 'rejected')),
  reason text,
  cos jsonb,
  tag_cos jsonb,
  actions jsonb check (actions is null or pg_column_size(actions) < 4194304),
  won boolean,
  days smallint,
  units_lost integer,
  units_built integer,
  damage_dealt integer,
  time_ms integer,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index runs_board on public.runs (map_id, level, map_version) where status = 'verified' and won;
create index runs_user on public.runs (user_id, created_at desc);
create index runs_pending on public.runs (created_at) where status = 'pending';

alter table public.runs enable row level security;
create policy "read your games" on public.runs for select using (user_id = auth.uid());
-- Written only by start_run and the submit-run edge function.

-- A ranked game: the seed is chosen here so nobody can try seeds until the luck suits them.
create function public.start_run(p_map uuid, p_level text)
returns table (run_id uuid, map_id uuid, version integer, seed integer, level text)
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
  insert into public.runs (map_id, map_version, user_id, level, seed)
    values (p_map, v, me, p_level, (floor(random() * 2147483647))::integer)
    returning * into r;
  return query select r.id, r.map_id, r.map_version, r.seed, r.level;
end $$;

-- Best verified win of each player on the current version of a map, at one level.
create function public.leaderboard(p_map uuid, p_level text, p_limit integer default 50)
returns table (rank bigint, user_id uuid, name text, days smallint, units_lost integer, time_ms integer, at timestamptz)
language sql stable security definer set search_path = public as $$
  with best as (
    select distinct on (r.user_id) r.user_id, r.days, r.units_lost, r.time_ms, r.finished_at
    from public.runs r join public.maps m on m.id = r.map_id and m.version = r.map_version
    where r.map_id = p_map and r.level = p_level and r.status = 'verified' and r.won
    order by r.user_id, r.days, r.units_lost, r.time_ms
  )
  select row_number() over (order by b.days, b.units_lost, b.time_ms), b.user_id, p.name, b.days, b.units_lost, b.time_ms, b.finished_at
  from best b join public.profiles p on p.id = b.user_id
  order by b.days, b.units_lost, b.time_ms
  limit least(greatest(p_limit, 1), 200);
$$;

-- Search ----------------------------------------------------------------------

create function public.search_maps(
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
  select m.* from public.maps m
  left join public.profiles p on p.id = m.owner
  where (not m.hidden or m.owner = auth.uid())
    and (p_base is null or m.base = p_base)
    and (p_players is null or m.players = p_players)
    and (p_custom is null or m.custom = p_custom)
    and (p_owner is null or m.owner = p_owner)
    and (coalesce(trim(p_text), '') = ''
      or m.search @@ plainto_tsquery('simple', p_text)
      or m.name ilike '%' || p_text || '%'
      or p.name ilike '%' || p_text || '%')
  order by
    case when p_sort = 'new' then extract(epoch from m.created_at) end desc nulls last,
    case when p_sort = 'plays' then m.plays end desc nulls last,
    case when p_sort not in ('new', 'plays') then m.score end desc nulls last,
    m.created_at desc
  limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0);
$$;

-- Reports -----------------------------------------------------------------------

create table public.reports (
  id bigint generated always as identity primary key,
  map_id uuid not null references public.maps (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  reason text not null default '' check (char_length(reason) <= 200),
  created_at timestamptz not null default now(),
  unique (map_id, user_id)
);

alter table public.reports enable row level security;
create policy "report a map" on public.reports for insert with check (user_id = auth.uid());

create function public.hide_reported_map() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports where map_id = new.map_id) >= 5 then
    update public.maps set hidden = true where id = new.map_id;
  end if;
  return null;
end $$;

create trigger report_added after insert on public.reports
  for each row execute function public.hide_reported_map();

-- Plays: players who finished a verified game on the map.
create function public.count_play() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'verified' and (old.status is distinct from 'verified')
     and not exists (select 1 from public.runs r where r.map_id = new.map_id and r.user_id = new.user_id and r.status = 'verified' and r.id <> new.id) then
    update public.maps set plays = plays + 1 where id = new.map_id;
  end if;
  return null;
end $$;

create trigger run_verified after update of status on public.runs
  for each row execute function public.count_play();

grant execute on function public.start_run(uuid, text) to authenticated;
grant execute on function public.leaderboard(uuid, text, integer) to anon, authenticated;
grant execute on function public.search_maps(text, text, integer, boolean, uuid, text, integer, integer) to anon, authenticated;
revoke execute on function public.start_run(uuid, text) from anon, public;
