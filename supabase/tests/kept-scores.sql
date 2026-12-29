-- No score is lost (migration 20261224120000): games registered by the device, games kept as not
-- verified, old records, and the leaderboards that show them. Runs after tests.sql on the same
-- database: its own players, maps and missions (aw1:9xx), counts filtered by them.
\set fay '\'00000000-0000-0000-0000-000000000a01\''
\set gus '\'00000000-0000-0000-0000-000000000a02\''
\set hal '\'00000000-0000-0000-0000-000000000a03\''
\set ivy '\'00000000-0000-0000-0000-000000000a04\''
\set map '\'30000000-0000-0000-0000-000000000a01\''
\set hidden '\'30000000-0000-0000-0000-000000000a02\''
\set key1 '\'40000000-0000-0000-0000-000000000001\''
\set key2 '\'40000000-0000-0000-0000-000000000002\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
-- Runs a statement that must be refused with this error code (and message, when one is given).
create function pg_temp.refused(statement text, code text, what text, message text default null) returns void language plpgsql as $$
declare
  got_code text;
  got_message text;
begin
  begin
    execute statement;
  exception when others then
    got_code := sqlstate;
    got_message := sqlerrm;
  end;
  if got_code is distinct from code or (message is not null and got_message is distinct from message) then
    raise exception 'FAILED: % (got % %)', what, coalesce(got_code, 'no error'), coalesce(got_message, '');
  end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;
grant execute on function pg_temp.refused(text, text, text, text) to anon, authenticated, service_role;

insert into auth.users (id, email) values (:fay, 'fay@example.com'), (:gus, 'gus@example.com'), (:hal, 'hal@example.com'), (:ivy, 'ivy@example.com');
update profiles set name = 'fay' where id = :fay;
update profiles set name = 'gus' where id = :gus;
update profiles set name = 'hal' where id = :hal;
update profiles set name = 'ivy' where id = :ivy;
insert into maps (id, owner, name, base, width, height, players, data, version, hidden) values
  (:map, :hal, 'Kept', 'aw2', 6, 5, 2, '{}', 3, false),
  (:hidden, :hal, 'Kept hidden', 'aw2', 6, 5, 2, '{}', 1, true);

-- Signed out: none of the new calls, and the date helper is nobody's.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000a01', 3, 'normal', 1::smallint, 5)$$, '42501', 'a visitor cannot register a device game');
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw1:900', 'normal', 1::smallint, 5)$$, '42501', 'nor a mission game');
select pg_temp.refused($$select submit_old_records('[]')$$, '42501', 'nor old records');
reset role;
set role authenticated;
select pg_temp.refused($$select device_date(now())$$, '42501', 'the date helper is not an API function');
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000a01', 3, 'normal', 1::smallint, 5)$$, '28000', 'no identity, no device game');
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw1:900', 'normal', 1::smallint, 5)$$, '28000', 'no identity, no device mission game');
select pg_temp.refused($$select submit_old_records('[]')$$, '28000', 'no identity, no old records');

-- Device games: the device's seed and date are kept; the same key gives the same run.
select set_config('request.jwt.claim.sub', :fay, false);
select run_id as d1, version as d1version, seed as d1seed from start_device_run(:key1, :map, 3, 'normal', 1::smallint, -123, false, '2026-12-01T10:00:00Z') \gset
select pg_temp.check(:d1version = 3 and :d1seed = -123, 'the ticket carries the device''s seed and the map''s version');
select pg_temp.check((select run_id = :'d1' and seed = -123 and level = 'normal' and ai_revision = 1 and not fixed_bugs
  from start_device_run(:key1, :hidden, 9, 'hard', 0::smallint, 7, true, null)), 'a key used again returns the first run, unchanged');
