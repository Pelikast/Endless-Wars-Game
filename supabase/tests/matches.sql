-- Online battles (migrations 20261216120000 and 20261216120100): a stranger reads nothing, a player
-- reads their battles, their seats and their own view only, never `match_private`, another seat's
-- view or the invitation's hash; nobody writes through PostgREST; `match_commit` applies only on top
-- of the version read; steps are appended, replaced or trimmed; the limits; account deletion.
-- Runs after the other test files on the same database: its own players and battles.
\set ann '\'00000000-0000-0000-0000-00000000a001\''
\set bob '\'00000000-0000-0000-0000-00000000b001\''
\set eve '\'00000000-0000-0000-0000-00000000e001\''
\set zed '\'00000000-0000-0000-0000-00000000f001\''
\set m1 '\'30000000-0000-0000-0000-000000000001\''
\set m2 '\'30000000-0000-0000-0000-000000000002\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;

-- What `matchCommit` (packages/online/src/match/rows.ts) sends, with stand-in game contents.
create function pg_temp.commit(p_status text, p_seq integer, p_seats jsonb, p_views jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'match', jsonb_build_object('map_id', null, 'map_name', 'Test Isle', 'base', 'aw2', 'armies', '["os", "bm"]'::jsonb,
      'settings', '{"fog": true, "funds": 1000, "turnHours": 72}'::jsonb, 'status', p_status,
      'current_seat', case when p_status = 'active' then 0 end, 'day', 1, 'seq', p_seq, 'winner_team', null, 'deadline_at', null),
    'seats', p_seats,
    'private', jsonb_build_object('setup', '{"seed": 1234}'::jsonb, 'state', case when p_status = 'open' then 'null'::jsonb else '{"rng": "secret"}'::jsonb end,
      'log', '[]'::jsonb, 'undo', '{"block": "none"}'::jsonb, 'last', 'null'::jsonb),
    'views', p_views)
$$;
create function pg_temp.seat(p_seat integer, p_user uuid) returns jsonb language sql as $$
  select jsonb_build_object('seat', p_seat, 'user_id', p_user, 'team', p_seat, 'co', null, 'tag_co', null, 'missed', 0, 'resigned', false, 'result', null)
$$;
create function pg_temp.view(p_seat integer, p_user uuid, p_seq integer, p_steps jsonb, p_reset boolean) returns jsonb language sql as $$
  select jsonb_build_object('seat', p_seat, 'user_id', p_user, 'seq', p_seq, 'view', jsonb_build_object('of', p_seat), 'steps', p_steps, 'reset', p_reset)
$$;
-- A battle of `p_user`, open (for the limits).
create function pg_temp.open_match(p_user uuid) returns void language sql as $$
  select public.match_create(gen_random_uuid(), p_user, encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
    pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, p_user)), '[]'::jsonb))
$$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

insert into auth.users (id, email) values (:ann, 'ann@example.com'), (:bob, 'bob@example.com'), (:eve, 'eve@example.com'), (:zed, 'zed@example.com');

-- Ann makes a battle, Bob joins it (the battle starts: every seat gets its view).
set role service_role;
select match_create(:m1, :ann, repeat('a', 64), pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann)), '[]'));
select pg_temp.check(match_commit(:m1, 0, pg_temp.commit('active', 0,
  jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :bob)),
  jsonb_build_array(pg_temp.view(0, :ann, 0, '[]', false), pg_temp.view(1, :bob, 0, '[]', false)))), 'the join is written');
select pg_temp.check(not match_commit(:m1, 0, pg_temp.commit('active', 0, '[]', '[]')), 'a change read before the join is refused');
select pg_temp.check((select rev = 1 and status = 'active' and current_seat = 0 from matches where id = :m1), 'the battle is active, one write so far');
select pg_temp.check((select count(*) from match_seats where match_id = :m1) = 2, 'two seats');
select pg_temp.check((select state = '{"rng": "secret"}' and last is null from match_private where match_id = :m1), 'the game is kept, a JSON null is a null');
select pg_temp.check((match_load(:m1, null) -> 'private' -> 'setup' ->> 'seed') = '1234', 'match_load reads the game by id');
select pg_temp.check(jsonb_array_length(match_load(null, repeat('a', 64)) -> 'seats') = 2, 'match_load finds the battle by its invitation');
select pg_temp.check(match_load(null, repeat('b', 64)) is null, 'no battle for an unknown invitation');
reset role;

