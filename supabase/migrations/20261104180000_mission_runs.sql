-- Leaderboards of the missions of the players' ROMs (campaign, training, War Room), per mission and
-- computer level.
--
-- The server never holds a mission's map: it is ROM data. A run is handed out here with its seed
-- (start_mission_run), the device plays it and sends the mission with the game at the end; the
-- `submit-mission-run` edge function checks the mission, replays the game with the engine, scores it
-- with the games' formulas and keeps only the mission's hash (sha-256 of its canonical JSON), the
-- reader version, the score and the game's actions.
--
-- Who may write what (row level security):
--   * each person reads their own runs; nobody reads anyone else's (the leaderboard function shows
--     the public part: name, score, rank, days, units lost, time);
--   * no client writes a run: start_mission_run creates it, the edge function (service role) finishes it;
--   * no delete.
--
-- Leaderboard: the best verified win of each player at a level, with the current AI revision, on the
-- mission content most players have (other dumps of a ROM, or modified ones, are kept but not listed).

create table public.mission_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- RomMission.id: aw1:130, aw2:147:hard, awds:237.
  mission_id text not null check (mission_id ~ '^(aw1|aw2|awds):[0-9]{1,4}(:hard)?$'),
  level text not null check (level in ('easy', 'normal', 'hard', 'extreme', 'impossible')),
  ai_revision smallint not null check (ai_revision between 0 and 100),
  seed integer not null,
  -- started: seed handed out; pending: game attached, replay under way; verified / rejected: replayed.
  status text not null default 'started' check (status in ('started', 'pending', 'verified', 'rejected')),
  reason text check (char_length(reason) <= 64),
  map_hash text check (map_hash ~ '^[0-9a-f]{64}$'),
  reader smallint check (reader between 1 and 1000),
  -- Hash of the checkpoint a long replay handed back to the device (the state itself holds the map).
  checkpoint_hash text check (checkpoint_hash ~ '^[0-9a-f]{64}$'),
  cos jsonb check (cos is null or (jsonb_typeof(cos) = 'array' and jsonb_array_length(cos) <= 16)),
  tag_cos jsonb check (tag_cos is null or (jsonb_typeof(tag_cos) = 'array' and jsonb_array_length(tag_cos) <= 16)),
  actions jsonb check (actions is null or (jsonb_typeof(actions) = 'array' and pg_column_size(actions) < 4194304)),
  time_ms integer check (time_ms >= 0),
  won boolean,
  score smallint check (score between 0 and 999),
  grade text check (grade in ('E', 'D', 'C', 'B', 'A', 'S')),
  days smallint check (days between 1 and 999),
  units_lost integer check (units_lost >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (status not in ('pending', 'verified') or map_hash is not null),
  check (status <> 'verified' or (won is not null and score is not null and grade is not null and days is not null and units_lost is not null))
);

create index mission_runs_board on public.mission_runs (mission_id, level, ai_revision) where status = 'verified' and won;
create index mission_runs_content on public.mission_runs (mission_id, map_hash) where status = 'verified';
create index mission_runs_user on public.mission_runs (user_id, created_at desc);

alter table public.mission_runs enable row level security;
create policy "read your mission games" on public.mission_runs for select using (user_id = auth.uid());
-- No insert, update or delete policy: start_mission_run and the edge function (service role) write runs.
revoke all on public.mission_runs from anon, authenticated;
grant select on public.mission_runs to authenticated;

-- A leaderboard game on a mission: the seed is chosen here so nobody can try seeds until the luck suits them.
create function public.start_mission_run(p_mission text, p_level text, p_ai_revision smallint)
returns table (run_id uuid, mission_id text, seed integer, level text, ai_revision smallint)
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
  insert into public.mission_runs (user_id, mission_id, level, ai_revision, seed)
    values (me, p_mission, p_level, p_ai_revision, (floor(random() * 2147483647))::integer)
    returning * into r;
  return query select r.id, r.mission_id, r.seed, r.level, r.ai_revision;
end $$;

revoke execute on function public.start_mission_run(text, text, smallint) from anon, public;
grant execute on function public.start_mission_run(text, text, smallint) to authenticated;

-- The leaderboard of a mission at one level and AI revision: the first p_limit players (at most 100),
-- and the caller's own place wherever it is. Names come from the public profiles, as on the maps' boards.
create function public.mission_leaderboard(p_mission text, p_level text, p_ai_revision smallint, p_limit integer default 20)
returns table (place bigint, user_id uuid, name text, score smallint, grade text, days smallint, units_lost integer, time_ms integer, at timestamptz)
language sql stable security definer set search_path = public as $$
  with content as (
    -- The mission as most players' ROMs give it: players per hash, then the content verified first.
    select r.map_hash from public.mission_runs r
    where r.mission_id = p_mission and r.status = 'verified'
    group by r.map_hash
    order by count(distinct r.user_id) desc, min(r.finished_at), r.map_hash
    limit 1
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

revoke execute on function public.mission_leaderboard(text, text, smallint, integer) from public;
grant execute on function public.mission_leaderboard(text, text, smallint, integer) to anon, authenticated, service_role;
