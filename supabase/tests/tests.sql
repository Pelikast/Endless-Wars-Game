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
-- A mark cannot be moved onto the rater's own map; moving it elsewhere refreshes both maps.
reset role;
set role service_role;
insert into maps (id, owner, name, base, width, height, players, data) values
  ('10000000-0000-0000-0000-000000000002', :bob, 'Bob map', 'aw2', 5, 5, 2, '{}'),
  ('10000000-0000-0000-0000-000000000003', :ann, 'Other', 'aw2', 5, 5, 2, '{}');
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
