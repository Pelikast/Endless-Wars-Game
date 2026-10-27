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

select pg_temp.check((select name from profiles where id = :ann) = 'ann', 'profile named after the e-mail');
select pg_temp.check((select name from profiles where id = :bob) = 'Player', 'one-letter e-mail gets a default name');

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
select pg_temp.check((select name from profiles where id = :bob) = 'Player', 'cannot rename someone else');
do $$ begin
  insert into maps (owner, name, base, width, height, players, data) values (auth.uid(), 'Mine', 'aw2', 5, 5, 2, '{}');
  raise exception 'FAILED: clients cannot insert maps';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into ratings (map_id, fun) values ('10000000-0000-0000-0000-000000000001', 5);
  raise exception 'FAILED: cannot rate your own map';
exception when insufficient_privilege then null; end $$;
update maps set name = 'Renamed';
select pg_temp.check((select name from maps) = 'Duel', 'clients cannot update maps');

-- Bob rates and plays.
select set_config('request.jwt.claim.sub', :bob, false);
insert into ratings (map_id, fun, looks) values ('10000000-0000-0000-0000-000000000001', 4, 2);
do $$ begin
  insert into ratings (map_id, fun) values ('10000000-0000-0000-0000-000000000001', 9);
  raise exception 'FAILED: marks are 1 to 5';
exception when check_violation or unique_violation then null; end $$;
select pg_temp.check((select ratings = 1 and avg_fun = 4 and avg_looks = 2 and avg_balance is null from maps), 'averages kept up to date');
select pg_temp.check((select abs(score - (3 * 1 + 3 * 5) / 6.0) < 0.001 from maps), 'Bayesian score');
select pg_temp.check((select count(*) from search_maps('tanks')) = 1, 'search by description');
select pg_temp.check((select count(*) from search_maps('ann')) = 1, 'search by author');
select pg_temp.check((select count(*) from search_maps('nothing')) = 0, 'search misses');
select pg_temp.check((select count(*) from search_maps(null, 'aw1')) = 0, 'filter by base game');

select run_id as run from start_run('10000000-0000-0000-0000-000000000001', 'normal') \gset
select pg_temp.check((select count(*) from runs) = 1, 'start_run creates a run the player can read');
do $$ begin
  update runs set status = 'verified', won = true, days = 1;
  if exists (select 1 from runs where status = 'verified') then raise exception 'FAILED: clients cannot finish runs'; end if;
end $$;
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
select pg_temp.check((select name from leaderboard('10000000-0000-0000-0000-000000000001', 'normal')) = 'Player', 'leaderboard names the player');
select pg_temp.check((select count(*) from leaderboard('10000000-0000-0000-0000-000000000001', 'hard')) = 0, 'one leaderboard per level');
select pg_temp.check((select count(*) from runs) = 0, 'games are private');
do $$ begin
  perform start_run('10000000-0000-0000-0000-000000000001', 'normal');
  raise exception 'FAILED: signed out players cannot start a ranked game';
exception when insufficient_privilege then null; end $$;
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
select pg_temp.check((select count(*) from search_maps()) = 0, 'reported map is hidden');
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from search_maps()) = 1, 'its creator still sees it');
delete from maps;
select pg_temp.check((select count(*) from maps) = 0, 'creators delete their maps');
reset role;
