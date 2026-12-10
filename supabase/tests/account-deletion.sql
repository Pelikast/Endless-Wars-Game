-- Account deletion (migration 20261203120000): only the caller's rows go, their maps stay with no
-- author, other players' leaderboards, marks and reports are untouched, a second call is harmless.
-- Runs after tests.sql on the same database: its own players and maps, counts filtered by them.
\set carl '\'00000000-0000-0000-0000-0000000000c1\''
\set dana '\'00000000-0000-0000-0000-0000000000d1\''
\set erin '\'00000000-0000-0000-0000-0000000000e1\''
\set carlmap '\'20000000-0000-0000-0000-0000000000c1\''
\set hiddenmap '\'20000000-0000-0000-0000-0000000000c2\''
\set danamap '\'20000000-0000-0000-0000-0000000000d1\''
\set erinmap '\'20000000-0000-0000-0000-0000000000e1\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

insert into auth.users (id, email) values (:carl, 'carl@example.com'), (:dana, 'dana@example.com'), (:erin, 'erin@example.com');
-- The players of these tests have chosen a name (a new profile is "Player" and the start of its id).
update profiles set name = 'carl' where id = :carl;
update profiles set name = 'dana' where id = :dana;
update profiles set name = 'erin' where id = :erin;
insert into maps (id, owner, name, description, base, width, height, players, data) values
  (:carlmap, :carl, 'Carl Island', 'by carl', 'aw2', 6, 5, 2, '{}'),
  (:hiddenmap, :carl, 'Carl Spam', '', 'aw2', 6, 5, 2, '{}'),
  (:danamap, :dana, 'Dana Delta', '', 'aw2', 6, 5, 2, '{}'),
  (:erinmap, :erin, 'Erin Fields', '', 'aw2', 6, 5, 2, '{}');
update maps set hidden = true where id = :hiddenmap;

-- Each of Carl and Dana rates and reports the other's map, wins on both maps, plays a mission and saves.
set role authenticated;
select set_config('request.jwt.claim.sub', :carl, false);
insert into ratings (map_id, fun, looks) values (:danamap, 5, 5);
insert into reports (map_id, reason) values (:danamap, 'carl');
insert into saves (user_id, slot, revision, format, data) values (:carl, 'game', 1, 1, '{"game":null}');
select run_id as carl_on_dana from start_run(:danamap, 'normal') \gset
select run_id as carl_on_carl from start_run(:carlmap, 'normal') \gset
select run_id as carl_mission from start_mission_run('aw1:7', 'normal', 1::smallint) \gset
select set_config('request.jwt.claim.sub', :dana, false);
insert into ratings (map_id, fun, balance) values (:carlmap, 2, 4);
insert into reports (map_id, reason) values (:carlmap, 'dana');
insert into saves (user_id, slot, revision, format, data) values (:dana, 'records', 1, 1, '{}');
select run_id as dana_on_carl from start_run(:carlmap, 'normal') \gset
select run_id as dana_on_dana from start_run(:danamap, 'normal') \gset
select run_id as dana_mission from start_mission_run('aw1:7', 'normal', 1::smallint) \gset
reset role;
set role service_role;
update runs set status = 'verified', won = true, days = 4, units_lost = 1, time_ms = 1000, finished_at = now()
  where id in (:'carl_on_dana', :'carl_on_carl', :'dana_on_carl', :'dana_on_dana');
update mission_runs set status = 'verified', map_hash = repeat('d', 64), won = true, score = 200, grade = 'B', days = 7, units_lost = 1, time_ms = 1, finished_at = now()
  where id in (:'carl_mission', :'dana_mission');
reset role;
select pg_temp.check((select count(*) from leaderboard(:danamap, 'normal')) = 2, 'set-up: two players on Dana''s leaderboard');
select pg_temp.check((select count(*) from mission_leaderboard('aw1:7', 'normal', 1::smallint)) = 2, 'set-up: two players on the mission''s leaderboard');
select pg_temp.check((select ratings = 1 and avg_fun = 5 from maps where id = :danamap), 'set-up: Carl''s mark counts on Dana''s map');

-- Nobody but the edge function (service role) may erase an account.
set role authenticated;
select set_config('request.jwt.claim.sub', :carl, false);
do $$ begin
  perform delete_account(auth.uid());
  raise exception 'FAILED: a client cannot call delete_account';
exception when insufficient_privilege then null; end $$;
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  perform delete_account('00000000-0000-0000-0000-0000000000d1');
  raise exception 'FAILED: a visitor cannot call delete_account';
exception when insufficient_privilege then null; end $$;
reset role;

