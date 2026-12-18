-- A guard on guessing invitation codes (docs/MATCHES.md § 5). An invitation is now a code of 8
-- symbols (40 random bits) instead of a 128-bit link token: far more than enough against one guess
-- at a time, but a signed-in player could still try codes in a loop. So the `match` function counts
-- the lookups that found no battle (`peek` or `join` with a code nobody holds), and past 20 in an
-- hour refuses them without looking up (`rate`).
--
-- Who may read or write the log: nobody but the two security definer functions below (no policy, no
-- grant), and the service role through them. Nothing is deleted: a failure older than an hour
-- simply no longer counts (account deletion removes a player's own rows, as it does for
-- `map_publications`).

create table public.match_join_failures (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index match_join_failures_user on public.match_join_failures (user_id, created_at desc);

alter table public.match_join_failures enable row level security;
revoke all on public.match_join_failures from public, anon, authenticated;

-- Whether the player has made 20 failed lookups in the last hour (the next one is refused).
create function public.match_join_blocked(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select count(*) >= 20 from public.match_join_failures where user_id = p_user and created_at > now() - interval '1 hour'
$$;

-- Counts a lookup that found no battle.
create function public.match_join_failed(p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.match_join_failures (user_id) values (p_user)
$$;

revoke execute on function public.match_join_blocked(uuid) from public, anon, authenticated;
revoke execute on function public.match_join_failed(uuid) from public, anon, authenticated;
grant execute on function public.match_join_blocked(uuid) to service_role;
grant execute on function public.match_join_failed(uuid) to service_role;