select pg_temp.check((select count(*) = 1 and bool_and(status = 'started' and origin = 'device' and played_at = '2026-12-01T10:00:00Z') from runs where user_id = :fay), 'one run, registered as the device''s');
select run_id as d2 from start_device_run(:key2, :map, 3, 'hard', 1::smallint, 8, true, now() + interval '3 days') \gset
select pg_temp.check((select played_at <= now() and fixed_bugs from runs where id = :'d2'), 'a date in the future is brought back to now');
select run_id as d3 from start_device_run(gen_random_uuid(), :map, 3, 'easy', 1::smallint, 1, false, 'infinity') \gset
select pg_temp.check((select played_at <= now() from runs where id = :'d3'), 'nor an endless date');
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000a01', 2, 'normal', 1::smallint, 5)$$, 'PT400', 'a map at another version is refused', 'version');
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000a02', 1, 'normal', 1::smallint, 5)$$, 'PT404', 'a hidden map is refused', 'notFound');
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-00000000dead', 1, 'normal', 1::smallint, 5)$$, 'PT404', 'an unknown map is refused', 'notFound');
select pg_temp.refused($$select start_device_run(null, '30000000-0000-0000-0000-000000000a01', 3, 'normal', 1::smallint, 5)$$, 'PT400', 'a device game has a key', 'key');

select run_id as dm1 from start_device_mission_run(:key1, 'aw1:900', 'normal', 1::smallint, 42, false, '2026-12-02T10:00:00Z') \gset
select pg_temp.check((select run_id = :'dm1' and mission_id = 'aw1:900' and seed = 42
  from start_device_mission_run(:key1, 'aw1:901', 'easy', 1::smallint, 43)), 'a mission key used again returns the first run, unchanged');
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw9:1', 'normal', 1::smallint, 5)$$, '23514', 'mission ids are checked');
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw1:900', null, 1::smallint, 5)$$, '23514', 'a game has a level');

-- Another player: nothing of Fay's to read, and the same key is theirs.
select set_config('request.jwt.claim.sub', :gus, false);
select pg_temp.check((select count(*) from runs) = 0 and (select count(*) from mission_runs) = 0, 'device games are private');
select pg_temp.check((select run_id <> :'d1' from start_device_run(:key1, :map, 3, 'normal', 1::smallint, 9)), 'keys are per player');

-- No client writes a run, whatever the new columns say.
select pg_temp.refused($$insert into runs (map_id, map_version, user_id, level, seed, status, won, days, units_lost) values ('30000000-0000-0000-0000-000000000a01', 3, auth.uid(), 'normal', 1, 'unverified', true, 1, 0)$$, '42501', 'no direct insert of a game');
select pg_temp.refused($$insert into mission_runs (user_id, mission_id, origin, status, won, ai_revision, seed, score, grade, days, units_lost, time_ms) values (auth.uid(), 'aw1:900', 'record', 'unverified', true, 0, 0, 999, 'S', 1, 0, 1)$$, '42501', 'no direct insert of a record');
select pg_temp.refused($$update runs set status = 'verified', won = true, days = 1$$, '42501', 'no direct update of a game');
select pg_temp.refused($$delete from runs$$, '42501', 'nor delete');
select pg_temp.check((select count(*) = 1 and bool_and(status = 'started') from runs), 'a client neither changes nor deletes its games');
select pg_temp.refused($$update mission_runs set status = 'unverified'$$, '42501', 'no direct update of a mission game');
select pg_temp.refused($$delete from mission_runs$$, '42501', 'nor delete');
reset role;

-- Daily limit: 100 device games, each table apart; the server's hourly limit does not count them.
set role authenticated;
select set_config('request.jwt.claim.sub', :ivy, false);
select run_id as ivy1 from start_device_run(:key1, :map, 3, 'normal', 1::smallint, 1) \gset
do $$ begin
  for i in 2..100 loop perform start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000a01', 3, 'normal', 1::smallint, i); end loop;
