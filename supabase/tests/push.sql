-- Battle notifications (migration 20261216150000): subscriptions kept, moved to another account and
-- put aside (never deleted), at most 10 live a player; which subscriptions a change notifies, each
-- notice once (a turn and a reminder per turn of a seat, the end once, a join at most every 15
-- minutes); the clock's work (overdue turns, reminders, expired invitations); the Vault secrets;
-- nobody but the service role calls any of it.
\set ann '\'00000000-0000-0000-0000-00000000a201\''
\set bob '\'00000000-0000-0000-0000-00000000b201\''
\set m1 '\'31000000-0000-0000-0000-000000000001\''
\set m2 '\'31000000-0000-0000-0000-000000000002\''
\set fcm '\'https://fcm.googleapis.com/fcm/send/\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
-- A battle between Ann (seat 0) and Bob (seat 1), its turn clock running out at `p_deadline`.
create function pg_temp.battle(p_id uuid, p_ann uuid, p_bob uuid, p_status text, p_deadline timestamptz) returns void language sql as $$
  select public.match_create(p_id, p_ann, encode(sha256(p_id::text::bytea), 'hex'), jsonb_build_object(
    'match', jsonb_build_object('map_id', null, 'map_name', 'Test Isle', 'base', 'aw2', 'armies', '["os", "bm"]'::jsonb,
      'settings', '{"fog": false, "funds": 1000, "turnHours": 24}'::jsonb, 'status', p_status, 'current_seat', case when p_status = 'active' then 1 end,
      'day', 1, 'seq', 0, 'winner_team', null, 'deadline_at', p_deadline),
    'seats', jsonb_build_array(
      jsonb_build_object('seat', 0, 'user_id', p_ann, 'team', 0, 'co', null, 'tag_co', null, 'missed', 0, 'resigned', false, 'result', null),
      jsonb_build_object('seat', 1, 'user_id', p_bob, 'team', 1, 'co', null, 'tag_co', null, 'missed', 0, 'resigned', false, 'result', null)),
    'private', jsonb_build_object('setup', '{}'::jsonb, 'state', 'null'::jsonb, 'log', '[]'::jsonb, 'undo', '{"block": "none"}'::jsonb, 'last', 'null'::jsonb),
    'views', '[]'::jsonb))
$$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

insert into auth.users (id, email) values (:ann, 'ann2@example.com'), (:bob, 'bob2@example.com');

-- Nobody but the service role calls the new functions.
do $$
declare f text; r text;
begin
  foreach f in array array[
    'push_subscribe(''00000000-0000-0000-0000-00000000a201'', ''https://fcm.googleapis.com/x'', repeat(''A'', 87), repeat(''A'', 22), ''en'')',
    'push_unsubscribe(''00000000-0000-0000-0000-00000000a201'', ''https://fcm.googleapis.com/x'')', 'push_sent(''{}'', ''{}'')',
    'match_notice_targets(''31000000-0000-0000-0000-000000000001'', ''[]'')', 'match_tick_due(10)', 'match_expire_invites()', 'push_vapid_keys()', 'match_tick_secret()'] loop
    foreach r in array array['anon', 'authenticated'] loop
      execute format('set role %s', r);
      begin
        execute 'select public.' || f;
        raise exception 'FAILED: % may call %', r, f;
      exception when insufficient_privilege then null;
      end;
      reset role;
    end loop;
  end loop;
end $$;

set role service_role;
-- Subscriptions: kept, renewed on the same endpoint, moved to the account signed in on the browser.
select push_subscribe(:ann, :fcm || 'a1', repeat('A', 87), repeat('B', 22), 'fr');
select push_subscribe(:ann, :fcm || 'a1', repeat('C', 87), repeat('D', 22), 'de');
select pg_temp.check((select count(*) = 1 and min(lang) = 'de' and min(p256dh) = repeat('C', 87) from push_subscriptions where user_id = :ann), 'one row per endpoint, renewed');
select pg_temp.check(push_unsubscribe(:ann, :fcm || 'a1'), 'Ann stops notices on that browser');
select pg_temp.check(not push_unsubscribe(:bob, :fcm || 'a1'), 'Bob cannot stop Ann''s');
select pg_temp.check((select disabled_at is not null from push_subscriptions where endpoint = :fcm || 'a1'), 'the row is put aside, not deleted');
select push_subscribe(:bob, :fcm || 'a1', repeat('A', 87), repeat('B', 22), 'en');
select pg_temp.check((select user_id = :bob and disabled_at is null from push_subscriptions where endpoint = :fcm || 'a1'), 'the browser now notifies Bob');
select push_subscribe(:ann, :fcm || 'ann' || g, repeat('A', 87), repeat('B', 22), 'fr') from generate_series(1, 12) g;
select pg_temp.check((select count(*) from push_subscriptions where user_id = :ann and disabled_at is null) = 10, 'at most 10 live subscriptions a player');
select pg_temp.check((select count(*) from push_subscriptions where user_id = :ann) = 12, 'the older ones are kept, put aside');
select pg_temp.check((select bool_and(disabled_at is not null) from push_subscriptions where endpoint in (:fcm || 'ann1', :fcm || 'ann2')), 'the oldest go aside');