-- A visitor reads nothing at all.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$
declare t text;
begin
  foreach t in array array['matches', 'match_seats', 'match_views', 'match_private', 'match_notices', 'push_subscriptions'] loop
    begin
      execute format('select count(*) from public.%I', t);
      raise exception 'FAILED: a visitor reads %', t;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;

-- A signed-in stranger sees no battle, no seat, no view; the game and the notices are closed to everyone.
set role authenticated;
select set_config('request.jwt.claim.sub', :eve, false);
select pg_temp.check((select count(*) from matches where id = :m1) = 0, 'a stranger sees no battle');
select pg_temp.check((select count(*) from match_seats where match_id = :m1) = 0, 'a stranger sees no seat');
select pg_temp.check((select count(*) from match_views where match_id = :m1) = 0, 'a stranger sees no view');
select pg_temp.check(not is_match_player(:m1), 'a stranger is no player');

-- Ann reads her battle and seats, her own view only, never the game nor the invitation.
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from matches where id = :m1) = 1, 'a player sees the battle');
select pg_temp.check((select armies = '{os,bm}' and seq = 0 from matches where id = :m1), 'a player reads the battle''s columns');
select pg_temp.check((select count(*) from match_seats where match_id = :m1) = 2, 'a player sees every seat');
select pg_temp.check((select count(*) from match_views where match_id = :m1) = 1, 'a player sees one view');
select pg_temp.check((select seat = 0 and view = '{"of": 0}' from match_views where match_id = :m1), 'that view is her own');
do $$
declare q text;
begin
  foreach q in array array[
    'select invite_hash from public.matches', 'select invite_expires_at from public.matches', 'select * from public.matches',
    'select count(*) from public.match_private', 'select count(*) from public.match_notices'] loop
    begin
      execute q;
      raise exception 'FAILED: a player may run: %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;

-- Nobody writes through PostgREST, nor calls the function's own SQL.
do $$
declare q text;
begin
  foreach q in array array[
    'insert into public.matches (id, map_name, base, armies, settings, status, invite_hash) values (gen_random_uuid(), ''x'', ''aw2'', ''{os,bm}'', ''{}'', ''open'', repeat(''c'', 64))',
    'update public.matches set seq = 9',
    'delete from public.matches',
    'insert into public.match_seats (match_id, seat, user_id, team) values (''30000000-0000-0000-0000-000000000001'', 2, auth.uid(), 2)',
    'update public.match_seats set user_id = auth.uid()',
    'delete from public.match_seats',
    'update public.match_views set view = ''{}''',
    'delete from public.match_views',
    'insert into public.match_views (match_id, seat, user_id, seq, view) values (''30000000-0000-0000-0000-000000000001'', 1, auth.uid(), 0, ''{}'')',
    'insert into public.match_private (match_id, setup, log, undo) values (''30000000-0000-0000-0000-000000000001'', ''{}'', ''[]'', ''{}'')',
    'insert into public.match_notices (match_id, seat, kind) values (''30000000-0000-0000-0000-000000000001'', 0, ''turn'')',
    'insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, lang) values (auth.uid(), ''https://fcm.googleapis.com/x'', repeat(''A'', 87), repeat(''A'', 22), ''en'')',
    'select public.match_commit(''30000000-0000-0000-0000-000000000001'', 1, ''{}'')',
    'select public.match_create(gen_random_uuid(), auth.uid(), repeat(''d'', 64), ''{}'')',
    'select public.match_write(''30000000-0000-0000-0000-000000000001'', ''{}'')',
    'select public.match_load(''30000000-0000-0000-0000-000000000001'', null)',
    'select public.match_refusal(auth.uid(), true)',
    'select public.match_kept_steps(''[]'')'] loop
    begin
      execute q;
      raise exception 'FAILED: a player may run: %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;

