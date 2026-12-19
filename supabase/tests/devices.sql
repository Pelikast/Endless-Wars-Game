-- Battles between devices (migration 20261219120000, docs/MATCHES.md § 13.5): a stranger reads nothing,
-- a participant reads the battle (kind, fingerprint), its seats (computer seats included), its shared
-- setup and its log, a participant of another battle reads nothing of it; nobody writes any of it
-- through PostgREST; the writers refuse a stale `rev`; the limits count device battles as battles and a
-- computer seat as nobody's; a server-refereed battle's `match_private` stays closed and its
-- `match_load` answer keeps its shape; notices, the clock and account deletion cope with computer seats.
-- Runs after matches.sql on the same database: its own players and battles.
\set ann '\'00000000-0000-0000-0000-0000000d0a01\''
\set bob '\'00000000-0000-0000-0000-0000000d0b01\''
\set cat '\'00000000-0000-0000-0000-0000000d0c01\''
\set eve '\'00000000-0000-0000-0000-0000000d0e01\''
\set max '\'00000000-0000-0000-0000-0000000d0f01\''
\set d1 '\'40000000-0000-0000-0000-000000000001\''
\set d2 '\'40000000-0000-0000-0000-000000000002\''
\set r1 '\'40000000-0000-0000-0000-0000000000a1\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;

-- What `devicesCommit` (packages/online/src/match/devices/rows.ts) sends, with stand-in contents:
-- three armies, a ROM map's fingerprint; the setup only with the creation.
create function pg_temp.dcommit(p_status text, p_seq integer, p_seats jsonb, p_progress jsonb, p_log jsonb, p_setup jsonb, p_deadline text default null) returns jsonb language sql as $$
  select jsonb_build_object(
    'match', jsonb_build_object('map_id', null, 'map_name', '', 'base', 'aw2', 'armies', '["os", "bm", "ge"]'::jsonb,
      'settings', '{"fog": false, "funds": 1000, "turnHours": 24}'::jsonb, 'status', p_status,
      'current_seat', case when p_status = 'active' then 0 end, 'day', case when p_status = 'open' then 0 else 1 end, 'seq', p_seq,
      'winner_team', null, 'deadline_at', p_deadline, 'kind', 'devices',
      'fingerprint', '{"game": "aw2", "mission": "aw2:147:hard", "reader": 3, "hash": "aaaa"}'::jsonb),
    'seats', p_seats,
    'shared', jsonb_build_object('setup', p_setup, 'progress', p_progress),
    'log', p_log)
$$;
create function pg_temp.dseat(p_seat integer, p_user uuid, p_computer boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('seat', p_seat, 'user_id', p_user, 'team', p_seat, 'co', null, 'tag_co', null, 'missed', 0, 'resigned', false, 'result', null, 'computer', p_computer)
$$;
create function pg_temp.setup() returns jsonb language sql as $$
  select '{"source": {"rom": {"game": "aw2", "mission": "aw2:147:hard", "reader": 3, "hash": "aaaa"}}, "plan": [{"by": "human", "team": 0}, {"by": "computer", "team": 1}, {"by": "human", "team": 2}], "seed": 4242}'::jsonb
$$;
create function pg_temp.progress(p_current integer) returns jsonb language sql as $$
  select jsonb_build_object('army', 0, 'day', 1, 'current', p_current, 'out', '[]'::jsonb, 'forced', '[[], [], []]'::jsonb, 'actions', 0, 'ended', null)
$$;
-- An open battle between devices of `p_user` (a computer seat beside), for the limits.
create function pg_temp.open_devices(p_user uuid) returns void language sql as $$
  select public.match_device_create(gen_random_uuid(), p_user, encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
    pg_temp.dcommit('open', 0, jsonb_build_array(pg_temp.dseat(0, p_user), pg_temp.dseat(1, null, true)), 'null'::jsonb, 'null'::jsonb, pg_temp.setup()))
$$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

insert into auth.users (id, email) values (:ann, 'ann.dev@example.com'), (:bob, 'bob.dev@example.com'), (:cat, 'cat.dev@example.com'), (:eve, 'eve.dev@example.com'), (:max, 'max.dev@example.com');

-- Ann makes a battle in seat 0 (a computer in seat 1, seat 2 free); Bob takes seat 2: it starts; Ann's chunk is logged.
set role service_role;
select match_device_create(:d1, :ann, repeat('d', 64), pg_temp.dcommit('open', 0,
  jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true)), 'null', 'null', pg_temp.setup()));
