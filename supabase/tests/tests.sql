-- Row level security and functions, played as the roles the API uses.
\set ann '\'00000000-0000-0000-0000-00000000000a\''
\set bob '\'00000000-0000-0000-0000-00000000000b\''

insert into auth.users (id, email) values (:ann, 'ann@example.com'), (:bob, 'b@example.com');
select set_config('test.ok', '0', false);

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

-- A new account is named after its id, never after its e-mail address (20261210090000).
select pg_temp.check((select name from profiles where id = :ann) = 'Player 000000', 'a new profile is named Player and the start of its id');
select pg_temp.check(not exists (select 1 from profiles where name ilike '%ann%' or name ilike '%example%'), 'and nothing of its e-mail address');

-- The edge function (service role) publishes a map.
set role service_role;
insert into maps (id, owner, name, description, tags, base, width, height, players, data)
  values ('10000000-0000-0000-0000-000000000001', :ann, 'Duel', 'Two tanks', '{quick}', 'aw2', 6, 5, 2, '{"formatVersion":1}');
reset role;

-- Ann, signed in.
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
update profiles set name = 'Ann' where id = :ann;
update profiles set name = 'Hacked' where id = :bob;
reset role;
select pg_temp.check((select name from profiles where id = :bob) = 'Player 000000', 'cannot rename someone else');
set role authenticated;
do $$ begin
  insert into maps (owner, name, base, width, height, players, data) values (auth.uid(), 'Mine', 'aw2', 5, 5, 2, '{}');
  raise exception 'FAILED: clients cannot insert maps';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into ratings (map_id, fun) values ('10000000-0000-0000-0000-000000000001', 5);
  raise exception 'FAILED: cannot rate your own map';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update maps set name = 'Renamed';
  raise exception 'FAILED: clients cannot update maps';
exception when insufficient_privilege then null; end $$;

-- Bob rates and plays.
select set_config('request.jwt.claim.sub', :bob, false);
insert into ratings (map_id, fun, looks) values ('10000000-0000-0000-0000-000000000001', 4, 2);
do $$ begin
  insert into ratings (map_id, fun) values ('10000000-0000-0000-0000-000000000001', 9);
  raise exception 'FAILED: marks are 1 to 5';
exception when check_violation or unique_violation then null; end $$;
select pg_temp.check((select ratings = 1 and avg_fun = 4 and avg_looks = 2 and avg_balance is null from maps), 'averages kept up to date');
select pg_temp.check((select abs(score - (3 * 1 + 3 * 5) / 6.0) < 0.001 from maps), 'Bayesian score');
-- A mark cannot be moved onto the rater's own map; moving it elsewhere refreshes both maps.
reset role;
set role service_role;
insert into maps (id, owner, name, base, width, height, players, data) values
  ('10000000-0000-0000-0000-000000000002', :bob, 'Bob map', 'aw2', 5, 5, 2, '{}'),
  ('10000000-0000-0000-0000-000000000003', :ann, 'Other', 'aw2', 5, 5, 2, '{}');
-- A map holds two to five armies (migration 20261221120000: Black Hole as a fifth army); rolled back,
-- as other checks below read the table whole.
begin;
insert into maps (owner, name, base, width, height, players, data) values (:ann, 'Five armies', 'awds', 5, 5, 5, '{}');
do $$ begin
  insert into maps (owner, name, base, width, height, players, data) values ('00000000-0000-0000-0000-00000000000a', 'Six armies', 'awds', 5, 5, 6, '{}');
  raise exception 'FAILED: a map of six armies';
exception when check_violation then null; end $$;
do $$ begin
  insert into maps (owner, name, base, width, height, players, data) values ('00000000-0000-0000-0000-00000000000a', 'One army', 'awds', 5, 5, 1, '{}');
  raise exception 'FAILED: a map of one army';
exception when check_violation then null; end $$;
rollback;
reset role;
set role authenticated;
do $$ begin
  update ratings set map_id = '10000000-0000-0000-0000-000000000002';
  raise exception 'FAILED: a mark cannot be moved onto your own map';