-- Bob reads seat 1's view, not Ann's.
select set_config('request.jwt.claim.sub', :bob, false);
select pg_temp.check((select string_agg(seat::text, ',') from match_views where match_id = :m1) = '1', 'Bob reads his own view only');
reset role;

-- Steps: appended for the others, replaced for the seat that played, the latest 500 kept. A seat's
-- player is never rewritten by a change.
set role service_role;
select pg_temp.check(match_commit(:m1, 1, pg_temp.commit('active', 1,
  jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :eve)),
  jsonb_build_array(pg_temp.view(0, :ann, 1, '[{"seq": 1}]', true), pg_temp.view(1, :eve, 1, '[{"seq": 1}]', false)))), 'an order is written');
select pg_temp.check(match_commit(:m1, 2, pg_temp.commit('active', 2, '[]',
  jsonb_build_array(pg_temp.view(0, :ann, 2, '[{"seq": 2}]', true), pg_temp.view(1, :eve, 2, '[{"seq": 2}]', false)))), 'a second order is written');
select pg_temp.check((select steps = '[{"seq": 2}]' and seq = 2 from match_views where match_id = :m1 and seat = 0), 'the seat that played keeps its new steps only');
select pg_temp.check((select steps = '[{"seq": 1}, {"seq": 2}]' from match_views where match_id = :m1 and seat = 1), 'the other seat''s steps are appended');
select pg_temp.check((select user_id = :bob from match_seats where match_id = :m1 and seat = 1), 'a seat''s player stays');
select pg_temp.check((select user_id = :bob from match_views where match_id = :m1 and seat = 1), 'a view''s reader stays');
select pg_temp.check(match_commit(:m1, 3, pg_temp.commit('active', 602, '[]',
  jsonb_build_array(pg_temp.view(1, :bob, 602, (select jsonb_agg(jsonb_build_object('seq', n)) from generate_series(3, 602) n), false)))), 'many steps');
select pg_temp.check((select jsonb_array_length(steps) = 500 and steps -> 0 = '{"seq": 103}' and steps -> 499 = '{"seq": 602}' from match_views where match_id = :m1 and seat = 1), 'the latest 500 steps are kept');
select pg_temp.check((select rev = 4 and seq = 602 from matches where id = :m1), 'each change adds one write');
select pg_temp.check(match_commit(:m1, 4, jsonb_set(pg_temp.commit('ended', 603, '[]', '[]'), '{match,winner_team}', '0')), 'the battle ends');
select pg_temp.check((select status = 'ended' and ended_at is not null and current_seat is null from matches where id = :m1), 'an ended battle is dated');
reset role;

-- Limits: 20 new battles a day, 30 unfinished (an expired invitation no longer counts), on every writer.
set role service_role;
select pg_temp.open_match(:zed) from generate_series(1, 20);
select pg_temp.check(match_refusal(:zed, true) = 'matchesDay', 'the day limit is named');
do $$ begin
  perform pg_temp.open_match('00000000-0000-0000-0000-00000000f001');
  raise exception 'FAILED: a 21st battle in a day';
exception when sqlstate 'PT429' then
  if sqlerrm <> 'matchesDay' then raise exception 'FAILED: day limit reason %', sqlerrm; end if;
end $$;
reset role;
update matches set created_at = now() - interval '2 days' where creator = :zed;
set role service_role;
select pg_temp.check(match_refusal(:zed, true) is null, 'the day limit passes');
select pg_temp.open_match(:zed) from generate_series(1, 10);
select pg_temp.check(match_refusal(:zed, false) = 'matchesOpen', 'thirty unfinished battles');
do $$ begin
  perform pg_temp.open_match('00000000-0000-0000-0000-00000000f001');
  raise exception 'FAILED: a 31st unfinished battle';