select pg_temp.check((select kind = 'devices' and fingerprint ->> 'hash' = 'aaaa' and status = 'open' and rev = 0 and map_name = '' from matches where id = :d1), 'the battle is made, open, with its fingerprint');
select pg_temp.check((select progress is null and setup -> 'plan' -> 1 ->> 'by' = 'computer' from match_shared where match_id = :d1), 'its setup is kept, with no progress yet');
select pg_temp.check((select count(*) = 2 and count(*) filter (where computer) = 1 and bool_and(user_id is null or not computer) from match_seats where match_id = :d1), 'a creator seat and a computer seat');
select pg_temp.check(match_device_commit(:d1, 0, pg_temp.dcommit('active', 0,
  jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true), pg_temp.dseat(2, :bob)), pg_temp.progress(0), 'null', 'null', now()::text)), 'the join starts the battle');
select pg_temp.check(not match_device_commit(:d1, 0, pg_temp.dcommit('active', 0, '[]', pg_temp.progress(0), 'null', 'null')), 'a change read before the join is refused');
select pg_temp.check(not match_device_commit(:d1, 0, pg_temp.dcommit('active', 1, '[]', pg_temp.progress(0), '{"seq": 1, "seat": 0, "kind": "resign", "body": {}}', 'null')), 'the stale write left no log row');
select pg_temp.check((select count(*) = 0 from match_turns where match_id = :d1), 'no entry yet');
select pg_temp.check(match_device_commit(:d1, 1, pg_temp.dcommit('active', 1, '[]', pg_temp.progress(2),
  '{"seq": 1, "seat": 0, "kind": "turn", "body": {"turns": [{"seat": 0, "actions": [{"type": "endTurn"}], "out": []}], "ended": null}}', 'null')), 'a chunk is written');
select pg_temp.check((select rev = 2 and seq = 1 from matches where id = :d1), 'each change adds one write');
select pg_temp.check((select (progress ->> 'current')::int = 2 and setup ->> 'seed' = '4242' from match_shared where match_id = :d1), 'the progress moves on, the setup stays');
select pg_temp.check((select count(*) = 3 from match_seats where match_id = :d1) and (select user_id = :bob from match_seats where match_id = :d1 and seat = 2), 'three seats, Bob in the last');
select pg_temp.check((match_load(:d1, null) -> 'shared' -> 'progress' ->> 'current') = '2' and (match_load(:d1, null) -> 'turn' ->> 'seq') = '1', 'match_load reads the shared row and the last entry');
select pg_temp.check((match_load(null, repeat('d', 64)) -> 'match' ->> 'kind') = 'devices', 'match_load finds a device battle by its invitation');
-- A computer seat has no player.
do $$ begin
  perform public.match_device_commit('40000000-0000-0000-0000-000000000001', 2, pg_temp.dcommit('active', 1, jsonb_build_array(pg_temp.dseat(3, '00000000-0000-0000-0000-0000000d0a01', true)), pg_temp.progress(2), 'null', 'null'));
  raise exception 'FAILED: a computer seat with a player';
exception when check_violation then null; end $$;
select pg_temp.check((select rev = 2 from matches where id = :d1), 'the refused write changed nothing');
select pg_temp.check(match_device_commit(:d1, 2, pg_temp.dcommit('active', 2, '[]', pg_temp.progress(0),
  '{"seq": 2, "seat": 2, "kind": "timeout", "body": {"action": "endTurn"}}', 'null')), 'a timeout is written');
select pg_temp.check((select string_agg(kind, ',' order by seq) = 'turn,timeout' from match_turns where match_id = :d1), 'the log keeps both entries');
select pg_temp.check((match_load(:d1, null) -> 'turn' ->> 'kind') = 'timeout', 'the last entry is the latest');
do $$ begin
  perform public.match_device_commit('40000000-0000-0000-0000-000000000001', 3, pg_temp.dcommit('active', 2, '[]', pg_temp.progress(0),
    '{"seq": 2, "seat": 2, "kind": "timeout", "body": {"action": "endTurn"}}', 'null'));
  raise exception 'FAILED: an entry written twice';
