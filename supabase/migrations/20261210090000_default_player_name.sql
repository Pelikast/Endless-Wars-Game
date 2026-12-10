-- A new account is no longer named after its e-mail address (owner's decision of 10/12/2026, after
-- the security review of 09/12/2026).
--
-- `handle_new_user` named a profile after the part of the address before the "@": the name shown on
-- the leaderboards and on published maps gave most of the address of every player who never renamed
-- themself. A new profile is now "Player" and the first six characters of its id ("Player 3F9A2C"),
-- which the player changes on the account screen as before. Existing profiles keep their name.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name) values (new.id, 'Player ' || upper(left(replace(new.id::text, '-', ''), 6)));
  return new;
end $$;
