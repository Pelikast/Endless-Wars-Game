-- The challenge of the day (20261227120000): a shared map with a day, seen by nobody before 4:00 in Paris.
\set dee '\'00000000-0000-0000-0000-00000000da11\''
\set past '\'da000000-0000-0000-0000-000000000001\''
\set older '\'da000000-0000-0000-0000-000000000002\''
\set next '\'da000000-0000-0000-0000-000000000003\''

insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000da1' || i)::uuid, 'daily' || i || '@example.com' from generate_series(1, 6) i;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

-- 1. The opening: 4:00 on the clocks of Paris, 3:00 UTC in winter and 2:00 UTC in summer.
select pg_temp.check(daily_opening('2027-01-15') = timestamptz '2027-01-15 03:00:00+00', 'winter opening');
select pg_temp.check(daily_opening('2027-07-15') = timestamptz '2027-07-15 02:00:00+00', 'summer opening');
select pg_temp.check(not daily_open('2027-01-15', timestamptz '2027-01-15 03:59:59+01'), '3:59 in Paris, winter: closed');
select pg_temp.check(daily_open('2027-01-15', timestamptz '2027-01-15 04:00:00+01'), '4:00 in Paris, winter: open');
select pg_temp.check(not daily_open('2027-07-15', timestamptz '2027-07-15 03:59:59+02'), '3:59 in Paris, summer: closed');
select pg_temp.check(daily_open('2027-07-15', timestamptz '2027-07-15 04:00:00+02'), '4:00 in Paris, summer: open');
-- The days the clocks change (28/03/2027 and 31/10/2027).
select pg_temp.check(daily_opening('2027-03-28') = timestamptz '2027-03-28 02:00:00+00', 'opening on the spring change');
select pg_temp.check(daily_opening('2027-10-31') = timestamptz '2027-10-31 03:00:00+00', 'opening on the autumn change');
select pg_temp.check(daily_open(null), 'a shared map is always open');

-- 2. The stock: inserted ahead by the service role; no author, one person against one computer, one a day.
set role service_role;
insert into maps (id, daily_on, name, base, width, height, players, data) values
  (:past, current_date - 2, 'Daily past', 'aw2', 6, 5, 2, '{"formatVersion":1}'),
  (:older, current_date - 3, 'Daily older', 'aw2', 6, 5, 2, '{"formatVersion":1}'),
  (:next, current_date + 2, 'Daily next', 'aw2', 6, 5, 2, '{"formatVersion":1}');
do $$ begin
  insert into maps (daily_on, name, base, width, height, players, data) values (current_date - 2, 'Twice', 'aw2', 6, 5, 2, '{}');
  raise exception 'FAILED: two challenges on one day';
exception when unique_violation then null; end $$;
do $$ begin
  insert into maps (owner, daily_on, name, base, width, height, players, data)
    values ('00000000-0000-0000-0000-00000000da11', current_date + 9, 'Owned', 'aw2', 6, 5, 2, '{}');
  raise exception 'FAILED: a challenge with an author';
exception when check_violation then null; end $$;
do $$ begin
  insert into maps (daily_on, name, base, width, height, players, data) values (current_date + 9, 'Three', 'aw2', 6, 5, 3, '{}');
  raise exception 'FAILED: a challenge of three armies';
exception when check_violation then null; end $$;
reset role;
select pg_temp.check(not exists (select 1 from map_publications where map_id in (:past, :older, :next)), 'the stock counts for nobody''s publications');

-- 3. Unopened, it is seen by nobody: signed out or in, by the table, the functions, a mark, a game or a report.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select count(*) from maps where id = :next) = 0, 'unopened: hidden from anon by id');
select pg_temp.check((select string_agg(name, ',' order by daily_on desc) from maps where daily_on is not null) = 'Daily past,Daily older', 'open ones are readable');
select pg_temp.check((select string_agg(name, ',') from daily_challenges()) = 'Daily past,Daily older', 'the list holds the open ones, newest first');
select pg_temp.check((select string_agg(name, ',') from daily_challenges(1, 1)) = 'Daily older', 'the list is paged');
select pg_temp.check((select count(*) from daily_challenges(-5, -5)) = 1 and (select count(*) from daily_challenges(null, null)) = 2, 'odd bounds are clamped');
select pg_temp.check((select bool_and(won_levels = '{}') from daily_challenges()), 'signed out: no level won');
select pg_temp.check(not exists (select 1 from search_maps(p_limit => 50) where daily_on is not null), 'the search never returns a challenge');
select pg_temp.check((select count(*) from search_maps('Daily')) = 0, 'nor by its name');
select pg_temp.check((select count(*) from leaderboard(:next, 'normal', p_unverified => true)) = 0, 'no leaderboard before it opens');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', :dee, false);
select pg_temp.check((select count(*) from maps where id = :next) = 0, 'unopened: hidden from a player by id');
select pg_temp.check((select count(*) from daily_challenges()) = 2, 'and from their list');
do $$ begin
  insert into ratings (map_id, fun) values ('da000000-0000-0000-0000-000000000003', 5);
  raise exception 'FAILED: a mark on an unopened challenge';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into reports (map_id, reason) values ('da000000-0000-0000-0000-000000000003', 'early');
  raise exception 'FAILED: a report of an unopened challenge';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform start_run('da000000-0000-0000-0000-000000000003', 'normal');
  raise exception 'FAILED: a game on an unopened challenge';