exception when sqlstate 'PT429' then
  if sqlerrm <> 'matchesOpen' then raise exception 'FAILED: open limit reason %', sqlerrm; end if;
end $$;
-- Joining is a seat taken: limited too.
select match_create(:m2, :ann, repeat('e', 64), pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann)), '[]'));
do $$ begin
  perform match_commit('30000000-0000-0000-0000-000000000002', 0, pg_temp.commit('active', 0,
    jsonb_build_array(pg_temp.seat(0, '00000000-0000-0000-0000-00000000a001'), pg_temp.seat(1, '00000000-0000-0000-0000-00000000f001')), '[]'));
  raise exception 'FAILED: joining past the limit';
exception when sqlstate 'PT429' then null; end $$;
select pg_temp.check((select rev = 0 from matches where id = :m2), 'the refused join wrote nothing');
reset role;
update matches set invite_expires_at = now() - interval '1 minute' where id = (select id from matches where creator = :zed limit 1);
set role service_role;
select pg_temp.check(match_refusal(:zed, false) is null, 'an expired invitation no longer counts');
reset role;

-- Guessing invitation codes (migration 20261218120000): the failures log is reached by the two
-- security definer functions only; the 21st failed lookup of an hour is refused, and an hour later it passes.
set role service_role;
select pg_temp.check(not match_join_blocked(:eve), 'a player with no failed lookup is not blocked');
select match_join_failed(:eve) from generate_series(1, 19);
select pg_temp.check(not match_join_blocked(:eve), 'nineteen failed lookups: not blocked');
select match_join_failed(:eve);
select pg_temp.check(match_join_blocked(:eve), 'twenty failed lookups an hour: the next one is refused');
select pg_temp.check(not match_join_blocked(:ann), 'the limit is per player');
reset role;
update match_join_failures set created_at = now() - interval '61 minutes' where user_id = :eve;
set role service_role;
select pg_temp.check(not match_join_blocked(:eve), 'failures older than an hour no longer count');
select pg_temp.check((select count(*) from match_join_failures where user_id = :eve) = 20, 'and none is deleted');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :eve, false);
do $$ begin
  perform count(*) from public.match_join_failures;
  raise exception 'FAILED: a player reads the failures';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into public.match_join_failures (user_id) values ('00000000-0000-0000-0000-00000000e001');
  raise exception 'FAILED: a player writes a failure';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.match_join_failed('00000000-0000-0000-0000-00000000e001');
  raise exception 'FAILED: a player records a failure through the function';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.match_join_blocked('00000000-0000-0000-0000-00000000e001');
  raise exception 'FAILED: a player asks the limit through the function';
exception when insufficient_privilege then null; end $$;
reset role;
set role anon;
do $$ begin
  perform count(*) from public.match_join_failures;
  raise exception 'FAILED: a visitor reads the failures';
exception when insufficient_privilege then null; end $$;
reset role;
select pg_temp.check((select relrowsecurity and not exists (select 1 from pg_policies where tablename = 'match_join_failures') from pg_class where oid = 'public.match_join_failures'::regclass), 'row level security on, with no policy');

-- Push subscriptions: each player reads their own.
set role service_role;
insert into push_subscriptions (user_id, endpoint, p256dh, auth, lang) values
  (:ann, 'https://fcm.googleapis.com/fcm/send/ann', repeat('A', 87), repeat('B', 22), 'fr'),
  (:bob, 'https://updates.push.services.mozilla.com/wpush/v2/bob', repeat('C', 87), repeat('D', 22), 'en');
do $$ begin
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, lang) values ('00000000-0000-0000-0000-00000000a001', 'http://example.com/x', repeat('A', 87), repeat('B', 22), 'fr');
  raise exception 'FAILED: a push address that is not https';
exception when check_violation then null; end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from push_subscriptions) = 1 and (select lang from push_subscriptions) = 'fr', 'a player reads their own subscription');
select set_config('request.jwt.claim.sub', :eve, false);
select pg_temp.check((select count(*) from push_subscriptions) = 0, 'and nobody else''s');
reset role;