end $$;
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000a01', 3, 'normal', 1::smallint, 101)$$, 'PT429', '100 device games a day', 'tooMany');
select pg_temp.check((select run_id = :'ivy1' from start_device_run(:key1, :map, 3, 'normal', 1::smallint, 1)), 'a retry still answers at the limit');
select pg_temp.check((select count(*) = 1 from start_run(:map, 'normal')), 'device games do not use up the server''s hourly limit');
do $$ begin
  for i in 1..100 loop perform start_device_mission_run(gen_random_uuid(), 'aw1:950', 'normal', 1::smallint, i); end loop;
end $$;
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw1:950', 'normal', 1::smallint, 101)$$, 'PT429', '100 device mission games a day, counted apart', 'tooMany');
select pg_temp.check((select count(*) = 1 from start_mission_run('aw1:950', 'normal', 1::smallint)), 'nor the server''s mission limit');
do $$ begin
  for i in 2..60 loop perform start_mission_run('aw1:950', 'normal', 1::smallint); end loop;
end $$;
select pg_temp.refused($$select start_mission_run('aw1:950', 'normal', 1::smallint)$$, 'PT429', 'the server''s mission limit is unchanged', 'tooMany');
select set_config('request.jwt.claim.sub', :hal, false);
do $$ begin
  for i in 1..60 loop perform start_run('30000000-0000-0000-0000-000000000a01', 'normal'); end loop;
end $$;
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000a01', 'normal')$$, '54000', 'the server''s ranked limit is unchanged', 'tooMany');
select pg_temp.check((select count(*) = 1 from start_device_run(gen_random_uuid(), :map, 3, 'normal', 1::smallint, 1)), 'server games do not count against device games');
reset role;
-- These games were only there for the limits.
delete from runs where user_id in (:ivy, :hal);
delete from mission_runs where user_id = :ivy;