exception when unique_violation then null; end $$;
select pg_temp.check((select rev = 3 from matches where id = :d1), 'the refused entry changed nothing');
reset role;

-- Cat has another battle between devices, and there is a server-refereed battle of Ann and Bob.
set role service_role;
select match_device_create(:d2, :cat, repeat('7', 64), pg_temp.dcommit('open', 0, jsonb_build_array(pg_temp.dseat(0, :cat), pg_temp.dseat(1, null, true)), 'null', 'null', pg_temp.setup()));
select match_create(:r1, :ann, repeat('8', 64), jsonb_build_object(
  'match', jsonb_build_object('map_id', null, 'map_name', 'Test Isle', 'base', 'aw2', 'armies', '["os", "bm"]'::jsonb, 'settings', '{"fog": true, "funds": 1000, "turnHours": 72}'::jsonb,
    'status', 'active', 'current_seat', 0, 'day', 1, 'seq', 0, 'winner_team', null, 'deadline_at', null),
  'seats', jsonb_build_array(jsonb_build_object('seat', 0, 'user_id', :ann, 'team', 0, 'co', null, 'tag_co', null, 'missed', 0, 'resigned', false, 'result', null),
                             jsonb_build_object('seat', 1, 'user_id', :bob, 'team', 1, 'co', null, 'tag_co', null, 'missed', 0, 'resigned', false, 'result', null)),
  'private', jsonb_build_object('setup', '{"seed": 1}'::jsonb, 'state', '{"rng": "secret"}'::jsonb, 'log', '[]'::jsonb, 'undo', '{"block": "none"}'::jsonb, 'last', 'null'::jsonb),
  'views', '[]'::jsonb));
select pg_temp.check((select kind = 'referee' and fingerprint is null from matches where id = :r1), 'a server-refereed battle keeps its kind');
select pg_temp.check(not (match_load(:r1, null) ? 'shared') and not (match_load(:r1, null) ? 'turn') and (match_load(:r1, null) -> 'private' -> 'setup' ->> 'seed') = '1', 'its match_load answer keeps its shape');
select pg_temp.check((select not computer from match_seats where match_id = :r1 and seat = 0), 'its seats are not computers');
select pg_temp.check((select rev = 0 and seq = 0 from matches where id = :r1), 'the refused device write changed nothing');
select pg_temp.check(not match_device_commit(:r1, 0, pg_temp.dcommit('active', 1, '[]', pg_temp.progress(0), 'null', 'null')), 'a device write on a server-refereed battle is refused');
reset role;

-- A visitor reads none of the new tables.
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$
declare t text;
begin
  foreach t in array array['match_shared', 'match_turns'] loop
    begin
      execute format('select count(*) from public.%I', t);
      raise exception 'FAILED: a visitor reads %', t;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;

-- A stranger reads nothing of the battle.
set role authenticated;
select set_config('request.jwt.claim.sub', :eve, false);
select pg_temp.check((select count(*) from matches where id = :d1) = 0, 'a stranger sees no device battle');
select pg_temp.check((select count(*) from match_seats where match_id = :d1) = 0, 'a stranger sees no seat, computer ones included');
select pg_temp.check((select count(*) from match_shared where match_id = :d1) = 0, 'a stranger sees no setup');
select pg_temp.check((select count(*) from match_turns where match_id = :d1) = 0, 'a stranger sees no log');

-- A participant of another battle neither.
select set_config('request.jwt.claim.sub', :cat, false);
select pg_temp.check((select count(*) from matches where id = :d1) = 0, 'another battle''s player sees no device battle');
select pg_temp.check((select count(*) from match_seats where match_id = :d1) = 0, 'nor its seats');
select pg_temp.check((select count(*) from match_shared where match_id = :d1) = 0, 'nor its setup');
select pg_temp.check((select count(*) from match_turns where match_id = :d1) = 0, 'nor its log');
select pg_temp.check((select count(*) from matches where id = :d2) = 1 and (select count(*) from match_shared where match_id = :d2) = 1, 'but reads his own');

