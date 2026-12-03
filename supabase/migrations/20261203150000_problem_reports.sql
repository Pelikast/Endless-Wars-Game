-- Problem reports sent by players, on request only ("Report a problem", then "Send"): the game has no
-- analytics and no tracker (privacy page), so nothing reaches this table unless the player sends it.
--
-- A report holds the player's short text and the document the game made (app version, device,
-- settings, recorded errors, the game's setup, seed and action log; never ROM data), checked by the
-- `report-problem` edge function (`checkProblemReport` of packages/online) before it calls
-- `submit_problem_report` with the service role.
--
-- Who may read or write: nobody but the service role and the database owner (no policy, no grant):
-- the owner reads them with `scripts/moderate.sh problems`.
--
-- Limits (all in `submit_problem_report`): a signed-in player sends 5 an hour and 20 a day; senders
-- with no account have no id to count on, so they share 20 an hour and 100 a day between them; and
-- the table stops taking reports past 100 MiB (a flood cannot fill the database).
--
-- Retention: a report is erased 90 days after it was sent (the oldest ones go each time one arrives),
-- and with its sender's account when the sender was signed in (`delete_account`, replaced below).

create table public.problem_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- null: sent without an account.
  user_id uuid references public.profiles (id) on delete cascade,
  -- The game's version, as the document names it (null when it does not).
  app_version text check (char_length(app_version) between 1 and 40),
  message text not null default '' check (char_length(message) <= 1000),
  -- The edge function bounds the JSON text at 256 KiB; this only backs it up (jsonb takes more room than text).
  document jsonb not null check (jsonb_typeof(document) = 'object' and pg_column_size(document) < 4194304)
);

create index problem_reports_created on public.problem_reports (created_at desc);
create index problem_reports_user on public.problem_reports (user_id, created_at desc) where user_id is not null;

alter table public.problem_reports enable row level security;
revoke all on public.problem_reports from anon, authenticated;

-- Stores a report and returns its id (the player can quote it when writing to the project). Refused
-- with PT429 (HTTP 429): "tooMany" past the sender's limits, "problemsFull" when the table is full.
create function public.submit_problem_report(p_user uuid, p_app_version text, p_message text, p_document jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  per_hour constant integer := case when p_user is null then 20 else 5 end;
  per_day constant integer := case when p_user is null then 100 else 20 end;
  max_bytes constant bigint := 100 * 1024 * 1024;
  last_hour bigint;
  last_day bigint;
  new_id bigint;
begin
  -- One sender at a time, so two reports sent together cannot both pass the count.
  perform pg_advisory_xact_lock(hashtext('problem_reports'));
  delete from public.problem_reports where created_at < now() - interval '90 days';
  select count(*) filter (where r.created_at > now() - interval '1 hour'), count(*) into last_hour, last_day
  from public.problem_reports r
  where r.user_id is not distinct from p_user and r.created_at > now() - interval '1 day';
  if last_day >= per_day or last_hour >= per_hour then raise exception 'tooMany' using errcode = 'PT429'; end if;
  if pg_total_relation_size('public.problem_reports') > max_bytes then raise exception 'problemsFull' using errcode = 'PT429'; end if;
  insert into public.problem_reports (user_id, app_version, message, document)
    values (p_user, p_app_version, coalesce(p_message, ''), p_document)
    returning id into new_id;
  return new_id;
end $$;

revoke execute on function public.submit_problem_report(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.submit_problem_report(uuid, text, text, jsonb) to service_role;

-- Account deletion now also erases the player's problem reports and the log of their publications
-- (same function as 20261203120000_account_deletion.sql, two tables more).
create or replace function public.delete_account(p_user uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then raise exception 'signedOut' using errcode = '28000'; end if;
  delete from public.ratings where user_id = p_user;
  delete from public.reports where user_id = p_user;
  delete from public.saves where user_id = p_user;
  delete from public.runs where user_id = p_user;
  delete from public.mission_runs where user_id = p_user;
  delete from public.problem_reports where user_id = p_user;
  delete from public.map_publications where user_id = p_user;
  update public.maps set owner = null where owner = p_user;
  delete from public.profiles where id = p_user;
  return found;
end $$;

revoke execute on function public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_account(uuid) to service_role;

-- The moderator's view (scripts/moderate.sh): the latest reports, then one report's document.
create function moderation.problems(p_limit integer default 30)
returns table (id bigint, sent timestamptz, sender text, app text, errors integer, game boolean, kib integer, message text)
language sql stable set search_path = public as $$
  select r.id, r.created_at,
    case when r.user_id is null then '(no account)' else moderation.author(r.user_id) end,
    coalesce(r.app_version, '?'),
    case when jsonb_typeof(r.document -> 'errors') = 'array' then jsonb_array_length(r.document -> 'errors') else 0 end,
    jsonb_typeof(r.document -> 'game') = 'object',
    (octet_length(r.document::text) + 1023) / 1024,
    r.message
  from public.problem_reports r
  order by r.created_at desc
  limit least(greatest(p_limit, 1), 500);
$$;

create function moderation.problem(p_id bigint)
returns table (id bigint, sent timestamptz, sender text, message text, document jsonb)
language plpgsql stable set search_path = public as $$
begin
  return query
    select r.id, r.created_at, case when r.user_id is null then '(no account)' else moderation.author(r.user_id) end, r.message, r.document
    from public.problem_reports r where r.id = p_id;
  if not found then raise exception 'no problem report %', p_id using errcode = 'P0002'; end if;
end $$;

revoke all on all functions in schema moderation from public, anon, authenticated, service_role;
