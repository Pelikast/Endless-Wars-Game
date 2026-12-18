-- Battles between devices (docs/MATCHES.md § 13.5): the second kind of online battle, for a map the
-- server does not hold (a ROM's) or computer armies. The server never runs the engine for it: it keeps
-- the map's fingerprint (or the shared map), the seat plan, the seed, the progress and the log, relays
-- the chunks of turns the players' devices send, and drives the clock. Every device replays the log.
--
-- `matches` and `match_seats` are shared with server-refereed battles (`kind` tells them apart; a
-- computer seat has a row and no user); `match_shared` and `match_turns` are new. `match_private` and
-- `match_views` stay unused by device battles. Participants read, nobody writes through PostgREST:
-- the `match` function writes through `match_device_create` and `match_device_commit` (service role).
--
-- Nothing is ever deleted: the log stays with the battle (no delete grant, no policy).

alter table public.matches add column kind text not null default 'referee' check (kind in ('referee', 'devices'));
-- { game, mission, reader, hash } of a ROM map (packages/online/src/match/devices/types.ts): well under 1 KiB.
alter table public.matches add column fingerprint jsonb check (jsonb_typeof(fingerprint) = 'object' and pg_column_size(fingerprint) < 1024);
alter table public.matches add constraint matches_fingerprint_kind check (kind = 'devices' or fingerprint is null);

-- The columns above are readable by participants like the others (the table's column grant is explicit).
grant select (kind, fingerprint) on public.matches to authenticated;

-- A computer army of a battle between devices: a row, never a player (so it is no seat for any limit,
-- and no notice or subscription is looked up for it).
alter table public.match_seats add column computer boolean not null default false;
alter table public.match_seats add constraint match_seats_computer_no_user check (not computer or user_id is null);

-- How a battle was set up and where it stands. `setup`: the source (the ROM's fingerprint, or the shared
-- map with the id it was published under), the plan, the settings, the base, the armies, the seed and the
-- computer's AI revision; written once, with the battle. `progress`: the server's follow-up of the turn
-- order (null until the last human seat is taken).
create table public.match_shared (
  match_id uuid primary key references public.matches (id) on delete cascade,
  setup jsonb not null check (jsonb_typeof(setup) = 'object' and pg_column_size(setup) < 4194304),
  progress jsonb check (jsonb_typeof(progress) = 'object' and pg_column_size(progress) < 65536),
  updated_at timestamptz not null default now()
);

-- The log, one row per entry: a chunk of army turns, a resignation or a clock's timeout. A device
-- fetches only what it lacks (`seq` greater than its own). `body` is what `kind` needs
-- (packages/online/src/match/devices/rows.ts `DeviceLogRow`); the actions of the whole log are bounded
-- by MAX_ACTIONS in packages/online, and each row here by size.
create table public.match_turns (
  match_id uuid not null references public.matches (id) on delete cascade,
  seq integer not null check (seq >= 1),
  seat smallint not null check (seat between 0 and 3),
  kind text not null check (kind in ('turn', 'resign', 'timeout')),
  body jsonb not null check (jsonb_typeof(body) = 'object' and pg_column_size(body) < 4194304),
  created_at timestamptz not null default now(),
  primary key (match_id, seq)
);

alter table public.match_shared enable row level security;
alter table public.match_turns enable row level security;

revoke all on public.match_shared, public.match_turns from public, anon, authenticated;
grant select on public.match_shared, public.match_turns to authenticated;

create policy "players read their battles' setup" on public.match_shared for select to authenticated using (public.is_match_player(match_id));
create policy "players read their battles' log" on public.match_turns for select to authenticated using (public.is_match_player(match_id));

-- Everything the function needs to play a request, in one round trip (migration 20261216120000), and
-- for a battle between devices its shared row and its last log entry (what a retry compares with). A
-- server-refereed battle's answer is as before, apart from the new columns of `match`.
create or replace function public.match_load(p_match uuid, p_invite_hash text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'match', to_jsonb(m),
    'seats', coalesce((select jsonb_agg(to_jsonb(s) order by s.seat) from public.match_seats s where s.match_id = m.id), '[]'::jsonb),
    'private', (select to_jsonb(p) from public.match_private p where p.match_id = m.id))
  || case when m.kind = 'devices' then jsonb_build_object(
    'shared', (select to_jsonb(h) from public.match_shared h where h.match_id = m.id),
    'turn', (select to_jsonb(t) from public.match_turns t where t.match_id = m.id order by t.seq desc limit 1))
  else '{}'::jsonb end
  from public.matches m
  where m.id = p_match or m.invite_hash = p_invite_hash
$$;

-- Writes a change's seats and its log entry (`DeviceCommit` of packages/online/src/match/devices/rows.ts).
-- As `match_write`: a seat's player is set when the seat is taken and never rewritten, and a seat is
-- inserted only when new, so the limit trigger counts a player's seat once, when it is taken (a computer
-- seat has no user: the trigger lets it through). The log row is inserted, never updated.
create function public.match_device_write(p_match uuid, p_commit jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.match_seats s
  set team = x.team, co = x.co, tag_co = x.tag_co, missed = x.missed, resigned = x.resigned, result = x.result
  from jsonb_to_recordset(p_commit -> 'seats') as x (seat smallint, team smallint, co text, tag_co text, missed smallint, resigned boolean, result text)
  where s.match_id = p_match and s.seat = x.seat;
  insert into public.match_seats (match_id, seat, user_id, team, co, tag_co, missed, resigned, result, computer)
  select p_match, x.seat, x.user_id, x.team, x.co, x.tag_co, x.missed, x.resigned, x.result, x.computer
  from jsonb_to_recordset(p_commit -> 'seats') as x (seat smallint, user_id uuid, team smallint, co text, tag_co text, missed smallint, resigned boolean, result text, computer boolean)
  where not exists (select 1 from public.match_seats s where s.match_id = p_match and s.seat = x.seat);

  if jsonb_typeof(p_commit -> 'log') = 'object' then
    insert into public.match_turns (match_id, seq, seat, kind, body)
    values (p_match, (p_commit -> 'log' ->> 'seq')::integer, (p_commit -> 'log' ->> 'seat')::smallint, p_commit -> 'log' ->> 'kind', p_commit -> 'log' -> 'body');
  end if;
end $$;

-- A new battle between devices, its creator in the seat they chose (`createDevicesMatch`).
create function public.match_device_create(p_match uuid, p_creator uuid, p_invite_hash text, p_commit jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := p_commit -> 'match';
  h jsonb := p_commit -> 'shared';
begin
  insert into public.matches (id, creator, map_id, map_name, base, armies, settings, status, current_seat, day, seq, winner_team, deadline_at, invite_hash, kind, fingerprint)
  values (p_match, p_creator, (m ->> 'map_id')::uuid, m ->> 'map_name', m ->> 'base', array(select jsonb_array_elements_text(m -> 'armies')),
          m -> 'settings', m ->> 'status', (m ->> 'current_seat')::smallint, (m ->> 'day')::integer, (m ->> 'seq')::integer,
          (m ->> 'winner_team')::smallint, (m ->> 'deadline_at')::timestamptz, p_invite_hash, 'devices', nullif(m -> 'fingerprint', 'null'::jsonb));
  insert into public.match_shared (match_id, setup, progress) values (p_match, h -> 'setup', nullif(h -> 'progress', 'null'::jsonb));
  perform public.match_device_write(p_match, p_commit);
end $$;

-- A change of a battle between devices, in one transaction, applied only on top of the version the
-- function read (`p_rev`): false when another write came first (the caller reloads and tries again).
-- As `match_commit`, but for a battle between devices only.
create function public.match_device_commit(p_match uuid, p_rev integer, p_commit jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := p_commit -> 'match';
begin
  update public.matches
  set status = m ->> 'status', current_seat = (m ->> 'current_seat')::smallint, day = (m ->> 'day')::integer,
      seq = (m ->> 'seq')::integer, winner_team = (m ->> 'winner_team')::smallint, deadline_at = (m ->> 'deadline_at')::timestamptz,
      rev = rev + 1, updated_at = now(), ended_at = case when m ->> 'status' = 'ended' then coalesce(ended_at, now()) end
  where id = p_match and rev = p_rev and kind = 'devices';
  if not found then return false; end if;
  update public.match_shared set progress = nullif(p_commit -> 'shared' -> 'progress', 'null'::jsonb), updated_at = now() where match_id = p_match;
  perform public.match_device_write(p_match, p_commit);
  return true;
end $$;

-- Only the `match` function (service role) calls these; `match_device_write` only from the two above.
revoke execute on function public.match_load(uuid, text) from public, anon, authenticated;
revoke execute on function public.match_device_write(uuid, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.match_device_create(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.match_device_commit(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.match_load(uuid, text) to service_role;
grant execute on function public.match_device_create(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.match_device_commit(uuid, integer, jsonb) to service_role;