-- Bob, who joined, reads the battle, every seat, the setup and the log, and neither the invitation nor the game.
select set_config('request.jwt.claim.sub', :bob, false);
select pg_temp.check((select kind = 'devices' and fingerprint = '{"game": "aw2", "mission": "aw2:147:hard", "reader": 3, "hash": "aaaa"}' and seq = 2 and status = 'active' from matches where id = :d1), 'a participant reads the kind and the fingerprint');
select pg_temp.check((select count(*) = 3 and count(*) filter (where computer) = 1 from match_seats where match_id = :d1), 'a participant reads every seat, the computer''s too');
select pg_temp.check((select setup ->> 'seed' = '4242' and (progress ->> 'current')::int = 0 from match_shared where match_id = :d1), 'a participant reads the shared setup and progress');
select pg_temp.check((select string_agg(seq || kind, ',' order by seq) = '1turn,2timeout' from match_turns where match_id = :d1), 'a participant reads the log');
select pg_temp.check((select body -> 'turns' -> 0 ->> 'seat' = '0' from match_turns where match_id = :d1 and seq = 1), 'and an entry''s body');
select pg_temp.check((select count(*) = 0 from match_turns where match_id = :d1 and seq > 2), 'a device fetches only what it lacks');
do $$
declare q text;
begin
  foreach q in array array['select invite_hash from public.matches', 'select count(*) from public.match_private', 'select * from public.matches'] loop
    begin
      execute q;
      raise exception 'FAILED: a participant may run: %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
-- Of the server-refereed battle, Bob reads the match row and never `match_private`; the device tables show none of it.
select pg_temp.check((select kind = 'referee' and fingerprint is null from matches where id = :r1), 'the server-refereed battle reads as such');
select pg_temp.check((select count(*) = 0 from match_shared where match_id = :r1) and (select count(*) = 0 from match_turns where match_id = :r1), 'with no setup or log of devices');

-- Nobody writes any of it, nor calls a writer.
do $$
declare q text;
begin
  foreach q in array array[
    'insert into public.match_shared (match_id, setup) values (''40000000-0000-0000-0000-000000000001'', ''{}'')',
    'update public.match_shared set progress = ''{}''',
    'delete from public.match_shared',
    'insert into public.match_turns (match_id, seq, seat, kind, body) values (''40000000-0000-0000-0000-000000000001'', 9, 0, ''turn'', ''{}'')',
    'update public.match_turns set body = ''{}''',
    'delete from public.match_turns',
    'update public.matches set kind = ''referee''',
    'update public.matches set fingerprint = null',
    'update public.match_seats set computer = false',
    'insert into public.match_seats (match_id, seat, team, computer) values (''40000000-0000-0000-0000-000000000001'', 3, 3, true)',
    'select public.match_device_commit(''40000000-0000-0000-0000-000000000001'', 3, ''{}'')',
    'select public.match_device_create(gen_random_uuid(), auth.uid(), repeat(''c'', 64), ''{}'')',
    'select public.match_device_write(''40000000-0000-0000-0000-000000000001'', ''{}'')'] loop
    begin
      execute q;
      raise exception 'FAILED: a player may run: %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
select pg_temp.check((select count(*) = 2 from match_turns where match_id = :d1) and (select rev = 3 from matches where id = :d1), 'nothing changed');
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.match_shared'::regclass) and (select relrowsecurity from pg_class where oid = 'public.match_turns'::regclass), 'row level security on both tables');
select pg_temp.check((select count(*) = 1 from pg_policies where tablename = 'match_shared') and (select count(*) = 1 from pg_policies where tablename = 'match_turns'), 'one policy each: the select');

-- Limits: device battles are battles (30 unfinished, 20 a day), a computer seat is nobody's.
set role service_role;
select pg_temp.open_devices(:max) from generate_series(1, 20);
select pg_temp.check(match_refusal(:max, true) = 'matchesDay', 'twenty device battles a day');
do $$ begin
  perform pg_temp.open_devices('00000000-0000-0000-0000-0000000d0f01');
  raise exception 'FAILED: a 21st device battle in a day';
exception when sqlstate 'PT429' then
  if sqlerrm <> 'matchesDay' then raise exception 'FAILED: day limit reason %', sqlerrm; end if;
