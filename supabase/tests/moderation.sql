-- The limit on map publication (20261203130000) and the moderator's functions (20261203140000).
-- Runs after the other test files on the same database: its own players and maps.
\set fay '\'00000000-0000-0000-0000-0000000000f1\''
\set gus '\'00000000-0000-0000-0000-0000000000f2\''
\set hal '\'00000000-0000-0000-0000-0000000000f3\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

insert into auth.users (id, email) values (:fay, 'fay@example.com'), (:gus, 'gus@example.com'), (:hal, 'hal@example.com');
-- The players of these tests have chosen a name (a new profile is "Player" and the start of its id).
update profiles set name = 'fay' where id = :fay;
update profiles set name = 'gus' where id = :gus;
update profiles set name = 'hal' where id = :hal;

-- Publication limit -------------------------------------------------------------------------------

-- The publish-map function (service role) asks first, then writes.
set role service_role;
select pg_temp.check(publish_refusal(:fay, true) is null, 'a first map is allowed');
do $$ declare i int; begin
  for i in 1..5 loop
    insert into maps (id, owner, name, base, width, height, players, data)
      values (('30000000-0000-0000-0000-00000000000' || i)::uuid, '00000000-0000-0000-0000-0000000000f1', 'Fay ' || i, 'aw2', 5, 5, 2, '{}');
  end loop;
end $$;
select pg_temp.check(publish_refusal(:fay, true) = 'publishHour', '5 new maps an hour');
do $$ begin
  insert into maps (owner, name, base, width, height, players, data) values ('00000000-0000-0000-0000-0000000000f1', 'Fay 6', 'aw2', 5, 5, 2, '{}');
  raise exception 'FAILED: the write itself is refused past the limit';
exception when sqlstate 'PT429' then
  if sqlerrm <> 'publishHour' then raise exception 'FAILED: the refusal names its reason, got %', sqlerrm; end if;
end $$;
select pg_temp.check(publish_refusal(:fay, false) is null, 'new versions are counted apart from new maps');
select pg_temp.check(publish_refusal(:gus, true) is null, 'each player is counted alone');
-- New versions: 10 an hour.
do $$ declare i int; begin
  for i in 1..10 loop update maps set version = version + 1 where id = '30000000-0000-0000-0000-000000000001'; end loop;
end $$;
select pg_temp.check(publish_refusal(:fay, false) = 'publishHour', '10 new versions an hour');
do $$ begin
  update maps set version = version + 1 where id = '30000000-0000-0000-0000-000000000002';
  raise exception 'FAILED: a version past the limit is refused';
exception when sqlstate 'PT429' then null; end $$;
-- Marks, plays and moderation are not publications.
update maps set plays = plays + 1, hidden = false, score = 4 where owner = :fay;
select pg_temp.check((select version from maps where id = '30000000-0000-0000-0000-000000000001') = 11, 'set-up: ten versions written');
reset role;
-- An hour later, the hour limit is lifted; the day limit is 15 new maps and 30 versions.
update map_publications set created_at = created_at - interval '61 minutes' where user_id = :fay;
set role service_role;
select pg_temp.check(publish_refusal(:fay, true) is null and publish_refusal(:fay, false) is null, 'the hour limit is a sliding hour');
reset role;
insert into map_publications (user_id, map_id, new_map, created_at)
  select :fay, gen_random_uuid(), true, now() - interval '5 hours' from generate_series(1, 10);
set role service_role;
select pg_temp.check(publish_refusal(:fay, true) = 'publishDay', '15 new maps a day, the day named first');
reset role;
-- Removing a map does not give its publication back.
set role authenticated;
select set_config('request.jwt.claim.sub', :fay, false);
delete from maps where id = '30000000-0000-0000-0000-000000000005';
reset role;
select pg_temp.check(not exists (select 1 from maps where id = '30000000-0000-0000-0000-000000000005'), 'set-up: Fay removed a map');
select pg_temp.check((select count(*) from map_publications where map_id = '30000000-0000-0000-0000-000000000005') = 1, 'a removed map''s publication still counts');
-- Rows older than a day are dropped at the next publication, and count for nothing.
update map_publications set created_at = now() - interval '25 hours' where user_id = :fay;
set role service_role;
select pg_temp.check(publish_refusal(:fay, true) is null, 'yesterday''s publications do not count');
insert into maps (id, owner, name, base, width, height, players, data)
  values ('30000000-0000-0000-0000-000000000009', :fay, 'Fay new day', 'aw2', 5, 5, 2, '{}');