exception when insufficient_privilege then null; end $$;
update ratings set map_id = '10000000-0000-0000-0000-000000000003';
select pg_temp.check((select ratings = 0 and avg_fun is null and score = 3 from maps where id = '10000000-0000-0000-0000-000000000001'), 'moved mark leaves the first map');
select pg_temp.check((select ratings = 1 and avg_fun = 4 from maps where id = '10000000-0000-0000-0000-000000000003'), 'moved mark reaches the second map');
update ratings set map_id = '10000000-0000-0000-0000-000000000001';
select pg_temp.check((select ratings = 1 and avg_fun = 4 from maps where id = '10000000-0000-0000-0000-000000000001'), 'mark moved back');
-- Marks still change through the upsert the client sends.
insert into ratings as r (map_id, user_id, fun, looks) values ('10000000-0000-0000-0000-000000000001', :bob, 4, 2)
  on conflict (map_id, user_id) do update set map_id = excluded.map_id, user_id = excluded.user_id, fun = excluded.fun, looks = excluded.looks;
reset role;
delete from maps where id in ('10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.check((select ratings = 1 and avg_fun = 4 and avg_looks = 2 from maps), 'marks unchanged');
select pg_temp.check((select count(*) from search_maps('%')) = 0, 'a % in the text is not a wildcard');
select pg_temp.check((select count(*) from search_maps('D_el')) = 0, 'an _ in the text is not a wildcard');
select pg_temp.check((select count(*) from search_maps('UEL')) = 1, 'search inside a name, any case');
select pg_temp.check((select count(*) from search_maps(repeat('x', 100000))) = 0, 'a huge text is cut');
select pg_temp.check((select count(*) from search_maps('tanks')) = 1, 'search by description');
select pg_temp.check((select count(*) from search_maps('ann')) = 1, 'search by author');
select pg_temp.check((select count(*) from search_maps('nothing')) = 0, 'search misses');
select pg_temp.check((select count(*) from search_maps(null, 'aw1')) = 0, 'filter by base game');

select run_id as run from start_run('10000000-0000-0000-0000-000000000001', 'normal') \gset
select pg_temp.check((select count(*) from runs) = 1, 'start_run creates a run the player can read');
select pg_temp.check((select ai_revision from runs) = 0, 'a run started without an AI revision is checked against revision 0');
select run_id as run2 from start_run('10000000-0000-0000-0000-000000000001', 'hard', 1::smallint) \gset
select pg_temp.check((select ai_revision from runs where id = :'run2') = 1, 'start_run records the client''s AI revision');
do $$ begin
  update runs set status = 'verified', won = true, days = 1;
  raise exception 'FAILED: clients cannot finish runs';
exception when insufficient_privilege then null; end $$;
reset role;

-- The edge function finishes the game.
set role service_role;
update runs set status = 'verified', won = true, days = 3, units_lost = 0, time_ms = 60000, finished_at = now() where id = :'run';
reset role;
select pg_temp.check((select plays from maps) = 1, 'a verified game counts as a play');
select pg_temp.check((select count(*) from search_maps(null, null, null, null, null, 'plays')) = 1, 'sort by plays');

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select count(*) from leaderboard('10000000-0000-0000-0000-000000000001', 'normal')) = 1, 'leaderboard is public');
select pg_temp.check((select name from leaderboard('10000000-0000-0000-0000-000000000001', 'normal')) = 'Player 000000', 'leaderboard names the player');
select pg_temp.check((select count(*) from leaderboard('10000000-0000-0000-0000-000000000001', 'hard')) = 0, 'one leaderboard per level');
select pg_temp.check((select count(*) from runs) = 0, 'games are private');
do $$ begin
  perform start_run('10000000-0000-0000-0000-000000000001', 'normal');
  raise exception 'FAILED: signed out players cannot start a ranked game';
exception when insufficient_privilege then null; end $$;
reset role;

-- The variant with the original game's bugs fixed (20261219180000) ranks apart; the old calls are the original's.
select pg_temp.check((select not fixed_bugs from runs where id = :'run'), 'a run started without the variant is the original''s');
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
-- PostgREST calls by name, and a client that knows nothing of the variant sends no such argument.
select run_id as runfix from start_run(p_map => '10000000-0000-0000-0000-000000000001', p_level => 'normal', p_ai_revision => 1::smallint, p_fixed_bugs => true) \gset
select run_id as runold from start_run(p_map => '10000000-0000-0000-0000-000000000001', p_level => 'normal', p_ai_revision => 1::smallint) \gset
select pg_temp.check((select fixed_bugs from start_run('10000000-0000-0000-0000-000000000001', 'normal', 1::smallint, true))
  and not (select fixed_bugs from start_run('10000000-0000-0000-0000-000000000001', 'normal', 1::smallint)), 'start_run hands the variant back with the ticket');
