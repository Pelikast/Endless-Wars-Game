-- Battle notifications (lot 4 of docs/MATCHES.md, § 6 and § 7): the `push` function keeps each
-- browser's subscription, the `match` and `match-tick` functions ask which subscriptions a change
-- notifies (deduped here, in the same statement that records the notice), and a cron job calls
-- `match-tick` every 15 minutes for the turn clocks, the reminders and the old invitations.
--
-- The server's secrets (the VAPID key pair that signs push messages, the cron's shared secret) live in
-- Supabase Vault, put there by scripts/push-secrets.ts, never in the repository: only the service role
-- reads them, through the two functions below.

-- The battle's day when the notice was sent: a turn notice and a reminder go once per turn of a seat.
alter table public.match_notices add column day integer;

create index match_notices_kind on public.match_notices (match_id, seat, kind, day);

-- Keeps a browser's subscription for `p_user`. The endpoint is the browser's: signed in to another
-- account on it, the subscription follows the new account. At most 10 live subscriptions a player
-- (a device or browser each): older ones are put aside, never deleted.
create or replace function public.push_subscribe(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_lang text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then raise exception 'signedOut' using errcode = '28000'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, lang) values (p_user, p_endpoint, p_p256dh, p_auth, p_lang)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang,
    created_at = now(), disabled_at = null;
  update public.push_subscriptions set disabled_at = now()
    where id in (select id from public.push_subscriptions where user_id = p_user and disabled_at is null order by created_at desc, id desc offset 10);
end $$;

-- The player stops notices on this browser (only their own subscription; the row stays, put aside).
create or replace function public.push_unsubscribe(p_user uuid, p_endpoint text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.push_subscriptions set disabled_at = now() where user_id = p_user and endpoint = p_endpoint and disabled_at is null;
  return found;
end $$;

-- What the push services answered: delivered (`p_ok`), or the subscription is gone for good (404, 410: `p_gone`).
create or replace function public.push_sent(p_ok bigint[], p_gone bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.push_subscriptions set last_success_at = now() where id = any(p_ok);
  update public.push_subscriptions set disabled_at = now() where id = any(p_gone) and disabled_at is null;
end $$;

-- The subscriptions a change of battle `p_match` notifies: `p_notices` is the pure core's list
-- ([{ seat, kind }], `MatchUpdate.notify`, or a reminder of `match-tick`). Each notice is recorded
-- here, and skipped when it was already sent: a turn notice or a reminder once per turn of a seat
-- (the battle's day), the end once, a join at most once in 15 minutes. A seat with no player (a
-- deleted account) or no live subscription is recorded all the same, and gets nothing.
create or replace function public.match_notice_targets(p_match uuid, p_notices jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m public.matches;
  n jsonb;
  v_seat smallint;
  v_kind text;
  v_user uuid;
  targets jsonb := '[]';
begin
  select * into m from public.matches where id = p_match;
  if not found or jsonb_typeof(p_notices) <> 'array' then return targets; end if;
  for n in select * from jsonb_array_elements(p_notices) loop
    v_seat := (n ->> 'seat')::smallint;
    v_kind := n ->> 'kind';
    if v_kind = 'ended' then
      continue when exists (select 1 from public.match_notices where match_id = p_match and seat = v_seat and kind = 'ended');
    elsif v_kind = 'joined' then
      continue when exists (select 1 from public.match_notices where match_id = p_match and seat = v_seat and kind = 'joined' and sent_at > now() - interval '15 minutes');
    else
      continue when exists (select 1 from public.match_notices where match_id = p_match and seat = v_seat and kind = v_kind and day = m.day);
    end if;
    insert into public.match_notices (match_id, seat, kind, day) values (p_match, v_seat, v_kind, m.day);
    select user_id into v_user from public.match_seats where match_id = p_match and seat = v_seat;
    continue when v_user is null;
    targets := targets || coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'seat', v_seat, 'kind', v_kind, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'lang', s.lang))
      from public.push_subscriptions s where s.user_id = v_user and s.disabled_at is null), '[]');
  end loop;
  return targets;
end $$;

-- The clock's work for `match-tick`: the battles whose turn clock ran out (oldest first, at most
-- `p_limit`), and the seats to remind (with the map's name), 12 hours before their deadline, once per turn.
create or replace function public.match_tick_due(p_limit integer) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return jsonb_build_object(
    'overdue', coalesce((select jsonb_agg(id order by deadline_at) from (
      select id, deadline_at from public.matches where status = 'active' and deadline_at <= now() order by deadline_at limit p_limit) o), '[]'),
    'remind', coalesce((select jsonb_agg(jsonb_build_object('match', m.id, 'seat', m.current_seat, 'map', m.map_name)) from (
      select id, current_seat, day, map_name from public.matches
      where status = 'active' and current_seat is not null and deadline_at > now() and deadline_at <= now() + interval '12 hours'
      order by deadline_at limit p_limit) m
      where not exists (select 1 from public.match_notices n where n.match_id = m.id and n.seat = m.current_seat and n.kind = 'reminder' and n.day = m.day)), '[]'));
end $$;

-- Invitations nobody answered in 14 days: their battles end (the creator's Waiting list empties;
-- `rev` moves on, so that a write read before this one is refused). Returns how many ended.
create or replace function public.match_expire_invites() returns integer
language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  update public.matches set status = 'ended', ended_at = now(), updated_at = now(), rev = rev + 1
    where status = 'open' and invite_expires_at <= now();
  get diagnostics n = row_count;
  return n;
end $$;

-- The VAPID key pair that signs push messages ({ publicKey, privateKey }, base64url), from Vault.
create or replace function public.push_vapid_keys() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return (select jsonb_build_object('publicKey', max(decrypted_secret) filter (where name = 'vapid_public_key'),
                                    'privateKey', max(decrypted_secret) filter (where name = 'vapid_private_key'))
          from vault.decrypted_secrets where name in ('vapid_public_key', 'vapid_private_key'));
end $$;

-- The secret the cron job sends `match-tick` (the function compares it in constant time).
create or replace function public.match_tick_secret() returns text
language plpgsql security definer set search_path = public as $$
begin
  return (select decrypted_secret from vault.decrypted_secrets where name = 'match_tick_secret');
end $$;

revoke execute on function public.push_subscribe(uuid, text, text, text, text), public.push_unsubscribe(uuid, text), public.push_sent(bigint[], bigint[]),
  public.match_notice_targets(uuid, jsonb), public.match_tick_due(integer), public.match_expire_invites(), public.push_vapid_keys(), public.match_tick_secret()
  from public, anon, authenticated;
grant execute on function public.push_subscribe(uuid, text, text, text, text), public.push_unsubscribe(uuid, text), public.push_sent(bigint[], bigint[]),
  public.match_notice_targets(uuid, jsonb), public.match_tick_due(integer), public.match_expire_invites(), public.push_vapid_keys(), public.match_tick_secret()
  to service_role;

-- Every 15 minutes, pg_cron has pg_net call `match-tick` with the Vault secret (read when the job runs:
-- the secret is never written in the job). A plain PostgreSQL (supabase/tests) has neither extension.
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    perform cron.schedule('match-tick', '*/15 * * * *', $job$
      select net.http_post(
        url := 'https://zzaqfkwehwphuzzwtbhy.supabase.co/functions/v1/match-tick',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-tick-secret', public.match_tick_secret()),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000)
    $job$);
  end if;
end $do$;