-- Old records: one line per mission, replaced only by a better one; a bad entry never loses the others.
set role authenticated;
select set_config('request.jwt.claim.sub', :fay, false);
select pg_temp.check(submit_old_records('[
  {"mission_id":"aw1:900","score":200,"grade":"B","days":10,"units_lost":3,"time_ms":5000,"at":"2026-11-05T08:00:00Z"},
  {"mission_id":"aw1:901","score":150,"grade":"C","days":12,"units_lost":5,"time_ms":9000,"at":"2099-01-01T00:00:00Z"},
  {"mission_id":"aw9:1","score":1,"grade":"E","days":1,"units_lost":0,"time_ms":1,"at":"2026-11-05T08:00:00Z"},
  {"mission_id":"aw1:902","score":1000,"grade":"S","days":1,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:902","score":1.5,"grade":"S","days":1,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:902","score":100,"grade":"Z","days":1,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:902","score":100,"grade":"S","days":0,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:902","score":100,"grade":"S","days":1,"units_lost":-1,"time_ms":1},
  {"mission_id":"aw1:902","score":100,"grade":"S","days":1,"units_lost":0,"time_ms":99999999999},
  {"mission_id":"aw1:902","grade":"S","days":1,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:902","days":1,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:902","score":100,"grade":"S","days":1,"units_lost":0},
  {"mission_id":"aw1:902","score":100,"grade":"S","days":1,"units_lost":0,"time_ms":1,"at":"yesterdayish"},
  {"score":100,"grade":"S","days":1,"units_lost":0,"time_ms":1},
  "aw1:902", 7, null, []
]') = 2, 'the two valid records are kept, every other entry skipped');
select pg_temp.check((select string_agg(mission_id, ',' order by mission_id) from mission_runs where user_id = :fay and origin = 'record') = 'aw1:900,aw1:901', 'nothing else was written');
select pg_temp.check((select status = 'unverified' and won and level is null and map_hash is null and not fixed_bugs and score = 200 and played_at = '2026-11-05T08:00:00Z'
  from mission_runs where user_id = :fay and origin = 'record' and mission_id = 'aw1:900'), 'a record is an unverified win without a level');
select pg_temp.check((select played_at <= now() from mission_runs where user_id = :fay and mission_id = 'aw1:901'), 'a record''s date is never in the future');
select pg_temp.check(submit_old_records('[{"mission_id":"aw1:900","score":200,"grade":"B","days":10,"units_lost":3,"time_ms":5000},
  {"mission_id":"aw1:900","score":190,"grade":"B","days":1,"units_lost":0,"time_ms":1},
  {"mission_id":"aw1:900","score":200,"grade":"B","days":11,"units_lost":0,"time_ms":1}]') = 0, 'the same or a worse record changes nothing');
select pg_temp.check((select days = 10 and units_lost = 3 from mission_runs where user_id = :fay and origin = 'record' and mission_id = 'aw1:900'), 'the record is as it was');
select pg_temp.check(submit_old_records('[{"mission_id":"aw1:900","score":200,"grade":"B","days":9,"units_lost":4,"time_ms":6000,"at":"2026-11-06T08:00:00Z"}]') = 1, 'a better record is written');
select pg_temp.check((select count(*) = 1 and bool_and(days = 9 and units_lost = 4 and time_ms = 6000 and played_at = '2026-11-06T08:00:00Z')
  from mission_runs where user_id = :fay and origin = 'record' and mission_id = 'aw1:900'), 'in place of the older one');
select pg_temp.refused($$select submit_old_records((select jsonb_agg(jsonb_build_object('mission_id', 'aw2:' || i, 'score', 1, 'grade', 'E', 'days', 1, 'units_lost', 0, 'time_ms', 1)) from generate_series(1, 1001) i))$$, 'PT400', 'over 1000 records are refused', 'size');
select pg_temp.check((select count(*) from mission_runs where user_id = :fay and origin = 'record') = 2, 'none of them was written');
select pg_temp.refused($$select submit_old_records('{}')$$, 'PT400', 'records come as a list', 'records');
select pg_temp.check(submit_old_records('[]') = 0, 'an empty list is nothing');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :ivy, false);
select pg_temp.check(submit_old_records((select jsonb_agg(jsonb_build_object('mission_id', 'aw2:' || i, 'score', 1, 'grade', 'E', 'days', 1, 'units_lost', 0, 'time_ms', 1)) from generate_series(1, 1000) i)) = 1000, 'a whole list is kept');
select pg_temp.refused($$select submit_old_records('[{"mission_id":"aw1:900","score":1,"grade":"E","days":1,"units_lost":0,"time_ms":1}]')$$, 'PT429', 'one player keeps at most 1000 records', 'tooMany');
reset role;
delete from mission_runs where user_id = :ivy;

-- What the table refuses, even from the server.
set role service_role;
select pg_temp.refused($$update runs set status = 'lost' where user_id = '00000000-0000-0000-0000-000000000a01'$$, '23514', 'an unknown status is refused');
select pg_temp.refused($$update mission_runs set status = 'lost' where user_id = '00000000-0000-0000-0000-000000000a01'$$, '23514', 'an unknown mission status is refused');
select pg_temp.refused(format('update runs set status = %L where id = %L', 'unverified', :'d1'), '23514', 'an unverified game has its figures');
select pg_temp.refused(format('update mission_runs set status = %L where id = %L', 'unverified', :'dm1'), '23514', 'an unverified mission game has its figures');
select pg_temp.refused(format('update mission_runs set status = %L, map_hash = repeat(%L, 64), won = true, days = 1, units_lost = 0, score = 10 where id = %L', 'verified', 'a', :'dm1'), '23514', 'a score comes with its grade');
select pg_temp.refused(format('update mission_runs set level = null where id = %L', :'dm1'), '23514', 'only a record has no level');
select pg_temp.refused(format('update runs set claim = %L where id = %L', '[1]', :'d1'), '23514', 'a claim is an object');
select pg_temp.refused(format('update runs set claim = jsonb_build_object(%L, repeat(%L, 2000)) where id = %L', 'x', 'y', :'d1'), '23514', 'a claim is small');
select pg_temp.refused(format('update runs set rules = -1 where id = %L', :'d1'), '23514', 'rules revisions are not negative');
reset role;

-- The maps' board: Gus verified in 5 days (and, not verified, in 1), Fay not verified in 2.
set role service_role;
update runs set status = 'verified', won = true, days = 5, units_lost = 0, time_ms = 100, finished_at = now() where user_id = :gus and device_key = :key1;
update runs set status = 'unverified', won = true, days = 2, units_lost = 1, time_ms = 100, rules = 0, claim = '{"days":2,"unitsLost":1}', finished_at = now() where id = :'d1';
insert into runs (map_id, map_version, user_id, level, seed, status, won, days, units_lost, time_ms, finished_at)
  values (:map, 3, :gus, 'normal', 1, 'unverified', true, 1, 0, 1, now()),
         (:map, 2, :ivy, 'normal', 1, 'unverified', true, 1, 0, 1, now());
reset role;
select pg_temp.check((select plays from maps where id = :map) = 1, 'an unverified game is not a play');
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select string_agg(rank || ':' || name || ':' || days || ':' || verified, ',' order by rank) from leaderboard(:map, 'normal')) = '1:gus:5:true', 'the default board has verified lines only');
select pg_temp.check((select string_agg(rank || ':' || name || ':' || days || ':' || verified, ',' order by rank) from leaderboard(:map, 'normal', 50, false, false)) = '1:gus:5:true', 'and so has p_unverified false');
select pg_temp.check((select string_agg(rank || ':' || name || ':' || days || ':' || verified, ',' order by rank) from leaderboard(:map, 'normal', 50, false, true)) = '1:gus:5:true,2:fay:2:false',
  'not verified lines come after, only for who has no verified one, and on the map''s current version');
