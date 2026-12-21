-- Five armies on a map (owner's request after player feedback, 21/12/2026): Black Hole may play as a fifth
-- army, e.g. four armies against it. `MAX_PLAYERS` (engine) and `MAX_ARMIES` (online) go from 4 to 5, so
-- the published maps and the online battles must hold five armies and seats 0 to 4. Only widened: every
-- row kept is still valid. The constraint names are the ones PostgreSQL gave the column checks.

alter table public.maps drop constraint maps_players_check;
alter table public.maps add constraint maps_players_check check (players between 2 and 5);

alter table public.matches drop constraint matches_armies_check;
alter table public.matches add constraint matches_armies_check check (cardinality(armies) between 2 and 5);
alter table public.matches drop constraint matches_current_seat_check;
alter table public.matches add constraint matches_current_seat_check check (current_seat between 0 and 4);

alter table public.match_seats drop constraint match_seats_seat_check;
alter table public.match_seats add constraint match_seats_seat_check check (seat between 0 and 4);
alter table public.match_views drop constraint match_views_seat_check;
alter table public.match_views add constraint match_views_seat_check check (seat between 0 and 4);
alter table public.match_notices drop constraint match_notices_seat_check;
alter table public.match_notices add constraint match_notices_seat_check check (seat between 0 and 4);
alter table public.match_turns drop constraint match_turns_seat_check;
alter table public.match_turns add constraint match_turns_seat_check check (seat between 0 and 4);
alter table public.match_departures drop constraint match_departures_seat_check;
alter table public.match_departures add constraint match_departures_seat_check check (seat between 0 and 4);