reset role;
select pg_temp.check((select count(*) from map_publications where user_id = :fay) = 1, 'old rows dropped');
-- Clients see none of it.
set role authenticated;
select set_config('request.jwt.claim.sub', :fay, false);
do $$ begin
  perform 1 from map_publications;
  raise exception 'FAILED: clients cannot read the publication log';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform publish_refusal(auth.uid(), true);
  raise exception 'FAILED: clients cannot call publish_refusal';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from map_publications;
  raise exception 'FAILED: clients cannot clear their log';
exception when insufficient_privilege then null; end $$;
reset role;

-- Moderation -------------------------------------------------------------------------------------

-- Five players report Gus's map: hidden. A report cannot be sent as already judged.
insert into maps (id, owner, name, description, base, width, height, players, data)
  values ('30000000-0000-0000-0000-0000000000a1', :gus, 'Gus''s $$ ''; drop table maps; --', 'bad', 'aw2', 5, 5, 2, '{}');
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000030' || i)::uuid, 'q' || i || '@x.org' from generate_series(1, 7) i;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000301', false);
do $$ begin
  insert into reports (map_id, reason, handled_at) values ('30000000-0000-0000-0000-0000000000a1', 'x', now());
  raise exception 'FAILED: a report cannot be sent as handled';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update reports set handled_at = now();
  raise exception 'FAILED: a report cannot be closed by its sender';
exception when insufficient_privilege then null; end $$;
do $$ declare i int; begin
  for i in 1..5 loop
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000030' || i, false);
    insert into reports (map_id, reason) values ('30000000-0000-0000-0000-0000000000a1', case when i = 1 then 'rude name' else 'spam' end);
  end loop;
end $$;
reset role;
select pg_temp.check((select hidden from maps where id = '30000000-0000-0000-0000-0000000000a1'), 'five open reports hide the map');

-- No client reaches the moderator's functions.
set role authenticated;
select set_config('request.jwt.claim.sub', :gus, false);
do $$ begin
  perform * from moderation.reports();
  raise exception 'FAILED: clients cannot list reports';
exception when insufficient_privilege then null; end $$;
reset role;
set role service_role;
do $$ begin
  perform * from moderation.restore('30000000-0000-0000-0000-0000000000a1');
  raise exception 'FAILED: the service role cannot moderate either';
exception when insufficient_privilege then null; end $$;
reset role;

-- The moderator (database owner) looks at it.
select pg_temp.check((select open_reports = 5 and all_reports = 5 and hidden and author = 'gus' and reasons = 'rude name | spam'
  from moderation.reports() where map_id = '30000000-0000-0000-0000-0000000000a1'), 'reports lists the map with its reasons');
select pg_temp.check((select map_id from moderation.reports() limit 1) = '30000000-0000-0000-0000-0000000000a1', 'most reported first');
select pg_temp.check((select value from moderation.map('30000000-0000-0000-0000-0000000000a1') where field = 'hidden') = 'yes', 'show: hidden');
select pg_temp.check((select count(*) from moderation.map('30000000-0000-0000-0000-0000000000a1') where field like 'report %' and value like '%, open: %') = 5, 'show: each report');
do $$ begin
  perform * from moderation.map('30000000-0000-0000-0000-0000000000ff');
  raise exception 'FAILED: an unknown map is an error';
exception when no_data_found then null; end $$;