end $$;
reset role;
update matches set created_at = now() - interval '2 days' where creator = :max;
set role service_role;
select pg_temp.open_devices(:max) from generate_series(1, 9);
select pg_temp.check(match_refusal(:max, false) is null, 'twenty-nine unfinished battles, each with a computer seat: not yet limited');
select pg_temp.open_devices(:max);
select pg_temp.check(match_refusal(:max, false) = 'matchesOpen', 'thirty unfinished device battles');
do $$ begin
  perform pg_temp.open_devices('00000000-0000-0000-0000-0000000d0f01');
  raise exception 'FAILED: a 31st unfinished battle';
exception when sqlstate 'PT429' then
  if sqlerrm <> 'matchesOpen' then raise exception 'FAILED: open limit reason %', sqlerrm; end if;
end $$;
-- Joining is a seat taken: limited too (Max is at the limit, and takes seat 2 of Ann's second battle).
select match_device_create('40000000-0000-0000-0000-000000000003', :ann, repeat('9', 64), pg_temp.dcommit('open', 0,
  jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true)), 'null', 'null', pg_temp.setup()));
do $$ begin
  perform public.match_device_commit('40000000-0000-0000-0000-000000000003', 0, pg_temp.dcommit('active', 0,
    jsonb_build_array(pg_temp.dseat(0, '00000000-0000-0000-0000-0000000d0a01'), pg_temp.dseat(1, null, true), pg_temp.dseat(2, '00000000-0000-0000-0000-0000000d0f01')), pg_temp.progress(0), 'null', 'null'));
  raise exception 'FAILED: joining past the limit';
exception when sqlstate 'PT429' then null; end $$;
select pg_temp.check((select rev = 0 and status = 'open' from matches where id = '40000000-0000-0000-0000-000000000003') and (select progress is null from match_shared where match_id = '40000000-0000-0000-0000-000000000003'), 'the refused join wrote nothing');
reset role;
-- Computer seats are rows with no player: the seat limit counts players only.
select pg_temp.check((select count(*) from match_seats s join matches m on m.id = s.match_id where m.creator = :max and s.computer) = 30, 'thirty computer seats of Max''s battles');
select pg_temp.check((select count(*) from match_seats s where s.user_id = :max) = 30, 'and thirty seats of his own: the computers are not his');

-- Notices: a computer seat has no player (the seat is recorded, nobody is looked up); a human seat gets its subscriptions.
insert into push_subscriptions (user_id, endpoint, p256dh, auth, lang) values (:bob, 'https://fcm.googleapis.com/fcm/send/bobdev', repeat('A', 87), repeat('B', 22), 'en');
set role service_role;
select pg_temp.check(jsonb_array_length(match_notice_targets(:d1, '[{"seat": 1, "kind": "turn"}]')) = 0, 'a computer seat gets no notice');
select pg_temp.check(jsonb_array_length(match_notice_targets(:d1, '[{"seat": 2, "kind": "turn"}, {"seat": 1, "kind": "ended"}]')) = 1, 'a human seat does, the computer''s end notice is nobody''s');
select pg_temp.check(jsonb_array_length(match_notice_targets(:d1, '[{"seat": 2, "kind": "turn"}]')) = 0, 'a turn notice goes once per day');

-- The clock: a device battle whose deadline passed is due; an open one with an old invitation expires.
reset role;
update matches set deadline_at = now() - interval '1 hour' where id = :d1;
update matches set invite_expires_at = now() - interval '1 minute' where id = :d2;
set role service_role;
select pg_temp.check((match_tick_due(10) -> 'overdue') ? (:d1)::text, 'an overdue device battle is due');
select pg_temp.check(match_expire_invites() >= 1, 'an old invitation expires');
select pg_temp.check((select status = 'ended' and rev = 1 from matches where id = :d2), 'a device battle never joined ends, its rev moved on');
select pg_temp.check((select progress is null from match_shared where match_id = :d2), 'with no progress');
select pg_temp.check(not match_device_commit(:d2, 0, pg_temp.dcommit('active', 0, '[]', pg_temp.progress(0), 'null', 'null')), 'a write read before the expiry is refused');
reset role;
-- push.sql counts the overdue battles next: this one is no longer due.
update matches set deadline_at = null where id = :d1;