exception when no_data_found then null; end $$;
do $$ begin
  perform start_device_run(gen_random_uuid(), 'da000000-0000-0000-0000-000000000003', 1, 'normal', 1::smallint, 5);
  raise exception 'FAILED: a device game on an unopened challenge';
exception when sqlstate 'PT404' then null; end $$;

-- 4. Open: marked, played and ranked as a shared map, in the original variant only.
insert into ratings (map_id, fun) values (:past, 4);
do $$ begin
  update ratings set map_id = 'da000000-0000-0000-0000-000000000003' where user_id = auth.uid();
  raise exception 'FAILED: a mark moved onto an unopened challenge';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform start_run('da000000-0000-0000-0000-000000000001', 'normal', 1::smallint, true);
  raise exception 'FAILED: a challenge with the bugs fixed';
exception when sqlstate 'PT400' then null; end $$;
do $$ begin
  perform start_device_run(gen_random_uuid(), 'da000000-0000-0000-0000-000000000001', 1, 'normal', 1::smallint, 5, true);
  raise exception 'FAILED: a device challenge with the bugs fixed';
exception when sqlstate 'PT400' then null; end $$;
select run_id as hard from start_run(:past, 'hard', 1::smallint) \gset
select run_id as easy from start_run(:past, 'easy', 1::smallint) \gset
select run_id as lost from start_run(:past, 'normal', 1::smallint) \gset
select run_id as dev from start_device_run(gen_random_uuid(), :older, 1, 'normal', 1::smallint, 5) \gset
delete from maps where id = :past;
reset role;
select pg_temp.check((select count(*) from maps where id = :past) = 1, 'nobody deletes a challenge');

set role service_role;
update runs set status = 'verified', won = true, days = 3, units_lost = 0, time_ms = 1000, finished_at = now() where id = :'hard';
update runs set status = 'verified', won = true, days = 4, units_lost = 0, time_ms = 1000, finished_at = now() where id = :'easy';
update runs set status = 'verified', won = false, days = 3, units_lost = 0, finished_at = now() where id = :'lost';
reset role;

set role authenticated;
select pg_temp.check((select won_levels from daily_challenges() where id = :past) = '{easy,hard}', 'the levels won, easiest first');
select pg_temp.check((select won_levels from daily_challenges() where id = :older) = '{}', 'a game not verified wins nothing');
select pg_temp.check((select count(*) from leaderboard(:past, 'hard')) = 1, 'its leaderboard');
select pg_temp.check((select ratings = 1 and avg_fun = 4 and plays = 1 from daily_challenges() where id = :past), 'its marks and plays');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000da12', false);
select pg_temp.check((select won_levels from daily_challenges() where id = :past) = '{}', 'another player''s wins are not theirs');
reset role;

-- 5. Reports are kept but never hide a challenge; the owner still can.
do $$ begin
  for i in 2..6 loop
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000da1' || i, true);
    insert into public.reports (map_id, reason) values ('da000000-0000-0000-0000-000000000001', 'spam');
    reset role;
  end loop;
end $$;
select pg_temp.check((select count(*) from reports where map_id = :past) = 5, 'the reports are recorded');
select pg_temp.check((select not hidden from maps where id = :past), 'five accounts cannot hide a challenge');
select pg_temp.check((select count(*) from moderation.reports() where map_id = :past) = 1, 'the owner sees them');
select hidden from moderation.hide(:past) \g /dev/null
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.check((select string_agg(name, ',') from daily_challenges()) = 'Daily older', 'a challenge the owner hid leaves the list');
reset role;
select hidden from moderation.restore(:past) \g /dev/null

-- 6. Deleting an account takes its marks and games, never the challenge.
set role service_role;
select pg_temp.check(delete_account(:dee), 'the account is erased');
reset role;
select pg_temp.check((select count(*) from maps where daily_on is not null) = 3, 'the challenges stay');
select pg_temp.check((select ratings = 0 from maps where id = :past) and not exists (select 1 from runs where id in (:'hard', :'dev')), 'their marks and games are gone');

-- The files after this one count the whole tables.
delete from maps where id in (:past, :older, :next);
delete from auth.users where email like 'daily%@example.com';