-- Bob deletes his account: his seat and view stay with no player, Ann's battle and history stay,
-- the battle he made and nobody joined no longer invites anyone, his subscription goes.
set role service_role;
select match_create(gen_random_uuid(), :bob, repeat('f', 64), pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :bob)), '[]'));
select pg_temp.check(delete_account(:bob), 'Bob''s account is erased');
reset role;
select pg_temp.check((select user_id is null from match_seats where match_id = :m1 and seat = 1), 'his seat stays, with no player');
select pg_temp.check((select user_id is null from match_views where match_id = :m1 and seat = 1), 'his view stays, read by nobody');
select pg_temp.check((select count(*) from matches where id = :m1) = 1 and (select count(*) from match_private where match_id = :m1) = 1, 'the battle stays');
select pg_temp.check((select creator is null and invite_expires_at <= now() from matches where invite_hash = repeat('f', 64)), 'his open battle no longer invites');
select pg_temp.check((select count(*) from push_subscriptions where user_id = :bob) = 0, 'his subscription is gone');
select pg_temp.check((select count(*) from push_subscriptions where user_id = :ann) = 1, 'Ann''s is not');
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from match_seats where match_id = :m1) = 2, 'Ann still sees both seats');
reset role;

-- Cancelling and leaving (migration 20261219150000, docs/MATCHES.md § 13.7). Zed joins Ann's open battle m3
-- (stand-in rows: two seats, status open); Eve is a stranger.
\set m3 '\'30000000-0000-0000-0000-000000000003\''
\set m4 '\'30000000-0000-0000-0000-000000000004\''
\set m5 '\'30000000-0000-0000-0000-000000000005\''
set role service_role;
select match_create(:m3, :ann, repeat('3', 64), pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann)), '[]'));
select pg_temp.check(match_commit(:m3, 0, pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :zed)), '[]')), 'Zed joins the open battle');
select pg_temp.check(not match_cancel(:m3, 1, :zed), 'a player who only joined cannot cancel');
select pg_temp.check(not match_cancel(:m3, 1, :eve), 'a stranger cannot cancel');
select pg_temp.check(not match_cancel(:m3, 0, :ann), 'a cancellation read before the join is refused');
select pg_temp.check((select status = 'open' and rev = 1 from matches where id = :m3), 'none of them changed anything');
select pg_temp.check(match_cancel(:m3, 1, :ann), 'the creator cancels it');
select pg_temp.check(not match_cancel(:m3, 2, :ann), 'a second call finds it no longer open (the function answers the retry itself)');
select pg_temp.check((select status = 'cancelled' and rev = 2 and invite_expires_at <= now() and deadline_at is null from matches where id = :m3), 'cancelled, one write more, its invitation expired');
select pg_temp.check((select count(*) = 2 from match_seats where match_id = :m3) and (select count(*) = 1 from match_private where match_id = :m3), 'nothing was deleted');
select pg_temp.check((match_load(:m3, null) ->> 'match') is not null and (match_load(null, repeat('3', 64)) -> 'match' ->> 'status') = 'cancelled', 'the function still reads it, with its status');
select pg_temp.check(not match_commit(:m3, 2, pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :zed)), '[]')), 'nothing is written to a cancelled battle, even on the right version');
select pg_temp.check(not match_leave(:m3, 2, :zed), 'nobody leaves a cancelled battle');
select pg_temp.check(match_expire_invites() >= 0 and (select status = 'cancelled' from matches where id = :m3), 'the clock leaves it cancelled, not ended');
reset role;

