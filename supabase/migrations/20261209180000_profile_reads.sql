-- Profiles are no longer listed whole to anyone (security review of 09/12/2026).
--
-- "profiles are public" let any visitor read every profile through the API
-- (`GET /rest/v1/profiles?select=*` with the public key): the id, sign-up date and name of every
-- account. A new account is named after its e-mail address (`handle_new_user`: the part before the
-- "@"), so the list gave the e-mail address of every player who never renamed themself, nearly
-- whole.
--
-- A profile is now read directly only by its owner, or when it is the author of a map everyone can
-- see: what the client reads (its own profile after signing in; a map's author, embedded through
-- `maps_owner_fkey`; `search_maps` looks for an author among them). The leaderboards still name their
-- players (`leaderboard` and `mission_leaderboard` are security definer functions), and the edge
-- functions and the moderation tool do not go through row level security. No row is changed.

drop policy "profiles are public" on public.profiles;
create policy "yourself and map authors" on public.profiles for select using (
  id = auth.uid() or exists (select 1 from public.maps m where m.owner = profiles.id and not m.hidden)
);
