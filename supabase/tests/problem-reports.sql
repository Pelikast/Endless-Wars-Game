-- Problem reports (20261203150000): written only through submit_problem_report (service role), read by
-- nobody but the moderator, limited per account and for senders with no account, erased with the
-- account and after 90 days. Runs after the other test files: its own players.
\set ida '\'00000000-0000-0000-0000-0000000000a7\''
\set jon '\'00000000-0000-0000-0000-0000000000a8\''

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

insert into auth.users (id, email) values (:ida, 'ida@example.com'), (:jon, 'jon@example.com');
-- The players of these tests have chosen a name (a new profile is "Player" and the start of its id).
update profiles set name = 'ida' where id = :ida;
update profiles set name = 'jon' where id = :jon;

-- No client reads, writes or calls anything.
set role authenticated;
select set_config('request.jwt.claim.sub', :ida, false);
do $$ begin
  insert into problem_reports (user_id, message, document) values (auth.uid(), 'x', '{}');
  raise exception 'FAILED: clients cannot insert problem reports';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform submit_problem_report(auth.uid(), '1.0', 'x', '{}');
  raise exception 'FAILED: clients cannot call submit_problem_report';
exception when insufficient_privilege then null; end $$;
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  perform 1 from problem_reports;
  raise exception 'FAILED: visitors cannot read problem reports';
exception when insufficient_privilege then null; end $$;
reset role;

-- The edge function stores them.
set role service_role;
select submit_problem_report(:ida, '0.9.1', 'The game froze', '{"app":"0.9.1","errors":[{"message":"boom"}],"game":{"log":[]}}') as first \gset
select pg_temp.check(:first > 0, 'a report gets an id');
do $$ begin
  perform submit_problem_report('00000000-0000-0000-0000-0000000000a7', '1', 'x', '[]');
  raise exception 'FAILED: the document is an object';
exception when check_violation then null; end $$;
do $$ begin
  perform submit_problem_report('00000000-0000-0000-0000-0000000000a7', '1', repeat('x', 1001), '{}');
  raise exception 'FAILED: the text is bounded';
exception when check_violation then null; end $$;
do $$ begin
  perform submit_problem_report('00000000-0000-0000-0000-0000000000a7', repeat('9', 41), '', '{}');
  raise exception 'FAILED: the version is bounded';
exception when check_violation then null; end $$;
-- 5 an hour per account.
do $$ declare i int; begin
  for i in 2..5 loop perform submit_problem_report('00000000-0000-0000-0000-0000000000a7', null, '', '{}'); end loop;
end $$;
do $$ begin
  perform submit_problem_report('00000000-0000-0000-0000-0000000000a7', null, '', '{}');
  raise exception 'FAILED: 5 reports an hour per account';
exception when sqlstate 'PT429' then
  if sqlerrm <> 'tooMany' then raise exception 'FAILED: the refusal names its reason, got %', sqlerrm; end if;
end $$;
select pg_temp.check(submit_problem_report(:jon, null, '', '{}') > 0, 'another account is counted apart');
select pg_temp.check(submit_problem_report(null, null, 'no account', '{}') > 0, 'a sender with no account');
-- Senders with no account share 20 an hour.
do $$ declare i int; begin
  for i in 2..20 loop perform submit_problem_report(null, null, '', '{}'); end loop;
end $$;
do $$ begin
  perform submit_problem_report(null, null, '', '{}');
  raise exception 'FAILED: 20 reports an hour from senders with no account';
exception when sqlstate 'PT429' then null; end $$;
reset role;
-- 20 a day per account: earlier hours count too.
update problem_reports set created_at = created_at - interval '2 hours' where user_id = :ida;
insert into problem_reports (user_id, document, created_at) select :ida, '{}', now() - interval '3 hours' from generate_series(1, 15);
set role service_role;
do $$ begin
  perform submit_problem_report('00000000-0000-0000-0000-0000000000a7', null, '', '{}');
  raise exception 'FAILED: 20 reports a day per account';
exception when sqlstate 'PT429' then null; end $$;
reset role;

-- The moderator's view.
select pg_temp.check((select count(*) from moderation.problems()) = 30, 'problems: the latest 30');
select pg_temp.check((select sender = 'ida' and app = '0.9.1' and errors = 1 and game and message = 'The game froze' from moderation.problems(500) where id = :first), 'problems: sender, version, errors, game');
select pg_temp.check((select document -> 'errors' -> 0 ->> 'message' from moderation.problem(:first)) = 'boom', 'problem: the document');
do $$ begin
  perform * from moderation.problem(-1);
  raise exception 'FAILED: an unknown report is an error';
exception when no_data_found then null; end $$;

-- Erased with the account; the others stay.
set role service_role;
select pg_temp.check(delete_account(:ida), 'delete_account');
reset role;
select pg_temp.check(not exists (select 1 from problem_reports where user_id = :ida), 'erased with the account');
select pg_temp.check(exists (select 1 from problem_reports where user_id = :jon) and exists (select 1 from problem_reports where user_id is null), 'other reports kept');

-- Erased 90 days after they were sent, when the next one arrives.
update problem_reports set created_at = now() - interval '91 days' where user_id = :jon;
set role service_role;
select submit_problem_report(:jon, null, '', '{}') as latest \gset
reset role;
select pg_temp.check((select count(*) from problem_reports where user_id = :jon) = 1 and exists (select 1 from problem_reports where id = :latest), 'old reports erased');