-- Delivery results: delivered, or gone for good.
select push_sent(array[(select id from push_subscriptions where endpoint = :fcm || 'ann12')], array[(select id from push_subscriptions where endpoint = :fcm || 'ann11')]);
select pg_temp.check((select last_success_at is not null from push_subscriptions where endpoint = :fcm || 'ann12'), 'a delivery is noted');
select pg_temp.check((select disabled_at is not null from push_subscriptions where endpoint = :fcm || 'ann11'), 'a dead endpoint is put aside');

-- Which subscriptions a change notifies: each notice once.
select pg_temp.battle(:m1, :ann, :bob, 'active', now() + interval '6 hours');
select pg_temp.check(jsonb_array_length(match_notice_targets(:m1, '[{"seat": 1, "kind": "turn"}]')) = 1, 'Bob''s turn reaches his browser');
select pg_temp.check((match_notice_targets(:m1, '[{"seat": 0, "kind": "turn"}]') -> 0 ->> 'lang') = 'fr', 'Ann''s turn reaches her live browsers, in her language');
select pg_temp.check(jsonb_array_length(match_notice_targets(:m1, '[{"seat": 0, "kind": "turn"}]')) = 0, 'never twice for the same turn');
update matches set day = 2 where id = :m1;
select pg_temp.check(jsonb_array_length(match_notice_targets(:m1, '[{"seat": 0, "kind": "turn"}]')) = 9, 'her next turn, minutes later, is told again');
select pg_temp.check(jsonb_array_length(match_notice_targets(:m1, '[{"seat": 1, "kind": "joined"}]')) = 1, 'a join is told');
select pg_temp.check(jsonb_array_length(match_notice_targets(:m1, '[{"seat": 1, "kind": "joined"}]')) = 0, 'not twice in 15 minutes');
select pg_temp.check(jsonb_array_length(match_notice_targets(:m1, '[{"seat": 1, "kind": "ended"}, {"seat": 1, "kind": "ended"}]')) = 1, 'the end once');
select pg_temp.check((select count(*) from match_notices where match_id = :m1) = 5, 'every notice sent is recorded');
select pg_temp.check(jsonb_array_length(match_notice_targets(:m2, '[{"seat": 0, "kind": "turn"}]')) = 0, 'no battle, no notice');

-- The clock's work.
select pg_temp.battle(:m2, :ann, :bob, 'active', now() - interval '1 minute');
select pg_temp.battle('31000000-0000-0000-0000-000000000003', :ann, :bob, 'active', now() + interval '2 days');
select pg_temp.battle('31000000-0000-0000-0000-000000000004', :ann, :bob, 'open', null);
update matches set invite_expires_at = now() - interval '1 second' where id = '31000000-0000-0000-0000-000000000004';
update matches set day = 1 where id = :m1;
select pg_temp.check(match_tick_due(10) -> 'overdue' = jsonb_build_array(:m2), 'the overdue battle, and only it');
select pg_temp.check(match_tick_due(10) -> 'remind' = jsonb_build_array(jsonb_build_object('match', :m1, 'seat', 1, 'map', 'Test Isle')), 'Bob is reminded 12 hours before his deadline');
select match_notice_targets(:m1, '[{"seat": 1, "kind": "reminder"}]');
select pg_temp.check(match_tick_due(10) -> 'remind' = '[]', 'once per turn');
select pg_temp.check(match_expire_invites() >= 1, 'the expired invitations end');
select pg_temp.check((select status = 'ended' and rev = 1 and ended_at is not null from matches where id = '31000000-0000-0000-0000-000000000004'), 'its battle ends');
select pg_temp.check(match_expire_invites() = 0, 'once');

-- The secrets come from Vault.
reset role;
insert into vault.decrypted_secrets values ('vapid_public_key', 'pub'), ('vapid_private_key', 'priv'), ('match_tick_secret', 'tick');
set role service_role;
select pg_temp.check(push_vapid_keys() = '{"publicKey": "pub", "privateKey": "priv"}', 'the VAPID keys');
select pg_temp.check(match_tick_secret() = 'tick', 'the cron''s secret');
reset role;

-- Account deletion takes the subscriptions with it (delete_account, migration 20261216120100).
set role service_role;
select delete_account(:ann);
select pg_temp.check((select count(*) from push_subscriptions where user_id = :ann) = 0, 'Ann''s subscriptions go with her account');
reset role;