reset role;
set role service_role;
select pg_temp.check((select fixed_bugs from runs where id = :'runfix') and not (select fixed_bugs from runs where id = :'runold'), 'start_run stores the variant, false by default');
update runs set status = 'verified', won = true, days = 2, units_lost = 0, time_ms = 70000, finished_at = now() where id = :'runfix';
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select string_agg(days::text, ',') from leaderboard('10000000-0000-0000-0000-000000000001', 'normal')) = '3', 'the original board ignores the variant''s games');
select pg_temp.check((select string_agg(days::text, ',') from leaderboard('10000000-0000-0000-0000-000000000001', 'normal', 50, true)) = '2', 'the variant has its own board');
select pg_temp.check((select string_agg(days::text, ',') from leaderboard('10000000-0000-0000-0000-000000000001', 'normal', 50, false)) = '3', 'false asks for the original board');
select pg_temp.check((select count(*) from leaderboard('10000000-0000-0000-0000-000000000001', 'hard', 50, true)) = 0, 'one variant board per level');
reset role;

-- A new version restarts the leaderboard.
update maps set version = 2;
select pg_temp.check((select count(*) from leaderboard('10000000-0000-0000-0000-000000000001', 'normal')) = 0, 'leaderboard per version');

-- Five reports hide a map.
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000010' || i)::uuid, 'r' || i || '@x.org' from generate_series(1, 5) i;
set role authenticated;
do $$ declare i int; begin
  for i in 1..5 loop
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000010' || i, false);
    insert into reports (map_id, reason) values ('10000000-0000-0000-0000-000000000001', 'spam');
  end loop;
end $$;
-- Reporting again is a no-op with the client's "ignore duplicates" insert.
insert into reports (map_id, reason) values ('10000000-0000-0000-0000-000000000001', 'again') on conflict (map_id, user_id) do nothing;
select pg_temp.check((select count(*) from reports) = 1 and (select reason from reports) = 'spam', 'each person reads only their own report');
reset role;
select pg_temp.check((select count(*) from reports) = 5, 'one report per person');
set role authenticated;
select pg_temp.check((select count(*) from search_maps()) = 0, 'reported map is hidden');
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from search_maps()) = 1, 'its creator still sees it');
delete from maps;
select pg_temp.check((select count(*) from maps) = 0, 'creators delete their maps');
reset role;

-- Cloud saves: each person reads and overwrites their own slots, newer revisions only.
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
insert into saves (user_id, slot, revision, format, data) values (:ann, 'game', 1, 1, '{"game":null}');
insert into saves as s (user_id, slot, revision, format, data) values (:ann, 'game', 3, 1, '{"game":{"seed":1}}')
  on conflict (user_id, slot) do update set user_id = excluded.user_id, slot = excluded.slot, revision = excluded.revision, format = excluded.format, data = excluded.data;
select pg_temp.check((select revision = 3 and data -> 'game' ->> 'seed' = '1' from saves), 'a newer revision overwrites the slot');
insert into saves as s (user_id, slot, revision, format, data) values (:ann, 'game', 2, 1, '{"game":null}')
  on conflict (user_id, slot) do update set user_id = excluded.user_id, slot = excluded.slot, revision = excluded.revision, format = excluded.format, data = excluded.data;
select pg_temp.check((select revision = 3 and data -> 'game' ->> 'seed' = '1' from saves), 'an older revision is skipped');
update saves set revision = 3, data = '{"game":null}';
select pg_temp.check((select data -> 'game' ->> 'seed' = '1' from saves), 'an equal revision is skipped');
do $$ begin
  update saves set slot = 'records', revision = 9;
  raise exception 'FAILED: a save cannot change slot';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into saves (user_id, slot, revision, format, data) values (auth.uid(), 'settings', 1, 1, '{}');
  raise exception 'FAILED: unknown slots are refused';
exception when check_violation then null; end $$;
do $$ begin
  insert into saves (user_id, slot, revision, format, data) values (auth.uid(), 'records', 1, 1, '[]');
  raise exception 'FAILED: the payload is an object';
exception when check_violation then null; end $$;
do $$ begin
  insert into saves (user_id, slot, revision, format, data) values (auth.uid(), 'records', 0, 1, '{}');
  raise exception 'FAILED: revisions start at 1';
