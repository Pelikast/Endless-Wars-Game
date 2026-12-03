-- Account deletion, at the player's own request (owner's decision of 03/12/2026, docs/RELEASE.md § 3).
--
-- The one exception to "never delete player data": the account, its e-mail address, profile, cloud
-- saves, ranked games and mission games, marks and reports are erased. The maps the player published
-- stay playable with no author (the client names it "deleted player"), so the leaderboards other
-- players earned on them survive, and so do those players' marks and reports on them.
--
-- How it runs: the `delete-account` edge function checks the caller's token, calls
-- `delete_account(caller)` below (the service role only may), then deletes the `auth.users` row with
-- the auth server's admin API. Deleting that row first would erase the same rows (every table below
-- cascades from `profiles`, which cascades from `auth.users`), so an account removed from the
-- dashboard leaves its maps too.

-- 1. A map outlives its author: `owner` becomes null when the profile goes (it cascaded, which
--    deleted the map with its leaderboards). The constraint keeps its name: the client's PostgREST
--    queries embed the author through it (`profiles!maps_owner_fkey`).
alter table public.maps alter column owner drop not null;
alter table public.maps drop constraint maps_owner_fkey;
alter table public.maps add constraint maps_owner_fkey foreign key (owner) references public.profiles (id) on delete set null;

-- Row level security needs no change: "visible maps are public" (`not hidden or owner = auth.uid()`)
-- shows an authorless map to everyone while it is not hidden, and to nobody once 5 reports hid it;
-- "delete your maps" (`owner = auth.uid()`) never matches a null owner, so only the service role
-- (a moderator) can remove one; `publish-map` refuses a new version of it (`notOwner`).

-- 2. Erases everything of one player in one transaction; true when there was a profile to erase, false
--    on a second call (nothing left to do). Each table is named rather than left to the cascades, so
--    the erasure does not hang on how a foreign key was declared; the trigger on `ratings` refreshes
--    the averages of the maps the marks were on.
create function public.delete_account(p_user uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then raise exception 'signedOut' using errcode = '28000'; end if;
  delete from public.ratings where user_id = p_user;
  delete from public.reports where user_id = p_user;
  delete from public.saves where user_id = p_user;
  delete from public.runs where user_id = p_user;
  delete from public.mission_runs where user_id = p_user;
  update public.maps set owner = null where owner = p_user;
  delete from public.profiles where id = p_user;
  return found;
end $$;

-- Only the edge function calls it: a client calling it directly would keep its sign-in (the e-mail
-- address in `auth.users`) with no profile left.
revoke execute on function public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_account(uuid) to service_role;