-- Bob deletes his account: his seat stays with no player, the computer's seat and the log stay.
set role service_role;
select pg_temp.check(delete_account(:bob), 'Bob''s account is erased');
reset role;
select pg_temp.check((select user_id is null and not computer from match_seats where match_id = :d1 and seat = 2), 'his seat stays, with no player, and is no computer');
select pg_temp.check((select computer and user_id is null from match_seats where match_id = :d1 and seat = 1), 'the computer''s seat stays');
select pg_temp.check((select count(*) = 2 from match_turns where match_id = :d1) and (select count(*) = 1 from match_shared where match_id = :d1), 'the log and the setup stay');
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) = 3 from match_seats where match_id = :d1), 'Ann still sees every seat');
reset role;

-- Cancelling and leaving a battle between devices (migration 20261219150000): Ann makes one (a computer
-- seat in 1, seat 2 free), Cat takes seat 2. Eve is a stranger.
\set c1 '\'40000000-0000-0000-0000-0000000000c1\''
\set c2 '\'40000000-0000-0000-0000-0000000000c2\''
set role service_role;
select match_device_create(:c1, :ann, encode(sha256('cancelled-one'::bytea), 'hex'), pg_temp.dcommit('open', 0,
  jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true)), 'null', 'null', pg_temp.setup()));
select pg_temp.check(match_device_commit(:c1, 0, pg_temp.dcommit('open', 0,
  jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true), pg_temp.dseat(2, :cat)), 'null', 'null', 'null')), 'Cat takes the free seat');
select pg_temp.check(not match_cancel(:c1, 1, :cat) and not match_cancel(:c1, 1, :eve), 'only the creator cancels');
select pg_temp.check(not match_leave(:c1, 1, :ann) and not match_leave(:c1, 1, :eve), 'the creator and a stranger do not leave');
-- Cat leaves: the human seat goes, the computer's stays, the departure is kept.
select pg_temp.check(match_leave(:c1, 1, :cat), 'Cat leaves');
select pg_temp.check((select count(*) = 2 and count(*) filter (where computer) = 1 and bool_or(user_id = :ann) from match_seats where match_id = :c1), 'Ann and the computer keep their seats');
select pg_temp.check((select count(*) = 1 and bool_and(user_id = :cat and seat = 2) from match_departures where match_id = :c1), 'the departure is kept');
select pg_temp.check(not match_device_commit(:c1, 1, pg_temp.dcommit('open', 0, jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true), pg_temp.dseat(2, :eve)), 'null', 'null', 'null')), 'a join read before the leave is refused');
select pg_temp.check(match_device_commit(:c1, 2, pg_temp.dcommit('active', 0, jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true), pg_temp.dseat(2, :eve)), pg_temp.progress(0), 'null', 'null')), 'Eve takes the seat: it starts');
select pg_temp.check(not match_leave(:c1, 3, :eve) and not match_cancel(:c1, 3, :ann), 'once started, neither');
-- A second battle: the creator cancels it, its log and setup stay but nobody reads them.
select match_device_create(:c2, :ann, encode(sha256('cancelled-two'::bytea), 'hex'), pg_temp.dcommit('open', 0,
  jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true)), 'null', 'null', pg_temp.setup()));
select pg_temp.check(match_cancel(:c2, 0, :ann), 'Ann cancels the second one');
select pg_temp.check(not match_device_commit(:c2, 1, pg_temp.dcommit('open', 0, jsonb_build_array(pg_temp.dseat(0, :ann), pg_temp.dseat(1, null, true), pg_temp.dseat(2, :cat)), 'null', 'null', 'null')), 'nobody joins it');
select pg_temp.check((select status = 'cancelled' and kind = 'devices' from matches where id = :c2) and (select count(*) = 1 from match_shared where match_id = :c2) and (select count(*) = 2 from match_seats where match_id = :c2), 'nothing deleted');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :ann, false);
select pg_temp.check((select count(*) from matches where id = :c2) = 0 and (select count(*) from match_shared where match_id = :c2) = 0 and (select count(*) from match_seats where match_id = :c2) = 0, 'its creator reads none of it');
select pg_temp.check((select count(*) from matches where id = :c1) = 1, 'the other battle stays in her list');
select set_config('request.jwt.claim.sub', :cat, false);
select pg_temp.check((select count(*) from matches where id = :c1) = 0, 'the player who left does not list the battle');
reset role;