exception when check_violation then null; end $$;
do $$ begin
  insert into saves (user_id, slot, revision, format, data)
    values (auth.uid(), 'records', 1, 1, jsonb_build_object('x', (select string_agg(md5(i::text), '') from generate_series(1, 140000) i)));
  raise exception 'FAILED: payloads are size-limited';
exception when check_violation then null; end $$;
do $$ begin
  insert into saves (user_id, slot, revision, format, data) values ('00000000-0000-0000-0000-00000000000b', 'records', 1, 1, '{}');
  raise exception 'FAILED: cannot write someone else''s save';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update saves set window_writes = 0;
  raise exception 'FAILED: the rate limit columns are not the client''s';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from saves;
  raise exception 'FAILED: saves are never deleted';
exception when insufficient_privilege then null; end $$;
-- Writes are limited to 600 an hour per slot.
do $$ declare i int; begin
  for i in 4..601 loop update saves set revision = i where slot = 'game'; end loop;
end $$;
do $$ begin
  update saves set revision = 602 where slot = 'game';
  raise exception 'FAILED: writes are rate-limited';
exception when sqlstate 'PT429' then null; end $$;
select pg_temp.check((select revision from saves where slot = 'game') = 601, 'the refused write left the slot as it was');
select set_config('request.jwt.claim.sub', :bob, false);
select pg_temp.check((select count(*) from saves) = 0, 'saves are private');
update saves set revision = 1000, data = '{}';
reset role;
select pg_temp.check((select revision from saves where user_id = :ann) = 601, 'nobody else overwrites a save');
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  perform 1 from saves;
  raise exception 'FAILED: signed out visitors cannot read saves';
exception when insufficient_privilege then null; end $$;
reset role;

-- Mission leaderboards: runs handed out by start_mission_run, finished by the edge function only.
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select run_id as m1 from start_mission_run('aw2:147:hard', 'normal', 1::smallint) \gset
select pg_temp.check((select count(*) = 1 and bool_and(status = 'started' and seed is not null) from mission_runs), 'start_mission_run hands out a seed the player can read');
do $$ begin
  perform start_mission_run('aw2:147:hard;drop', 'normal', 1::smallint);
  raise exception 'FAILED: mission ids are checked';
exception when check_violation then null; end $$;
do $$ begin
  perform start_mission_run('aw2:147', 'godlike', 1::smallint);
  raise exception 'FAILED: levels are checked';
exception when check_violation then null; end $$;
do $$ begin
  insert into mission_runs (user_id, mission_id, level, ai_revision, seed) values (auth.uid(), 'aw1:130', 'easy', 1, 1);
  raise exception 'FAILED: clients cannot insert mission runs';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update mission_runs set status = 'verified', won = true, score = 999;
  raise exception 'FAILED: clients cannot finish mission runs';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from mission_runs;
  raise exception 'FAILED: mission runs are never deleted by clients';
exception when insufficient_privilege then null; end $$;
select run_id as m2 from start_mission_run('aw2:147:hard', 'normal', 1::smallint) \gset
select run_id as m3 from start_mission_run('aw2:147:hard', 'hard', 1::smallint) \gset
select set_config('request.jwt.claim.sub', :bob, false);
select pg_temp.check((select count(*) from mission_runs) = 0, 'mission runs are private');
select run_id as m4 from start_mission_run('aw2:147:hard', 'normal', 1::smallint) \gset
select run_id as m5 from start_mission_run('aw2:147:hard', 'normal', 0::smallint) \gset
reset role;
-- Five more players on the same mission, each with a verified game.
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000020' || i)::uuid, 'm' || i || '@x.org' from generate_series(1, 3) i;
set role service_role;
-- Ann: two wins at Normal (the best counts), one at Hard; Bob: a win at Normal, one with an older AI.
update mission_runs set status = 'verified', map_hash = repeat('a', 64), won = true, score = 250, grade = 'A', days = 9, units_lost = 2, time_ms = 900, finished_at = now() where id = :'m1';
update mission_runs set status = 'verified', map_hash = repeat('a', 64), won = true, score = 280, grade = 'S', days = 8, units_lost = 1, time_ms = 900, finished_at = now() where id = :'m2';
update mission_runs set status = 'verified', map_hash = repeat('a', 64), won = true, score = 200, grade = 'B', days = 12, units_lost = 4, time_ms = 900, finished_at = now() where id = :'m3';
update mission_runs set status = 'verified', map_hash = repeat('a', 64), won = true, score = 280, grade = 'S', days = 8, units_lost = 1, time_ms = 500, finished_at = now() where id = :'m4';
update mission_runs set status = 'verified', map_hash = repeat('a', 64), won = true, score = 300, grade = 'S', days = 5, units_lost = 0, time_ms = 100, finished_at = now() where id = :'m5';
-- Another dump of the ROM, played by one player only: kept, not listed.
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, score, grade, days, units_lost, time_ms, finished_at)
  values ('00000000-0000-0000-0000-000000000201', 'aw2:147:hard', 'normal', 1, 1, 'verified', repeat('b', 64), true, 999, 'S', 1, 0, 1, now());
