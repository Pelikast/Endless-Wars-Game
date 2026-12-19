-- Cancelling a battle that has not started, and leaving it (docs/MATCHES.md § 13.7), for both kinds of
-- battle. The `match` function is the only writer, through `match_cancel` and `match_leave` below
-- (service role); players still read their battles through PostgREST under row level security.
--
-- Cancelling is a status, not a deletion: the battle row, its seats, its setup stay as they were, and
-- a cancelled battle simply stops being readable (`is_match_player`), which is what removes it from
-- every list, including the lists of clients made before this migration (they read the Battles tab
-- through PostgREST and know only the three older statuses: they never receive the new one). Its
-- invitation is expired on the spot, so that a `match` function deployed before this migration
-- refuses its code with `expired`, a reason every client shows.
--
-- Leaving frees the player's seat. A seat is a row added when someone joins (`match_write` inserts it,
-- the unique (match, seat) key is what stops a second player taking it), so releasing it removes the
-- row; the departure is written to `match_departures` first, so nothing the player chose is lost
-- (nobody reads that table: no policy, no grant).
--
-- Apply this migration before deploying the `match` function that sends the new ops.

alter table public.matches drop constraint matches_status_check;
alter table public.matches add constraint matches_status_check check (status in ('open', 'active', 'ended', 'cancelled'));

-- A seat given back before the battle started: who held it, with which choices, when they joined and left.
create table public.match_departures (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  seat smallint not null check (seat between 0 and 3),
  -- null once the player's account is deleted.
  user_id uuid references public.profiles (id) on delete set null,
  team smallint not null,
  co text check (char_length(co) <= 64),
  tag_co text check (char_length(tag_co) <= 64),
  joined_at timestamptz not null,
  left_at timestamptz not null default now()
);

create index match_departures_match on public.match_departures (match_id);
create index match_departures_user on public.match_departures (user_id);

alter table public.match_departures enable row level security;
revoke all on public.match_departures from public, anon, authenticated;

-- Whether the caller holds a seat of the battle, which has not been cancelled (the policies of every
-- battle table ask this: a cancelled battle reads as nobody's).
create or replace function public.is_match_player(p_match uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.match_seats s join public.matches m on m.id = s.match_id
    where s.match_id = p_match and s.user_id = auth.uid() and m.status <> 'cancelled')
$$;

-- The creator cancels their battle while it is open. False when another write came first (`p_rev` moved:
-- the function reads again and decides anew), or the battle is not open, or the caller is not its creator.
create function public.match_cancel(p_match uuid, p_rev integer, p_user uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.matches
  set status = 'cancelled', invite_expires_at = least(invite_expires_at, now()), deadline_at = null, rev = rev + 1, updated_at = now()
  where id = p_match and rev = p_rev and status = 'open' and creator = p_user;
  return found;
end $$;

-- A player who joined an open battle gives their seat back (the creator cancels instead). The departure
-- is recorded, then the seat row goes, so that the next player to join takes the seat.
create function public.match_leave(p_match uuid, p_rev integer, p_user uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.matches set rev = rev + 1, updated_at = now()
  where id = p_match and rev = p_rev and status = 'open' and creator is distinct from p_user
    and exists (select 1 from public.match_seats where match_id = p_match and user_id = p_user);
  if not found then return false; end if;
  insert into public.match_departures (match_id, seat, user_id, team, co, tag_co, joined_at)
  select match_id, seat, user_id, team, co, tag_co, joined_at from public.match_seats where match_id = p_match and user_id = p_user;
  delete from public.match_seats where match_id = p_match and user_id = p_user;
  return true;
end $$;

-- The two commits as before, and nothing is written to a cancelled battle (an older function that read
-- it before the cancellation is refused as for any lost race).
create or replace function public.match_commit(p_match uuid, p_rev integer, p_commit jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := p_commit -> 'match';
begin
  update public.matches
  set status = m ->> 'status', current_seat = (m ->> 'current_seat')::smallint, day = (m ->> 'day')::integer,
      seq = (m ->> 'seq')::integer, winner_team = (m ->> 'winner_team')::smallint, deadline_at = (m ->> 'deadline_at')::timestamptz,
      rev = rev + 1, updated_at = now(), ended_at = case when m ->> 'status' = 'ended' then coalesce(ended_at, now()) end
  where id = p_match and rev = p_rev and status <> 'cancelled';
  if not found then return false; end if;
  perform public.match_write(p_match, p_commit);
  return true;
end $$;

create or replace function public.match_device_commit(p_match uuid, p_rev integer, p_commit jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := p_commit -> 'match';
begin
  update public.matches
  set status = m ->> 'status', current_seat = (m ->> 'current_seat')::smallint, day = (m ->> 'day')::integer,
      seq = (m ->> 'seq')::integer, winner_team = (m ->> 'winner_team')::smallint, deadline_at = (m ->> 'deadline_at')::timestamptz,
      rev = rev + 1, updated_at = now(), ended_at = case when m ->> 'status' = 'ended' then coalesce(ended_at, now()) end
  where id = p_match and rev = p_rev and kind = 'devices' and status <> 'cancelled';
  if not found then return false; end if;
  update public.match_shared set progress = nullif(p_commit -> 'shared' -> 'progress', 'null'::jsonb), updated_at = now() where match_id = p_match;
  perform public.match_device_write(p_match, p_commit);
  return true;
end $$;

revoke execute on function public.match_cancel(uuid, integer, uuid) from public, anon, authenticated;
revoke execute on function public.match_leave(uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.match_cancel(uuid, integer, uuid) to service_role;
grant execute on function public.match_leave(uuid, integer, uuid) to service_role;
