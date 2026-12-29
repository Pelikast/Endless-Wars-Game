-- The original games' bugs fixed one by one (migration 20261228120000): the list a run keeps, the calls of
-- clients that send none, and what the tables refuse. Runs after the other files on the same database: its
-- own players, map and missions (aw2:9xx), counts filtered by them.
\set kit '\'00000000-0000-0000-0000-000000000b01\''
\set map '\'30000000-0000-0000-0000-000000000b01\''
\set day '\'30000000-0000-0000-0000-000000000b02\''
\set key1 '\'40000000-0000-0000-0000-000000000b01\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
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

insert into auth.users (id, email) values (:kit, 'kit@example.com');
update profiles set name = 'kit' where id = :kit;
insert into maps (id, owner, name, base, width, height, players, data) values (:map, :kit, 'Fixes', 'aw2', 6, 5, 2, '{}');
insert into maps (id, name, base, width, height, players, data, daily_on) values (:day, 'Fixes daily', 'aw2', 6, 5, 2, '{}', date '2000-01-01');

-- One signature per name: a call by name with the old arguments must not be ambiguous.
select pg_temp.check((select count(*) = 4 and count(distinct proname) = 4 from pg_proc where pronamespace = 'public'::regnamespace
  and proname in ('start_run', 'start_device_run', 'start_mission_run', 'start_device_mission_run')), 'one signature each');

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b01', 'normal', 1::smallint, true, '{neutralCap}')$$, '42501', 'a visitor starts no game');
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw2:900', 'normal', 1::smallint, 5, true, null, '{neutralCap}')$$, '42501', 'nor registers one');
reset role;

set role authenticated;
select pg_temp.refused($$select known_bug_fixes('{}')$$, '42501', 'the fix helpers are no API functions');
select pg_temp.refused($$select run_bug_fixes(true, '{}')$$, '42501', 'nor the other one');
select set_config('request.jwt.claim.sub', :kit, false);

-- Clients that send no list: as before, and no list kept.
select run_id as old_off, bug_fixes is null as off_null, not fixed_bugs as off_flag from start_run(:map, 'normal', 1::smallint) \gset
select run_id as old_on, bug_fixes is null as on_null, fixed_bugs as on_flag from start_run(p_map => :map, p_level => 'normal', p_ai_revision => 1::smallint, p_fixed_bugs => true) \gset
select pg_temp.check(:'off_null' and :'off_flag' and :'on_null' and :'on_flag', 'the old calls give the old tickets');
select pg_temp.check((select bug_fixes is null and not fixed_bugs from start_mission_run('aw2:900', 'normal', 1::smallint)), 'and so for a mission');
select pg_temp.check((select bug_fixes is null and fixed_bugs from start_device_run(gen_random_uuid(), :map, 1, 'normal', 1::smallint, 5, true)), 'and a device game');
select pg_temp.check((select bug_fixes is null and fixed_bugs from start_device_mission_run(gen_random_uuid(), 'aw2:900', 'normal', 1::smallint, 5, true, null)), 'and a device mission game');

-- A list: kept in the engine's order, each once.
select run_id as listed, bug_fixes::text as listed_fixes from start_run(p_map => :map, p_level => 'normal', p_ai_revision => 1::smallint,
  p_fixed_bugs => true, p_bug_fixes => '{neutralCap,scoreWrap,neutralCap}') \gset
select pg_temp.check(:'listed_fixes' = '{scoreWrap,neutralCap}', 'the list in order, each once');
select pg_temp.check((select bug_fixes = '{soldierFire,scoreWrap,phantomCargo,landerCount,joinGuard,neutralCap}' and fixed_bugs
  from start_mission_run('aw2:900', 'normal', 1::smallint, true, '{neutralCap,joinGuard,landerCount,phantomCargo,scoreWrap,soldierFire}')), 'all six, for a mission');
select pg_temp.check((select bug_fixes = '{sectorGrid,hqLimit,loadedByMap}' from start_mission_run('aw2:900', 'normal', 1::smallint, true, '{loadedByMap,hqLimit,sectorGrid}')),
  'the fixes added since (20261229120000)');
select pg_temp.check((select bug_fixes = '{transportTarget,threatEdge,deadRiders,servedRider,dropClaim,ferriedTypes,dropColumn,supplyAmmo,travelLimit,ownPort}'
  from start_mission_run('aw2:900', 'normal', 1::smallint, true, '{ownPort,travelLimit,supplyAmmo,dropColumn,ferriedTypes,dropClaim,servedRider,deadRiders,threatEdge,transportTarget}')),
  'and the later ten of the same file');