-- Nobody reads it any more, and every battle table agrees; the others they play stay readable.
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from matches where id = :m3) = 0, 'the creator no longer lists it');
select pg_temp.check((select count(*) from match_seats where match_id = :m3) = 0 and not is_match_player(:m3), 'nor its seats');
select pg_temp.check((select count(*) from matches where id = :m1) = 1, 'her other battle stays');
select set_config('request.jwt.claim.sub', :zed, false);
select pg_temp.check((select count(*) from matches where id = :m3) = 0 and not is_match_player(:m3), 'the player who joined no longer lists it');
-- Nobody writes through PostgREST, and the two functions are the service role's alone.
do $$ begin
  update public.matches set status = 'cancelled' where id = '30000000-0000-0000-0000-000000000003';
  raise exception 'FAILED: a player cancels through PostgREST';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.match_cancel('30000000-0000-0000-0000-000000000003', 2, '00000000-0000-0000-0000-00000000a001');
  raise exception 'FAILED: a player calls match_cancel';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.match_leave('30000000-0000-0000-0000-000000000003', 2, '00000000-0000-0000-0000-00000000f001');
  raise exception 'FAILED: a player calls match_leave';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from public.match_seats where match_id = '30000000-0000-0000-0000-000000000004';
  raise exception 'FAILED: a player frees a seat through PostgREST';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform count(*) from public.match_departures;
  raise exception 'FAILED: a player reads the departures';
exception when insufficient_privilege then null; end $$;
reset role;
set role anon;
do $$ begin
  perform public.match_leave('30000000-0000-0000-0000-000000000004', 0, '00000000-0000-0000-0000-00000000f001');
  raise exception 'FAILED: a visitor calls match_leave';
exception when insufficient_privilege then null; end $$;
reset role;
select pg_temp.check((select relrowsecurity and not exists (select 1 from pg_policies where tablename = 'match_departures') from pg_class where oid = 'public.match_departures'::regclass), 'departures: row level security on, with no policy');

-- Leaving: Zed joins m4 (Ann's), then gives the seat back. The seat is free, the departure is kept, the battle
-- leaves his list only, and a write read before his leaving is refused (a join racing a leave).
set role service_role;
select match_create(:m4, :ann, repeat('4', 64), pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann)), '[]'));
select pg_temp.check(match_commit(:m4, 0, pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :zed)), '[]')), 'Zed joins m4');
select pg_temp.check(not match_leave(:m4, 1, :ann), 'the creator cancels, they do not leave');
select pg_temp.check(not match_leave(:m4, 1, :eve), 'a stranger cannot leave');
select pg_temp.check(not match_leave(:m4, 0, :zed), 'a leave read before the join is refused');
select pg_temp.check(match_leave(:m4, 1, :zed), 'Zed leaves');
select pg_temp.check(not match_leave(:m4, 2, :zed), 'a second leave finds no seat');
select pg_temp.check((select count(*) = 1 and bool_and(user_id = :ann) from match_seats where match_id = :m4), 'only the creator holds a seat');
select pg_temp.check((select count(*) = 1 and bool_and(user_id = :zed and seat = 1 and left_at is not null) from match_departures where match_id = :m4), 'the departure is kept');
select pg_temp.check((select status = 'open' and rev = 2 from matches where id = :m4), 'the battle is open, one write more');
select pg_temp.check(not match_commit(:m4, 1, pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :eve)), '[]')), 'a join read before the leave is refused');
select pg_temp.check(match_commit(:m4, 2, pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :eve)), '[]')), 'the seat is taken by someone else');
select pg_temp.check((select user_id = :eve from match_seats where match_id = :m4 and seat = 1), 'Eve holds it');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :zed, false);
select pg_temp.check((select count(*) from matches where id = :m4) = 0, 'the battle he left is not in his list');
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from match_seats where match_id = :m4) = 2, 'it still is in the creator''s, with its new seat');
reset role;

-- Once the battle started nothing cancels it and nobody leaves it.
set role service_role;
select match_create(:m5, :ann, repeat('5', 64), pg_temp.commit('open', 0, jsonb_build_array(pg_temp.seat(0, :ann)), '[]'));
select pg_temp.check(match_commit(:m5, 0, pg_temp.commit('active', 0,
  jsonb_build_array(pg_temp.seat(0, :ann), pg_temp.seat(1, :zed)),
  jsonb_build_array(pg_temp.view(0, :ann, 0, '[]', false), pg_temp.view(1, :zed, 0, '[]', false)))), 'the battle m5 starts');