select pg_temp.check((select at = '2026-12-01T10:00:00Z' from leaderboard(:map, 'normal', 50, false, true) where name = 'fay'), 'a device game is dated when it was played');
select pg_temp.check((select count(*) from leaderboard(:map, 'normal', 50, true, true)) = 0, 'the variant has its own board');
select pg_temp.check((select string_agg(name, ',') from leaderboard(:map, 'normal', 1, false, true)) = 'gus', 'the limit cuts the not verified lines first');
reset role;

-- The missions' board: Gus and Hal verified; Fay's records; Ivy not verified on a content and AI of her own.
set role service_role;
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, score, grade, days, units_lost, time_ms, finished_at)
  values (:gus, 'aw1:900', 'normal', 1, 1, 'verified', repeat('a', 64), true, 100, 'C', 20, 5, 100, now()),
         (:hal, 'aw1:900', 'normal', 1, 1, 'verified', repeat('a', 64), true, 120, 'C', 25, 5, 100, now()),
         (:hal, 'aw1:901', 'normal', 1, 1, 'verified', repeat('a', 64), true, 110, 'C', 25, 5, 100, now());
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, score, grade, days, units_lost, time_ms, finished_at)
  values (:gus, 'aw1:900', 'normal', 1, 1, 'unverified', repeat('a', 64), true, 999, 'S', 1, 0, 1, now()),
         (:ivy, 'aw1:900', 'normal', 0, 1, 'unverified', repeat('b', 64), true, 300, 'S', 6, 0, 100, now()),
         (:ivy, 'aw1:900', 'normal', 0, 2, 'unverified', repeat('b', 64), true, 80, 'E', 6, 0, 100, now()),
         (:ivy, 'aw1:900', 'hard', 0, 1, 'unverified', repeat('b', 64), true, 90, 'E', 6, 0, 100, now());
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select string_agg(place || ':' || name || ':' || score || ':' || verified, ',' order by place) from mission_leaderboard('aw1:900', 'normal', 1::smallint)) = '1:hal:120:true,2:gus:100:true', 'the default board has verified lines only');
select pg_temp.check((select string_agg(place || ':' || name || ':' || score || ':' || verified, ',' order by place) from mission_leaderboard('aw1:900', 'normal', 1::smallint, 20, null, false, true))
  = '1:hal:120:true,2:gus:100:true,3:ivy:300:false,4:fay:200:false', 'then each other player''s best not verified line, whatever its content and AI revision');