select pg_temp.check((select bug_fixes is null and not fixed_bugs from start_run(:map, 'normal', 1::smallint, false, '{}')), 'an empty list is none');
select run_id as dev, bug_fixes::text as dev_fixes from start_device_run(:key1, :map, 1, 'normal', 1::smallint, 5, true, null, '{phantomCargo}') \gset
select pg_temp.check(:'dev_fixes' = '{phantomCargo}', 'a device game keeps its list');
select pg_temp.check((select run_id = :'dev' and bug_fixes = '{phantomCargo}' from start_device_run(:key1, :map, 1, 'hard', 1::smallint, 9, false, null, '{nothing}')),
  'a key used again returns the first run, whatever is sent');
select pg_temp.check((select bug_fixes = '{joinGuard}' from start_device_mission_run(gen_random_uuid(), 'aw2:900', 'normal', 1::smallint, 5, true, null, '{joinGuard}')),
  'and so for a mission');

-- Refused: an unknown id, or a list that says otherwise than the flag that picks the board.
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b01', 'normal', 1::smallint, true, '{nothing}')$$, 'PT400', 'an unknown fix', 'bugFixes');
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b01', 'normal', 1::smallint, true, array['scoreWrap', null])$$, 'PT400', 'a null fix', 'bugFixes');
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b01', 'normal', 1::smallint, false, '{scoreWrap}')$$, 'PT400', 'fixes on the original board', 'bugFixes');
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b01', 'normal', 1::smallint, true, '{}')$$, 'PT400', 'no fix on the fixed board', 'bugFixes');
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b01', 'normal', 1::smallint, null, '{scoreWrap}')$$, 'PT400', 'a null flag', 'bugFixes');
select pg_temp.refused($$select start_mission_run('aw2:900', 'normal', 1::smallint, false, '{scoreWrap}')$$, 'PT400', 'for a mission too', 'bugFixes');
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000b01', 1, 'normal', 1::smallint, 5, true, null, '{nothing}')$$, 'PT400', 'a device game too', 'bugFixes');
select pg_temp.refused($$select start_device_mission_run(gen_random_uuid(), 'aw2:900', 'normal', 1::smallint, 5, true, null, '{nothing}')$$, 'PT400', 'and a device mission game', 'bugFixes');

-- A challenge of the day is played with no fix.
select pg_temp.refused($$select start_run('30000000-0000-0000-0000-000000000b02', 'normal', 1::smallint, true, '{neutralCap}')$$, 'PT400', 'no fix on a challenge', 'challengeVariant');
select pg_temp.refused($$select start_device_run(gen_random_uuid(), '30000000-0000-0000-0000-000000000b02', 1, 'normal', 1::smallint, 5, true, null, '{neutralCap}')$$, 'PT400', 'nor offline', 'challengeVariant');
select pg_temp.check((select bug_fixes is null from start_run(:day, 'normal', 1::smallint, false, '{}')), 'an empty list is the original there too');
reset role;

-- The edge functions finish runs with their list, and the tables refuse a list that is not canonical.
set role service_role;
update runs set status = 'verified', won = true, days = 3, units_lost = 0, time_ms = 1000, finished_at = now() where id = :'listed';
select pg_temp.refused(format('update runs set bug_fixes = %L where id = %L', '{neutralCap,scoreWrap}', :'listed'), '23514', 'not in order');
select pg_temp.refused(format('update runs set bug_fixes = %L where id = %L', '{neutralCap,neutralCap}', :'listed'), '23514', 'twice the same');
select pg_temp.refused(format('update runs set bug_fixes = %L where id = %L', '{nothing}', :'listed'), '23514', 'unknown');
select pg_temp.refused(format('update runs set bug_fixes = %L where id = %L', '{}', :'listed'), '23514', 'empty');
select pg_temp.refused(format('update runs set bug_fixes = %L where id = %L', '{neutralCap}', :'old_off'), '23514', 'a list on the original board');
select pg_temp.refused(format('update mission_runs set bug_fixes = %L, fixed_bugs = false where mission_id = %L', '{neutralCap}', 'aw2:900'), '23514', 'the mission table too');
reset role;

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select count(*) from leaderboard(:map, 'normal', 50, true)) = 1 and (select count(*) from leaderboard(:map, 'normal')) = 0,
  'a run with a list ranks on the fixed board');
reset role;

delete from maps where id in (:map, :day);
delete from mission_runs where mission_id = 'aw2:900';
delete from auth.users where id = :kit;