do $$ begin
  insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status) values ('00000000-0000-0000-0000-000000000202', 'aw1:1', 'normal', 1, 1, 'pending');
  raise exception 'FAILED: a pending run has its mission hash';
exception when check_violation then null; end $$;
do $$ begin
  insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash) values ('00000000-0000-0000-0000-000000000202', 'aw1:1', 'normal', 1, 1, 'verified', repeat('c', 64));
  raise exception 'FAILED: a verified run has its score';
exception when check_violation then null; end $$;
reset role;

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select count(*) from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint)) = 2, 'one entry per player, current AI, majority content only');
select pg_temp.check((select string_agg(name || ':' || score || ':' || time_ms, ',' order by place) from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint)) = 'Player 000000:280:500,Ann:280:900', 'ordered by score, days, losses, then time');
select pg_temp.check((select count(*) from mission_leaderboard('aw2:147:hard', 'hard', 1::smallint)) = 1, 'one leaderboard per level');
select pg_temp.check((select count(*) from mission_leaderboard('aw2:147:hard', 'normal', 0::smallint)) = 1, 'one leaderboard per AI revision');
select pg_temp.check((select count(*) from mission_leaderboard('aw2:148', 'normal', 1::smallint)) = 0, 'one leaderboard per mission');
-- A content named by the caller (the mission as its own ROM gives it) has its own leaderboard.
select pg_temp.check((select string_agg(score::text, ',') from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint, 20, repeat('b', 64))) = '999', 'the other content''s leaderboard for who names it');
select pg_temp.check((select string_agg(name, ',' order by place) from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint, 20, repeat('a', 64))) = 'Player 000000,Ann', 'the majority content named: the same leaderboard');
select pg_temp.check((select count(*) from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint, 20, repeat('e', 64))) = 0, 'a content nobody played: an empty leaderboard');
do $$ begin
  perform 1 from mission_runs;
  raise exception 'FAILED: signed out visitors cannot read mission runs';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform start_mission_run('aw2:147', 'normal', 1::smallint);
  raise exception 'FAILED: signed out players cannot start a mission run';
exception when insufficient_privilege then null; end $$;
reset role;
-- The other dump becomes the majority once more players have it.
set role service_role;
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, score, grade, days, units_lost, time_ms, finished_at)
  select ('00000000-0000-0000-0000-00000000020' || i)::uuid, 'aw2:147:hard', 'easy', 1, 1, 'verified', repeat('b', 64), false, 0, 'C', 20, 9, 1, now() from generate_series(2, 3) i;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select string_agg(score::text, ',') from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint)) = '999', 'the leaderboard follows the content most players have');
reset role;
-- The top is cut at p_limit, the caller's own place is added.
set role service_role;
update mission_runs set map_hash = repeat('a', 64) where map_hash = repeat('b', 64) and won;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select string_agg(place || ':' || name, ',' order by place) from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint, 1)) = '1:Player 000000,3:Ann', 'the top and the caller''s own place');
-- Rate limit: 60 mission runs an hour (Ann started 3 above).
do $$ declare i int; begin
  for i in 1..57 loop perform start_mission_run('aw1:1', 'easy', 1::smallint); end loop;
end $$;
do $$ begin
  perform start_mission_run('aw1:1', 'easy', 1::smallint);
  raise exception 'FAILED: mission runs are rate-limited';
exception when sqlstate 'PT429' then null; end $$;
reset role;