select pg_temp.check((select at = '2026-11-06T08:00:00Z' from mission_leaderboard('aw1:900', 'normal', 1::smallint, 20, null, false, true) where name = 'fay'), 'a record is dated when it was made');
select pg_temp.check((select string_agg(name, ',' order by place) from mission_leaderboard('aw1:900', 'hard', 1::smallint, 20, null, false, true)) = 'ivy', 'records show at Normal only');
select pg_temp.check((select count(*) from mission_leaderboard('aw1:900', 'normal', 1::smallint, 20, null, true, true)) = 0, 'and in the original variant only');
select pg_temp.check((select string_agg(name, ',' order by place) from mission_leaderboard('aw1:900', 'normal', 1::smallint, 20, repeat('b', 64), false, true)) = 'gus,ivy,fay',
  'on another content, a player with no verified line there shows their not verified one');
reset role;

-- A versus map: no score nor rank, the board goes by days, units lost, then time.
set role service_role;
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, days, units_lost, time_ms, finished_at)
  values (:gus, 'aw1:910', 'normal', 1, 1, 'verified', repeat('c', 64), true, 9, 2, 100, now()),
         (:hal, 'aw1:910', 'normal', 1, 1, 'verified', repeat('c', 64), true, 7, 4, 100, now()),
         (:hal, 'aw1:910', 'normal', 1, 2, 'verified', repeat('c', 64), true, 8, 0, 100, now()),
         (:fay, 'aw1:910', 'normal', 1, 1, 'verified', repeat('c', 64), true, 7, 3, 100, now());
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, won, days, units_lost, time_ms, finished_at)
  values (:ivy, 'aw1:910', 'normal', 1, 1, 'unverified', true, 3, 0, 1, now());
reset role;
set role anon;
select pg_temp.check((select string_agg(name || ':' || days || ':' || units_lost || ':' || coalesce(score::text, '-') || coalesce(grade, '-'), ',' order by place)
  from mission_leaderboard('aw1:910', 'normal', 1::smallint, 20, null, false, true)) = 'fay:7:3:--,hal:7:4:--,gus:9:2:--,ivy:3:0:--', 'a board without score goes by days, losses, then time');
reset role;
-- The content most players have is counted over verified games only.
set role service_role;
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, score, grade, days, units_lost, time_ms, finished_at)
  select u, 'aw1:920', 'normal', 1, 1, 'unverified', repeat('f', 64), true, 1, 'E', 1, 0, 1, now() from unnest(array[:fay, :gus, :ivy]::uuid[]) u;
insert into mission_runs (user_id, mission_id, level, ai_revision, seed, status, map_hash, won, score, grade, days, units_lost, time_ms, finished_at)
  values (:hal, 'aw1:920', 'normal', 1, 1, 'verified', repeat('e', 64), true, 50, 'E', 9, 0, 1, now());
reset role;
set role anon;
select pg_temp.check((select string_agg(name, ',') from mission_leaderboard('aw1:920', 'normal', 1::smallint)) = 'hal', 'unverified games do not choose the content');
reset role;

-- Account deletion takes device games, unverified ones and records with it.
set role service_role;
select pg_temp.check(delete_account(:fay), 'Fay deletes her account');
reset role;
select pg_temp.check(not exists (select 1 from runs where user_id = :fay) and not exists (select 1 from mission_runs where user_id = :fay), 'nothing of hers is left');
select pg_temp.check(exists (select 1 from runs where user_id = :gus) and exists (select 1 from mission_runs where user_id = :ivy), 'the others keep theirs');
