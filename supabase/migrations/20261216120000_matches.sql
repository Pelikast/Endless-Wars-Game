-- Online battles (docs/MATCHES.md § 5): asynchronous games between 2 to 4 players, refereed by the
-- server. The `match` edge function is the only writer (through `match_create` and `match_commit`
-- below, with the service role); players read their battles, their seats and their own view.
--
-- The full game, its seed and its log (`match_private`) never leave the server: luck comes from the
-- game's random generator and fog hides units, so a client holding them could foresee every roll or
-- see through the fog. Each seat reads only its own view (`match_views`), made by the engine's fog
-- rules (packages/online/src/match/view.ts).
--
-- Nothing is ever deleted: an ended battle stays (history). Account deletion leaves the seat with a
-- null user ("deleted player"), see `delete_account` (migration 20261216120100).

create table public.matches (
  id uuid primary key,
  -- Who made it (null once their account is deleted): counted by the daily creation limit.
  creator uuid references public.profiles (id) on delete set null,
  -- The published map it was made from (null: the creator's own map, or a map removed since).
  map_id uuid references public.maps (id) on delete set null,
  map_name text not null check (char_length(map_name) <= 60),
  base text not null check (base in ('aw1', 'aw2', 'awds')),
  -- Every seat's army, free seats included (the Battles tab shows them).
  armies text[] not null check (cardinality(armies) between 2 and 4),
  -- { fog, funds, turnHours }, checked by `checkMatchRequest`.
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  status text not null check (status in ('open', 'active', 'ended')),
  current_seat smallint check (current_seat between 0 and 3),
  day integer not null default 0,
  -- Changes of the game so far (every action, undo or timeout adds one): the client's steps follow it.
  seq integer not null default 0,
  -- Writes so far: `match_commit` applies only on top of the version the function read, so that two
  -- requests (two tabs, two devices, two players joining at once) never both win. It also covers the
  -- writes that leave `seq` as it is (a join, a resignation out of turn).
  rev integer not null default 0,
  winner_team smallint,
  -- When the turn clock runs out (null: no limit, or no turn running).
  deadline_at timestamptz,
  -- SHA-256 (hex) of the invitation token: the token itself is never kept.
  invite_hash text not null unique check (invite_hash ~ '^[0-9a-f]{64}$'),
  invite_expires_at timestamptz not null default now() + interval '14 days',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz
);

create index matches_creator on public.matches (creator, created_at desc);

create table public.match_seats (
  match_id uuid not null references public.matches (id) on delete cascade,
  seat smallint not null check (seat between 0 and 3),
  -- null: the player deleted their account (the seat stays, resigned).
  user_id uuid references public.profiles (id) on delete set null,
  team smallint not null,
  co text check (char_length(co) <= 64),
  tag_co text check (char_length(tag_co) <= 64),
  -- Turns ended by the clock in a row (two lose the battle).
  missed smallint not null default 0,
  -- Resigned out of turn: the army resigns as soon as its turn comes.
  resigned boolean not null default false,
  result text check (result in ('won', 'lost')),
  joined_at timestamptz not null default now(),
  primary key (match_id, seat)
);

-- One seat per player and battle (a deleted player's null does not count).
create unique index match_seats_player on public.match_seats (match_id, user_id);
create index match_seats_user on public.match_seats (user_id);

-- The game itself: read and written by the `match` function only.
create table public.match_private (
  match_id uuid primary key references public.matches (id) on delete cascade,
  -- The map snapshot with the settings, the seats' COs and the server's seed.
  setup jsonb not null check (pg_column_size(setup) < 4194304),
  -- null while seats are free.
  state jsonb check (pg_column_size(state) < 4194304),
  -- Every order played (bounded by MAX_ACTIONS in packages/online, and here by size).
  log jsonb not null check (jsonb_typeof(log) = 'array' and pg_column_size(log) < 4194304),
  -- The state before the last action while it may be taken back, else why not.
  undo jsonb not null check (pg_column_size(undo) < 4194304),
  -- The last order and its answer, so that a retry after a lost answer gets the same answer.
  last jsonb check (pg_column_size(last) < 1048576)
);

-- Each seat's knowledge of the battle: its head view, and the steps since it last played.
create table public.match_views (
  match_id uuid not null references public.matches (id) on delete cascade,
  seat smallint not null check (seat between 0 and 3),
  -- The seat's player (null once their account is deleted): the only reader.
  user_id uuid references public.profiles (id) on delete set null,
  seq integer not null,
  view jsonb not null check (pg_column_size(view) < 4194304),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and pg_column_size(steps) < 4194304),
  updated_at timestamptz not null default now(),
  primary key (match_id, seat)
);

create index match_views_user on public.match_views (user_id);

-- Notices sent (lot 4 of docs/MATCHES.md): dedupes reminders and caps sending. Read by nobody.
create table public.match_notices (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  seat smallint not null check (seat between 0 and 3),
  kind text not null check (kind in ('turn', 'ended', 'joined', 'reminder')),
  sent_at timestamptz not null default now()
);

create index match_notices_seat on public.match_notices (match_id, seat, sent_at desc);

-- Access: participants read their battles and seats, each player their own view; nothing else, and
-- nobody writes through PostgREST (no policy for insert, update or delete, and no grant either).

alter table public.matches enable row level security;
alter table public.match_seats enable row level security;
alter table public.match_private enable row level security;
alter table public.match_views enable row level security;
alter table public.match_notices enable row level security;

revoke all on public.matches, public.match_seats, public.match_private, public.match_views, public.match_notices from public, anon, authenticated;
-- Every column of `matches` but the invitation's hash and expiry.
grant select (id, map_id, map_name, base, armies, settings, status, current_seat, day, seq, winner_team, deadline_at, created_at, updated_at, ended_at)
  on public.matches to authenticated;
grant select on public.match_seats, public.match_views to authenticated;

-- Whether the caller holds a seat of the battle. Security definer: the policy on `match_seats` asks
-- `match_seats` itself, which would otherwise apply that same policy again.
create function public.is_match_player(p_match uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.match_seats where match_id = p_match and user_id = auth.uid())
$$;

revoke execute on function public.is_match_player(uuid) from public, anon;
grant execute on function public.is_match_player(uuid) to authenticated;

create policy "players read their battles" on public.matches for select to authenticated using (public.is_match_player(id));
create policy "players read their battles' seats" on public.match_seats for select to authenticated using (public.is_match_player(match_id));
create policy "players read their own view" on public.match_views for select to authenticated using (user_id = auth.uid());

-- Limits (pattern of `publish_refusal`): at most 30 unfinished battles per player (an open battle
-- whose invitation expired no longer counts) and 20 new battles a day. The function asks before
-- running the engine; the triggers ask again on the writes themselves, so no writer goes past them.
create function public.match_refusal(p_user uuid, p_new boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  max_unfinished constant integer := 30;
  max_new_per_day constant integer := 20;
begin
  if p_new and (select count(*) from public.matches where creator = p_user and created_at > now() - interval '1 day') >= max_new_per_day then
    return 'matchesDay';
  end if;
  if (select count(*) from public.match_seats s join public.matches m on m.id = s.match_id
      where s.user_id = p_user and (m.status = 'active' or (m.status = 'open' and m.invite_expires_at > now()))) >= max_unfinished then
    return 'matchesOpen';
  end if;
  return null;
end $$;

revoke execute on function public.match_refusal(uuid, boolean) from public, anon, authenticated;
grant execute on function public.match_refusal(uuid, boolean) to service_role;

-- PostgREST answers PT429 with HTTP 429; the message is the reason the client shows.
create function public.match_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  who uuid;
  refusal text;
begin
  -- Two statements, not one expression: each table's row has only its own column.
  if tg_table_name = 'matches' then who := new.creator; else who := new.user_id; end if;
  if who is null then return new; end if;
  refusal := public.match_refusal(who, tg_table_name = 'matches');
  if refusal is not null then raise exception '%', refusal using errcode = 'PT429'; end if;
  return new;
end $$;

revoke execute on function public.match_limit() from public, anon, authenticated;

create trigger match_created before insert on public.matches for each row execute function public.match_limit();
create trigger match_seat_taken before insert on public.match_seats for each row execute function public.match_limit();

-- Everything the function needs to play a request, in one round trip: the battle (by id, or by the
-- hash of an invitation), its seats and its game. null when there is no such battle.
create function public.match_load(p_match uuid, p_invite_hash text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'match', to_jsonb(m),
    'seats', coalesce((select jsonb_agg(to_jsonb(s) order by s.seat) from public.match_seats s where s.match_id = m.id), '[]'::jsonb),
    'private', (select to_jsonb(p) from public.match_private p where p.match_id = m.id))
  from public.matches m
  where m.id = p_match or m.invite_hash = p_invite_hash
$$;

-- The steps a seat keeps: the latest 500 (KEPT_STEPS in packages/online/src/match/rows.ts).
create function public.match_kept_steps(p_steps jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case when jsonb_array_length(p_steps) > 500 then jsonb_path_query_array(p_steps, '$[last - 499 to last]') else p_steps end
$$;

-- Writes a change's seats, game and views (`MatchCommit` of packages/online/src/match/rows.ts).
-- A seat's player is set when the seat is taken and never rewritten: only account deletion changes
-- it, which a change read before it must not undo. Seats and views are inserted only when new, so
-- the limit trigger counts a seat once, when it is taken.
create function public.match_write(p_match uuid, p_commit jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  p jsonb := p_commit -> 'private';
begin
  update public.match_seats s
  set team = x.team, co = x.co, tag_co = x.tag_co, missed = x.missed, resigned = x.resigned, result = x.result
  from jsonb_to_recordset(p_commit -> 'seats') as x (seat smallint, team smallint, co text, tag_co text, missed smallint, resigned boolean, result text)
  where s.match_id = p_match and s.seat = x.seat;
  insert into public.match_seats (match_id, seat, user_id, team, co, tag_co, missed, resigned, result)
  select p_match, x.seat, x.user_id, x.team, x.co, x.tag_co, x.missed, x.resigned, x.result
  from jsonb_to_recordset(p_commit -> 'seats') as x (seat smallint, user_id uuid, team smallint, co text, tag_co text, missed smallint, resigned boolean, result text)
  where not exists (select 1 from public.match_seats s where s.match_id = p_match and s.seat = x.seat);

  insert into public.match_private (match_id, setup, state, log, undo, last)
  values (p_match, p -> 'setup', nullif(p -> 'state', 'null'::jsonb), p -> 'log', p -> 'undo', nullif(p -> 'last', 'null'::jsonb))
  on conflict (match_id) do update
  set setup = excluded.setup, state = excluded.state, log = excluded.log, undo = excluded.undo, last = excluded.last;

  update public.match_views v
  set seq = x.seq, view = x.view, updated_at = now(),
      steps = public.match_kept_steps(case when x.reset then x.steps else v.steps || x.steps end)
  from jsonb_to_recordset(p_commit -> 'views') as x (seat smallint, seq integer, view jsonb, steps jsonb, reset boolean)
  where v.match_id = p_match and v.seat = x.seat;
  insert into public.match_views (match_id, seat, user_id, seq, view, steps)
  select p_match, x.seat, x.user_id, x.seq, x.view, public.match_kept_steps(x.steps)
  from jsonb_to_recordset(p_commit -> 'views') as x (seat smallint, user_id uuid, seq integer, view jsonb, steps jsonb)
  where not exists (select 1 from public.match_views v where v.match_id = p_match and v.seat = x.seat);
end $$;

-- A new battle, its creator in seat 0 (`createMatch`).
create function public.match_create(p_match uuid, p_creator uuid, p_invite_hash text, p_commit jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := p_commit -> 'match';
begin
  insert into public.matches (id, creator, map_id, map_name, base, armies, settings, status, current_seat, day, seq, winner_team, deadline_at, invite_hash)
  values (p_match, p_creator, (m ->> 'map_id')::uuid, m ->> 'map_name', m ->> 'base', array(select jsonb_array_elements_text(m -> 'armies')),
          m -> 'settings', m ->> 'status', (m ->> 'current_seat')::smallint, (m ->> 'day')::integer, (m ->> 'seq')::integer,
          (m ->> 'winner_team')::smallint, (m ->> 'deadline_at')::timestamptz, p_invite_hash);
  perform public.match_write(p_match, p_commit);
end $$;

-- A change of a battle, in one transaction, applied only on top of the version the function read
-- (`p_rev`): false when another write came first (the caller reloads and tries again).
create function public.match_commit(p_match uuid, p_rev integer, p_commit jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := p_commit -> 'match';
begin
  update public.matches
  set status = m ->> 'status', current_seat = (m ->> 'current_seat')::smallint, day = (m ->> 'day')::integer,
      seq = (m ->> 'seq')::integer, winner_team = (m ->> 'winner_team')::smallint, deadline_at = (m ->> 'deadline_at')::timestamptz,
      rev = rev + 1, updated_at = now(), ended_at = case when m ->> 'status' = 'ended' then coalesce(ended_at, now()) end
  where id = p_match and rev = p_rev;
  if not found then return false; end if;
  perform public.match_write(p_match, p_commit);
  return true;
end $$;

-- Only the `match` function (service role) calls these; `match_write` only from the two above.
revoke execute on function public.match_load(uuid, text) from public, anon, authenticated;
revoke execute on function public.match_kept_steps(jsonb) from public, anon, authenticated;
revoke execute on function public.match_write(uuid, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.match_create(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.match_commit(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.match_load(uuid, text) to service_role;
grant execute on function public.match_create(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.match_commit(uuid, integer, jsonb) to service_role;