-- The edge function erases Carl.
set role service_role;
select pg_temp.check(delete_account(:carl), 'delete_account erases a profile');
do $$ begin
  perform delete_account(null);
  raise exception 'FAILED: no player, nothing erased';
exception when invalid_authorization_specification then null; end $$;
reset role;

-- Carl's own rows are gone.
select pg_temp.check(not exists (select 1 from profiles where id = :carl), 'profile erased');
select pg_temp.check(not exists (select 1 from ratings where user_id = :carl), 'marks erased');
select pg_temp.check(not exists (select 1 from reports where user_id = :carl), 'reports erased');
select pg_temp.check(not exists (select 1 from saves where user_id = :carl), 'cloud saves erased');
select pg_temp.check(not exists (select 1 from runs where user_id = :carl), 'ranked games erased');
select pg_temp.check(not exists (select 1 from mission_runs where user_id = :carl), 'mission games erased');
select pg_temp.check(not exists (select 1 from maps where owner = :carl), 'no map names Carl any more');

-- Dana's are untouched.
select pg_temp.check(exists (select 1 from profiles where id = :dana and name = 'dana'), 'other profile kept');
select pg_temp.check((select count(*) from ratings where user_id = :dana) = 1, 'other marks kept');
select pg_temp.check((select count(*) from reports where user_id = :dana) = 1, 'other reports kept');
select pg_temp.check((select count(*) from saves where user_id = :dana) = 1, 'other saves kept');
select pg_temp.check((select count(*) from runs where user_id = :dana) = 2, 'other ranked games kept, on Carl''s map too');
select pg_temp.check((select count(*) from mission_runs where user_id = :dana) = 1, 'other mission games kept');
select pg_temp.check((select ratings = 0 and avg_fun is null and score = 3 from maps where id = :danamap), 'the averages forget Carl''s mark');
select pg_temp.check((select ratings = 1 and avg_fun = 2 from maps where id = :carlmap), 'Dana''s mark stays on Carl''s map');

-- Carl's maps stay, with no author, for everyone; the leaderboards on them too.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select owner is null and version = 1 and data = '{}' from maps where id = :carlmap), 'the map stays as published, with no owner');
select pg_temp.check((select count(*) from search_maps('Carl Island')) = 1, 'search_maps lists it');
select pg_temp.check((select owner is null from search_maps('Carl Island')), 'search_maps gives it no owner');
select pg_temp.check((select count(*) from search_maps('carl')) = 1, 'still found by its description, not by an author');
-- The map page: the client's PostgREST query embeds the author through maps_owner_fkey (a left join).
select pg_temp.check((select count(*) = 1 and bool_and(p.id is null) from maps m left join profiles p on p.id = m.owner where m.id = :carlmap), 'the map page reads it with no author');
select pg_temp.check((select string_agg(name, ',') from leaderboard(:carlmap, 'normal')) = 'dana', 'other players'' leaderboard on Carl''s map kept');
select pg_temp.check((select string_agg(name, ',') from leaderboard(:danamap, 'normal')) = 'dana', 'Carl left Dana''s leaderboard');
select pg_temp.check((select string_agg(name, ',') from mission_leaderboard('aw1:7', 'normal', 1::smallint)) = 'dana', 'Carl left the mission''s leaderboard');
select pg_temp.check(not exists (select 1 from maps where id = :hiddenmap), 'a hidden map with no author is shown to nobody');
reset role;
select pg_temp.check((select hidden from maps where id = :hiddenmap), 'the hidden map is kept for a moderator');

-- Nobody but a moderator removes an authorless map.
set role authenticated;
select set_config('request.jwt.claim.sub', :dana, false);
delete from maps where id = :carlmap;
reset role;
select pg_temp.check(exists (select 1 from maps where id = :carlmap), 'players cannot delete a map with no author');

-- A second call is harmless.
set role service_role;
select pg_temp.check(not delete_account(:carl), 'a second call erases nothing');
reset role;
select pg_temp.check((select count(*) from runs where user_id = :dana) = 2 and exists (select 1 from maps where id = :carlmap), 'and changes nothing');

-- Then the auth server deletes the user (admin API): nothing left to cascade.
delete from auth.users where id = :carl;
select pg_temp.check(exists (select 1 from maps where id = :carlmap), 'the map outlives the auth user');

-- An account deleted from the dashboard (auth.users first) leaves its maps the same way.
delete from auth.users where id = :erin;
select pg_temp.check(not exists (select 1 from profiles where id = :erin), 'the profile cascades from auth.users');
select pg_temp.check((select owner is null from maps where id = :erinmap), 'its map stays, with no owner');