-- Restored: visible, its reports judged, and they do not hide it again.
select pg_temp.check((select not hidden and reports_closed = 5 from moderation.restore('30000000-0000-0000-0000-0000000000a1')), 'restore shows the map');
select pg_temp.check(not exists (select 1 from moderation.reports() where map_id = '30000000-0000-0000-0000-0000000000a1'), 'nothing left to look at');
select pg_temp.check((select count(*) from reports where map_id = '30000000-0000-0000-0000-0000000000a1') = 5, 'the reports are kept');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000306', false);
insert into reports (map_id, reason) values ('30000000-0000-0000-0000-0000000000a1', 'again');
reset role;
select pg_temp.check(not (select hidden from maps where id = '30000000-0000-0000-0000-0000000000a1'), 'one new report does not hide a restored map');
select pg_temp.check((select open_reports = 1 and all_reports = 6 from moderation.reports() where map_id = '30000000-0000-0000-0000-0000000000a1'), 'the new report is open');

-- Hidden by the moderator: closed too, listed as hidden; its author still sees it.
select pg_temp.check((select hidden and reports_closed = 1 from moderation.hide('30000000-0000-0000-0000-0000000000a1')), 'hide');
select pg_temp.check((select open_reports = 0 and hidden from moderation.reports() where map_id = '30000000-0000-0000-0000-0000000000a1'), 'a hidden map stays listed');
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check(not exists (select 1 from maps where id = '30000000-0000-0000-0000-0000000000a1'), 'hidden from everyone');
reset role;
do $$ begin
  perform * from moderation.hide('30000000-0000-0000-0000-0000000000ff');
  raise exception 'FAILED: hiding an unknown map is an error';
exception when no_data_found then null; end $$;

-- A player, by name or id: their maps and their reports.
select pg_temp.check((select count(*) from moderation.player('GUS') where kind = 'map') = 1, 'player: maps, by name in any case');
select pg_temp.check((select count(*) from moderation.player('00000000-0000-0000-0000-000000000301') where kind = 'report' and detail = 'rude name (handled)') = 1, 'player: reports, by id');
select pg_temp.check((select count(*) from moderation.player('nobody')) = 0, 'player: unknown');

-- Removing needs the map's exact name; the name is data, never SQL.
do $$ begin
  perform * from moderation.remove('30000000-0000-0000-0000-0000000000a1', 'Gus''s');
  raise exception 'FAILED: a wrong name removes nothing';
exception when invalid_parameter_value then null; end $$;
select pg_temp.check(exists (select 1 from maps where id = '30000000-0000-0000-0000-0000000000a1'), 'still there');
select pg_temp.check((select name from moderation.remove('30000000-0000-0000-0000-0000000000a1', 'Gus''s $$ ''; drop table maps; --')) like 'Gus%', 'remove');
select pg_temp.check(not exists (select 1 from maps where id = '30000000-0000-0000-0000-0000000000a1'), 'the map is gone');
select pg_temp.check(not exists (select 1 from reports where map_id = '30000000-0000-0000-0000-0000000000a1'), 'with its reports');
select pg_temp.check((select count(*) from maps) > 0, 'and nothing else');

-- An authorless map is managed the same way.
insert into maps (id, owner, name, base, width, height, players, data) values ('30000000-0000-0000-0000-0000000000b1', :hal, 'Hal map', 'aw2', 5, 5, 2, '{}');
set role service_role;
select pg_temp.check((select count(*) from map_publications where user_id = :hal) = 1, 'set-up: Hal published a map');
select delete_account(:hal);
reset role;
select pg_temp.check(not exists (select 1 from map_publications where user_id = :hal), 'the publication log goes with the account');
select pg_temp.check((select hidden from moderation.hide('30000000-0000-0000-0000-0000000000b1')), 'an authorless map is hidden');
select pg_temp.check((select author from moderation.reports() where map_id = '30000000-0000-0000-0000-0000000000b1') = '(deleted player)', 'and listed');
select pg_temp.check((select not hidden from moderation.restore('30000000-0000-0000-0000-0000000000b1')), 'and restored');
