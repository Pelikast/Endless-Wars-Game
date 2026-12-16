-- Web Push subscriptions for online battles (docs/MATCHES.md § 5 and § 6), and account deletion
-- extended to the battle tables.
--
-- A subscription is a browser's push address and keys, sent by the `push` edge function (lot 4);
-- the player reads their own, nobody writes through PostgREST. A dead address is marked
-- (`disabled_at`), never deleted; the rows go with the account, as cloud saves do.

create table public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- A push service's address (the function allows only known push services: no address a player chose is fetched).
  endpoint text not null unique check (char_length(endpoint) <= 1024 and endpoint like 'https://%'),
  -- The browser's keys, base64url: a P-256 point (65 bytes) and the auth secret (16 bytes).
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{86,88}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{21,24}$'),
  -- The player's language: the service worker words the notice in it (it cannot read the settings).
  lang text not null check (lang in ('fr', 'en', 'es', 'de', 'it', 'pt')),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  disabled_at timestamptz
);

create index push_subscriptions_user on public.push_subscriptions (user_id) where disabled_at is null;

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select on public.push_subscriptions to authenticated;
create policy "read your push subscriptions" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());

-- Account deletion (latest form in migration 20261203150000), now with the battle tables. The `delete-account`
-- function first resigns the player's running battles with the engine (an SQL step cannot play a
-- turn); here their seats and views keep a null user ("deleted player"), the battles they made keep
-- no creator, and the invitations of their battles not yet started expire (nobody would join a game
-- with an empty seat). The battles themselves stay: the other players keep their history.
create or replace function public.delete_account(p_user uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then raise exception 'signedOut' using errcode = '28000'; end if;
  delete from public.ratings where user_id = p_user;
  delete from public.reports where user_id = p_user;
  delete from public.saves where user_id = p_user;
  delete from public.runs where user_id = p_user;
  delete from public.mission_runs where user_id = p_user;
  delete from public.problem_reports where user_id = p_user;
  delete from public.map_publications where user_id = p_user;
  delete from public.push_subscriptions where user_id = p_user;
  update public.matches set invite_expires_at = least(invite_expires_at, now())
    where status = 'open' and id in (select match_id from public.match_seats where user_id = p_user);
  update public.matches set creator = null where creator = p_user;
  update public.match_seats set user_id = null where user_id = p_user;
  update public.match_views set user_id = null where user_id = p_user;
  update public.maps set owner = null where owner = p_user;
  delete from public.profiles where id = p_user;
  return found;
end $$;

revoke execute on function public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_account(uuid) to service_role;