select pg_temp.check(not match_cancel(:m5, 1, :ann), 'an active battle is not cancelled');
select pg_temp.check(not match_leave(:m5, 1, :zed), 'nor left');
select pg_temp.check((select status = 'active' and rev = 1 from matches where id = :m5) and (select count(*) = 2 from match_seats where match_id = :m5), 'it is untouched');
reset role;
reset role;

-- Five armies (migration 20261221120000): a battle holds five seats, the fifth being seat 4, and no sixth.
-- Five new players: the others hold as many battles as the limit allows.
\set m6 '\'30000000-0000-0000-0000-000000000006\''
\set p0 '\'00000000-0000-0000-0000-00000000fa00\''
\set p1 '\'00000000-0000-0000-0000-00000000fa01\''
\set p2 '\'00000000-0000-0000-0000-00000000fa02\''
\set p3 '\'00000000-0000-0000-0000-00000000fa03\''
\set p4 '\'00000000-0000-0000-0000-00000000fa04\''
insert into auth.users (id, email) values (:p0, 'p0@example.com'), (:p1, 'p1@example.com'), (:p2, 'p2@example.com'), (:p3, 'p3@example.com'), (:p4, 'p4@example.com');
create function pg_temp.five(p_status text, p_seat integer, p_armies jsonb) returns jsonb language sql as $$
  select jsonb_set(jsonb_set(pg_temp.commit(p_status, 0, '[]', '[]'), '{match,armies}', p_armies), '{match,current_seat}', to_jsonb(p_seat))
$$;
grant execute on function pg_temp.five(text, integer, jsonb) to service_role;
set role service_role;
select match_create(:m6, :p0, repeat('6', 64), jsonb_set(pg_temp.five('open', 0, '["os", "bm", "ge", "yc", "bh"]'), '{seats}', jsonb_build_array(pg_temp.seat(0, :p0))));
select pg_temp.check(match_commit(:m6, 0, jsonb_set(jsonb_set(pg_temp.five('active', 4, '["os", "bm", "ge", "yc", "bh"]'), '{seats}',
  jsonb_build_array(pg_temp.seat(0, :p0), pg_temp.seat(1, :p1), pg_temp.seat(2, :p2), pg_temp.seat(3, :p3), pg_temp.seat(4, :p4))), '{views}',
  jsonb_build_array(pg_temp.view(0, :p0, 0, '[]', false), pg_temp.view(1, :p1, 0, '[]', false), pg_temp.view(2, :p2, 0, '[]', false), pg_temp.view(3, :p3, 0, '[]', false), pg_temp.view(4, :p4, 0, '[]', false)))),
  'a battle of five armies starts with five seats and five views');
select pg_temp.check((select cardinality(armies) = 5 and current_seat = 4 from matches where id = :m6), 'five armies, the fifth in turn');
select pg_temp.check((select count(*) = 5 and max(seat) = 4 from match_seats where match_id = :m6), 'five seats, up to seat 4');
select pg_temp.check((select count(*) = 5 from match_views where match_id = :m6), 'five views');
do $$ begin
  perform match_commit('30000000-0000-0000-0000-000000000006', 1, jsonb_set(pg_temp.five('active', 0, '["os", "bm", "ge", "yc", "bh"]'), '{seats}', jsonb_build_array(pg_temp.seat(5, '00000000-0000-0000-0000-00000000fa00'))));
  raise exception 'FAILED: a sixth seat';
exception when check_violation then null; end $$;
do $$ begin
  perform match_create(gen_random_uuid(), '00000000-0000-0000-0000-00000000fa00', repeat('7', 64), pg_temp.five('open', 0, '["os", "bm", "ge", "yc", "bh", "os"]'));
  raise exception 'FAILED: a battle of six armies';
exception when check_violation then null; end $$;
reset role;