-- Mission leaderboards of the variant with the original game's bugs fixed (20261219180000).
set role authenticated;
select set_config('request.jwt.claim.sub', :bob, false);
select run_id as mfix from start_mission_run('aw2:147:hard', 'normal', 1::smallint, true) \gset
select pg_temp.check((select fixed_bugs from start_mission_run('aw2:147:hard', 'normal', 1::smallint, true)), 'start_mission_run hands the variant back with the ticket');
select pg_temp.check(not (select fixed_bugs from start_mission_run('aw2:147:hard', 'normal', 1::smallint)), 'the original is the default');
reset role;
set role service_role;
select pg_temp.check((select fixed_bugs from mission_runs where id = :'mfix') and not (select fixed_bugs from mission_runs where id = :'m1'), 'the variant is stored with the run, false by default');
update mission_runs set status = 'verified', map_hash = repeat('a', 64), won = true, score = 290, grade = 'S', days = 7, units_lost = 0, time_ms = 400, finished_at = now() where id = :'mfix';
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select count(*) from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint)) = 3, 'the original board ignores the variant''s games');
select pg_temp.check((select string_agg(score::text, ',') from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint, 20, null, true)) = '290', 'the variant has its own board');
select pg_temp.check((select string_agg(score::text, ',') from mission_leaderboard('aw2:147:hard', 'normal', 1::smallint, 20, repeat('a', 64), true)) = '290', 'the variant board of a named content');
select pg_temp.check((select count(*) from mission_leaderboard('aw2:147:hard', 'hard', 1::smallint, 20, null, true)) = 0, 'one variant board per level');
reset role;

-- Profiles: nobody lists them all (their default name is the start of the e-mail address); a
-- profile is read by its owner, or as the author of a map everyone sees.
\set lee '\'00000000-0000-0000-0000-000000000501\''
\set max '\'00000000-0000-0000-0000-000000000502\''
\set ned '\'00000000-0000-0000-0000-000000000503\''
insert into auth.users (id, email) values (:lee, 'lee.private@example.com'), (:max, 'max@example.com'), (:ned, 'ned@example.com');
-- Accounts older than 20261210090000 are still named after their e-mail address.
update profiles set name = 'lee.private' where id = :lee;
update profiles set name = 'max' where id = :max;
update profiles set name = 'ned' where id = :ned;
set role service_role;
insert into maps (id, owner, name, base, width, height, players, data, hidden) values
  ('50000000-0000-0000-0000-000000000001', :max, 'Max map', 'aw2', 5, 5, 2, '{}', false),
  ('50000000-0000-0000-0000-000000000002', :ned, 'Ned hidden map', 'aw2', 5, 5, 2, '{}', true);
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check(not exists (select 1 from profiles where id = :lee), 'a visitor cannot read a player''s profile');
select pg_temp.check(not exists (select 1 from profiles where name like 'lee%'), 'a visitor cannot list the names made from e-mail addresses');
select pg_temp.check((select name from profiles where id = :max) = 'max', 'the author of a visible map is read');
select pg_temp.check(not exists (select 1 from profiles where id = :ned), 'the author of a hidden map only is not');
-- The map page's query: the author embedded through maps_owner_fkey.
select pg_temp.check((select p.name from maps m left join profiles p on p.id = m.owner where m.id = '50000000-0000-0000-0000-000000000001') = 'max', 'a map page names its author');
select pg_temp.check((select count(*) from search_maps('max')) = 1, 'search by author still works');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :lee, false);
select pg_temp.check((select name from profiles where id = :lee) = 'lee.private', 'a player reads their own profile');
select pg_temp.check(not exists (select 1 from profiles where id = :ned), 'nor can another player');
select set_config('request.jwt.claim.sub', :ned, false);
select pg_temp.check((select name from profiles where id = :ned) = 'ned', 'the author of a hidden map reads their own profile');
select pg_temp.check((select p.name from maps m left join profiles p on p.id = m.owner where m.id = '50000000-0000-0000-0000-000000000002') = 'ned', 'and sees their hidden map with their name');
reset role;

-- The public key's rights on the tables (20261229130000): nothing row-level security does not cover, and no
-- write but the ones the screens make.
select pg_temp.check(not exists (
  select 1 from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')
), 'no table may be emptied with the public key');
select pg_temp.check(not exists (
  select 1 from information_schema.role_table_grants
  where table_schema = 'public' and grantee = 'anon' and privilege_type <> 'SELECT'
), 'signed out, the tables are read only');
select pg_temp.check((
  select array_agg(table_name || ' ' || privilege_type order by table_name, privilege_type) from information_schema.role_table_grants
  where table_schema = 'public' and grantee = 'authenticated' and privilege_type <> 'SELECT'
) = array['maps DELETE', 'ratings DELETE', 'ratings INSERT', 'ratings UPDATE'], 'signed in, the whole-table writes are those');
